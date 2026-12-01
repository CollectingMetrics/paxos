import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import WebSocket from "ws";
import { clientIp, closeSocket, getIO, initSocket } from "../src/realtime/socket.js";
import { cleanup, makeActiveIncident, makeUser } from "./helpers.js";

let server: Server;
let port = 0;

beforeAll(async () => {
  server = createServer();
  initSocket(server, { handshakesPerMinute: 2, eventsPerMinute: 3 });
  await new Promise<void>((r) => server.listen(0, r));
  port = (server.address() as AddressInfo).port;
});

afterAll(async () => {
  await closeSocket();
  await new Promise<void>((r) => server.close(() => r()));
  await cleanup();
});

/** Opens a raw Socket.IO connection. Resolves "refused" when the HTTP upgrade is rejected. */
function connect(ip: string, auth: Record<string, unknown> = {}) {
  return new Promise<{ ok: boolean; ws?: WebSocket; emit?: (ev: string, data: unknown) => void }>((resolve) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/socket.io/?EIO=4&transport=websocket`, { headers: { "X-Forwarded-For": ip } });
    const emit = (ev: string, data: unknown) => ws.send(`42${JSON.stringify([ev, data])}`);
    ws.on("unexpected-response", () => resolve({ ok: false }));
    ws.on("error", () => resolve({ ok: false }));
    ws.on("message", (raw) => {
      const msg = raw.toString();
      if (msg.startsWith("0")) ws.send(`40${JSON.stringify(auth)}`);
      else if (msg.startsWith("40")) resolve({ ok: true, ws, emit });
      else if (msg.startsWith("44")) resolve({ ok: true, ws, emit });
    });
  });
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe("socket abuse limits", () => {
  it("refuses new connections from one IP past the per-minute budget, other IPs unaffected", async () => {
    const a = await connect("198.51.100.1");
    const b = await connect("198.51.100.1");
    const c = await connect("198.51.100.1");
    const d = await connect("198.51.100.2");
    expect([a.ok, b.ok, c.ok, d.ok]).toEqual([true, true, false, true]);
    for (const s of [a, b, d]) s.ws?.close();
  });

  it("drops join events past the per-socket budget", async () => {
    const { user, token } = await makeUser();
    const incident = await makeActiveIncident(user.id);
    const s = await connect("198.51.100.3", { token });
    expect(s.ok).toBe(true);
    for (let i = 0; i < 3; i++) s.emit?.("join:incident", { id: "not-a-uuid" });
    s.emit?.("join:incident", { id: incident.id });
    await sleep(300);
    expect(await getIO()!.in(`incident:${incident.id}`).fetchSockets()).toHaveLength(0);
    s.ws?.close();
  });

  it("reads the client IP the same way Express does behind one proxy", () => {
    const req = (xff?: string) => ({ headers: xff ? { "x-forwarded-for": xff } : {}, socket: { remoteAddress: "10.0.0.9" } });
    expect(clientIp(req("1.1.1.1, 2.2.2.2") as never)).toBe("2.2.2.2");
    expect(clientIp(req() as never)).toBe("10.0.0.9");
  });
});
