import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { config } from "./config";
import { decryptBlob, deriveKey, encryptBlob } from "./crypto";

const audioKey = () => deriveKey(config.masterKey, "audio");

export function saveAudio(plain: Buffer): string {
  const rel = path.join("audio", `${crypto.randomUUID()}.bin`);
  const abs = path.join(config.dataDir, rel);
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, encryptBlob(audioKey(), plain, rel), { mode: 0o600 });
  return rel;
}

export function loadAudio(rel: string): Buffer {
  const abs = path.join(config.dataDir, rel);
  if (!abs.startsWith(config.dataDir + path.sep)) throw new Error("Bad path");
  return decryptBlob(audioKey(), fs.readFileSync(abs), rel);
}

export function deleteAudio(rel: string) {
  fs.rmSync(path.join(config.dataDir, rel), { force: true });
}
