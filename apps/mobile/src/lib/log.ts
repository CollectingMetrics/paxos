// Redacting logger with an in-memory ring buffer (for the Health screen "copy diagnostics").
// Never log tokens, passwords, phone numbers or precise coordinates (rule 10).

type Level = "debug" | "info" | "warn" | "error";
export interface LogEntry {
  at: number;
  level: Level;
  msg: string;
}

const RING_SIZE = 200;
const ring: LogEntry[] = [];

// Phone = "+" and 9+ digits (spaces/dashes allowed), or a bare Indian mobile (optional 91/0 prefix,
// 6–9 first digit, 10 digits, one optional space/dash in the middle). Digit runs touching ":" "-" "." or other
// digits are left alone, so ISO timestamps, epoch millis and IDs survive (the Health "copy diagnostics" needs them).
const PHONE_INTL = /\+\d[\d\s-]{7,}\d/g;
const PHONE_LOCAL = /(^|[^\d:.+-])((?:91|0)?[6-9]\d{4}[\s-]?\d{5})(?![\d:-])/g;
const JWT = /eyJ[\w-]+\.[\w-]+\.[\w-]+/g;
const BEARER = /Bearer\s+[\w.-]+/gi;
// Keep 2 decimals (~1 km) of anything that looks like a coordinate (4+ decimals). not after ":" or a
// digit, and 3-decimal fractions (timestamp millis "12.345Z") are left alone.
const COORD = /(^|[^\d:])(-?\d{1,3}\.\d{2})\d{2,}/g;

export function redact(text: string): string {
  return text.replace(JWT, "[jwt]").replace(BEARER, "Bearer [redacted]").replace(COORD, "$1$2").replace(PHONE_INTL, "[phone]").replace(PHONE_LOCAL, "$1[phone]");
}

function stringify(arg: unknown): string {
  if (arg instanceof Error) return `${arg.name}: ${arg.message}`;
  if (typeof arg === "string") return arg;
  try {
    return JSON.stringify(arg, (key, value) =>
      /token|password|authorization|phone/i.test(key) ? "[redacted]" : value,
    );
  } catch {
    return String(arg);
  }
}

function write(level: Level, args: unknown[]) {
  const msg = redact(args.map(stringify).join(" "));
  ring.push({ at: Date.now(), level, msg });
  if (ring.length > RING_SIZE) ring.shift();
  if (__DEV__ || level === "warn" || level === "error") {
    // eslint-disable-next-line no-console
    (level === "error" ? console.error : level === "warn" ? console.warn : console.log)(`[safetrack] ${msg}`);
  }
}

export const log = {
  debug: (...args: unknown[]) => write("debug", args),
  info: (...args: unknown[]) => write("info", args),
  warn: (...args: unknown[]) => write("warn", args),
  error: (...args: unknown[]) => write("error", args),
  recent: (): readonly LogEntry[] => ring.slice(),
};
