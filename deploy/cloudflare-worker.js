// Proxies phonon.quarks.stream to Phonon (port 8090) through Tailscale Funnel on :443 under /phonon.
// Funnel: tailscale funnel --bg --set-path /phonon http://127.0.0.1:8090  (Funnel strips the /phonon prefix)
const HOST = "https://partha-hp-prodesk-600-g2-mt.tail118042.ts.net";
const PREFIX = "/phonon";
const ORIGIN = HOST + PREFIX;
export default {
  async fetch(req) {
    const url = new URL(req.url);
    const headers = new Headers(req.headers);
    headers.delete("host");
    const origin = headers.get("origin");
    if (origin && origin !== "null") headers.set("origin", HOST);
    const res = await fetch(ORIGIN + url.pathname + url.search, {
      method: req.method,
      headers,
      body: req.method === "GET" || req.method === "HEAD" ? undefined : req.body,
      redirect: "manual",
    });
    const out = new Response(res.body, res);
    let loc = out.headers.get("location");
    if (loc) {
      if (loc.startsWith(HOST)) loc = loc.slice(HOST.length) || "/";
      if (loc === PREFIX || loc.startsWith(PREFIX + "/")) loc = loc.slice(PREFIX.length) || "/";
      out.headers.set("location", loc);
    }
    return out;
  },
};
