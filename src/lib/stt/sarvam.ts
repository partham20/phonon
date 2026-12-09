import path from "node:path";
import { config } from "../config";
import type { Segment, Transcript } from "../types";
import type { SttProvider } from "./index";

/**
 * Sarvam AI batch speech-to-text (saaras:v4), with speaker diarization.
 * Flow: create job -> get upload URL -> PUT audio -> start -> poll status -> download JSON.
 * Docs: https://docs.sarvam.ai/api-reference-docs/api-guides-tutorials/speech-to-text/batch-api
 */
const BASE = "https://api.sarvam.ai/speech-to-text/job/v1";

type SarvamOutput = {
  transcript?: string;
  language_code?: string;
  diarized_transcript?: {
    entries?: { transcript: string; start_time_seconds: number; end_time_seconds: number; speaker_id: string }[];
  };
  timestamps?: { words?: string[]; start_time_seconds?: number[]; end_time_seconds?: number[] };
};

export class SarvamStt implements SttProvider {
  constructor(
    private apiKey = config.sarvam.apiKey,
    private fetchFn: typeof fetch = fetch,
    private pollMs = 5000,
    private timeoutMs = 3 * 3600 * 1000,
  ) {}

  private async call<T>(url: string, init: RequestInit = {}): Promise<T> {
    const res = await this.fetchFn(url, {
      ...init,
      headers: { "api-subscription-key": this.apiKey, "content-type": "application/json", ...(init.headers || {}) },
    });
    if (!res.ok) throw new Error(`Sarvam ${init.method || "GET"} ${url} -> ${res.status}: ${await res.text()}`);
    return (await res.json()) as T;
  }

  async transcribe(audio: Buffer, fileName: string, onJob?: (jobId: string) => void): Promise<Transcript> {
    const { job_id } = await this.call<{ job_id: string }>(BASE, {
      method: "POST",
      body: JSON.stringify({
        job_parameters: {
          model: "saaras:v4",
          mode: config.sarvam.mode,
          language_code: config.sarvam.language,
          with_diarization: true,
          with_timestamps: true,
        },
      }),
    });
    onJob?.(job_id);

    const name = path.basename(fileName);
    const up = await this.call<{ upload_urls: Record<string, { file_url: string }> }>(`${BASE}/upload-files`, {
      method: "POST",
      body: JSON.stringify({ job_id, files: [name] }),
    });
    const putUrl = up.upload_urls[name]?.file_url;
    if (!putUrl) throw new Error("Sarvam returned no upload URL");
    const put = await this.fetchFn(putUrl, {
      method: "PUT",
      headers: { "x-ms-blob-type": "BlockBlob", "content-type": "application/octet-stream" },
      body: new Uint8Array(audio),
    });
    if (!put.ok) throw new Error(`Sarvam upload failed: ${put.status}`);

    await this.call(`${BASE}/${job_id}/start`, { method: "POST", body: "{}" });

    const deadline = Date.now() + this.timeoutMs;
    type Status = {
      job_state: string;
      error_message?: string;
      job_details?: { outputs?: { file_name: string }[]; error_message?: string }[];
    };
    let status: Status;
    for (;;) {
      status = await this.call<Status>(`${BASE}/${job_id}/status`);
      if (status.job_state === "Completed") break;
      if (status.job_state === "Failed")
        throw new Error(`Sarvam job failed: ${status.error_message || status.job_details?.[0]?.error_message || "unknown"}`);
      if (Date.now() > deadline) throw new Error("Sarvam job timed out");
      await new Promise((r) => setTimeout(r, this.pollMs));
    }

    const outName = status.job_details?.[0]?.outputs?.[0]?.file_name;
    if (!outName) throw new Error("Sarvam job completed with no output");
    const dl = await this.call<{ download_urls: Record<string, { file_url: string }> }>(`${BASE}/download-files`, {
      method: "POST",
      body: JSON.stringify({ job_id, files: [outName] }),
    });
    const getUrl = dl.download_urls[outName]?.file_url;
    if (!getUrl) throw new Error("Sarvam returned no download URL");
    const out = await this.fetchFn(getUrl);
    if (!out.ok) throw new Error(`Sarvam download failed: ${out.status}`);
    return toTranscript((await out.json()) as SarvamOutput);
  }
}

export function toTranscript(o: SarvamOutput): Transcript {
  const entries = o.diarized_transcript?.entries ?? [];
  let segments: Segment[] = entries
    .filter((e) => e.transcript?.trim())
    .map((e) => ({
      speaker: String(e.speaker_id ?? "0"),
      start: e.start_time_seconds ?? 0,
      end: e.end_time_seconds ?? 0,
      text: e.transcript.trim(),
    }));
  if (segments.length === 0 && o.transcript?.trim()) {
    const end = o.timestamps?.end_time_seconds?.at(-1) ?? 0;
    segments = [{ speaker: "0", start: 0, end, text: o.transcript.trim() }];
  }
  return { segments, language: o.language_code };
}
