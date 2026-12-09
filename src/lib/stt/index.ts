import { config } from "../config";
import type { Transcript } from "../types";
import { MockStt } from "./mock";
import { SarvamStt } from "./sarvam";

export interface SttProvider {
  /** Transcribe audio with speaker labels. May take minutes. */
  transcribe(audio: Buffer, fileName: string, onJob?: (jobId: string) => void): Promise<Transcript>;
}

export function sttProvider(): SttProvider {
  return config.stt === "mock" ? new MockStt() : new SarvamStt();
}
