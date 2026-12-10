import Nav from "../Nav";
import { requirePage } from "@/lib/auth";
import { allPeople } from "@/lib/recordings";
import { search, type SearchParams } from "@/lib/search";
import { clock } from "../fmt";

export const dynamic = "force-dynamic";

export default async function SearchPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  await requirePage();
  const p = await searchParams;
  const any = Object.values(p).some(Boolean);
  const hits = any ? search(p) : [];
  return (
    <>
      <Nav />
      <main>
        <h1>Search</h1>
        <form className="card" method="get">
          <div className="row">
            <input name="q" defaultValue={p.q} placeholder="Words (Tamil or English)" style={{ flex: 1 }} />
            <button>Search</button>
          </div>
          <div className="row" style={{ marginTop: 8 }}>
            <input name="person" list="people" defaultValue={p.person} placeholder="Person" />
            <datalist id="people">{allPeople().map((n) => <option key={n} value={n} />)}</datalist>
            <input name="topic" defaultValue={p.topic} placeholder="Topic" />
            <label className="muted">From <input type="date" name="from" defaultValue={p.from} /></label>
            <label className="muted">To <input type="date" name="to" defaultValue={p.to} /></label>
          </div>
        </form>
        {any && <p className="muted">{hits.length} result{hits.length === 1 ? "" : "s"}</p>}
        <ul className="plain">
          {hits.map((h, i) => (
            <li key={i}>
              <a href={`/r/${h.recording_id}${h.start_s != null ? `#t=${h.start_s}` : ""}`}>{h.title || "Untitled"}</a>{" "}
              <span className="muted">{h.local_date}{h.start_s != null ? ` @ ${clock(h.start_s)}` : ""}</span>
              <div className="muted">{h.snippet ?? h.summary}</div>
            </li>
          ))}
        </ul>
      </main>
    </>
  );
}
