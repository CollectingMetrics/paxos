import { api } from "./api";

/**
 * Guardian links (/t/:token) are opened on phones, often over slow mobile data. The page's own request would only
 * start after its chunk loads and React reveals the lazy route (React holds that back for up to ~300 ms), so the
 * entry script starts the request at once and the page takes the answer from here.
 */
let early: { token: string; response: Promise<unknown> } | null = null;

export function startEarlyTrack(pathname: string) {
  const m = /^\/t\/([^/?#]+)/.exec(pathname);
  if (!m) return;
  let token: string;
  try {
    token = decodeURIComponent(m[1]!);
  } catch {
    return; // malformed link: the page shows "Link not valid" on its own request
  }
  const response = api(`/public/track/${encodeURIComponent(token)}`);
  response.catch(() => {}); // the page awaits and handles it; never an unhandled rejection
  early = { token, response };
}

/** The early answer for this token, handed out once. Every later load goes to the network as usual. */
export function takeEarlyTrack<T>(token: string): Promise<T> | null {
  if (!early || early.token !== token) return null;
  const { response } = early;
  early = null;
  return response as Promise<T>;
}
