import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { db } from "./db";
import { config } from "./config";
import { randomToken, sha256, verifyPassword } from "./crypto";

export const COOKIE = "phonon_session";
const TTL_MS = 30 * 24 * 3600 * 1000;

// Simple in-memory throttle: 5 failures -> wait 1 minute.
const failures: { count: number; until: number } = { count: 0, until: 0 };

export function login(password: string): string | null {
  const now = Date.now();
  if (now < failures.until) return null;
  if (!verifyPassword(password, config.passwordHash)) {
    failures.count++;
    if (failures.count >= 5) {
      failures.until = now + 60_000;
      failures.count = 0;
    }
    return null;
  }
  failures.count = 0;
  const token = randomToken();
  db().prepare("DELETE FROM sessions WHERE expires_at < ?").run(now);
  db().prepare("INSERT INTO sessions(token_hash, expires_at) VALUES (?, ?)").run(sha256(token), now + TTL_MS);
  return token;
}

export function logout(token: string | undefined) {
  if (token) db().prepare("DELETE FROM sessions WHERE token_hash = ?").run(sha256(token));
}

export function validSession(token: string | undefined): boolean {
  if (!token) return false;
  const row = db().prepare("SELECT expires_at FROM sessions WHERE token_hash = ?").get(sha256(token)) as
    | { expires_at: number }
    | undefined;
  return !!row && row.expires_at > Date.now();
}

export const cookieOptions = {
  httpOnly: true,
  secure: process.env.NODE_ENV === "production",
  sameSite: "strict" as const,
  path: "/",
  maxAge: TTL_MS / 1000,
};

/** For server components: redirect to /login if not signed in. */
export async function requirePage() {
  const c = await cookies();
  if (!validSession(c.get(COOKIE)?.value)) redirect("/login");
}

/** For route handlers: returns a 401 Response if not signed in, else null. */
export async function guardApi(): Promise<Response | null> {
  const c = await cookies();
  return validSession(c.get(COOKIE)?.value) ? null : Response.json({ error: "unauthorized" }, { status: 401 });
}
