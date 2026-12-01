import { io, type Socket } from "socket.io-client";
import { notifyUnauthorized, onSessionReset, tokenStore } from "./api";
import { AUTH_ERROR_CODES } from "./types";

let responderSocket: Socket | null = null;

/**
 * One responder socket for the whole session. It is reused while it is connecting or
 * reconnecting, and only recreated after logout / a new login (both call resetSession).
 * The handshake carries the HttpOnly `st_session` cookie (`withCredentials`).
 */
export function getResponderSocket(): Socket {
  if (responderSocket) return responderSocket;

  const socket = io("/", {
    // A function, so every reconnect handshake sends the current in-memory token (fallback for an
    // API without cookie auth; it may have been refreshed). With the cookie there is no token at all.
    auth: (cb) => {
      const token = tokenStore.get();
      cb(token ? { token } : {});
    },
    withCredentials: true,
    autoConnect: true,
    transports: ["websocket", "polling"],
  });

  // A middleware rejection is final in socket.io (no auto-retry). If the session is gone,
  // log out; otherwise (server restarting, DB blip) keep trying.
  socket.on("connect_error", (err: Error) => {
    if (AUTH_ERROR_CODES.has(err.message)) {
      notifyUnauthorized(err.message);
      return;
    }
    if (!socket.active) {
      setTimeout(() => {
        if (responderSocket === socket && !socket.connected) socket.connect();
      }, 3000);
    }
  });

  responderSocket = socket;
  return socket;
}

/** On logout: the socket was authenticated with the old token and must not keep receiving responder events. */
export function disconnectResponderSocket() {
  responderSocket?.disconnect();
  responderSocket = null;
}
onSessionReset(disconnectResponderSocket);

export function createShareSocket(shareToken: string): Socket {
  return io("/", {
    auth: { shareToken },
    autoConnect: true,
    transports: ["websocket", "polling"],
  });
}

/**
 * Socket.io doesn't replay events missed while disconnected, so screens refetch whenever the socket
 * (re)connects after they subscribed. This also covers the window between a screen's first REST fetch
 * and the socket's first connect, and manual `connect` retries that the Manager's "reconnect" event misses.
 * Returns the cleanup function.
 */
export function onReconnect(socket: Socket, handler: () => void) {
  socket.on("connect", handler);
  return () => {
    socket.off("connect", handler);
  };
}
