import { db } from "./db";

export type SearchParams = { q?: string; person?: string; from?: string; to?: string; topic?: string };
export type SearchHit = {
  recording_id: number;
  title: string | null;
  local_date: string;
  started_at: number;
  summary: string | null;
  segment_id: number | null;
  start_s: number | null;
  snippet: string | null;
};

/** Turn free text into a safe FTS5 query: every word quoted, last word as prefix. */
export function ftsQuery(q: string): string | null {
  const words = q
    .split(/\s+/)
    .map((w) => w.replace(/"/g, "").trim())
    .filter(Boolean);
  if (words.length === 0) return null;
  return words.map((w, i) => `"${w}"${i === words.length - 1 ? "*" : ""}`).join(" ");
}

export function search(p: SearchParams, limit = 100): SearchHit[] {
  const where: string[] = [];
  const args: unknown[] = [];
  if (p.from) {
    where.push("r.local_date >= ?");
    args.push(p.from);
  }
  if (p.to) {
    where.push("r.local_date <= ?");
    args.push(p.to);
  }
  if (p.topic) {
    where.push("(r.topics LIKE ? OR r.title LIKE ? OR r.summary LIKE ?)");
    const like = `%${p.topic}%`;
    args.push(like, like, like);
  }
  if (p.person) {
    where.push(`r.id IN (
      SELECT c.recording_id FROM consents c JOIN people pp ON pp.id = c.person_id WHERE pp.name = ? COLLATE NOCASE
      UNION SELECT k.recording_id FROM speakers k JOIN people pp ON pp.id = k.person_id WHERE pp.name = ? COLLATE NOCASE)`);
    args.push(p.person, p.person);
  }
  const fq = p.q ? ftsQuery(p.q) : null;
  const filter = where.length ? `AND ${where.join(" AND ")}` : "";

  if (fq) {
    // Match transcript text, plus summary/title/items text via LIKE.
    const like = `%${p.q}%`;
    return db()
      .prepare(
        `SELECT * FROM (
           SELECT r.id AS recording_id, r.title, r.local_date, r.started_at, r.summary,
                  s.id AS segment_id, s.start_s, snippet(segments_fts, 0, '«', '»', '…', 12) AS snippet, bm25(segments_fts) AS rank
           FROM segments_fts JOIN segments s ON s.id = segments_fts.rowid JOIN recordings r ON r.id = s.recording_id
           WHERE segments_fts MATCH ? ${filter}
           UNION ALL
           SELECT r.id, r.title, r.local_date, r.started_at, r.summary, NULL, NULL, NULL, 0
           FROM recordings r
           WHERE (r.title LIKE ? OR r.summary LIKE ? OR r.id IN (SELECT recording_id FROM items WHERE text LIKE ?)) ${filter}
         ) ORDER BY started_at DESC, rank LIMIT ?`,
      )
      .all(fq, ...args, like, like, like, ...args, limit) as SearchHit[];
  }
  return db()
    .prepare(
      `SELECT r.id AS recording_id, r.title, r.local_date, r.started_at, r.summary,
              NULL AS segment_id, NULL AS start_s, NULL AS snippet
       FROM recordings r WHERE 1=1 ${filter} ORDER BY r.started_at DESC LIMIT ?`,
    )
    .all(...args, limit) as SearchHit[];
}
