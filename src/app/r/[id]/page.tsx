import { notFound } from "next/navigation";
import Nav from "../../Nav";
import { requirePage } from "@/lib/auth";
import { config } from "@/lib/config";
import { METHOD_LABELS } from "@/lib/consent";
import { consentsFor, getRecording, itemsFor, segmentsFor, speakersFor } from "@/lib/recordings";
import { KIND_LABEL, clock, timeOf } from "../../fmt";

export const dynamic = "force-dynamic";

export default async function RecordingPage({ params }: { params: Promise<{ id: string }> }) {
  await requirePage();
  const id = Number((await params).id);
  const r = getRecording(id);
  if (!r) notFound();
  const segs = segmentsFor(id);
  const speakers = speakersFor(id);
  const items = itemsFor(id);
  const consents = consentsFor(id);
  const topics: string[] = r.topics ? JSON.parse(r.topics) : [];
  const busy = ["queued", "transcribing", "analyzing"].includes(r.status);

  return (
    <>
      <Nav />
      <main>
        {busy && <meta httpEquiv="refresh" content="10" />}
        <h1>{r.title || "Untitled"}</h1>
        <p className="muted">
          {r.local_date} {timeOf(r.started_at, config.tz)} · {r.kind.replace("_", " ")} · {r.source}
          {r.duration_s ? ` · ${clock(r.duration_s)}` : ""} · <span className={`status-${r.status}`}>{r.status}</span>
        </p>
        {r.status === "error" && (
          <form action={`/api/recordings/${id}/retry`} method="post" className="card">
            <p className="err">{r.error}</p>
            <button>Retry</button>
          </form>
        )}

        <audio id="player" controls preload="none" src={`/api/recordings/${id}/audio`} style={{ width: "100%" }} />

        <div className="card">
          <strong>Consent</strong>
          {consents.length === 0 ? (
            <p className="muted">Voice note (only you).</p>
          ) : (
            <ul className="plain">
              {consents.map((c, i) => (
                <li key={i}>
                  {c.name} <span className="muted">· {METHOD_LABELS[c.method as keyof typeof METHOD_LABELS] ?? c.method} · logged {new Date(c.given_at).toLocaleString("en-IN", { timeZone: config.tz })}</span>
                </li>
              ))}
            </ul>
          )}
        </div>

        {r.summary && (
          <div className="card">
            <strong>Summary</strong> {r.mood && <span className="tag">mood: {r.mood}</span>}{" "}
            {topics.map((t) => <a key={t} className="tag" href={`/search?topic=${encodeURIComponent(t)}`}>{t}</a>)}
            <p>{r.summary}</p>
          </div>
        )}

        {items.length > 0 && (
          <div className="card">
            <strong>Extracted</strong>
            <ul className="plain">
              {items.map((i) => (
                <li key={i.id} className="row">
                  {i.kind !== "decision" && (
                    <form action={`/api/items/${i.id}`} method="post" style={{ margin: 0 }}>
                      <input type="hidden" name="done" value={i.done ? "0" : "1"} />
                      <input type="hidden" name="back" value={`/r/${id}`} />
                      <button className="secondary">{i.done ? "↺" : "✓"}</button>
                    </form>
                  )}
                  <span className="tag">{KIND_LABEL[i.kind]}</span>
                  <span style={{ textDecoration: i.done ? "line-through" : undefined }}>{i.text}</span>
                  {i.who && <span className="muted">· {i.who}</span>}
                  {i.due && <span className="muted">· due {i.due}</span>}
                  {i.at_s != null && <span className="muted">@ {clock(i.at_s)}</span>}
                </li>
              ))}
            </ul>
          </div>
        )}

        {speakers.length > 0 && (
          <form className="card" action={`/api/recordings/${id}/speakers`} method="post">
            <strong>Who is who?</strong>
            <p className="muted">Name the speakers. Extraction re-runs with the names.</p>
            {speakers.map((s) => (
              <div className="row" key={s.label} style={{ marginBottom: 6 }}>
                <span style={{ width: 90 }}>Speaker {s.label}</span>
                <input name={`speaker:${s.label}`} defaultValue={s.person ?? ""} placeholder="Name" />
              </div>
            ))}
            <button>Save names</button>
          </form>
        )}

        {segs.length > 0 && (
          <div className="card">
            <strong>Transcript</strong>
            {segs.map((s) => (
              <div className="seg" key={s.id} id={`s${s.id}`}>
                <span className="t" data-t={s.start_s}>{clock(s.start_s)}</span>
                <div>
                  <div className="who">{s.person || `Speaker ${s.speaker}`}</div>
                  <div>{s.text}</div>
                </div>
              </div>
            ))}
            <script
              dangerouslySetInnerHTML={{
                __html: `document.querySelectorAll('.seg .t').forEach(e=>e.addEventListener('click',()=>{const p=document.getElementById('player');p.currentTime=+e.dataset.t;p.play()}));
const m=location.hash.match(/^#t=([\\d.]+)/);if(m){const p=document.getElementById('player');p.currentTime=+m[1];}`,
              }}
            />
          </div>
        )}
      </main>
    </>
  );
}
