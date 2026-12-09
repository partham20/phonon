import { guardApi } from "@/lib/auth";
import { ConsentInput, consentProblem } from "@/lib/consent";
import { createRecording } from "@/lib/recordings";
import { saveAudio } from "@/lib/storage";
import { kickWorker } from "@/lib/pipeline";

const MAX_BYTES = 200 * 1024 * 1024;

/** multipart: audio (file) + meta (JSON matching ConsentInput) */
export async function POST(req: Request) {
  const denied = await guardApi();
  if (denied) return denied;
  const form = await req.formData();
  const audio = form.get("audio");
  if (!(audio instanceof File) || audio.size === 0) return Response.json({ error: "No audio" }, { status: 400 });
  if (audio.size > MAX_BYTES) return Response.json({ error: "Audio over 200 MB" }, { status: 413 });
  const parsed = ConsentInput.safeParse(JSON.parse(String(form.get("meta") ?? "{}")));
  if (!parsed.success) return Response.json({ error: parsed.error.issues[0]?.message ?? "Bad meta" }, { status: 400 });
  const problem = consentProblem(parsed.data);
  if (problem) return Response.json({ error: problem }, { status: 400 });

  const file = saveAudio(Buffer.from(await audio.arrayBuffer()));
  const id = createRecording(parsed.data, file, audio.type || "application/octet-stream");
  kickWorker();
  return Response.json({ id });
}
