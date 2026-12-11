"""Encrypted SQLite (SQLCipher) database: recordings, extracted items, full-text search."""
import json
from contextlib import contextmanager

import sqlcipher3

from . import config, crypto

SCHEMA = """
CREATE TABLE IF NOT EXISTS recordings (
  id INTEGER PRIMARY KEY,
  created_at TEXT NOT NULL,           -- UTC ISO time the recording was saved
  recorded_at TEXT NOT NULL,          -- local date-time the talk happened
  title TEXT DEFAULT '',
  source TEXT NOT NULL,               -- 'mic' or 'import'
  audio_file TEXT NOT NULL,
  mime TEXT NOT NULL,
  duration_sec REAL,
  consent_people TEXT NOT NULL,       -- who agreed
  consent_note TEXT DEFAULT '',
  consent_at TEXT NOT NULL,           -- when consent was confirmed
  status TEXT NOT NULL,               -- queued, transcribing, summarizing, done, error
  error TEXT DEFAULT '',
  language TEXT DEFAULT '',
  transcript_json TEXT DEFAULT '[]',
  transcript_text TEXT DEFAULT '',
  summary TEXT DEFAULT '',
  people TEXT DEFAULT '',             -- comma separated names in the talk
  engines TEXT DEFAULT '',            -- which engines made the transcript and summary
  audio_deleted INTEGER DEFAULT 0     -- 1 when the audio was removed to save space / for privacy
);
CREATE TABLE IF NOT EXISTS items (
  id INTEGER PRIMARY KEY,
  recording_id INTEGER NOT NULL REFERENCES recordings(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,                 -- todo, shopping, promise, decision
  text TEXT NOT NULL,
  who TEXT DEFAULT '',
  done INTEGER DEFAULT 0,
  manual INTEGER DEFAULT 0            -- 1 when you added it yourself
);
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS days (day TEXT PRIMARY KEY, summary TEXT NOT NULL, made_at TEXT NOT NULL);
-- trigram tokenizer: substring search that works for Tamil and English alike
CREATE VIRTUAL TABLE IF NOT EXISTS search USING fts5(
  title, people, transcript, summary, tokenize='trigram'
);
"""


@contextmanager
def connect():
    con = sqlcipher3.connect(str(config.DB_PATH), check_same_thread=False)
    con.execute(f"PRAGMA key = \"x'{crypto.db_key_hex()}'\"")
    con.execute("PRAGMA foreign_keys = ON")
    con.row_factory = sqlcipher3.Row
    try:
        yield con
        con.commit()
    finally:
        con.close()


def init():
    config.AUDIO_DIR.mkdir(parents=True, exist_ok=True)
    with connect() as con:
        con.executescript(SCHEMA)
        cols = {r[1] for r in con.execute("PRAGMA table_info(recordings)")}
        for col, ddl in [("engines", "TEXT DEFAULT ''"), ("audio_deleted", "INTEGER DEFAULT 0")]:
            if col not in cols:  # upgrade a database made by an older version
                con.execute(f"ALTER TABLE recordings ADD COLUMN {col} {ddl}")
        if "manual" not in {r[1] for r in con.execute("PRAGMA table_info(items)")}:
            con.execute("ALTER TABLE items ADD COLUMN manual INTEGER DEFAULT 0")


def reindex(con, rec_id: int):
    r = con.execute("SELECT * FROM recordings WHERE id=?", (rec_id,)).fetchone()
    con.execute("DELETE FROM search WHERE rowid=?", (rec_id,))
    if r:
        con.execute("INSERT INTO search(rowid,title,people,transcript,summary) VALUES (?,?,?,?,?)",
                    (rec_id, r["title"], f'{r["people"]} {r["consent_people"]}',
                     r["transcript_text"], r["summary"]))


def segments(r) -> list:
    try:
        return json.loads(r["transcript_json"] or "[]")
    except ValueError:
        return []
