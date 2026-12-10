import path from "node:path";

function req(name: string): string {
  const v = process.env[name];
  if (!v) throw new Error(`Missing env ${name}. See .env.example`);
  return v;
}

export const config = {
  get masterKey(): Buffer {
    const key = Buffer.from(req("PHONON_MASTER_KEY"), "base64");
    if (key.length !== 32) throw new Error("PHONON_MASTER_KEY must be 32 bytes (base64)");
    return key;
  },
  get passwordHash() {
    return req("PHONON_PASSWORD_HASH");
  },
  get dataDir() {
    return path.resolve(/*turbopackIgnore: true*/ process.env.PHONON_DATA_DIR || "./data");
  },
  get stt() {
    return (process.env.PHONON_STT || "gemini") as "gemini" | "sarvam" | "mock";
  },
  get llm() {
    return (process.env.PHONON_LLM || "claude") as "claude" | "mock";
  },
  get ownerName() {
    return process.env.PHONON_OWNER_NAME || "Me";
  },
  get tz() {
    return process.env.PHONON_TZ || "Asia/Kolkata";
  },
  gemini: {
    get apiKey() {
      return req("GEMINI_API_KEY");
    },
    get model() {
      return process.env.PHONON_GEMINI_MODEL || "gemini-3.8-flash";
    },
  },
  sarvam: {
    get apiKey() {
      return req("SARVAM_API_KEY");
    },
    get language() {
      return process.env.SARVAM_LANGUAGE || "ta-IN";
    },
    get mode() {
      return process.env.SARVAM_MODE || "codemix";
    },
  },
  get claudeModel() {
    return process.env.PHONON_CLAUDE_MODEL || "claude-opus-5-5";
  },
};

/** YYYY-MM-DD for a timestamp in the configured time zone. */
export function localDate(ms: number, tz = config.tz): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(
    new Date(ms),
  );
}
