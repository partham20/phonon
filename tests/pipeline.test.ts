import { beforeAll, describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { testEnv } from "./setup";

let dir: string;
beforeAll(() => {
  dir = testEnv();
});

describe("record -> transcribe -> extract -> search", () => {
  it("runs end to end with mock services, encrypted at rest", async () => {
    const { saveAudio, loadAudio } = await import("@/lib/storage");
    const { createRecording, getRecording, itemsFor, consentsFor, setSpeaker } = await import("@/lib/recordings");
    const { processRecording, buildDaily } = await import("@/lib/pipeline");
    const { search } = await import("@/lib/search");

    const audio = Buffer.from("fake-audio-bytes-paal");
    const file = saveAudio(audio);
    expect(fs.readFileSync(path.join(dir, file)).includes(Buffer.from("paal"))).toBe(false);
    expect(loadAudio(file).equals(audio)).toBe(true);

    const startedAt = Date.parse("2026-12-10T03:30:00Z");
    const id = createRecording(
      { kind: "in_person", source: "recorded", startedAt, consents: [{ name: "Amma", relation: "mother", method: "verbal_on_tape" }] },
      file,
      "audio/webm",
    );
    await processRecording(id);

    const r = getRecording(id)!;
    expect(r.status).toBe("done");
    expect(r.local_date).toBe("2026-12-10");
    expect(consentsFor(id)[0].name).toBe("Amma");
    expect(itemsFor(id).map((i) => i.kind).sort()).toEqual(["promise", "shopping", "shopping"]);

    expect(search({ q: "thakkali" })[0]?.recording_id).toBe(id);
    expect(search({ q: "paa" }).length).toBeGreaterThan(0); // prefix match
    expect(search({ person: "amma" })[0]?.recording_id).toBe(id);
    expect(search({ topic: "groceries" })[0]?.recording_id).toBe(id);
    expect(search({ from: "2026-12-11" })).toHaveLength(0);
    expect(search({ q: 'bad "fts( syntax' })).toEqual([]);

    setSpeaker(id, "1", "Amma");
    expect(search({ person: "Amma" }).length).toBe(1);

    expect(await buildDaily("2026-12-10")).toContain("2026-12-10");

    // DB file is not readable without the key
    const raw = fs.readFileSync(path.join(dir, "phonon.db"));
    expect(raw.includes(Buffer.from("thakkali"))).toBe(false);
    const wal = path.join(dir, "phonon.db-wal");
    if (fs.existsSync(wal)) expect(fs.readFileSync(wal).includes(Buffer.from("thakkali"))).toBe(false);
    expect(raw.subarray(0, 15).toString()).not.toBe("SQLite format 3");
  });
});
