import { seeOther } from "@/lib/http";
import { cookies } from "next/headers";
import { COOKIE, logout } from "@/lib/auth";

export async function POST(req: Request) {
  const c = await cookies();
  logout(c.get(COOKIE)?.value);
  c.delete(COOKIE);
  return seeOther("/login");
}
