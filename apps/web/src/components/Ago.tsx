import { useEffect, useState, type ReactNode } from "react";

/**
 * One shared 1 s clock for every "x s ago" label. Only components that call `useNow` re-render
 * each second; the page (and the map) don't.
 */
const subscribers = new Set<(now: number) => void>();
let timer: ReturnType<typeof setInterval> | null = null;

function subscribe(fn: (now: number) => void) {
  subscribers.add(fn);
  if (!timer) {
    timer = setInterval(() => {
      const now = Date.now();
      subscribers.forEach((s) => s(now));
    }, 1000);
  }
  return () => {
    subscribers.delete(fn);
    if (subscribers.size === 0 && timer) {
      clearInterval(timer);
      timer = null;
    }
  };
}

export function useNow(): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => subscribe(setNow), []);
  return now;
}

/** A leaf that re-renders every second: `<Ago render={(now) => …} />`. */
export function Ago({ render }: { render: (now: number) => ReactNode }) {
  const now = useNow();
  return <>{render(now)}</>;
}
