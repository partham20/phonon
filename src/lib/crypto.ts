import crypto from "node:crypto";

/**
 * Encryption at rest.
 * - Sub-keys are derived from the master key with HKDF, one per purpose.
 * - Blobs (audio) use AES-256-GCM: "PHN1" | iv(12) | ciphertext | tag(16).
 */
const MAGIC = Buffer.from("PHN1");

export function deriveKey(master: Buffer, purpose: string): Buffer {
  return Buffer.from(crypto.hkdfSync("sha256", master, Buffer.alloc(0), `phonon:${purpose}`, 32));
}

export function encryptBlob(key: Buffer, plain: Buffer, aad = ""): Buffer {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv("aes-256-gcm", key, iv);
  c.setAAD(Buffer.from(aad));
  const body = Buffer.concat([c.update(plain), c.final()]);
  return Buffer.concat([MAGIC, iv, body, c.getAuthTag()]);
}

export function decryptBlob(key: Buffer, blob: Buffer, aad = ""): Buffer {
  if (blob.length < 32 || !blob.subarray(0, 4).equals(MAGIC)) throw new Error("Not a Phonon blob");
  const iv = blob.subarray(4, 16);
  const tag = blob.subarray(blob.length - 16);
  const d = crypto.createDecipheriv("aes-256-gcm", key, iv);
  d.setAAD(Buffer.from(aad));
  d.setAuthTag(tag);
  return Buffer.concat([d.update(blob.subarray(16, blob.length - 16)), d.final()]);
}

// Password hashing: "scrypt:N:saltB64:hashB64" (no "$", so Docker env files leave it alone)
export function hashPassword(pw: string): string {
  const salt = crypto.randomBytes(16);
  const N = 1 << 15;
  const h = crypto.scryptSync(pw, salt, 32, { N, r: 8, p: 1, maxmem: 64 * 1024 * 1024 });
  return `scrypt:${N}:${salt.toString("base64")}:${h.toString("base64")}`;
}

export function verifyPassword(pw: string, stored: string): boolean {
  const [alg, n, salt, hash] = stored.trim().split(/[:$]/);
  if (alg !== "scrypt" || !n || !salt || !hash) return false;
  const expected = Buffer.from(hash, "base64");
  const got = crypto.scryptSync(pw, Buffer.from(salt, "base64"), expected.length, {
    N: Number(n),
    r: 8,
    p: 1,
    maxmem: 64 * 1024 * 1024,
  });
  return crypto.timingSafeEqual(got, expected);
}

export function sha256(s: string): string {
  return crypto.createHash("sha256").update(s).digest("hex");
}

export function randomToken(): string {
  return crypto.randomBytes(32).toString("base64url");
}
