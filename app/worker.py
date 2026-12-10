"""Background worker: processes recordings one at a time."""
import queue
import threading
import traceback

from . import ai, config, crypto, db

# Jobs are (kind, rec_id): "full" = transcribe + summarize, "summary" = summarize only.
_q: "queue.Queue[tuple[str, int]]" = queue.Queue()


def enqueue(rec_id: int, kind: str = "full"):
    _q.put((kind, rec_id))


def _set(con, rec_id, **kw):
    cols = ", ".join(f"{k}=?" for k in kw)
    con.execute(f"UPDATE recordings SET {cols} WHERE id=?", (*kw.values(), rec_id))
    con.commit()


def process(rec_id: int):
    with db.connect() as con:
        r = con.execute("SELECT * FROM recordings WHERE id=?", (rec_id,)).fetchone()
        if not r:
            return
        try:
            _set(con, rec_id, status="transcribing", error="")
            audio = crypto.decrypt_audio((config.AUDIO_DIR / r["audio_file"]).read_bytes())
            ogg, seconds = ai.to_ogg(audio)
            t = ai.transcribe(ogg, r["consent_people"])
            text = ai.transcript_to_text(t)
            _set(con, rec_id, status="summarizing", duration_sec=seconds, language=t.language,
                 transcript_json=ai.dumps(t), transcript_text=text)

            _summarize(con, rec_id, text, r["recorded_at"], r["title"])
        except Exception as e:  # keep the recording; show the error and allow retry
            traceback.print_exc()
            _set(con, rec_id, status="error", error=f"{type(e).__name__}: {e}"[:500])


def resummarize(rec_id: int):
    """Re-run only the Claude step, e.g. after speakers were renamed."""
    with db.connect() as con:
        r = con.execute("SELECT * FROM recordings WHERE id=?", (rec_id,)).fetchone()
        if not r:
            return
        try:
            _set(con, rec_id, status="summarizing", error="")
            _summarize(con, rec_id, r["transcript_text"], r["recorded_at"], r["title"])
        except Exception as e:
            traceback.print_exc()
            _set(con, rec_id, status="error", error=f"{type(e).__name__}: {e}"[:500])


def _summarize(con, rec_id: int, text: str, recorded_at: str, title: str):
    ex = ai.summarize(text, recorded_at) if text.strip() else ai.Extract(
        title="(no speech)", summary="No speech found.", people=[], todos=[], shopping=[],
        promises=[], decisions=[])
    con.execute("DELETE FROM items WHERE recording_id=?", (rec_id,))
    for kind, items in [("todo", ex.todos), ("shopping", ex.shopping),
                        ("promise", ex.promises), ("decision", ex.decisions)]:
        for it in items:
            con.execute("INSERT INTO items(recording_id,kind,text,who) VALUES (?,?,?,?)",
                        (rec_id, kind, it.text, it.who))
    _set(con, rec_id, status="done", title=title or ex.title, summary=ex.summary,
         people=", ".join(ex.people))
    db.reindex(con, rec_id)


def _loop():
    while True:
        kind, rec_id = _q.get()
        try:
            resummarize(rec_id) if kind == "summary" else process(rec_id)
        finally:
            _q.task_done()


def start():
    threading.Thread(target=_loop, daemon=True, name="phonon-worker").start()
    # Pick up anything left unfinished by a restart.
    with db.connect() as con:
        for (rid,) in con.execute(
                "SELECT id FROM recordings WHERE status IN ('queued','transcribing','summarizing')"):
            enqueue(rid)
