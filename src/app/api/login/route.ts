import { seeOther } from "@/lib/http";
import { cookies } from "next/headers";
import { COOKIE, cookieOptions, login } from "@/lib/auth";

export async function POST(req: Request) {
  const form = await req.formData();
  const token = login(String(form.get("password") ?? ""));
  if (!token) return seeOther("/login?e=1");
  (await cookies()).set(COOKIE, token, cookieOptions);
  return seeOther("/");
}
