import type { Server as HttpServer, IncomingMessage } from "node:http";
import { Server, type ServerOptions, type Socket } from "socket.io";
import { z } from "zod";
import { prisma } from "../db.js";
import { env, isProd } from "../env.js";
import { logger } from "../lib/logger.js";
import { createWindowCounter } from "../lib/windowCounter.js";
import { readCookie, SESSION_COOKIE } from "../lib/cookies.js";
import { authenticate } from "../lib/session.js";
import { type AuthUser, sha256 } from "../lib/tokens.js";

/**
 * Real-time is server → client only. Every state change goes through REST;
 * sockets just broadcast the result to the right rooms.
 *
 * Rooms:
 * user:<userId> the user's own app
 * responders every responder dashboard
 * share:<shareId> guardian live page (non-SOS sharing or SOS link)
 * incident:<id> everyone allowed to watch an incident
 *
 * Socket.io never awaits listeners, so every handler validates its payload with zod and
 * catches its own errors. A malformed message can never become an unhandled rejection.
 * `connect_error.message` is TOKEN_EXPIRED | TOKEN_REVOKED | UNAUTHORIZED (or SHARE_EXPIRED for share links).
 */
interface SocketData {
  user?: AuthUser;
  shareId?: string;
  /** Epoch ms at which this socket's authorization ends (JWT exp or share expiry). */
  expiresAt?: number;
}

/** Every JWT socket also joins `session:<userId>`, so logout / account deletion can disconnect them all. */
const sessionRoom = (userId: string) => `session:${userId}`;
/** setTimeout's ceiling (~24.8 days); JWTs live 7 days, shares at most 24 h. */
const MAX_TIMER_MS = 2_147_483_647;

const HandshakeAuth = z.object({ token: z.string().min(1).max(4096).optional(), shareToken: z.string().min(16).max(128).optional() });
export const IncidentRoomPayload = z.object({ id: z.uuid() });

/**
 * Pluggable adapter abstraction for Socket.io clustering and horizontal scaling.
 *
 * In a multi-instance production environment, attach @socket.io/redis-adapter or
 * @socket.io/redis-streams-adapter so room broadcasts (`emitTo`), socket disconnects
 * (`disconnectUserSockets`), and room leaves (`leaveRoom`) synchronize across all API nodes.
 *
 * Example attachment:
 * ```ts
 * import { createAdapter } from "@socket.io/redis-adapter";
 * import { createClient } from "redis";
 *
 * const pubClient = createClient({ url: process.env.REDIS_URL });
 * const subClient = pubClient.duplicate;
 * await Promise.all([pubClient.connect, subClient.connect]);
 *
 * initSocket(httpServer, {
 * adapter: {
 * adapter: createAdapter(pubClient, subClient),
 * onClose: async => {
 * await Promise.all([pubClient.quit, subClient.quit]);
 * },
 * },
 * });
 * ```
 */
export type SocketAdapterConstructor = NonNullable<ServerOptions["adapter"]>;

export interface SocketAdapterLifecycle {
  /** The adapter constructor/factory to pass to Socket.io */
  adapter: SocketAdapterConstructor;
  /** Optional teardown hook called during graceful shutdown (e.g. quit Redis pub/sub clients) */
  onClose?: () => Promise<void> | void;
}

export type PluggableSocketAdapter = SocketAdapterConstructor | SocketAdapterLifecycle;

export interface SocketInitOptions {
  /** Pluggable adapter (e.g. Redis adapter for multi-instance scaling) */
  adapter?: PluggableSocketAdapter;
  /** New connections allowed per client IP per minute (default 60). */
  handshakesPerMinute?: number;
  /** join/leave events allowed per socket per minute (default 60). Extra events are dropped. */
  eventsPerMinute?: number;
}

/**
 * The client IP as Express sees it with `trust proxy` = 1: the last X-Forwarded-For entry (added by the
 * one proxy we trust, Render's), else the TCP peer.
 */
export function clientIp(req: IncomingMessage): string {
  const xff = req.headers["x-forwarded-for"];
  const list = (Array.isArray(xff) ? xff.join(",") : (xff ?? "")).split(",").map((p) => p.trim()).filter(Boolean);
  return list.at(-1) ?? req.socket.remoteAddress ?? "unknown";
}

let configuredAdapter: PluggableSocketAdapter | null = null;
let activeAdapterLifecycle: SocketAdapterLifecycle | null = null;

/**
 * Register a pluggable adapter for Socket.io clustering (e.g. @socket.io/redis-adapter).
 * Can be called before `initSocket` or passed directly to `initSocket(server, { adapter })`.
 */
export function setSocketAdapter(adapter: PluggableSocketAdapter | null) {
  configuredAdapter = adapter;
}

export function getSocketAdapter(): PluggableSocketAdapter | null {
  return configuredAdapter;
}

let io: Server | null = null;

export function getIO(): Server | null {
  return io;
}

/** Wrap a socket handler so neither a throw nor a rejection can escape (exported for tests). */
export function safeHandler<A extends unknown[]>(name: string, fn: (...args: A) => unknown) {
  return (...args: A) => {
    try {
      const out = fn(...args);
      if (out && typeof (out as Promise<unknown>).catch === "function") {
        (out as Promise<unknown>).catch((err: unknown) => logger.warn({ err, handler: name }, "socket handler failed"));
      }
    } catch (err) {
      logger.warn({ err, handler: name }, "socket handler failed");
    }
  };
}

/** Owner, or a responder once the incident was activated, may watch an incident. Bad ids are ignored, never thrown. */
export async function canJoinIncident(user: AuthUser | undefined, payload: unknown): Promise<string | null> {
  if (!user) return null;
  const parsed = IncidentRoomPayload.safeParse(payload);
  if (!parsed.success) return null;
  const incident = await prisma.incident.findUnique({
    where: { id: parsed.data.id },
    select: { userId: true, status: true, activatedAt: true },
  });
  if (!incident) return null;
  if (incident.userId === user.id) return parsed.data.id;
  // Responders never watch an incident that hasn't passed its grace window (PENDING / cancelled in grace).
  return user.role === "RESPONDER" && incident.status !== "PENDING" && incident.activatedAt ? parsed.data.id : null;
}

/**
 * Same rule as the HTTP CORS policy. In production a browser handshake must come from PUBLIC_URL's
 * origin; requests without an Origin header (native clients, server-to-server) are allowed, since they carry
 * their own bearer token and no ambient cookie. Development allows any origin.
 */
export function originAllowed(origin: string | undefined, prod: boolean, publicUrl: string): boolean {
  if (!prod || !origin) return true;
  try {
    return new URL(origin).origin === new URL(publicUrl).origin;
  } catch {
    return false;
  }
}

export function initSocket(server: HttpServer, options?: SocketInitOptions) {
  const chosen = options?.adapter ?? configuredAdapter;
  const adapterConstructor = chosen
    ? typeof chosen === "function"
      ? chosen
      : chosen.adapter
    : undefined;
  activeAdapterLifecycle = chosen && typeof chosen === "object" && "adapter" in chosen ? chosen : null;

  const handshakes = createWindowCounter(options?.handshakesPerMinute ?? 60, 60_000);
  const events = createWindowCounter(options?.eventsPerMinute ?? 60, 60_000);

  io = new Server(server, {
    cors: { origin: isProd ? [new URL(env.PUBLIC_URL).origin] : true },
    // `cors` only covers HTTP long-polling; check the Origin of every handshake (WebSocket too).
    allowRequest: (req, cb) => {
      if (!originAllowed(req.headers.origin, isProd, env.PUBLIC_URL)) return cb(null, false);
      // Engine.IO calls this for the handshake and for each long-polling request; count new connections only.
      const isNew = !new URL(req.url ?? "/", "http://x").searchParams.has("sid");
      cb(null, !isNew || handshakes.hit(clientIp(req)));
    },
    serveClient: false,
    ...(adapterConstructor ? { adapter: adapterConstructor } : {}),
  });

  io.use((socket, next) => {
    (async () => {
      const parsed = HandshakeAuth.safeParse(socket.handshake.auth ?? {});
      if (!parsed.success) return next(new Error("UNAUTHORIZED"));
      const auth = parsed.data;
      // The web dashboard authenticates with the HttpOnly st_session cookie (same-origin handshake).
      const token = auth.token ?? readCookie(socket.handshake.headers.cookie, SESSION_COOKIE);
      if (token) {
        const result = await authenticate(token);
        if (!result.ok) return next(new Error(result.code));
        const data = socket.data as SocketData;
        data.user = { id: result.user.id, role: result.user.role, name: result.user.name };
        data.expiresAt = result.exp * 1000;
        return next();
      }
      if (auth.shareToken) {
        const share = await prisma.shareSession.findUnique({
          where: { tokenHash: sha256(auth.shareToken) },
          select: { id: true, endedAt: true, expiresAt: true },
        });
        if (!share || share.endedAt || share.expiresAt < new Date()) return next(new Error("SHARE_EXPIRED"));
        const data = socket.data as SocketData;
        data.shareId = share.id;
        data.expiresAt = share.expiresAt.getTime();
        return next();
      }
      next(new Error("UNAUTHORIZED"));
    })().catch((err: unknown) => {
      logger.warn({ err }, "socket handshake failed");
      next(new Error("UNAVAILABLE"));
    });
  });

  io.on(
    "connection",
    safeHandler("connection", async (socket: Socket) => {
      const data = socket.data as SocketData;

      // Register listeners first (synchronously), so nothing the client sends is lost while we join rooms.
      socket.on(
        "join:incident",
        safeHandler("join:incident", async (payload: unknown) => {
          if (!events.hit(socket.id)) return;
          const id = await canJoinIncident(data.user, payload);
          if (id) await socket.join(`incident:${id}`);
        }),
      );
      socket.on(
        "leave:incident",
        safeHandler("leave:incident", async (payload: unknown) => {
          if (!events.hit(socket.id)) return;
          const parsed = IncidentRoomPayload.safeParse(payload);
          if (parsed.success) await socket.leave(`incident:${parsed.data.id}`);
        }),
      );

      // A socket never outlives its token or share link.
      if (data.expiresAt) {
        const t = setTimeout(() => socket.disconnect(true), Math.min(MAX_TIMER_MS, Math.max(0, data.expiresAt - Date.now())));
        t.unref?.();
        socket.once("disconnect", () => clearTimeout(t));
      }

      if (data.user) {
        await socket.join([data.user.role === "RESPONDER" ? "responders" : `user:${data.user.id}`, sessionRoom(data.user.id)]);
      }
      // Guardian pages join only their share room: `incident:<id>` carries private events (delivery rows,
      // responder notes), the share room gets the public allowlist. Locations go to share rooms.
      if (data.shareId) await socket.join(`share:${data.shareId}`);
    }),
  );

  logger.info("socket.io ready");
  return io;
}

/** Emit to one or more rooms (deduplicated by socket.io). No-op before init (e.g. in tests). */
export function emitTo(rooms: string[], event: string, payload: unknown) {
  if (!io || rooms.length === 0) return;
  io.to(rooms).emit(event, payload);
}

/** Logout / account deletion: drop every live socket of this user. */
export function disconnectUserSockets(userId: string) {
  io?.in(sessionRoom(userId)).disconnectSockets(true);
}

/** A share ended: its guardian sockets stop receiving anything for it. */
export function leaveRoom(room: string) {
  io?.in(room).socketsLeave(room);
}

/** Graceful shutdown: disconnect clients, clean up adapter, and stop accepting new ones. */
export async function closeSocket() {
  if (!io) return;
  const server = io;
  io = null;
  const lifecycle = activeAdapterLifecycle;
  activeAdapterLifecycle = null;
  await new Promise<void>((resolve) => server.close(() => resolve()));
  if (lifecycle?.onClose) {
    try {
      await lifecycle.onClose();
    } catch (err) {
      logger.warn({ err }, "socket adapter onClose failed");
    }
  }
}
