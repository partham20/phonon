// Usage: npm run hash-password -- 'my password'
// Prints a value for PHONON_PASSWORD_HASH (scrypt).
import crypto from "node:crypto";

const pw = process.argv[2];
if (!pw || pw.length < 10) {
  console.error("Give a password of at least 10 characters: npm run hash-password -- 'your password'");
  process.exit(1);
}
const salt = crypto.randomBytes(16);
const N = 1 << 15;
const h = crypto.scryptSync(pw, salt, 32, { N, r: 8, p: 1, maxmem: 64 * 1024 * 1024 });
console.log(`scrypt:${N}:${salt.toString("base64")}:${h.toString("base64")}`);
