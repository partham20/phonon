import { db } from "./db";
import { localDate } from "./config";
import type { ConsentInput } from "./consent";
import type { Analysis, Transcript } from "./types";

export type RecordingRow = {
  id: number;
  title: string | null;
  kind: string;
  source: string;
  started_at: number;
  local_date: string;
  duration_s: number | null;
  mime: string;
  audio_file: string;
  status: string;
  error: string | null;
  stt_job: string | null;
  summary: string | null;
  mood: string | null;
  topics: string | null;
  created_at: number;
};

export function personId(name: string, relation?: string): number {
  const d = db();
  d.prepare("INSERT INTO people(name, relation) VALUES (?, ?) ON CONFLICT(name) DO NOTHING").run(name, relation ?? null);
  if (relation) d.prepare("UPDATE people SET relation = ? WHERE name = ?").run(relation, name);
  return (d.prepare("SELECT id FROM people WHERE name = ?").get(name) as { id: number }).id;
}

export function createRecording(c: ConsentInput, audioFile: string, mime: string): number {
  const d = db();
  return d.transaction(() => {
    const now = Date.now();
    const id = Number(
      d
        .prepare(
          `INSERT INTO recordings(title, kind, source, started_at, local_date, mime, audio_file, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(c.title || null, c.kind, c.source, c.startedAt, localDate(c.startedAt), mime, audioFile, now)
        .lastInsertRowid,
    );
    const ins = d.prepare("INSERT INTO consents(recording_id, person_id, method, given_at, note) VALUES (?, ?, ?, ?, ?)");
    for (const p of c.consents) ins.run(id, personId(p.name, p.relation), p.method, now, p.note ?? null);
    return id;
  })();
}

export function getRecording(id: number): RecordingRow | undefined {
  return db().prepare("SELECT * FROM recordings WHERE id = ?").get(id) as RecordingRow | undefined;
}

export function setStatus(id: number, status: string, error: string | null = null) {
  db().prepare("UPDATE recordings SET status = ?, error = ? WHERE id = ?").run(status, error, id);
}

export function saveTranscript(id: number, t: Transcript) {
  const d = db();
  d.transaction(() => {
    d.prepare("DELETE FROM segments WHERE recording_id = ?").run(id);
    const ins = d.prepare("INSERT INTO segments(recording_id, speaker, start_s, end_s, text) VALUES (?, ?, ?, ?, ?)");
    for (const s of t.segments) ins.run(id, s.speaker, s.start, s.end, s.text);
    const labels = [...new Set(t.segments.map((s) => s.speaker))];
    const sp = d.prepare("INSERT INTO speakers(recording_id, label) VALUES (?, ?) ON CONFLICT DO NOTHING");
    for (const l of labels) sp.run(id, l);
    const dur = t.durationS ?? Math.max(0, ...t.segments.map((s) => s.end));
    d.prepare("UPDATE recordings SET duration_s = ? WHERE id = ?").run(dur, id);
  })();
}

export function saveAnalysis(id: number, a: Analysis) {
  const d = db();
  d.transaction(() => {
    d.prepare(
      "UPDATE recordings SET title = COALESCE(title, ?), summary = ?, mood = ?, topics = ? WHERE id = ?",
    ).run(a.title, a.summary, a.mood, JSON.stringify(a.topics), id);
    d.prepare("DELETE FROM items WHERE recording_id = ?").run(id);
    const ins = d.prepare("INSERT INTO items(recording_id, kind, text, who, due, at_s) VALUES (?, ?, ?, ?, ?, ?)");
    for (const it of a.items) ins.run(id, it.kind, it.text, it.who, it.due, it.at_s);
  })();
}

export type SegmentRow = { id: number; speaker: string; start_s: number; end_s: number; text: string; person: string | null };

export function segmentsFor(id: number): SegmentRow[] {
  return db()
    .prepare(
      `SELECT s.id, s.speaker, s.start_s, s.end_s, s.text, p.name AS person
       FROM segments s
       LEFT JOIN speakers k ON k.recording_id = s.recording_id AND k.label = s.speaker
       LEFT JOIN people p ON p.id = k.person_id
       WHERE s.recording_id = ? ORDER BY s.start_s`,
    )
    .all(id) as SegmentRow[];
}

export function speakersFor(id: number) {
  return db()
    .prepare(
      `SELECT k.label, p.name AS person FROM speakers k LEFT JOIN people p ON p.id = k.person_id
       WHERE k.recording_id = ? ORDER BY k.label`,
    )
    .all(id) as { label: string; person: string | null }[];
}

export function setSpeaker(id: number, label: string, name: string | null) {
  const pid = name ? personId(name) : null;
  db().prepare("UPDATE speakers SET person_id = ? WHERE recording_id = ? AND label = ?").run(pid, id, label);
}

export function consentsFor(id: number) {
  return db()
    .prepare(
      `SELECT p.name, p.relation, c.method, c.given_at, c.note FROM consents c JOIN people p ON p.id = c.person_id
       WHERE c.recording_id = ? ORDER BY c.id`,
    )
    .all(id) as { name: string; relation: string | null; method: string; given_at: number; note: string | null }[];
}

export type ItemRow = {
  id: number;
  recording_id: number;
  kind: string;
  text: string;
  who: string | null;
  due: string | null;
  at_s: number | null;
  done: number;
};

export function itemsFor(id: number): ItemRow[] {
  return db().prepare("SELECT * FROM items WHERE recording_id = ? ORDER BY kind, id").all(id) as ItemRow[];
}

export function openItems(): (ItemRow & { local_date: string; title: string | null })[] {
  return db()
    .prepare(
      `SELECT i.*, r.local_date, r.title FROM items i JOIN recordings r ON r.id = i.recording_id
       WHERE i.done = 0 AND i.kind IN ('todo','shopping','promise') ORDER BY r.started_at DESC LIMIT 200`,
    )
    .all() as (ItemRow & { local_date: string; title: string | null })[];
}

export function setItemDone(itemId: number, done: boolean) {
  db().prepare("UPDATE items SET done = ? WHERE id = ?").run(done ? 1 : 0, itemId);
}

export function recordingsOn(date: string): RecordingRow[] {
  return db().prepare("SELECT * FROM recordings WHERE local_date = ? ORDER BY started_at").all(date) as RecordingRow[];
}

export function recentRecordings(limit = 20): RecordingRow[] {
  return db().prepare("SELECT * FROM recordings ORDER BY started_at DESC LIMIT ?").all(limit) as RecordingRow[];
}

export function peopleIn(id: number): string[] {
  return (
    db()
      .prepare(
        `SELECT DISTINCT p.name FROM people p WHERE p.id IN (
           SELECT person_id FROM consents WHERE recording_id = ?
           UNION SELECT person_id FROM speakers WHERE recording_id = ? AND person_id IS NOT NULL)`,
      )
      .all(id, id) as { name: string }[]
  ).map((r) => r.name);
}

export function allPeople(): string[] {
  return (db().prepare("SELECT name FROM people ORDER BY name").all() as { name: string }[]).map((r) => r.name);
}
