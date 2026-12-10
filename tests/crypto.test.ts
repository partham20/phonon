import { describe, expect, it } from "vitest";
import crypto from "node:crypto";
import { decryptBlob, deriveKey, encryptBlob, hashPassword, verifyPassword } from "@/lib/crypto";

describe("crypto", () => {
  const master = crypto.randomBytes(32);
  it("round-trips and detects tampering", () => {
    const k = deriveKey(master, "audio");
    const blob = encryptBlob(k, Buffer.from("hello"), "a.bin");
    expect(decryptBlob(k, blob, "a.bin").toString()).toBe("hello");
    blob[20] ^= 1;
    expect(() => decryptBlob(k, blob, "a.bin")).toThrow();
  });
  it("binds ciphertext to its file path", () => {
    const k = deriveKey(master, "audio");
    expect(() => decryptBlob(k, encryptBlob(k, Buffer.from("x"), "a"), "b")).toThrow();
  });
  it("derives different keys per purpose", () => {
    expect(deriveKey(master, "db").equals(deriveKey(master, "audio"))).toBe(false);
  });
  it("hashes passwords", () => {
    const h = hashPassword("correct horse battery");
    expect(verifyPassword("correct horse battery", h)).toBe(true);
    expect(verifyPassword("wrong", h)).toBe(false);
  });
});
