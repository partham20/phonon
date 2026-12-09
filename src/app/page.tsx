import Nav from "./Nav";
import { requirePage } from "@/lib/auth";
import { config, localDate } from "@/lib/config";
import { openItems, recentRecordings } from "@/lib/recordings";
import { KIND_LABEL, timeOf } from "./fmt";

export const dynamic = "force-dynamic";

export default async function Home() {
  await requirePage();
  const today = localDate(Date.now());
  const recs = recentRecordings(15);
  const items = openItems();
  return (
    <>
      <Nav />
      <main>
        <div className="row" style={{ justifyContent: "space-between" }}>
          <h1>Today</h1>
          <a href={`/daily/${today}`}>Daily summary →</a>
        </div>
        <a href="/record"><button className="rec">● New recording</button></a>

        <h2>Open items</h2>
        <div className="card">
          {items.length === 0 && <p className="muted">Nothing open.</p>}
          <ul className="plain">
            {items.map((i) => (
              <li key={i.id} className="row">
                <form action={`/api/items/${i.id}`} method="post" style={{ margin: 0 }}>
                  <input type="hidden" name="done" value="1" />
                  <input type="hidden" name="back" value="/" />
                  <button className="secondary" title="Mark done">✓</button>
                </form>
                <span className="tag">{KIND_LABEL[i.kind]}</span>
                <span>{i.text}</span>
                {i.who && <span className="muted">· {i.who}</span>}
                <a className="muted" href={`/r/${i.recording_id}`}>{i.local_date}</a>
              </li>
            ))}
          </ul>
        </div>

        <h2>Recent recordings</h2>
        <div className="card">
          {recs.length === 0 && <p className="muted">No recordings yet.</p>}
          <ul className="plain">
            {recs.map((r) => (
              <li key={r.id}>
                <a href={`/r/${r.id}`}>{r.title || "Untitled"}</a>{" "}
                <span className="muted">
                  {r.local_date} {timeOf(r.started_at, config.tz)} · {r.kind.replace("_", " ")} ·{" "}
                </span>
                <span className={`status-${r.status}`}>{r.status}</span>
              </li>
            ))}
          </ul>
        </div>
      </main>
    </>
  );
}
