/**
 * Fixed-window hit counter keyed by string (an IP, a socket id). Used where express-rate-limit can't run:
 * Socket.io handshakes and socket events. In memory, so it assumes one server instance (see render.yaml).
 */
export function createWindowCounter(limit: number, windowMs: number, now: () => number = Date.now) {
  let windowStart = now();
  let hits = new Map<string, number>();

  const roll = () => {
    const t = now();
    if (t - windowStart >= windowMs) {
      windowStart = t;
      hits = new Map(); // drop every key from the old window, so memory never grows past one window of clients
    }
  };

  return {
    /** Records a hit. Returns false once `key` has used up this window's budget. */
    hit(key: string): boolean {
      roll();
      const n = (hits.get(key) ?? 0) + 1;
      hits.set(key, n);
      return n <= limit;
    },
    size: () => hits.size,
  };
}
