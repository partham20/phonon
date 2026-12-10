import { GoogleGenAI } from "@google/genai";
import { config } from "../config";
import type { Transcript } from "../types";
import type { SttProvider } from "./index";

/**
 * Google Gemini transcription.
 *
 * Why a general Gemini model and not "gemini-3.5-transcribe"? That dedicated
 * model does not list Tamil. General Gemini models understand Tamil, English
 * and Tanglish audio, and we ask them for speakers + timestamps as JSON.
 *
 * Steps: upload audio (Files API) -> wait until processed -> ask for JSON transcript -> delete upload.
 */

const PROMPT = `Transcribe this audio recording of an everyday conversation.
Languages: Tamil, English, or Tanglish (Tamil and English mixed in one sentence).
Rules:
- Write Tamil speech in Tamil script and English words in English (Latin script), exactly as spoken. Do not translate.
- Split into segments at every change of speaker or natural pause.
- Label speakers "A", "B", "C"... consistently through the whole recording, in order of first appearance.
- start and end are seconds from the beginning of the audio (numbers, e.g. 12.5).
- Skip silence and background noise. Do not invent words; if unclear, write [unclear].`;

const SCHEMA = {
  type: "object",
  properties: {
    language: { type: "string", description: "Main language: ta, en, or mixed" },
    segments: {
      type: "array",
      items: {
        type: "object",
        properties: {
          speaker: { type: "string" },
          start: { type: "number" },
          end: { type: "number" },
          text: { type: "string" },
        },
        required: ["speaker", "start", "end", "text"],
      },
    },
  },
  required: ["segments"],
};

/** Gemini's names for audio types. Anything else is converted to MP3 first (see pipeline). */
export const GEMINI_MIME: Record<string, string> = {
  "audio/webm": "audio/webm",
  "audio/ogg": "audio/ogg",
  "audio/opus": "audio/opus",
  "audio/mpeg": "audio/mpeg",
  "audio/mp3": "audio/mp3",
  "audio/wav": "audio/wav",
  "audio/x-wav": "audio/wav",
  "audio/aac": "audio/aac",
  "audio/flac": "audio/flac",
  "audio/mp4": "audio/m4a",
  "audio/m4a": "audio/m4a",
  "audio/x-m4a": "audio/m4a",
};

export class GeminiStt implements SttProvider {
  private ai = new GoogleGenAI({ apiKey: config.gemini.apiKey });

  async transcribe(audio: Buffer, _fileName: string, onJob?: (id: string) => void, mime = "audio/webm"): Promise<Transcript> {
    const mimeType = GEMINI_MIME[mime] ?? mime;
    let file = await this.ai.files.upload({ file: new Blob([new Uint8Array(audio)], { type: mimeType }), config: { mimeType } });
    const name = file.name;
    if (!name) throw new Error("Gemini upload returned no file name");
    onJob?.(name);
    try {
      // Large files are processed asynchronously by Google before use.
      for (let i = 0; file.state === "PROCESSING" && i < 120; i++) {
        await new Promise((r) => setTimeout(r, 5000));
        file = await this.ai.files.get({ name });
      }
      if (file.state === "FAILED") throw new Error("Gemini could not process this audio file");

      const res = await this.ai.interactions.create({
        model: config.gemini.model,
        input: [
          { type: "text", text: PROMPT },
          { type: "audio", uri: file.uri!, mime_type: file.mimeType ?? mimeType },
        ],
        response_format: { type: "text", mime_type: "application/json", schema: SCHEMA },
      } as Parameters<typeof this.ai.interactions.create>[0]);
      const text = (res as { output_text?: string }).output_text;
      if (!text) throw new Error("Gemini returned an empty transcript");
      return parseGeminiTranscript(text);
    } finally {
      await this.ai.files.delete({ name }).catch(() => {});
    }
  }
}

export function parseGeminiTranscript(text: string): Transcript {
  const json = JSON.parse(text.replace(/^```(?:json)?\s*|\s*```$/g, "")) as {
    language?: string;
    segments?: { speaker?: string; start?: number; end?: number; text?: string }[];
  };
  const segments = (json.segments ?? [])
    .filter((s) => s.text?.trim())
    .map((s) => ({
      speaker: String(s.speaker ?? "A").trim() || "A",
      start: Number(s.start) || 0,
      end: Number(s.end) || Number(s.start) || 0,
      text: s.text!.trim(),
    }));
  return { segments, language: json.language };
}
