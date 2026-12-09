import { seeOther } from "@/lib/http";
import { guardApi } from "@/lib/auth";
import { getRecording, setSpeaker } from "@/lib/recordings";
import { analyzeRecording } from "@/lib/pipeline";

/** form: label=<speaker label>, name=<person name or empty>; re-runs extraction with names. */
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const denied = await guardApi();
  if (denied) return denied;
  const id = Number((await ctx.params).id);
  if (!getRecording(id)) return new Response("Not found", { status: 404 });
  const form = await req.formData();
  for (const [k, v] of form.entries()) {
    if (k.startsWith("speaker:")) setSpeaker(id, k.slice(8), String(v).trim() || null);
  }
  analyzeRecording(id).catch(() => {});
  return seeOther(`/r/${id}`);
}
