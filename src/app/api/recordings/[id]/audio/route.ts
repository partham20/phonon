import { guardApi } from "@/lib/auth";
import { getRecording } from "@/lib/recordings";
import { loadAudio } from "@/lib/storage";

export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const denied = await guardApi();
  if (denied) return denied;
  const r = getRecording(Number((await ctx.params).id));
  if (!r) return new Response("Not found", { status: 404 });
  return new Response(new Uint8Array(loadAudio(r.audio_file)), {
    headers: { "content-type": r.mime, "cache-control": "private, no-store" },
  });
}
