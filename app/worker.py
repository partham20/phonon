"""Background worker: processes recordings one at a time, and clears old audio if asked to."""
import json
import queue
import threading
import time
import traceback
from datetime import datetime, timedelta, timezone

from . import ai, config, crypto, db, settings

_q: "queue.Queue[tuple[int, str]]" = queue.Queue()


def enqueue(rec_id: int, mode: str = "all"):
    """mode 'all' = transcribe + summarize; 'summary' = only redo the summary."""
    _q.put((rec_id, mode))


def _set(con, rec_id, **kw):
    cols = ", ".join(f"{k}=?" for k in kw)
    con.execute(f"UPDATE recordings SET {cols} WHERE id=?", (*kw.values(), rec_id))
    con.commit()


def save_extract(con, rec_id: int, ex: ai.Extract):
    con.execute("DELETE FROM items WHERE recording_id=? AND manual=0", (rec_id,))  # keep hand-added
    for kind, items in [("todo", ex.todos), ("shopping", ex.shopping),
                        ("promise", ex.promises), ("decision", ex.decisions)]:
        for it in items:
            con.execute("INSERT INTO items(recording_id,kind,text,who) VALUES (?,?,?,?)",
                        (rec_id, kind, it.text, it.who))


def process(rec_id: int, mode: str = "all"):
    s = settings.all_settings()
    owner = s["owner_name"]
    with db.connect() as con:
        r = con.execute("SELECT * FROM recordings WHERE id=?", (rec_id,)).fetchone()
        if not r:
            return
        try:
            text = r["transcript_text"]
            engines = json.loads(r["engines"] or "{}")
            if mode == "all" or not text:
                if r["audio_deleted"]:
                    raise ai.EngineError("The audio was deleted, so it cannot be transcribed again.")
                _set(con, rec_id, status="transcribing", error="")
                audio = crypto.decrypt_audio((config.AUDIO_DIR / r["audio_file"]).read_bytes())
                ogg, seconds = ai.to_ogg(audio)
                t = ai.transcribe(ogg, r["consent_people"], "gemini", owner, s)
                text = ai.transcript_to_text(t)
                engines["transcript"] = "gemini"
                _set(con, rec_id, duration_sec=seconds, language=t.language,
                     transcript_json=ai.dumps(t), transcript_text=text)

            _set(con, rec_id, status="summarizing", error="")
            if text.strip():
                ex = ai.summarize(text, r["recorded_at"], s["summary_engine"], owner, s)
            else:
                ex = ai.Extract(**{**ai.EMPTY.model_dump(), "title": "(no speech)", "summary": "No speech found."})
            if not ex.title:  # summary off: name it from the first words
                ex.title = " ".join(text.split("] ", 1)[-1].split()[:6])[:60] if text else "Untitled"
            save_extract(con, rec_id, ex)
            engines["summary"] = s["summary_engine"]
            _set(con, rec_id, status="done", title=r["title"] or ex.title, summary=ex.summary,
                 people=", ".join(ex.people), engines=json.dumps(engines))
            db.reindex(con, rec_id)
        except Exception as e:  # keep the recording; show the error and allow retry
            traceback.print_exc()
            msg = str(e) if isinstance(e, ai.EngineError) else f"{type(e).__name__}: {e}"
            _set(con, rec_id, status="error", error=msg[:500])


def clear_old_audio():
    days = int(settings.get("audio_keep_days") or 0)
    if days <= 0:
        return
    cutoff = (datetime.now(timezone.utc) - timedelta(days=days)).isoformat()
    with db.connect() as con:
        rows = con.execute("SELECT id, audio_file FROM recordings WHERE audio_deleted=0 AND status='done' "
                           "AND created_at < ?", (cutoff,)).fetchall()
        for r in rows:
            (config.AUDIO_DIR / r["audio_file"]).unlink(missing_ok=True)
            con.execute("UPDATE recordings SET audio_deleted=1 WHERE id=?", (r["id"],))


def _loop():
    while True:
        rec_id, mode = _q.get()
        try:
            process(rec_id, mode)
        finally:
            _q.task_done()


def _janitor():
    while True:
        try:
            clear_old_audio()
        except Exception:
            traceback.print_exc()
        time.sleep(6 * 3600)


def start():
    threading.Thread(target=_loop, daemon=True, name="phonon-worker").start()
    threading.Thread(target=_janitor, daemon=True, name="phonon-janitor").start()
    # Pick up anything left unfinished by a restart.
    with db.connect() as con:
        for (rid,) in con.execute(
                "SELECT id FROM recordings WHERE status IN ('queued','transcribing','summarizing')"):
            enqueue(rid)
