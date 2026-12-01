import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import WebSocket from "ws";
import { prisma } from "../src/db.js";
import { Adapter } from "socket.io-adapter";
import { closeSocket, getIO, getSocketAdapter, initSocket, setSocketAdapter } from "../src/realtime/socket.js";
import { cleanup, expiredToken, makeActiveIncident, makeUser } from "./helpers.js";

/**
 * A malformed socket message used to reject inside an async listener → unhandled rejection
 * → Node exits. Speaks the Engine.IO v4 / Socket.IO v5 wire protocol over `ws` (no client lib installed).
 */
let server: Server;
let port = 0;
const rejections: unknown[] = [];
const onRejection = (r: unknown) => rejections.push(r);

beforeAll(async () => {
  process.on("unhandledRejection", onRejection);
  server = createServer();
  initSocket(server);
  await new Promise<void>((r) => server.listen(0, r));
  port = (server.address() as AddressInfo).port;
});

afterAll(async () => {
  process.off("unhandledRejection", onRejection);
  await closeSocket();
  await cleanup();
});

/** Connect with handshake auth; resolves with the CONNECT result and a helper to send events. */
function connect(auth: Record<string, unknown>) {
  return new Promise<{ ok: boolean; message?: string; ws: WebSocket; emit: (ev: string, data: unknown) => void }>((resolve, reject) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/socket.io/?EIO=4&transport=websocket`);
    const emit = (ev: string, data: unknown) => ws.send(`42${JSON.stringify([ev, data])}`);
    ws.on("message", (raw) => {
      const msg = raw.toString();
      if (msg.startsWith("0")) ws.send(`40${JSON.stringify(auth)}`); // engine open → socket.io CONNECT
      else if (msg === "2") ws.send("3"); // ping → pong
      else if (msg.startsWith("40")) resolve({ ok: true, ws, emit });
      else if (msg.startsWith("44")) resolve({ ok: false, message: JSON.parse(msg.slice(2)).message, ws, emit });
    });
    ws.on("error", reject);
  });
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe("socket hardening", () => {
  it("bad join:incident payloads never crash the process, and the socket keeps working", async () => {
    const { user, token } = await makeUser();
    const incident = await makeActiveIncident(user.id);
    const c = await connect({ token });
    expect(c.ok).toBe(true);

    for (const bad of [{ id: "x" }, { id: "not-a-uuid" }, "x", null, 42, { id: { $ne: 1 } }, [1, 2]]) {
      c.emit("join:incident", bad);
      c.emit("leave:incident", bad);
    }
    await sleep(300);
    expect(rejections).toEqual([]);
    expect(c.ws.readyState).toBe(WebSocket.OPEN);

    // Still serves a valid join afterwards (room membership itself is covered by canJoinIncident below).
    c.emit("join:incident", { id: incident.id });
    await sleep(150);
    expect(rejections).toEqual([]);
    expect(c.ws.readyState).toBe(WebSocket.OPEN);
    c.ws.close();
  });

  it("connect_error carries TOKEN_EXPIRED / TOKEN_REVOKED / UNAUTHORIZED", async () => {
    const { user, token } = await makeUser();
    const expired = await connect({ token: await expiredToken(user) });
    expect(expired).toMatchObject({ ok: false, message: "TOKEN_EXPIRED" });
    await prisma.user.update({ where: { id: user.id }, data: { tokenVersion: { increment: 1 } } });
    const revoked = await connect({ token });
    expect(revoked).toMatchObject({ ok: false, message: "TOKEN_REVOKED" });
    const garbage = await connect({ token: "garbage" });
    expect(garbage).toMatchObject({ ok: false, message: "UNAUTHORIZED" });
    const malformed = await connect({ token: 12345 });
    expect(malformed).toMatchObject({ ok: false, message: "UNAUTHORIZED" });
    for (const c of [expired, revoked, garbage, malformed]) c.ws.close();
    expect(rejections).toEqual([]);
  });
});

describe("canJoinIncident", async () => {
  const { canJoinIncident } = await import("../src/realtime/socket.js");
  it("owner and responder may join; others and bad ids may not", async () => {
    const { user: owner } = await makeUser();
    const { user: other } = await makeUser();
    const { user: responder } = await makeUser({ role: "RESPONDER" });
    const incident = await makeActiveIncident(owner.id);
    const as = (u: { id: string; role: "USER" | "RESPONDER"; name: string }) => ({ id: u.id, role: u.role, name: u.name });
    expect(await canJoinIncident(as(owner), { id: incident.id })).toBe(incident.id);
    expect(await canJoinIncident(as(responder), { id: incident.id })).toBe(incident.id);
    expect(await canJoinIncident(as(other), { id: incident.id })).toBeNull();
    expect(await canJoinIncident(as(owner), { id: "x" })).toBeNull();
    expect(await canJoinIncident(undefined, { id: incident.id })).toBeNull();
  });
});

describe("pluggable socket adapter abstraction", () => {
  it("allows registering and retrieving an adapter globally or per initSocket", async () => {
    class CustomTestAdapter extends Adapter {
      isCustom = true;
    }

    setSocketAdapter(CustomTestAdapter);
    expect(getSocketAdapter()).toBe(CustomTestAdapter);

    // Reset
    setSocketAdapter(null);
    expect(getSocketAdapter()).toBeNull();
  });

  it("attaches custom adapter and executes onClose lifecycle hook during shutdown", async () => {
    let closedCalled = false;
    class CustomTestAdapter extends Adapter {}

    const customServer = createServer();
    initSocket(customServer, {
      adapter: {
        adapter: CustomTestAdapter,
        onClose: async () => {
          closedCalled = true;
        },
      },
    });

    const io = getIO();
    expect(io).not.toBeNull();
    expect(io?.adapter()).toBe(CustomTestAdapter);

    await closeSocket();
    expect(closedCalled).toBe(true);
    expect(getIO()).toBeNull();
  });
});
