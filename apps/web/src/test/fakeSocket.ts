// A stand-in for socket.io-client's Socket: tests play the server by calling `serverEmit`.
type Handler = (...args: unknown[]) => void;

export class FakeSocket {
  handlers = new Map<string, Set<Handler>>();
  connected = false;
  active = true;
  constructor(public opts: Record<string, unknown> = {}) {}

  on(event: string, fn: Handler) {
    if (!this.handlers.has(event)) this.handlers.set(event, new Set());
    this.handlers.get(event)!.add(fn);
    return this;
  }
  off(event: string, fn?: Handler) {
    if (fn) this.handlers.get(event)?.delete(fn);
    else this.handlers.delete(event);
    return this;
  }
  connect() {
    this.active = true;
    return this;
  }
  disconnect() {
    this.connected = false;
    this.active = false;
    return this;
  }
  emitted: { event: string; args: unknown[] }[] = [];
  emit(event: string, ...args: unknown[]) {
    this.emitted.push({ event, args });
    return this;
  }
  /** Server → client. `connect` also flips `connected`. */
  serverEmit(event: string, ...args: unknown[]) {
    if (event === "connect") this.connected = true;
    if (event === "disconnect") this.connected = false;
    for (const fn of [...(this.handlers.get(event) ?? [])]) fn(...args);
  }
}

export const sockets: FakeSocket[] = [];
export const lastSocket = () => sockets.at(-1)!;

/** Use as: vi.mock("socket.io-client", => socketIoMock) */
export const socketIoMock = {
  io: (_url: string, opts: Record<string, unknown>) => {
    const s = new FakeSocket(opts);
    sockets.push(s);
    return s;
  },
};
