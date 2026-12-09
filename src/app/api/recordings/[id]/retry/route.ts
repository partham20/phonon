import { seeOther } from "@/lib/http";
import { guardApi } from "@/lib/auth";
import { getRecording, setStatus } from "@/lib/recordings";
import { kickWorker } from "@/lib/pipeline";

export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const denied = await guardApi();
  if (denied) return denied;
  const id = Number((await ctx.params).id);
  if (!getRecording(id)) return new Response("Not found", { status: 404 });
  setStatus(id, "queued");
  kickWorker();
  return seeOther(`/r/${id}`);
}
