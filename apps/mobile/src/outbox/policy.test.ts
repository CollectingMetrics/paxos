import {
  bisect,
  cancelRowId,
  isSosUrgent,
  nextBatch,
  outboxBackoffDelay,
  planEviction,
  pointTtlCutoff,
  PRIORITY,
  shareEndRowId,
  sosRetryDelay,
  type OutboxKind,
  type OutboxRow,
  type PointMeta,
} from "./policy";

let seq = 0;
function row(kind: OutboxKind, recordedAt: number, extra: Partial<OutboxRow> = {}): OutboxRow {
  const id = extra.id ?? `${kind}-${++seq}`;
  const body =
    kind === "cancel"
      ? JSON.stringify({ incidentId: id.replace(/^cancel:/, "") })
      : kind === "share_end"
        ? JSON.stringify({ shareId: id.replace(/^share_end:/, "") })
        : JSON.stringify({ id });
  return {
    id,
    kind,
    priority: PRIORITY[kind],
    userId: "u1",
    mode: kind === "point" ? "SHARING" : null,
    body,
    recordedAt,
    attempts: 0,
    lastError: null,
    createdAt: recordedAt,
    ...extra,
  };
}

describe("nextBatch ordering", () => {
  it("sends incidents, then share_end, then points oldest-first", () => {
    const p1 = row("point", 300);
    const p0 = row("point", 100);
    const se = row("share_end", 50, { id: shareEndRowId("s1") });
    const inc = row("incident", 900, { id: "inc-1" });
    const rows = [p1, se, p0, inc];
    expect(nextBatch(rows)).toEqual({ kind: "incident", row: inc });
    expect(nextBatch([p1, se, p0])).toEqual({ kind: "share_end", row: se, shareId: "s1" });
    expect(nextBatch([p1, p0])).toEqual({ kind: "points", rows: [p0, p1] });
    expect(nextBatch([])).toBeNull();
  });

  it("orders multiple incidents oldest-first", () => {
    const a = row("incident", 200, { id: "a" });
    const b = row("incident", 100, { id: "b" });
    expect(nextBatch([a, b])).toMatchObject({ kind: "incident", row: { id: "b" } });
  });

  it("withholds a cancel while its incident row still exists", () => {
    const inc = row("incident", 100, { id: "inc-1" });
    const cancel = row("cancel", 200, { id: cancelRowId("inc-1") });
    const p = row("point", 50);
    // incident first
    expect(nextBatch([cancel, inc, p])).toMatchObject({ kind: "incident" });
    // incident skipped this run (rejected) → cancel still withheld, points go
    expect(nextBatch([cancel, inc, p], new Set(["inc-1"]))).toMatchObject({ kind: "points" });
    // incident acked (row gone) → cancel goes before share_end/points
    expect(nextBatch([cancel, p, row("share_end", 1)])).toEqual({ kind: "cancel", row: cancel, incidentId: "inc-1" });
  });

  it("a cancel for a different incident is not blocked", () => {
    const inc = row("incident", 100, { id: "inc-2" });
    const cancel = row("cancel", 200, { id: cancelRowId("inc-1") });
    expect(nextBatch([cancel, inc])).toMatchObject({ kind: "incident" });
    expect(nextBatch([cancel, inc], new Set(["inc-2"]))).toMatchObject({ kind: "cancel", incidentId: "inc-1" });
  });

  it("batches at most 50 points (configurable limit) and respects skip", () => {
    const points = Array.from({ length: 120 }, (_, i) => row("point", 1000 - i));
    const b = nextBatch(points);
    expect(b?.kind).toBe("points");
    const rows = (b as { rows: OutboxRow[] }).rows;
    expect(rows).toHaveLength(50);
    expect(rows[0]!.recordedAt).toBe(881); // oldest first
    expect(rows.every((r, i) => i === 0 || r.recordedAt >= rows[i - 1]!.recordedAt)).toBe(true);
    expect((nextBatch(points, new Set(), 10) as { rows: OutboxRow[] }).rows).toHaveLength(10);
    const skip = new Set(rows.map((r) => r.id));
    const next = nextBatch(points, skip) as { rows: OutboxRow[] };
    expect(next.rows.some((r) => skip.has(r.id))).toBe(false);
  });
});

describe("backoff", () => {
  const mid = () => 0.5;
  it("doubles from 1 s", () => {
    expect(outboxBackoffDelay(0, false, null, mid)).toBe(1000);
    expect(outboxBackoffDelay(1, false, null, mid)).toBe(2000);
    expect(outboxBackoffDelay(4, false, null, mid)).toBe(16_000);
  });
  it("caps at 60 s normally and 10 s when SOS-urgent", () => {
    expect(outboxBackoffDelay(20, false, null, mid)).toBe(60_000);
    expect(outboxBackoffDelay(20, true, null, mid)).toBe(10_000);
    expect(outboxBackoffDelay(2, true, null, mid)).toBe(4000);
  });
  it("jitter stays within 0.8–1.2", () => {
    expect(outboxBackoffDelay(20, false, null, () => 0)).toBe(48_000);
    expect(outboxBackoffDelay(20, false, null, () => 1)).toBe(72_000);
    expect(outboxBackoffDelay(20, true, null, () => 1)).toBe(12_000);
  });
  it("Retry-After overrides (clamped to 5 min)", () => {
    expect(outboxBackoffDelay(0, false, 7000, mid)).toBe(7000);
    expect(outboxBackoffDelay(9, true, 30_000, mid)).toBe(30_000);
    expect(outboxBackoffDelay(0, false, 3_600_000, mid)).toBe(300_000);
  });
  it("SOS urgent schedule +0,1,2,3,5,8,13 then 10 s", () => {
    expect([0, 1, 2, 3, 4, 5, 6, 7, 30].map((a) => sosRetryDelay(a, mid))).toEqual([
      0, 1000, 2000, 3000, 5000, 8000, 13_000, 10_000, 10_000,
    ]);
  });
});

describe("isSosUrgent", () => {
  it("is true with incident/cancel rows or SOS mode", () => {
    expect(isSosUrgent([row("point", 1)], "SHARING")).toBe(false);
    expect(isSosUrgent([row("point", 1)], "SOS")).toBe(true);
    expect(isSosUrgent([row("incident", 1)], "OFF")).toBe(true);
    expect(isSosUrgent([row("cancel", 1)], null)).toBe(true);
    expect(isSosUrgent([row("share_end", 1)], null)).toBe(false);
    expect(isSosUrgent({ incidents: 0, cancels: 1 }, "OFF")).toBe(true);
    expect(isSosUrgent({ incidents: 0, cancels: 0 }, undefined)).toBe(false);
  });
});

describe("planEviction", () => {
  const now = 10_000_000;
  const pt = (id: string, mode: PointMeta["mode"], ageMs: number): PointMeta => ({ id, mode, recordedAt: now - ageMs });

  it("evicts nothing under the cap", () => {
    expect(planEviction([pt("a", "SHARING", 1)], now, 5)).toEqual([]);
  });

  it("evicts the oldest SHARING points first, only as many as needed", () => {
    const pts = [
      pt("sos-old", "SOS", 60 * 60_000),
      pt("sh-1", "SHARING", 50 * 60_000),
      pt("sh-2", "SHARING", 40 * 60_000),
      pt("sh-3", "SHARING", 1000),
    ];
    expect(planEviction(pts, now, 2)).toEqual(["sh-1", "sh-2"]);
  });

  it("then thins SOS points older than 10 min keeping every 2nd, never recent SOS", () => {
    const old = Array.from({ length: 6 }, (_, i) => pt(`old-${i}`, "SOS", (60 - i) * 60_000)); // oldest first
    const recent = Array.from({ length: 4 }, (_, i) => pt(`new-${i}`, "SOS", i * 1000));
    const out = planEviction([...recent, ...old], now, 5); // 10 points, excess 5
    expect(out).toEqual(["old-1", "old-3", "old-5"]); // only 3 possible; the rest stays over cap
    expect(out.some((id) => id.startsWith("new-"))).toBe(false);
    expect(planEviction([...recent, ...old], now, 9)).toEqual(["old-1"]);
  });

  it("only point metadata is ever an input: incident/cancel rows can't be evicted", () => {
    // repo passes only kind='point' rows and its DELETE is guarded by kind='point' (see db.test.ts).
    expect(planEviction([], now, 0)).toEqual([]);
  });
});

describe("misc", () => {
  it("bisect splits in halves", () => {
    expect(bisect([1, 2, 3, 4, 5])).toEqual([
      [1, 2, 3],
      [4, 5],
    ]);
    expect(bisect([1])).toEqual([[1], []]);
  });
  it("TTL is 48 h", () => {
    expect(pointTtlCutoff(48 * 3_600_000 + 5)).toBe(5);
  });
});
