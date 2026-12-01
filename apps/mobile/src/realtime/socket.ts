// Realtime Socket.io client. Server → client only; every state change still goes through REST.
// Exactly one socket per JS runtime (reconnect it, never create a second). payloads are parsed
// with the server's canonical shapes and applied through the SOS engine. auth error codes.
import { AppState, type AppStateStatus } from "react-native";
import { io, type Socket } from "socket.io-client";
import { AUTH_ERROR_CODES, type IncidentUpdateEvent, type NotificationUpdateEvent } from "../api/types";
import { expireSession } from "../auth/actions";
import { getToken } from "../auth/session";
import { API_URL, IS_TESTING_BUILD } from "../config";
import { log } from "../lib/log";
import { applyIncidentUpdate, applyNotificationUpdate } from "../sos/engine";
import { useConnectivity } from "../store/connectivity";
import { useIncident } from "../store/incident";
import { useSession } from "../store/session";

let socket: Socket | null = null;
let starting: Promise<void> | null = null;
let bgDisconnectTimer: ReturnType<typeof setTimeout> | null = null;
let unsubIncident: (() => void) | null = null;

/** Connect_error message carries TOKEN_EXPIRED | TOKEN_REVOKED | UNAUTHORIZED. */
export const isAuthConnectError = (message: string | undefined | null): boolean =>
  !!message && AUTH_ERROR_CODES.some((c) => message.includes(c));

function joinCurrentIncident(): void {
  const id = useIncident.getState().current?.id;
  if (id && socket?.connected) socket.emit("join:incident", { id });
}

/** Wire the handlers once per socket instance. Exported for contract tests. */
export function attachHandlers(s: Pick<Socket, "on">): void {
  s.on("connect", () => {
    useConnectivity.getState().setSocket("on");
    log.info("socket: connected");
    joinCurrentIncident();
  });
  s.on("disconnect", (reason: string) => {
    useConnectivity.getState().setSocket("off");
    log.debug("socket: disconnected", reason);
  });
  s.on("connect_error", (err: Error) => {
    useConnectivity.getState().setSocket("off");
    log.warn("socket: connect_error", err?.message);
    if (isAuthConnectError(err?.message)) {
      // Stop hammering the server with a dead token; expireSession is deferred during an open SOS.
      socket?.disconnect();
      void expireSession();
    }
  });
  s.on("incident:update", (data: IncidentUpdateEvent) => {
    try {
      applyIncidentUpdate(data);
    } catch (e) {
      log.warn("socket: bad incident:update", e);
    }
  });
  s.on("notification:update", (data: NotificationUpdateEvent) => {
    try {
      applyNotificationUpdate(data);
    } catch (e) {
      log.warn("socket: bad notification:update", e);
    }
  });
}

export function connectSocket(): void {
  if (IS_TESTING_BUILD) return;
  if (socket) {
    // Reuse the one socket (it may be mid-reconnect or was disconnected after an auth error/background).
    if (!socket.connected && !socket.active) {
      useConnectivity.getState().setSocket("connecting");
      socket.connect();
    }
    return;
  }
  if (starting) return;
  starting = (async () => {
    const token = await getToken();
    if (!token || socket) {
      if (!socket) useConnectivity.getState().setSocket("off");
      return;
    }
    useConnectivity.getState().setSocket("connecting");
    socket = io(API_URL, {
      // Re-read the token on every (re)connect so a -refreshed token is used.
      auth: (cb) => {
        void getToken().then((tk) => cb({ token: tk ?? "" }));
      },
      transports: ["websocket"],
      reconnection: true,
      reconnectionDelay: 1000,
      reconnectionDelayMax: 10000,
      timeout: 10000,
    });
    attachHandlers(socket);
    // Join the incident room whenever the open incident id changes (e.g. adopted after a server fold).
    unsubIncident?.();
    unsubIncident = useIncident.subscribe((st, prev) => {
      if (st.current?.id && st.current.id !== prev.current?.id) joinCurrentIncident();
    });
  })().finally(() => {
    starting = null;
  });
}

export function disconnectSocket(): void {
  if (bgDisconnectTimer) {
    clearTimeout(bgDisconnectTimer);
    bgDisconnectTimer = null;
  }
  unsubIncident?.();
  unsubIncident = null;
  if (socket) {
    socket.removeAllListeners();
    socket.disconnect();
    socket = null;
  }
  useConnectivity.getState().setSocket("off");
}

export function startSocketSync(): () => void {
  function handleAppState(next: AppStateStatus) {
    if (next === "active") {
      if (bgDisconnectTimer) {
        clearTimeout(bgDisconnectTimer);
        bgDisconnectTimer = null;
      }
      if (useSession.getState().status === "signedIn") connectSocket();
    } else if (next === "background" || next === "inactive") {
      // Disconnect 30 s after going to background (battery). The FGS + outbox keep the SOS going.
      if (!bgDisconnectTimer) {
        bgDisconnectTimer = setTimeout(() => {
          bgDisconnectTimer = null;
          disconnectSocket();
        }, 30_000);
      }
    }
  }

  const sub = AppState.addEventListener("change", handleAppState);
  if (AppState.currentState === "active" && useSession.getState().status === "signedIn") connectSocket();

  // Follow the session. Sign-in (login, register) connects while foreground; sign-out (logout or an expiry
  // that was not deferred by an SOS) closes the socket, so a signed-out phone keeps no realtime channel open.
  const unsubSession = useSession.subscribe((st, prev) => {
    if (st.status === prev.status) return;
    if (st.status === "signedIn" && AppState.currentState === "active") connectSocket();
    else if (st.status === "signedOut") disconnectSocket();
  });

  return () => {
    sub.remove();
    unsubSession();
    disconnectSocket();
  };
}
