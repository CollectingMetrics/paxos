import type { AuthErrorCode } from "../contracts.js";

export class AppError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

const AUTH_MESSAGES: Record<AuthErrorCode, string> = {
  TOKEN_EXPIRED: "Your session expired, please log in again",
  TOKEN_REVOKED: "Your session was ended, please log in again",
  UNAUTHORIZED: "Login required",
};

export const badRequest = (message: string, code = "BAD_REQUEST") => new AppError(400, code, message);
/** Every 401 carries TOKEN_EXPIRED | TOKEN_REVOKED | UNAUTHORIZED. */
export const unauthorized = (message?: string, code: AuthErrorCode = "UNAUTHORIZED") =>
  new AppError(401, code, message ?? AUTH_MESSAGES[code]);
export const forbidden = (message = "Not allowed") => new AppError(403, "FORBIDDEN", message);
export const notFound = (message = "Not found", code = "NOT_FOUND") => new AppError(404, code, message);
export const conflict = (message: string, code = "CONFLICT") => new AppError(409, code, message);
