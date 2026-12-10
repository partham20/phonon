import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";

export function testEnv() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "phonon-"));
  process.env.PHONON_DATA_DIR = dir;
  process.env.PHONON_MASTER_KEY = crypto.randomBytes(32).toString("base64");
  process.env.PHONON_STT = "mock";
  process.env.PHONON_LLM = "mock";
  process.env.PHONON_TZ = "Asia/Kolkata";
  return dir;
}
