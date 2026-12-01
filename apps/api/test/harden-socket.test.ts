import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { SignJWT } from "jose";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import WebSocket from "ws";
import { prisma } from "../src/db.js";
import { env } from "../src/env.js";
import { randomToken, sha256 } from "../src/lib/tokens.js";
import { emitShareEnded } from "../src/modules/incidents/realtime.js";
import { closeSocket, disconnectUserSockets, emitTo, initSocket } from "../src/realtime/socket.js";
import { cleanup, makeUser } from "./helpers.js";

/** cookie handshake disconnect at JWT exp / on logout share room left on share end. */
let server: Server;
let port = 0;

beforeAll(async () => {
  server = createServer();
  initSocket(server);
  await new Promise<void>((r) => server.listen(0, r));
  port = (server.address() as AddressInfo).port;
});
afterAll(async () => {
  await closeSocket();
  await cleanup();
});

type Conn = { ok: boolean; message?: string; ws: WebSocket; events: [string, unknown][]; closed: Promise<void> };
function connect(auth: Record<string, unknown>, headers: Record<string, string> = {}) {
  return new Promise<Conn>((resolve, reject) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/socket.io/?EIO=4&transport=websocket`, { headers });
    const events: [string, unknown][] = [];
    const closed = new Promise<void>((r) => ws.on("close", () => r()));
    ws.on("message", (raw) => {
      const msg = raw.toString();
      if (msg.startsWith("0")) ws.send(`40${JSON.stringify(auth)}`);
      else if (msg === "2") ws.send("3");
      else if (msg.startsWith("40")) resolve({ ok: true, ws, events, closed });
      else if (msg.startsWith("44")) resolve({ ok: false, message: JSON.parse(msg.slice(2)).message, ws, events, closed });
      else if (msg.startsWith("42")) events.push(JSON.parse(msg.slice(2)) as [string, unknown]);
    });
    ws.on("error", reject);
  });
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const closedWithin = (c: Conn, ms: number) => Promise.race([c.closed.then(() => true), sleep(ms).then(() => false)]);

describe("socket session hardening", () => {
  it("the st_session cookie authenticates the handshake", async () => {
    const { user, token } = await makeUser({ role: "RESPONDER" });
    const c = await connect({}, { cookie: `other=1; st_session=${encodeURIComponent(token)}` });
    expect(c.ok).toBe(true);
    await sleep(50);
    emitTo(["responders"], "ping:test", { n: 1 });
    await sleep(50);
    expect(c.events.some(([e]) => e === "ping:test")).toBe(true);
    c.ws.close();
    expect(user.role).toBe("RESPONDER");
  });

  it("a bad cookie is refused like a bad bearer", async () => {
    const c = await connect({}, { cookie: "st_session=not-a-jwt" });
    expect(c.ok).toBe(false);
    expect(c.message).toBe("UNAUTHORIZED");
    c.ws.close();
  });

  it("a socket is disconnected when its JWT expires", async () => {
    const { user } = await makeUser();
    const short = await new SignJWT({ role: "USER", name: user.name, tv: 0 })
      .setProtectedHeader({ alg: "HS256" })
      .setSubject(user.id)
      .setIssuedAt()
      .setExpirationTime(Math.floor(Date.now() / 1000) + 2)
      .sign(new TextEncoder().encode(env.JWT_SECRET));
    const c = await connect({ token: short });
    expect(c.ok).toBe(true);
    expect(await closedWithin(c, 3500)).toBe(true);
  });

  it("logout disconnects every socket of that account", async () => {
    const { user, token } = await makeUser();
    const c = await connect({ token });
    expect(c.ok).toBe(true);
    await sleep(50);
    disconnectUserSockets(user.id);
    expect(await closedWithin(c, 1000)).toBe(true);
  });

  it("when a share ends, its guardian socket stops receiving events", async () => {
    const { user } = await makeUser();
    const shareToken = randomToken();
    const share = await prisma.shareSession.create({
      data: { userId: user.id, tokenHash: sha256(shareToken), expiresAt: new Date(Date.now() + 3600_000) },
    });
    const c = await connect({ shareToken });
    expect(c.ok).toBe(true);
    await sleep(50);
    emitTo([`share:${share.id}`], "location", { n: 1 });
    await sleep(50);
    emitShareEnded(share.id);
    await sleep(50);
    emitTo([`share:${share.id}`], "location", { n: 2 });
    await sleep(100);
    const names = c.events.map(([e]) => e);
    expect(names).toEqual(["location", "share:ended"]);
    c.ws.close();
  });
});
