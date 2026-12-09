import { guardApi } from "@/lib/auth";
import { seeOther } from "@/lib/http";
import { setItemDone } from "@/lib/recordings";

export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const denied = await guardApi();
  if (denied) return denied;
  const form = await req.formData();
  setItemDone(Number((await ctx.params).id), form.get("done") === "1");
  const back = String(form.get("back") || "/");
  return seeOther(back.startsWith("/") && !back.startsWith("//") ? back : "/");
}
