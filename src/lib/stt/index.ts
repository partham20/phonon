import { config } from "../config";
import type { Transcript } from "../types";
import { GeminiStt } from "./gemini";
import { MockStt } from "./mock";
import { SarvamStt } from "./sarvam";

export interface SttProvider {
  /** Transcribe audio with speaker labels. May take minutes. */
  transcribe(audio: Buffer, fileName: string, onJob?: (jobId: string) => void, mime?: string): Promise<Transcript>;
}

/** Pick the transcription service from PHONON_STT (gemini | sarvam | mock). */
export function sttProvider(): SttProvider {
  switch (config.stt) {
    case "mock":
      return new MockStt();
    case "sarvam":
      return new SarvamStt();
    default:
      return new GeminiStt();
  }
}
