import { describe, expect, it } from "vitest";
import { parseGeminiTranscript } from "@/lib/stt/gemini";
import { toTranscript } from "@/lib/stt/sarvam";
import { ensureSupported } from "@/lib/audio";
import { execFileSync } from "node:child_process";

describe("transcript parsing", () => {
  it("parses Gemini JSON, tolerating code fences and blanks", () => {
    const t = parseGeminiTranscript(
      '```json\n{"language":"mixed","segments":[{"speaker":"A","start":0,"end":2.5,"text":"வணக்கம் Amma"},{"speaker":"B","start":3,"end":4,"text":"  "}]}\n```',
    );
    expect(t.segments).toEqual([{ speaker: "A", start: 0, end: 2.5, text: "வணக்கம் Amma" }]);
  });
  it("maps Sarvam diarized output", () => {
    const t = toTranscript({
      diarized_transcript: { entries: [{ transcript: "hi", start_time_seconds: 1, end_time_seconds: 2, speaker_id: "0" }] },
    });
    expect(t.segments[0]).toEqual({ speaker: "0", start: 1, end: 2, text: "hi" });
  });
});

describe("audio formats", () => {
  it("passes supported formats through", async () => {
    const r = await ensureSupported(Buffer.from("x"), "audio/webm;codecs=opus");
    expect(r.mime).toBe("audio/webm");
  });
  it("converts AMR (phone call recorders) to MP3", async () => {
    let amr: Buffer;
    try {
      amr = execFileSync("ffmpeg", ["-loglevel", "error", "-f", "lavfi", "-i", "sine=f=440:d=1", "-ar", "8000", "-ac", "1", "-c:a", "libopencore_amrnb", "-f", "amr", "pipe:1"], { stdio: ["ignore", "pipe", "ignore"] });
    } catch {
      amr = execFileSync("ffmpeg", ["-loglevel", "error", "-f", "lavfi", "-i", "sine=f=440:d=1", "-f", "wav", "pipe:1"]);
    }
    const r = await ensureSupported(amr, "audio/amr");
    expect(r.mime).toBe("audio/mpeg");
    expect(r.audio.length).toBeGreaterThan(100);
  });
});
