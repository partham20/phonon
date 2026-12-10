import { notFound } from "next/navigation";
import Nav from "../../Nav";
import { requirePage } from "@/lib/auth";
import { config } from "@/lib/config";
import { getDaily } from "@/lib/pipeline";
import { recordingsOn } from "@/lib/recordings";
import { timeOf } from "../../fmt";

export const dynamic = "force-dynamic";

function shift(date: string, days: number) {
  const d = new Date(`${date}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export default async function DailyPage({ params }: { params: Promise<{ date: string }> }) {
  await requirePage();
  const { date } = await params;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) notFound();
  const md = getDaily(date);
  const recs = recordingsOn(date);
  return (
    <>
      <Nav />
      <main>
        <div className="row" style={{ justifyContent: "space-between" }}>
          <a href={`/daily/${shift(date, -1)}`}>←</a>
          <h1>{date}</h1>
          <a href={`/daily/${shift(date, 1)}`}>→</a>
        </div>
        <div className="row">
          <form action={`/api/daily/${date}`} method="post" style={{ margin: 0 }}>
            <button>{md ? "Regenerate" : "Generate"} summary</button>
          </form>
          {md && <a href={`/api/daily/${date}`}>Download Markdown</a>}
        </div>
        {md && <div className="card md">{md}</div>}
        <h2>Recordings</h2>
        <ul className="plain">
          {recs.map((r) => (
            <li key={r.id}>
              <a href={`/r/${r.id}`}>{r.title || "Untitled"}</a> <span className="muted">{timeOf(r.started_at, config.tz)} · {r.status}</span>
            </li>
          ))}
          {recs.length === 0 && <li className="muted">None.</li>}
        </ul>
      </main>
    </>
  );
}
