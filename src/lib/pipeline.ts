import { config } from "./config";
import { db } from "./db";
import { loadAudio } from "./storage";
import { ensureSupported } from "./audio";
import { sttProvider } from "./stt";
import { analyzer, formatTranscript } from "./analyze";
import {
  getRecording,
  itemsFor,
  recordingsOn,
  saveAnalysis,
  saveTranscript,
  segmentsFor,
  setStatus,
  peopleIn,
} from "./recordings";

const EXT: Record<string, string> = {
  "audio/webm": "webm",
  "audio/ogg": "ogg",
  "audio/mp4": "m4a",
  "audio/x-m4a": "m4a",
  "audio/aac": "aac",
  "audio/mpeg": "mp3",
  "audio/wav": "wav",
  "audio/x-wav": "wav",
  "audio/amr": "amr",
  "audio/3gpp": "3gp",
  "audio/flac": "flac",
};

export function extFor(mime: string): string {
  return EXT[mime.split(";")[0].trim()] ?? "bin";
}

/** Run transcription + analysis for one recording. Safe to re-run. */
export async function processRecording(id: number): Promise<void> {
  const r = getRecording(id);
  if (!r) return;
  try {
    if (r.status === "queued" || r.status === "transcribing" || r.status === "error") {
      setStatus(id, "transcribing");
      const { audio, mime } = await ensureSupported(loadAudio(r.audio_file), r.mime);
      const t = await sttProvider().transcribe(
        audio,
        `rec-${id}.${extFor(mime)}`,
        (job) => db().prepare("UPDATE recordings SET stt_job = ? WHERE id = ?").run(job, id),
        mime,
      );
      saveTranscript(id, t);
    }
    await analyzeRecording(id);
  } catch (e) {
    setStatus(id, "error", e instanceof Error ? e.message : String(e));
  }
}

export async function analyzeRecording(id: number): Promise<void> {
  setStatus(id, "analyzing");
  const segs = segmentsFor(id).map((s) => ({ speaker: s.speaker, start: s.start_s, end: s.end_s, text: s.text, person: s.person }));
  if (segs.length === 0) {
    setStatus(id, "done");
    return;
  }
  const a = await analyzer().analyze(formatTranscript(segs, config.ownerName));
  saveAnalysis(id, a);
  setStatus(id, "done");
}

export async function buildDaily(date: string): Promise<string> {
  const recs = recordingsOn(date).filter((r) => r.status === "done");
  if (recs.length === 0) return `# ${date}\n\nNo processed recordings.`;
  const material = recs
    .map((r) => {
      const items = itemsFor(r.id)
        .map((i) => `- [${i.kind}] ${i.text}${i.who ? ` (${i.who})` : ""}${i.due ? ` due ${i.due}` : ""}`)
        .join("\n");
      const time = new Date(r.started_at).toLocaleTimeString("en-IN", { timeZone: config.tz, hour: "2-digit", minute: "2-digit" });
      return `### ${time} ${r.title ?? "Untitled"} (with ${peopleIn(r.id).join(", ") || "no one"}; mood: ${r.mood ?? "?"})\n${r.summary ?? ""}\n${items}`;
    })
    .join("\n\n");
  const md = await analyzer().daily(date, material);
  db()
    .prepare(
      "INSERT INTO daily(local_date, markdown, updated_at) VALUES (?, ?, ?) ON CONFLICT(local_date) DO UPDATE SET markdown = excluded.markdown, updated_at = excluded.updated_at",
    )
    .run(date, md, Date.now());
  return md;
}

export function getDaily(date: string): string | null {
  const row = db().prepare("SELECT markdown FROM daily WHERE local_date = ?").get(date) as { markdown: string } | undefined;
  return row?.markdown ?? null;
}

// --- Background worker: one recording at a time, resumes after restart. ---
const g = globalThis as unknown as { __phononWorker?: boolean; __phononKick?: () => void };

export function startWorker() {
  if (g.__phononWorker) return;
  g.__phononWorker = true;
  let running = false;
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      for (;;) {
        const next = db()
          .prepare("SELECT id FROM recordings WHERE status IN ('queued','transcribing','analyzing') ORDER BY id LIMIT 1")
          .get() as { id: number } | undefined;
        if (!next) break;
        await processRecording(next.id);
      }
    } finally {
      running = false;
    }
  };
  g.__phononKick = () => void tick();
  setInterval(() => void tick(), 30_000).unref();
  void tick();
}

export function kickWorker() {
  if (!g.__phononWorker) startWorker();
  else g.__phononKick?.();
}
