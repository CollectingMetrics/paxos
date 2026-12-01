/**
 * Property tests for the live trail (bugs: trails lost on map reloads; live updates and
 * reconnects). Points reach the page in any order: REST history, socket pushes, replays after a reconnect.
 */
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { mergeTrail, TRAIL_MAX } from "./types";

type P = { recordedAt: string; lat: number };
const point = fc
  .integer({ min: 0, max: 86_400_000 })
  .map((ms): P => ({ recordedAt: new Date(1_800_000_000_000 + ms).toISOString(), lat: ms / 1e6 }));
const points = fc.uniqueArray(point, { selector: (p) => p.recordedAt, maxLength: 80 });

/** Split `items` into consecutive chunks at the given cut positions. */
function chunk<T>(items: T[], cuts: number[]): T[][] {
  const at = [...new Set(cuts.map((c) => c % (items.length + 1)))].sort((a, b) => a - b);
  const out: T[][] = [];
  let prev = 0;
  for (const c of [...at, items.length]) {
    out.push(items.slice(prev, c));
    prev = c;
  }
  return out;
}

const sorted = (ps: P[]) => [...ps].sort((a, b) => (a.recordedAt < b.recordedAt ? -1 : 1));

describe("mergeTrail", () => {
  it("however the points arrive (order, batches, replays), the trail is the same time-ordered list", () => {
    fc.assert(
      fc.property(points, fc.array(fc.nat(), { maxLength: 6 }), fc.array(fc.nat(), { maxLength: 10 }), (ps, cuts, replays) => {
        const shuffled = fc.sample(fc.shuffledSubarray(ps, { minLength: ps.length, maxLength: ps.length }), { numRuns: 1, seed: cuts.length })[0]!;
        const batches = chunk(shuffled, cuts);
        // A reconnect replays some batch that was already merged.
        for (const r of replays) if (batches.length) batches.push(batches[r % batches.length]!);
        const trail = batches.reduce<P[]>((acc, b) => mergeTrail(acc, b), []);
        expect(trail).toEqual(sorted(ps));
      }),
    );
  });

  it("merging a trail into itself changes nothing", () => {
    fc.assert(
      fc.property(points, (ps) => {
        const t = mergeTrail([], sorted(ps));
        expect(mergeTrail(t, t)).toEqual(t);
      }),
    );
  });

  it("never holds more than TRAIL_MAX points, and keeps the newest ones", () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 600 }), fc.integer({ min: 1, max: 600 }), (extra, batch) => {
        const all = Array.from({ length: TRAIL_MAX + extra }, (_, i) => ({ recordedAt: new Date(1_800_000_000_000 + i * 1000).toISOString(), lat: i }));
        let trail: P[] = [];
        for (let i = 0; i < all.length; i += batch) trail = mergeTrail(trail, all.slice(i, i + batch));
        expect(trail.length).toBe(Math.min(all.length, TRAIL_MAX));
        expect(trail.at(-1)).toEqual(all.at(-1));
      }),
      { numRuns: 25 },
    );
  });
});
