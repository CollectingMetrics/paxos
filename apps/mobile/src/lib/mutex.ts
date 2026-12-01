/**
 * Single-flight: while a run is in progress, further callers get the SAME promise instead of starting a new run.
 * Used for outbox flushes so the task, the timer and the UI never send concurrently.
 */
export function singleFlight<T>(fn: () => Promise<T>): () => Promise<T> {
  let running: Promise<T> | null = null;
  return () => {
    if (!running) {
      running = fn().finally(() => {
        running = null;
      });
    }
    return running;
  };
}

export interface Mutex {
  /** Run `fn` once every earlier run has settled (FIFO). A failed run never blocks the queue. Not re-entrant. */
  run<T>(fn: () => Promise<T>): Promise<T>;
}

/** Async FIFO lock (serialises every statement on the one SQLite connection). */
export function createMutex(): Mutex {
  let tail: Promise<unknown> = Promise.resolve();
  return {
    run<T>(fn: () => Promise<T>): Promise<T> {
      const result = tail.then(() => fn());
      tail = result.catch(() => undefined);
      return result;
    },
  };
}
