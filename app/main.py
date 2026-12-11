"""Phonon web app: record or import a talk, keep consent, read transcript, summary and to-dos, search."""
import hmac
import json
import re
import time
import uuid
from datetime import datetime, timedelta, timezone
from pathlib import Path
from zoneinfo import ZoneInfo

from fastapi import FastAPI, Form, HTTPException, Request, UploadFile
from fastapi.responses import HTMLResponse, RedirectResponse, Response
from fastapi.staticfiles import StaticFiles
from fastapi.templating import Jinja2Templates
from itsdangerous import BadSignature, TimestampSigner

from . import ai, config, crypto, db, settings, worker

HERE = Path(__file__).parent
app = FastAPI(title="Phonon", docs_url=None, redoc_url=None, openapi_url=None)
app.mount("/static", StaticFiles(directory=HERE / "static"), name="static")
tpl = Jinja2Templates(directory=HERE / "templates")
KINDS = {"todo": "To-dos", "shopping": "Shopping", "promise": "Promises", "decision": "Decisions"}
ICONS = {"todo": "☐", "shopping": "🛒", "promise": "🤝", "decision": "✔"}
tpl.env.globals.update(KINDS=KINDS, ICONS=ICONS)
COOKIE = "phonon_session"
SESSION_DAYS = 30
OPEN_PATHS = ("/login", "/static/", "/healthz", "/manifest.webmanifest", "/sw.js", "/favicon.ico")
TZ = ZoneInfo(config.TIMEZONE)


@app.on_event("startup")
def startup():
    config.check()
    db.init()
    worker.start()


def signer():
    return TimestampSigner(crypto.cookie_key())


@app.middleware("http")
async def auth(request: Request, call_next):
    path = request.url.path
    if not path.startswith(OPEN_PATHS):
        try:
            signer().unsign(request.cookies.get(COOKIE, ""), max_age=SESSION_DAYS * 86400)
        except BadSignature:
            return RedirectResponse("/login", status_code=303)
    resp = await call_next(request)
    resp.headers.setdefault("X-Content-Type-Options", "nosniff")
    resp.headers.setdefault("Referrer-Policy", "no-referrer")
    resp.headers.setdefault("X-Frame-Options", "DENY")
    return resp


def today() -> str:
    return datetime.now(TZ).date().isoformat()


def render(request: Request, name: str, ctx: dict, status_code: int = 200):
    """Every page gets the settings (S) and which tab is active."""
    ctx = {"S": settings.all_settings(), "today": today(), "path": request.url.path, **ctx}
    return tpl.TemplateResponse(request, name, ctx, status_code=status_code)


def back_to(url: str, default: str = "/") -> RedirectResponse:
    safe = url if url.startswith("/") and not url.startswith("//") else default
    return RedirectResponse(safe, status_code=303)


def need(feature: str):
    if not settings.on(feature):
        raise HTTPException(404, "This feature is turned off in Settings.")


# ---------- login ----------

@app.get("/login", response_class=HTMLResponse)
def login_page(request: Request):
    return tpl.TemplateResponse(request, "login.html", {"error": ""})


@app.post("/login")
def login(request: Request, password: str = Form(...)):
    if not hmac.compare_digest(password.encode(), config.PASSWORD.encode()):
        time.sleep(2)  # slow down guessing
        return tpl.TemplateResponse(request, "login.html", {"error": "Wrong password"}, status_code=401)
    resp = RedirectResponse("/", status_code=303)
    resp.set_cookie(COOKIE, signer().sign(b"owner").decode(), max_age=SESSION_DAYS * 86400,
                    httponly=True, secure=config.COOKIE_SECURE, samesite="lax")
    return resp


@app.post("/logout")
def logout():
    resp = RedirectResponse("/login", status_code=303)
    resp.delete_cookie(COOKIE)
    return resp


# ---------- home ----------

@app.get("/", response_class=HTMLResponse)
def home(request: Request):
    with db.connect() as con:
        recs = con.execute("SELECT * FROM recordings ORDER BY recorded_at DESC LIMIT 30").fetchall()
        items = group(con.execute(
            """SELECT i.*, r.title, r.recorded_at FROM items i JOIN recordings r ON r.id=i.recording_id
               WHERE i.done=0 AND i.kind IN ('todo','shopping','promise')
               ORDER BY r.recorded_at DESC LIMIT 12""").fetchall())
        stats = con.execute("""SELECT COUNT(*) n, COALESCE(SUM(duration_sec),0) secs,
                               (SELECT COUNT(*) FROM items WHERE done=0 AND kind!='decision') open
                               FROM recordings""").fetchone()
    return render(request, "home.html", {"recs": recs, "items": items, "stats": stats,
                                         "recent_people": recent_people(recs)})


def group(rows) -> dict:
    out: dict = {}
    for row in rows:
        out.setdefault(row["kind"], []).append(row)
    return out


def split_names(*values: str) -> list[str]:
    return [n.strip() for v in values for n in re.split(r"[,;/&]| and ", v or "") if n.strip()]


def recent_people(recs) -> list[str]:
    seen: dict = {}
    for r in recs:
        for n in split_names(r["consent_people"]):
            seen.setdefault(n.lower(), n)
    return list(seen.values())[:8]


# ---------- items ----------

@app.get("/items", response_class=HTMLResponse)
def items_page(request: Request, show: str = "open"):
    with db.connect() as con:
        where = "" if show == "all" else "WHERE i.done=0"
        rows = con.execute(f"""SELECT i.*, r.title, r.recorded_at FROM items i
                               JOIN recordings r ON r.id=i.recording_id {where}
                               ORDER BY i.done, r.recorded_at DESC""").fetchall()
    return render(request, "items.html", {"grouped": group(rows), "show": show})


@app.post("/items/{item_id}/toggle")
def toggle_item(item_id: int, back: str = Form("/items")):
    with db.connect() as con:
        con.execute("UPDATE items SET done = 1 - done WHERE id=?", (item_id,))
    return back_to(back, "/items")


@app.post("/items/{item_id}/delete")
def delete_item(item_id: int, back: str = Form("/items")):
    with db.connect() as con:
        con.execute("DELETE FROM items WHERE id=?", (item_id,))
    return back_to(back, "/items")


# ---------- one recording ----------

def get_rec(con, rec_id: int):
    r = con.execute("SELECT * FROM recordings WHERE id=?", (rec_id,)).fetchone()
    if not r:
        raise HTTPException(404)
    return r


@app.get("/r/{rec_id}", response_class=HTMLResponse)
def recording(request: Request, rec_id: int):
    with db.connect() as con:
        r = get_rec(con, rec_id)
        items = con.execute("SELECT * FROM items WHERE recording_id=? ORDER BY kind, id", (rec_id,)).fetchall()
    segs = db.segments(r)
    speakers = sorted({s.get("speaker", "") for s in segs if s.get("speaker")})
    return render(request, "recording.html", {"r": r, "segments": segs, "grouped": group(items),
                                              "speakers": speakers, "engines": json.loads(r["engines"] or "{}")})


@app.get("/r/{rec_id}/audio")
def audio(request: Request, rec_id: int):
    with db.connect() as con:
        r = get_rec(con, rec_id)
    if r["audio_deleted"]:
        raise HTTPException(410, "Audio was deleted.")
    data = crypto.decrypt_audio((config.AUDIO_DIR / r["audio_file"]).read_bytes())
    headers = {"Cache-Control": "private, no-store", "Accept-Ranges": "bytes"}
    m = re.match(r"bytes=(\d*)-(\d*)", request.headers.get("range", ""))
    if m and (m.group(1) or m.group(2)):  # lets the player jump to a time
        size = len(data)
        start = int(m.group(1)) if m.group(1) else size - int(m.group(2))
        end = int(m.group(2)) if m.group(1) and m.group(2) else size - 1
        end = min(end, size - 1)
        if start >= size or start > end:
            return Response(status_code=416, headers={"Content-Range": f"bytes */{size}"})
        headers["Content-Range"] = f"bytes {start}-{end}/{size}"
        return Response(data[start:end + 1], status_code=206, media_type=r["mime"], headers=headers)
    return Response(data, media_type=r["mime"], headers=headers)


@app.post("/r/{rec_id}/retry")
def retry(rec_id: int, mode: str = Form("all")):
    with db.connect() as con:
        get_rec(con, rec_id)
        con.execute("UPDATE recordings SET status='queued', error='' WHERE id=?", (rec_id,))
    worker.enqueue(rec_id, "summary" if mode == "summary" else "all")
    return RedirectResponse(f"/r/{rec_id}", status_code=303)


@app.post("/r/{rec_id}/rename")
def rename(rec_id: int, title: str = Form(...)):
    with db.connect() as con:
        con.execute("UPDATE recordings SET title=? WHERE id=?", (title.strip()[:200], rec_id))
        db.reindex(con, rec_id)
    return RedirectResponse(f"/r/{rec_id}", status_code=303)


@app.post("/r/{rec_id}/speaker")
def rename_speaker(rec_id: int, old: str = Form(...), new: str = Form(...)):
    """Fix a speaker label everywhere in one transcript, e.g. 'Speaker 2' -> 'Ravi'."""
    new = new.strip()[:60]
    with db.connect() as con:
        r = get_rec(con, rec_id)
        segs = db.segments(r)
        for s in segs:
            if s.get("speaker") == old:
                s["speaker"] = new
        t = ai.Transcript(language=r["language"] or "", segments=[ai.Segment(**s) for s in segs])
        con.execute("UPDATE recordings SET transcript_json=?, transcript_text=? WHERE id=?",
                    (ai.dumps(t), ai.transcript_to_text(t), rec_id))
        db.reindex(con, rec_id)
        redo = r["status"] == "done" and settings.get("summary_engine") != "off"
        if redo:  # so the summary and to-dos use the right name; transcription is not repeated
            con.execute("UPDATE recordings SET status='queued', error='' WHERE id=?", (rec_id,))
    if redo:
        worker.enqueue(rec_id, "summary")
    return RedirectResponse(f"/r/{rec_id}#transcript", status_code=303)


@app.post("/r/{rec_id}/items")
def add_item(rec_id: int, kind: str = Form("todo"), text: str = Form(...)):
    with db.connect() as con:
        get_rec(con, rec_id)
        con.execute("INSERT INTO items(recording_id,kind,text,who,manual) VALUES (?,?,?,?,1)",
                    (rec_id, kind if kind in KINDS else "todo", text.strip()[:300], ""))
    return RedirectResponse(f"/r/{rec_id}#items", status_code=303)


@app.post("/r/{rec_id}/delete-audio")
def delete_audio(rec_id: int):
    """Keep the text, remove the sound."""
    with db.connect() as con:
        r = get_rec(con, rec_id)
        (config.AUDIO_DIR / r["audio_file"]).unlink(missing_ok=True)
        con.execute("UPDATE recordings SET audio_deleted=1 WHERE id=?", (rec_id,))
    return RedirectResponse(f"/r/{rec_id}", status_code=303)


@app.post("/r/{rec_id}/delete")
def delete(rec_id: int):
    with db.connect() as con:
        r = con.execute("SELECT audio_file FROM recordings WHERE id=?", (rec_id,)).fetchone()
        if r:
            (config.AUDIO_DIR / r["audio_file"]).unlink(missing_ok=True)
            con.execute("DELETE FROM recordings WHERE id=?", (rec_id,))
            con.execute("DELETE FROM search WHERE rowid=?", (rec_id,))
    return RedirectResponse("/", status_code=303)


def rec_markdown(r, items) -> str:
    lines = [f"## {r['title'] or 'Untitled'}", "",
             f"- When: {r['recorded_at'].replace('T', ' ')[:16]}",
             f"- Consent: {r['consent_people']} ({r['consent_at'].replace('T', ' ')[:16]})"]
    if r["people"]:
        lines.append(f"- People: {r['people']}")
    if r["summary"]:
        lines += ["", r["summary"]]
    for kind, rows in group(items).items():
        lines += ["", f"### {KINDS[kind]}"]
        lines += [f"- [{'x' if i['done'] else ' '}] {i['text']}" + (f" ({i['who']})" if i["who"] else "")
                  for i in rows]
    if r["transcript_text"]:
        lines += ["", "### Transcript", "", r["transcript_text"]]
    return "\n".join(lines) + "\n"


def md_response(text: str, name: str) -> Response:
    return Response(text, media_type="text/markdown; charset=utf-8",
                    headers={"Content-Disposition": f'attachment; filename="{name}"'})


@app.get("/r/{rec_id}/export.md")
def export_rec(rec_id: int):
    need("feature_export")
    with db.connect() as con:
        r = get_rec(con, rec_id)
        items = con.execute("SELECT * FROM items WHERE recording_id=? ORDER BY kind, id", (rec_id,)).fetchall()
    return md_response(rec_markdown(r, items), f"phonon-{r['recorded_at'][:10]}-{rec_id}.md")


# ---------- day ----------

def day_data(con, day: str):
    recs = con.execute("SELECT * FROM recordings WHERE substr(recorded_at,1,10)=? ORDER BY recorded_at",
                       (day,)).fetchall()
    items = con.execute("""SELECT i.*, r.title FROM items i JOIN recordings r ON r.id=i.recording_id
                           WHERE substr(r.recorded_at,1,10)=? ORDER BY i.kind, i.id""", (day,)).fetchall()
    summary = con.execute("SELECT summary FROM days WHERE day=?", (day,)).fetchone()
    return recs, items, summary["summary"] if summary else ""


def valid_day(day: str) -> str:
    try:
        return datetime.strptime(day, "%Y-%m-%d").date().isoformat()
    except ValueError:
        raise HTTPException(404)


@app.get("/day")
def day_today():
    need("feature_day")
    return RedirectResponse(f"/day/{today()}", status_code=303)


@app.get("/day/{day}", response_class=HTMLResponse)
def day_page(request: Request, day: str):
    need("feature_day")
    day = valid_day(day)
    d = datetime.strptime(day, "%Y-%m-%d").date()
    with db.connect() as con:
        recs, items, summary = day_data(con, day)
    return render(request, "day.html", {"day": day, "d": d, "recs": recs, "grouped": group(items),
                                        "day_summary": summary, "prev": (d - timedelta(days=1)).isoformat(),
                                        "next": (d + timedelta(days=1)).isoformat()})


@app.post("/day/{day}/summary")
def make_day_summary(day: str):
    need("feature_day")
    day = valid_day(day)
    s = settings.all_settings()
    with db.connect() as con:
        recs, items, _ = day_data(con, day)
        notes = "\n\n".join(f"{r['recorded_at'][11:16]} {r['title']}: {r['summary']}" for r in recs)
        notes += "\n\nOpen items:\n" + "\n".join(f"- {KINDS[i['kind']]}: {i['text']}" for i in items if not i["done"])
        try:
            ds = ai.summarize_day(day, notes, s["summary_engine"], s["owner_name"], s)
            text = ds.summary + ("\n\n" + "\n".join(f"• {h}" for h in ds.highlights) if ds.highlights else "")
        except Exception as e:
            text = f"Could not make the day summary: {e}"
        con.execute("INSERT INTO days(day, summary, made_at) VALUES (?,?,?) ON CONFLICT(day) DO UPDATE "
                    "SET summary=excluded.summary, made_at=excluded.made_at",
                    (day, text, datetime.now(timezone.utc).isoformat(timespec="seconds")))
    return RedirectResponse(f"/day/{day}", status_code=303)


@app.get("/day/{day}/export.md")
def export_day(day: str):
    need("feature_export")
    day = valid_day(day)
    with db.connect() as con:
        recs, _, summary = day_data(con, day)
        parts = [f"# {day}", ""] + ([summary, ""] if summary else [])
        for r in recs:
            items = con.execute("SELECT * FROM items WHERE recording_id=? ORDER BY kind, id", (r["id"],)).fetchall()
            parts.append(rec_markdown(r, items))
    return md_response("\n".join(parts), f"phonon-{day}.md")


# ---------- people ----------

@app.get("/people", response_class=HTMLResponse)
def people_page(request: Request):
    need("feature_people")
    owner = settings.get("owner_name").lower()
    people: dict = {}
    with db.connect() as con:
        for r in con.execute("SELECT people, consent_people, recorded_at FROM recordings ORDER BY recorded_at"):
            for n in set(x.lower() for x in split_names(r["people"], r["consent_people"])):
                if n in (owner, "me", "speaker 1", "speaker 2"):
                    continue
                p = people.setdefault(n, {"name": n.title(), "count": 0, "last": ""})
                p["count"] += 1
                p["last"] = r["recorded_at"][:10]
    rows = sorted(people.values(), key=lambda p: (-p["count"], p["name"]))
    return render(request, "people.html", {"people": rows})


# ---------- search ----------

@app.get("/search", response_class=HTMLResponse)
def search(request: Request, q: str = "", person: str = "", date_from: str = "", date_to: str = ""):
    sql = "SELECT r.* FROM recordings r WHERE 1=1"
    args: list = []
    q = q.strip()
    if q:
        if len(q) >= 3:  # trigram index needs 3+ characters
            # Tamil: "கோவில்" should also find "கோவிலுக்கு", so also try the word without its final pulli.
            terms = {q, q.rstrip("்")}
            sql += " AND r.id IN (SELECT rowid FROM search WHERE search MATCH ?)"
            args.append(" OR ".join('"' + t.replace('"', '""') + '"' for t in terms if len(t) >= 3))
        else:
            sql += " AND (r.transcript_text LIKE ? OR r.summary LIKE ? OR r.title LIKE ?)"
            args += [f"%{q}%"] * 3
    if person.strip():
        sql += " AND (r.people LIKE ? OR r.consent_people LIKE ? OR r.transcript_text LIKE ?)"
        args += [f"%{person.strip()}%"] * 3
    if date_from:
        sql += " AND substr(r.recorded_at,1,10) >= ?"
        args.append(date_from)
    if date_to:
        sql += " AND substr(r.recorded_at,1,10) <= ?"
        args.append(date_to)
    sql += " ORDER BY r.recorded_at DESC LIMIT 100"
    searched = bool(q or person or date_from or date_to)
    with db.connect() as con:
        rows = con.execute(sql, args).fetchall() if searched else []
    hits = [(r, snippet(r["transcript_text"] + "\n" + r["summary"], q)) for r in rows]
    return render(request, "search.html", {"hits": hits, "q": q, "person": person, "date_from": date_from,
                                           "date_to": date_to, "searched": searched})


def snippet(text: str, q: str, width: int = 90) -> str:
    if not q:
        return text[:width * 2]
    i = text.lower().find(q.lower().rstrip("்"))
    if i < 0:
        return text[:width * 2]
    return ("…" if i > width else "") + text[max(0, i - width): i + len(q) + width] + "…"


# ---------- settings ----------

@app.get("/settings", response_class=HTMLResponse)
def settings_page(request: Request, saved: str = ""):
    status = {
        "gemini": "key set" if config.GEMINI_API_KEY else "no key in .env",
        "claude": "key set" if config.ANTHROPIC_API_KEY else "no key in .env",
    }
    return render(request, "settings.html", {"engines": settings.ENGINES, "features": settings.FEATURES,
                                             "status": status, "saved": saved})


@app.post("/settings")
async def save_settings(request: Request):
    form = await request.form()
    values = {k: form.get(k, "") for k in settings.DEFAULTS if not k.startswith("feature_")}
    values.update({k: "1" if form.get(k) else "0" for k, _, _ in settings.FEATURES})
    values["audio_keep_days"] = str(max(0, int(values["audio_keep_days"] or 0)))
    for key, options in settings.ENGINES.items():
        if values[key] not in dict(options):
            values[key] = settings.DEFAULTS[key]
    settings.save(values)
    return RedirectResponse("/settings?saved=1", status_code=303)


# ---------- upload ----------

@app.post("/recordings")
async def upload(request: Request, audio: UploadFile, consent_people: str = Form(...),
                 consent_ok: str = Form(""), consent_note: str = Form(""), consent_at: str = Form(""),
                 recorded_at: str = Form(""), title: str = Form(""), source: str = Form("import")):
    if consent_ok != "yes" or not consent_people.strip():
        raise HTTPException(400, "Consent is required: list who agreed and tick the box.")
    data = bytearray()
    limit = config.MAX_UPLOAD_MB * 1024 * 1024
    while chunk := await audio.read(1024 * 1024):
        data += chunk
        if len(data) > limit:
            raise HTTPException(413, f"File too big (limit {config.MAX_UPLOAD_MB} MB).")
    if len(data) < 1024:  # a header with no sound, e.g. iPhone gave the page no mic during a call
        raise HTTPException(400, "No sound was recorded. The microphone may be in use by a call, "
                                 "or the screen locked while recording.")
    now = datetime.now(timezone.utc).isoformat(timespec="seconds")
    local_now = datetime.now(TZ).isoformat(timespec="seconds")[:19]
    name = f"{uuid.uuid4().hex}.bin"
    (config.AUDIO_DIR / name).write_bytes(crypto.encrypt_audio(bytes(data)))
    mime = (audio.content_type or "application/octet-stream").split(";")[0]
    with db.connect() as con:
        cur = con.execute(
            """INSERT INTO recordings(created_at, recorded_at, title, source, audio_file, mime,
                 consent_people, consent_note, consent_at, status)
               VALUES (?,?,?,?,?,?,?,?,?, 'queued')""",
            (now, (recorded_at or local_now)[:19], title.strip()[:200], "mic" if source == "mic" else "import",
             name, mime, consent_people.strip()[:500], consent_note.strip()[:1000], consent_at or local_now))
        rec_id = cur.lastrowid
        db.reindex(con, rec_id)
    worker.enqueue(rec_id)
    if "application/json" in request.headers.get("accept", ""):
        return {"id": rec_id, "url": f"/r/{rec_id}"}
    return RedirectResponse(f"/r/{rec_id}", status_code=303)


@app.get("/r/{rec_id}/status")
def rec_status(rec_id: int):
    """Small JSON the page polls while a talk is being processed."""
    with db.connect() as con:
        r = get_rec(con, rec_id)
    return {"status": r["status"], "error": r["error"]}


# ---------- PWA bits ----------

@app.get("/manifest.webmanifest")
def manifest():
    return Response((HERE / "static" / "manifest.webmanifest").read_bytes(),
                    media_type="application/manifest+json")


@app.get("/sw.js")
def service_worker():
    return Response((HERE / "static" / "sw.js").read_bytes(), media_type="text/javascript")


@app.get("/favicon.ico")
def favicon():
    return Response((HERE / "static" / "icons" / "favicon-32.png").read_bytes(), media_type="image/png")


@app.get("/healthz")
def healthz():
    return {"ok": True}
