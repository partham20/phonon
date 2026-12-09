/** 303 redirect with a relative Location, so it works behind any reverse proxy. */
export function seeOther(path: string): Response {
  return new Response(null, { status: 303, headers: { location: path } });
}
