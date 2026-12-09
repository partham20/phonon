import Database from "better-sqlite3-multiple-ciphers";
import fs from "node:fs";
import path from "node:path";
import { config } from "./config";
import { deriveKey } from "./crypto";

export type DB = Database.Database;

const SCHEMA = `
CREATE TABLE IF NOT EXISTS people (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL UNIQUE COLLATE NOCASE,
  relation TEXT
);

CREATE TABLE IF NOT EXISTS recordings (
  id INTEGER PRIMARY KEY,
  title TEXT,
  kind TEXT NOT NULL CHECK (kind IN ('in_person','phone_call','voice_note')),
  source TEXT NOT NULL CHECK (source IN ('recorded','imported')),
  started_at INTEGER NOT NULL,           -- ms epoch
  local_date TEXT NOT NULL,              -- YYYY-MM-DD in PHONON_TZ
  duration_s REAL,
  mime TEXT NOT NULL,
  audio_file TEXT NOT NULL,              -- encrypted blob, relative to data dir
  status TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','transcribing','analyzing','done','error')),
  error TEXT,
  stt_job TEXT,
  summary TEXT,
  mood TEXT,
  topics TEXT,                           -- JSON array
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS recordings_date ON recordings(local_date);

-- Who agreed, how, and when. Every recording except a solo voice note needs at least one row.
CREATE TABLE IF NOT EXISTS consents (
  id INTEGER PRIMARY KEY,
  recording_id INTEGER NOT NULL REFERENCES recordings(id) ON DELETE CASCADE,
  person_id INTEGER NOT NULL REFERENCES people(id),
  method TEXT NOT NULL CHECK (method IN ('verbal_on_tape','verbal','written','message','standing')),
  given_at INTEGER NOT NULL,
  note TEXT
);

CREATE TABLE IF NOT EXISTS segments (
  id INTEGER PRIMARY KEY,
  recording_id INTEGER NOT NULL REFERENCES recordings(id) ON DELETE CASCADE,
  speaker TEXT NOT NULL,                 -- raw diarization label, e.g. "0"
  start_s REAL NOT NULL,
  end_s REAL NOT NULL,
  text TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS segments_rec ON segments(recording_id);

-- Map diarization label -> person per recording
CREATE TABLE IF NOT EXISTS speakers (
  recording_id INTEGER NOT NULL REFERENCES recordings(id) ON DELETE CASCADE,
  label TEXT NOT NULL,
  person_id INTEGER REFERENCES people(id),
  PRIMARY KEY (recording_id, label)
);

CREATE TABLE IF NOT EXISTS items (
  id INTEGER PRIMARY KEY,
  recording_id INTEGER NOT NULL REFERENCES recordings(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('todo','shopping','promise','decision')),
  text TEXT NOT NULL,
  who TEXT,
  due TEXT,
  at_s REAL,
  done INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS daily (
  local_date TEXT PRIMARY KEY,
  markdown TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  expires_at INTEGER NOT NULL
);

CREATE VIRTUAL TABLE IF NOT EXISTS segments_fts USING fts5(
  text, content='segments', content_rowid='id', tokenize='unicode61 remove_diacritics 0'
);
CREATE TRIGGER IF NOT EXISTS segments_ai AFTER INSERT ON segments BEGIN
  INSERT INTO segments_fts(rowid, text) VALUES (new.id, new.text);
END;
CREATE TRIGGER IF NOT EXISTS segments_ad AFTER DELETE ON segments BEGIN
  INSERT INTO segments_fts(segments_fts, rowid, text) VALUES ('delete', old.id, old.text);
END;
CREATE TRIGGER IF NOT EXISTS segments_au AFTER UPDATE ON segments BEGIN
  INSERT INTO segments_fts(segments_fts, rowid, text) VALUES ('delete', old.id, old.text);
  INSERT INTO segments_fts(rowid, text) VALUES (new.id, new.text);
END;
`;

export function openDb(file: string, master: Buffer): DB {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new Database(file);
  db.pragma("cipher='sqlcipher'");
  db.pragma(`key="x'${deriveKey(master, "db").toString("hex")}'"`);
  db.pragma("journal_mode = WAL");
  db.pragma("foreign_keys = ON");
  db.exec(SCHEMA);
  return db;
}

const g = globalThis as unknown as { __phononDb?: DB };

export function db(): DB {
  if (!g.__phononDb) g.__phononDb = openDb(path.join(config.dataDir, "phonon.db"), config.masterKey);
  return g.__phononDb;
}
