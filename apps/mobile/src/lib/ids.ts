import * as Crypto from "expo-crypto";

/** RFC 4122 v4 UUID. Used for every incident and location point so retries are idempotent. */
export const newId = (): string => Crypto.randomUUID();
