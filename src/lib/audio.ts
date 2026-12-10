import { spawn } from "node:child_process";
import { GEMINI_MIME } from "./stt/gemini";

/** Base MIME without parameters, e.g. "audio/webm;codecs=opus" -> "audio/webm". */
export function baseMime(mime: string): string {
  return mime.split(";")[0].trim().toLowerCase();
}

/**
 * Phone call recorders often save AMR / 3GP, which Gemini can't read.
 * Convert anything unsupported to MP3 with ffmpeg (installed in the Docker image).
 */
export async function ensureSupported(audio: Buffer, mime: string): Promise<{ audio: Buffer; mime: string }> {
  const m = baseMime(mime);
  if (GEMINI_MIME[m]) return { audio, mime: m };
  return { audio: await toMp3(audio), mime: "audio/mpeg" };
}

export function toMp3(input: Buffer): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const p = spawn("ffmpeg", ["-hide_banner", "-loglevel", "error", "-i", "pipe:0", "-ac", "1", "-b:a", "64k", "-f", "mp3", "pipe:1"]);
    const out: Buffer[] = [];
    const err: Buffer[] = [];
    p.stdout.on("data", (d) => out.push(d));
    p.stderr.on("data", (d) => err.push(d));
    p.on("error", (e) => reject(new Error(`ffmpeg not available: ${e.message}`)));
    p.on("close", (code) =>
      code === 0 ? resolve(Buffer.concat(out)) : reject(new Error(`ffmpeg failed: ${Buffer.concat(err).toString()}`)),
    );
    p.stdin.on("error", () => {});
    p.stdin.end(input);
  });
}
