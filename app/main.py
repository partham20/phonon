"""Phonon web app: record or import a talk, keep consent, read transcript, summary and to-dos, search."""
import hmac
import json
import time
import uuid
from datetime import datetime, timezone
from pathlib import Path

from fastapi import FastAPI, Form, HTTPException, Request, UploadFile
from fastapi.responses import HTMLResponse, RedirectResponse, Response
from fastapi.staticfiles import StaticFiles
from fastapi.templating import Jinja2Templates
from itsdangerous import BadSignature, TimestampSigner

from . import config, crypto, db, worker

HERE = Path(__file__).parent
app = FastAPI(title="Phonon", docs_url=None, redoc_url=None, openapi_url=None)
app.mount("/static", StaticFiles(directory=HERE / "static"), name="static")
tpl = Jinja2Templates(directory=HERE / "templates")
KINDS = {"todo": "To-dos", "shopping": "Shopping", "promise": "Promises", "decision": "Decisions"}
tpl.env.globals["KINDS"] = KINDS
COOKIE = "phonon_session"
SESSION_DAYS = 30
OPEN_PATHS = ("/login", "/static/", "/healthz", "/manifest.webmanifest", "/sw.js")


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


# ---------- pages ----------

@app.get("/", response_class=HTMLResponse)
def home(request: Request):
    with db.connect() as con:
        recs = con.execute("SELECT * FROM recordings ORDER BY recorded_at DESC LIMIT 30").fetchall()
        items = open_items(con)
    return tpl.TemplateResponse(request, "home.html", {"recs": recs, "items": items})


def open_items(con):
    rows = con.execute("""SELECT i.*, r.title, r.recorded_at FROM items i JOIN recordings r ON r.id=i.recording_id
                          WHERE i.done=0 AND i.kind IN ('todo','shopping','promise')
                          ORDER BY r.recorded_at DESC""").fetchall()
    out = {}
    for row in rows:
        out.setdefault(row["kind"], []).append(row)
    return out


@app.get("/items", response_class=HTMLResponse)
def items_page(request: Request, show: str = "open"):
    with db.connect() as con:
        where = "" if show == "all" else "WHERE i.done=0"
        rows = con.execute(f"""SELECT i.*, r.title, r.recorded_at FROM items i
                               JOIN recordings r ON r.id=i.recording_id {where}
                               ORDER BY i.done, r.recorded_at DESC""").fetchall()
    grouped = {}
    for row in rows:
        grouped.setdefault(row["kind"], []).append(row)
    return tpl.TemplateResponse(request, "items.html", {"grouped": grouped, "show": show})


@app.post("/items/{item_id}/toggle")
def toggle_item(item_id: int, back: str = Form("/items")):
    with db.connect() as con:
        con.execute("UPDATE items SET done = 1 - done WHERE id=?", (item_id,))
    return RedirectResponse(back if back.startswith("/") and not back.startswith("//") else "/items",
                            status_code=303)


@app.get("/r/{rec_id}", response_class=HTMLResponse)
def recording(request: Request, rec_id: int):
    with db.connect() as con:
        r = con.execute("SELECT * FROM recordings WHERE id=?", (rec_id,)).fetchone()
        if not r:
            raise HTTPException(404)
        items = con.execute("SELECT * FROM items WHERE recording_id=? ORDER BY kind, id", (rec_id,)).fetchall()
    grouped = {}
    for it in items:
        grouped.setdefault(it["kind"], []).append(it)
    segs = db.segments(r)
    speakers = list(dict.fromkeys(s.get("speaker", "") for s in segs))
    return tpl.TemplateResponse(request, "recording.html",
                                {"r": r, "segments": segs, "grouped": grouped, "speakers": speakers})


@app.get("/r/{rec_id}/audio")
def audio(rec_id: int):
    with db.connect() as con:
        r = con.execute("SELECT audio_file, mime FROM recordings WHERE id=?", (rec_id,)).fetchone()
    if not r:
        raise HTTPException(404)
    data = crypto.decrypt_audio((config.AUDIO_DIR / r["audio_file"]).read_bytes())
    return Response(data, media_type=r["mime"], headers={"Cache-Control": "private, no-store"})


@app.post("/r/{rec_id}/retry")
def retry(rec_id: int):
    with db.connect() as con:
        con.execute("UPDATE recordings SET status='queued', error='' WHERE id=?", (rec_id,))
    worker.enqueue(rec_id)
    return RedirectResponse(f"/r/{rec_id}", status_code=303)


@app.post("/r/{rec_id}/speakers")
async def rename_speakers(request: Request, rec_id: int):
    """Rename speaker labels (e.g. "Speaker 1" -> "Amma") everywhere in the transcript,
    then re-run the summary so to-dos and promises use the right names."""
    form = await request.form()
    renames = {}
    for key, value in form.items():
        if key.startswith("speaker:"):
            old, new = key[len("speaker:"):], str(value).strip()[:100]
            if new and new != old:
                renames[old] = new
    with db.connect() as con:
        r = con.execute("SELECT * FROM recordings WHERE id=?", (rec_id,)).fetchone()
        if not r:
            raise HTTPException(404)
        if renames and r["status"] in ("done", "error"):
            segs = db.segments(r)
            for s in segs:
                s["speaker"] = renames.get(s["speaker"], s["speaker"])
            text = "\n".join(f"[{s['start']}] {s['speaker']}: {s['text']}" for s in segs)
            con.execute("UPDATE recordings SET transcript_json=?, transcript_text=?, status='queued' WHERE id=?",
                        (json.dumps(segs, ensure_ascii=False), text, rec_id))
            db.reindex(con, rec_id)
            worker.enqueue(rec_id, "summary")
    return RedirectResponse(f"/r/{rec_id}", status_code=303)


@app.post("/r/{rec_id}/rename")
def rename(rec_id: int, title: str = Form(...)):
    with db.connect() as con:
        con.execute("UPDATE recordings SET title=? WHERE id=?", (title.strip()[:200], rec_id))
        db.reindex(con, rec_id)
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


@app.get("/search", response_class=HTMLResponse)
def search(request: Request, q: str = "", person: str = "", date_from: str = "", date_to: str = ""):
    sql = "SELECT r.* FROM recordings r WHERE 1=1"
    args: list = []
    q = q.strip()
    if q:
        if len(q) >= 3:  # trigram index needs 3+ characters
            # Tamil: "கோவில்" should also find "கோவிலுக்கு", so also try the word without its final pulli.
            terms = {q, q.rstrip("\u0bcd")}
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
    return tpl.TemplateResponse(request, "search.html", {"hits": hits, "q": q, "person": person,
                                                         "date_from": date_from, "date_to": date_to,
                                                         "searched": searched})


def snippet(text: str, q: str, width: int = 90) -> str:
    if not q:
        return text[:width * 2]
    i = text.lower().find(q.lower().rstrip("\u0bcd"))
    if i < 0:
        return text[:width * 2]
    return ("…" if i > width else "") + text[max(0, i - width): i + len(q) + width] + "…"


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
    if not data:
        raise HTTPException(400, "Empty audio.")
    now = datetime.now(timezone.utc).isoformat(timespec="seconds")
    name = f"{uuid.uuid4().hex}.bin"
    (config.AUDIO_DIR / name).write_bytes(crypto.encrypt_audio(bytes(data)))
    mime = (audio.content_type or "application/octet-stream").split(";")[0]
    with db.connect() as con:
        cur = con.execute(
            """INSERT INTO recordings(created_at, recorded_at, title, source, audio_file, mime,
                 consent_people, consent_note, consent_at, status)
               VALUES (?,?,?,?,?,?,?,?,?, 'queued')""",
            (now, (recorded_at or now)[:19], title.strip()[:200], "mic" if source == "mic" else "import",
             name, mime, consent_people.strip()[:500], consent_note.strip()[:1000], consent_at or now))
        rec_id = cur.lastrowid
        db.reindex(con, rec_id)
    worker.enqueue(rec_id)
    if "application/json" in request.headers.get("accept", ""):
        return {"id": rec_id, "url": f"/r/{rec_id}"}
    return RedirectResponse(f"/r/{rec_id}", status_code=303)


# ---------- PWA bits ----------

@app.get("/manifest.webmanifest")
def manifest():
    return Response((HERE / "static" / "manifest.webmanifest").read_bytes(),
                    media_type="application/manifest+json")


@app.get("/sw.js")
def service_worker():
    return Response((HERE / "static" / "sw.js").read_bytes(), media_type="text/javascript")


@app.get("/healthz")
def healthz():
    return {"ok": True}
