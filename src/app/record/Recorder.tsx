"use client";

import { useEffect, useRef, useState } from "react";
import { CONSENT_METHODS, METHOD_LABELS, consentProblem, type ConsentInput } from "@/lib/consent";

type Person = ConsentInput["consents"][number];
type Kind = ConsentInput["kind"];

const SCRIPT_EN = "I'd like to record this conversation for my personal notes. Only I can access it. Is that OK?";
const SCRIPT_TA = "இந்த உரையாடலை என் தனிப்பட்ட குறிப்புக்காக பதிவு செய்யலாமா? இது எனக்கு மட்டும் தான்.";

function pickMime(): string {
  for (const m of ["audio/webm;codecs=opus", "audio/mp4", "audio/ogg;codecs=opus", "audio/webm"]) {
    if (typeof MediaRecorder !== "undefined" && MediaRecorder.isTypeSupported(m)) return m;
  }
  return "";
}

export default function Recorder({ people }: { people: string[] }) {
  const [mode, setMode] = useState<"record" | "import">("record");
  const [kind, setKind] = useState<Kind>("in_person");
  const [title, setTitle] = useState("");
  const [consents, setConsents] = useState<Person[]>([{ name: "", method: "verbal_on_tape" }]);
  const [confirmed, setConfirmed] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [fileTime, setFileTime] = useState("");
  const [state, setState] = useState<"idle" | "recording" | "uploading">("idle");
  const [elapsed, setElapsed] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const rec = useRef<MediaRecorder | null>(null);
  const chunks = useRef<Blob[]>([]);
  const startedAt = useRef(0);
  const wake = useRef<{ release: () => Promise<void> } | null>(null);

  useEffect(() => {
    if (state !== "recording") return;
    const t = setInterval(() => setElapsed(Math.floor((Date.now() - startedAt.current) / 1000)), 500);
    return () => clearInterval(t);
  }, [state]);

  const filled = kind === "voice_note" ? [] : consents.filter((c) => c.name.trim());
  const meta = (source: "recorded" | "imported", at: number): ConsentInput => ({
    kind,
    source,
    startedAt: at,
    title: title || undefined,
    consents: filled,
  });
  const problem = consentProblem(meta("recorded", Date.now())) ?? (kind !== "voice_note" && !confirmed ? "Confirm consent first." : null);

  async function upload(blob: Blob, m: ConsentInput) {
    setState("uploading");
    const fd = new FormData();
    fd.append("audio", blob, (blob as File).name || "recording");
    fd.append("meta", JSON.stringify(m));
    const res = await fetch("/api/recordings", { method: "POST", body: fd });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
      setError(body.error || `Upload failed (${res.status})`);
      setState("idle");
      return;
    }
    window.location.href = `/r/${body.id}`;
  }

  async function start() {
    setError(null);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
      const mime = pickMime();
      const r = new MediaRecorder(stream, mime ? { mimeType: mime, audioBitsPerSecond: 32000 } : undefined);
      chunks.current = [];
      r.ondataavailable = (e) => e.data.size && chunks.current.push(e.data);
      r.onstop = () => {
        stream.getTracks().forEach((t) => t.stop());
        wake.current?.release().catch(() => {});
        const blob = new Blob(chunks.current, { type: (r.mimeType || "audio/webm").split(";")[0] });
        void upload(blob, meta("recorded", startedAt.current));
      };
      startedAt.current = Date.now();
      r.start(5000);
      rec.current = r;
      setElapsed(0);
      setState("recording");
      const nav = navigator as Navigator & { wakeLock?: { request: (t: "screen") => Promise<{ release: () => Promise<void> }> } };
      wake.current = (await nav.wakeLock?.request("screen").catch(() => null)) ?? null;
    } catch (e) {
      setError(e instanceof Error ? e.message : "Microphone not available");
    }
  }

  function importFile() {
    if (!file) return;
    const at = fileTime ? new Date(fileTime).getTime() : file.lastModified || Date.now();
    void upload(file, meta("imported", at));
  }

  const update = (i: number, p: Partial<Person>) => setConsents(consents.map((c, j) => (i === j ? { ...c, ...p } : c)));
  const busy = state !== "idle";

  return (
    <>
      <div className="row">
        <button className={mode === "record" ? "" : "secondary"} onClick={() => setMode("record")} disabled={busy}>Record now</button>
        <button className={mode === "import" ? "" : "secondary"} onClick={() => setMode("import")} disabled={busy}>Import file / call</button>
      </div>

      <div className="card">
        <div className="row">
          <label>Type </label>
          <select value={kind} onChange={(e) => setKind(e.target.value as Kind)} disabled={busy}>
            <option value="in_person">In person</option>
            <option value="phone_call">Phone call</option>
            <option value="voice_note">Voice note (just me)</option>
          </select>
          <input placeholder="Title (optional)" value={title} onChange={(e) => setTitle(e.target.value)} disabled={busy} />
        </div>
      </div>

      {kind !== "voice_note" && (
        <div className="card">
          <h2 style={{ marginTop: 0 }}>Consent</h2>
          <p className="muted">Ask before you record. Suggested words:</p>
          <p>“{SCRIPT_EN}”<br />“{SCRIPT_TA}”</p>
          <datalist id="people">{people.map((p) => <option key={p} value={p} />)}</datalist>
          {consents.map((c, i) => (
            <div className="row" key={i} style={{ marginBottom: 8 }}>
              <input list="people" placeholder="Name" value={c.name} onChange={(e) => update(i, { name: e.target.value })} disabled={busy} />
              <select value={c.method} onChange={(e) => update(i, { method: e.target.value as Person["method"] })} disabled={busy}>
                {CONSENT_METHODS.map((m) => <option key={m} value={m}>{METHOD_LABELS[m]}</option>)}
              </select>
              {consents.length > 1 && <button className="secondary" onClick={() => setConsents(consents.filter((_, j) => j !== i))} disabled={busy}>✕</button>}
            </div>
          ))}
          <button className="secondary" onClick={() => setConsents([...consents, { name: "", method: "verbal_on_tape" }])} disabled={busy}>+ Person</button>
          <label className="row" style={{ marginTop: 12 }}>
            <input type="checkbox" checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} disabled={busy} />
            Everyone speaking agreed to be recorded.
          </label>
        </div>
      )}

      <div className="card">
        {mode === "record" ? (
          state === "recording" ? (
            <div className="row">
              <button className="rec" onClick={() => rec.current?.stop()}>■ Stop</button>
              <span>● {Math.floor(elapsed / 60)}:{String(elapsed % 60).padStart(2, "0")}</span>
            </div>
          ) : (
            <button className="rec" onClick={start} disabled={!!problem || busy}>● Start recording</button>
          )
        ) : (
          <div className="row">
            <input type="file" accept="audio/*,.m4a,.amr,.3gp,.aac,.mp3,.wav,.ogg,.opus" onChange={(e) => setFile(e.target.files?.[0] ?? null)} disabled={busy} />
            <label className="muted">When <input type="datetime-local" value={fileTime} onChange={(e) => setFileTime(e.target.value)} disabled={busy} /></label>
            <button onClick={importFile} disabled={!file || !!problem || busy}>Import</button>
          </div>
        )}
        {problem && state === "idle" && <p className="muted">{problem}</p>}
        {state === "uploading" && <p>Encrypting and saving…</p>}
        {error && <p className="err">{error}</p>}
      </div>
    </>
  );
}
