import { z } from "zod";

export const CONSENT_METHODS = ["verbal_on_tape", "verbal", "written", "message", "standing"] as const;
export const METHOD_LABELS: Record<(typeof CONSENT_METHODS)[number], string> = {
  verbal_on_tape: "Said yes on the recording",
  verbal: "Said yes before recording",
  written: "Signed / wrote it",
  message: "Agreed by message",
  standing: "Standing consent (e.g. family)",
};

export const ConsentInput = z.object({
  kind: z.enum(["in_person", "phone_call", "voice_note"]),
  source: z.enum(["recorded", "imported"]),
  startedAt: z.number().int().positive(),
  title: z.string().max(200).optional(),
  consents: z
    .array(
      z.object({
        name: z.string().trim().min(1).max(100),
        relation: z.string().trim().max(50).optional(),
        method: z.enum(CONSENT_METHODS),
        note: z.string().max(500).optional(),
      }),
    )
    .max(20),
});
export type ConsentInput = z.infer<typeof ConsentInput>;

/** Returns an error message, or null if the consent record is acceptable. */
export function consentProblem(c: ConsentInput): string | null {
  if (c.kind !== "voice_note" && c.consents.length === 0)
    return "Log at least one person who agreed to be recorded.";
  if (c.kind === "voice_note" && c.consents.length > 0)
    return "A voice note is just you. Pick in-person or phone call if others are speaking.";
  return null;
}
