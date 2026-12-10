import { describe, expect, it } from "vitest";
import { ConsentInput, consentProblem } from "@/lib/consent";

const base = { source: "recorded" as const, startedAt: Date.now() };

describe("consent rules", () => {
  it("requires someone's consent for conversations", () => {
    expect(consentProblem({ ...base, kind: "in_person", consents: [] })).toMatch(/at least one/);
    expect(consentProblem({ ...base, kind: "phone_call", consents: [{ name: "Amma", method: "verbal_on_tape" }] })).toBeNull();
  });
  it("voice notes are solo", () => {
    expect(consentProblem({ ...base, kind: "voice_note", consents: [] })).toBeNull();
    expect(consentProblem({ ...base, kind: "voice_note", consents: [{ name: "X", method: "verbal" }] })).not.toBeNull();
  });
  it("rejects unknown methods", () => {
    expect(ConsentInput.safeParse({ ...base, kind: "in_person", consents: [{ name: "X", method: "assumed" }] }).success).toBe(false);
  });
});
