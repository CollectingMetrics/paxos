// One connection, one statement at a time.
//
// expo-sqlite's withExclusiveTransactionAsync runs on a SEPARATE connection. While it held the write lock, a write
// on the main connection (kv.set from the SOS persist, a location batch) failed with "database is locked": seen
// live during an SOS. This wrapper routes every statement through one FIFO mutex on the main connection and runs
// "exclusive" transactions as BEGIN IMMEDIATE … COMMIT on that same connection, inside the lock. Nothing else can
// interleave with a transaction, so there is never a second writer to collide with.
//
// Rule: inside `withExclusiveTransactionAsync(task)`, use only the `tx` passed to `task`. Calling the outer db (or
// the app `kv`) from inside a transaction would wait for the lock the transaction holds (deadlock).
import { createMutex, type Mutex } from "../lib/mutex";
import type { Db } from "./sqlite";

type AnyFn = (...args: unknown[]) => Promise<unknown>;

/** Wrap a connection so all statements and transactions run one at a time, in call order. */
export function serializeDb(raw: Db, mutex: Mutex = createMutex()): Db {
  const call =
    (name: "execAsync" | "runAsync" | "getFirstAsync" | "getAllAsync") =>
    (...args: unknown[]) =>
      mutex.run(() => (raw[name] as unknown as AnyFn).apply(raw, args));

  const serialized = {
    execAsync: call("execAsync"),
    runAsync: call("runAsync"),
    getFirstAsync: call("getFirstAsync"),
    getAllAsync: call("getAllAsync"),
    withExclusiveTransactionAsync: (task: (tx: unknown) => Promise<void>) =>
      mutex.run(async () => {
        await raw.execAsync("BEGIN IMMEDIATE");
        try {
          await task(raw);
          await raw.execAsync("COMMIT");
        } catch (e) {
          try {
            await raw.execAsync("ROLLBACK");
          } catch {
            /* the failed statement may already have rolled back */
          }
          throw e;
        }
      }),
  };
  return serialized as unknown as Db;
}
