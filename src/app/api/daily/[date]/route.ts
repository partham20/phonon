import { seeOther } from "@/lib/http";
import { guardApi } from "@/lib/auth";
import { buildDaily, getDaily } from "@/lib/pipeline";

const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** GET: Markdown (for export to a notes vault). POST: regenerate. */
export async function GET(_req: Request, ctx: { params: Promise<{ date: string }> }) {
  const denied = await guardApi();
  if (denied) return denied;
  const { date } = await ctx.params;
  if (!DATE.test(date)) return new Response("Bad date", { status: 400 });
  const md = getDaily(date) ?? (await buildDaily(date));
  return new Response(md, {
    headers: {
      "content-type": "text/markdown; charset=utf-8",
      "content-disposition": `inline; filename="phonon-${date}.md"`,
    },
  });
}

export async function POST(req: Request, ctx: { params: Promise<{ date: string }> }) {
  const denied = await guardApi();
  if (denied) return denied;
  const { date } = await ctx.params;
  if (!DATE.test(date)) return new Response("Bad date", { status: 400 });
  await buildDaily(date);
  return seeOther(`/daily/${date}`);
}
