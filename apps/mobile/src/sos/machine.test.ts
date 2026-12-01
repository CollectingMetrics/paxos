import { INITIAL_MACHINE_STATE, sosReducer } from "./machine";

describe("SOS State Machine", () => {
  it("transitions IDLE -> QUEUED on TRIGGER", () => {
    const s1 = sosReducer(INITIAL_MACHINE_STATE, { type: "TRIGGER" });
    expect(s1.phase).toBe("QUEUED");
    expect(s1.serverAcked).toBe(false);
  });

  it("guards against double trigger", () => {
    const s1 = sosReducer(INITIAL_MACHINE_STATE, { type: "TRIGGER" });
    const s2 = sosReducer(s1, { type: "TRIGGER" });
    expect(s2).toBe(s1);
  });

  it("transitions QUEUED -> PENDING on SERVER_ACK", () => {
    const s1 = sosReducer(INITIAL_MACHINE_STATE, { type: "TRIGGER" });
    const s2 = sosReducer(s1, { type: "SERVER_ACK", status: "PENDING", graceUntil: "2026-10-07T18:00:05.000Z" });
    expect(s2.phase).toBe("PENDING");
    expect(s2.status).toBe("PENDING");
    expect(s2.serverAcked).toBe(true);
    expect(s2.graceUntil).toBe("2026-10-07T18:00:05.000Z");
  });

  it("transitions PENDING -> ACTIVE on GRACE_EXPIRED", () => {
    const s1 = sosReducer(INITIAL_MACHINE_STATE, { type: "TRIGGER" });
    const s2 = sosReducer(s1, { type: "SERVER_ACK", status: "PENDING", graceUntil: "2026-10-07T18:00:05.000Z" });
    const s3 = sosReducer(s2, { type: "GRACE_EXPIRED" });
    expect(s3.phase).toBe("ACTIVE");
    expect(s3.status).toBe("ACTIVE");
  });

  it("handles cancel before request leaves phone as CANCELLED_LOCAL", () => {
    const s1 = sosReducer(INITIAL_MACHINE_STATE, { type: "TRIGGER" });
    const s2 = sosReducer(s1, { type: "CANCEL_REQUESTED", hasLeftPhone: false });
    expect(s2.phase).toBe("CANCELLED_LOCAL");
    expect(s2.status).toBe("CANCELLED");
  });

  it("handles cancel after request in flight as CANCEL_QUEUED -> CANCELLED", () => {
    const s1 = sosReducer(INITIAL_MACHINE_STATE, { type: "TRIGGER" });
    const s2 = sosReducer(s1, { type: "CANCEL_REQUESTED", hasLeftPhone: true });
    expect(s2.phase).toBe("CANCEL_QUEUED");

    const s3 = sosReducer(s2, { type: "SERVER_CANCEL_ACK", status: "CANCELLED" });
    expect(s3.phase).toBe("CANCELLED");
    expect(s3.status).toBe("CANCELLED");
  });

  it("prevents status regressions from out-of-order packets", () => {
    const s1 = sosReducer(INITIAL_MACHINE_STATE, { type: "TRIGGER" });
    const s2 = sosReducer(s1, { type: "SERVER_UPDATE", status: "EN_ROUTE" });
    expect(s2.status).toBe("EN_ROUTE");

    // Out of order packet saying ACTIVE
    const s3 = sosReducer(s2, { type: "SERVER_UPDATE", status: "ACTIVE" });
    expect(s3.status).toBe("EN_ROUTE"); // ignored regression!
  });

  it("GRACE_EXPIRED without a server ack never claims ACTIVE", () => {
    const s1 = sosReducer(INITIAL_MACHINE_STATE, { type: "TRIGGER" });
    expect(sosReducer(s1, { type: "GRACE_EXPIRED" })).toBe(s1);
  });

  it("an open server status never undoes a queued cancel; terminal does", () => {
    const s1 = sosReducer(INITIAL_MACHINE_STATE, { type: "TRIGGER" });
    const s2 = sosReducer(s1, { type: "SERVER_ACK", status: "PENDING", graceUntil: "x" });
    const s3 = sosReducer(s2, { type: "CANCEL_REQUESTED", hasLeftPhone: true });
    const s4 = sosReducer(s3, { type: "SERVER_UPDATE", status: "PENDING" });
    expect(s4.phase).toBe("CANCEL_QUEUED");
    expect(sosReducer(s4, { type: "SERVER_UPDATE", status: "CANCELLED" }).phase).toBe("CANCELLED");
  });

  it("SERVER_ACK during CANCEL_QUEUED records the ack but keeps cancelling", () => {
    const s1 = sosReducer(INITIAL_MACHINE_STATE, { type: "TRIGGER" });
    const s2 = sosReducer(s1, { type: "CANCEL_REQUESTED", hasLeftPhone: true });
    const s3 = sosReducer(s2, { type: "SERVER_ACK", status: "PENDING", graceUntil: "g" });
    expect(s3).toMatchObject({ phase: "CANCEL_QUEUED", serverAcked: true, graceUntil: "g" });
  });

  it("SERVER_CANCEL_ACK with null status (404/409) resolves by what the server last said", () => {
    const pending = sosReducer(sosReducer(INITIAL_MACHINE_STATE, { type: "TRIGGER" }), { type: "SERVER_ACK", status: "PENDING", graceUntil: "g" });
    expect(sosReducer(pending, { type: "SERVER_CANCEL_ACK", status: null }).phase).toBe("CANCELLED");
    const active = sosReducer(pending, { type: "GRACE_EXPIRED" });
    expect(sosReducer(active, { type: "SERVER_CANCEL_ACK", status: null }).phase).toBe("RESOLVED");
  });

  it("CANCELLED_LOCAL ignores late server updates (nothing left the phone)", () => {
    const s1 = sosReducer(sosReducer(INITIAL_MACHINE_STATE, { type: "TRIGGER" }), { type: "CANCEL_REQUESTED", hasLeftPhone: false });
    expect(sosReducer(s1, { type: "SERVER_UPDATE", status: "ACTIVE" })).toBe(s1);
  });

  // Found by the property tests in src/properties.test.ts.
  it("a server-confirmed SOS is never cancelled 'locally', even if a caller says it never left the phone", () => {
    const acked = sosReducer(INITIAL_MACHINE_STATE, { type: "SERVER_UPDATE", status: "PENDING" });
    const s = sosReducer(acked, { type: "CANCEL_REQUESTED", hasLeftPhone: false });
    expect(s.phase).toBe("CANCEL_QUEUED");
  });

  it("a late SOS acknowledgement never moves a queued cancel's status backwards", () => {
    let s = sosReducer(INITIAL_MACHINE_STATE, { type: "SERVER_UPDATE", status: "EN_ROUTE" });
    s = sosReducer(s, { type: "CANCEL_REQUESTED", hasLeftPhone: true });
    s = sosReducer(s, { type: "SERVER_ACK", status: "PENDING", graceUntil: "2026-01-01T00:00:05Z" });
    expect(s.phase).toBe("CANCEL_QUEUED");
    expect(s.status).toBe("EN_ROUTE");
  });
});
