import type { Transcript } from "../types";
import type { SttProvider } from "./index";

/** Offline stand-in for development and tests. */
export class MockStt implements SttProvider {
  async transcribe(): Promise<Transcript> {
    return {
      language: "ta-IN",
      segments: [
        { speaker: "0", start: 0, end: 4.2, text: "Amma, naan office-ku kelamburen." },
        { speaker: "1", start: 4.5, end: 9.8, text: "Seri, varum bodhu paal rendu packet, thakkali oru kilo vaangitu vaa." },
        { speaker: "0", start: 10.1, end: 13.0, text: "OK, 7 mani-ku munnadi vaangitu varen, promise." },
      ],
    };
  }
}
