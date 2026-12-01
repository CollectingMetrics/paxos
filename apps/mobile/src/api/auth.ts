// POST /auth/register · POST /auth/login · GET /auth/me · POST /auth/refresh. Login/register: 20 s, no auto-retry.
import { TIMEOUT } from "../config";
import { request } from "./client";
import type { AuthResponse, LoginBody, RefreshResponse, RegisterBody, UserDTO } from "./types";

export function register(body: RegisterBody): Promise<AuthResponse> {
  return request<AuthResponse>("POST", "/auth/register", { body, auth: false, timeoutMs: TIMEOUT.auth });
}

export function login(body: LoginBody): Promise<AuthResponse> {
  return request<AuthResponse>("POST", "/auth/login", { body, auth: false, timeoutMs: TIMEOUT.auth });
}

export function me(): Promise<UserDTO> {
  return request<UserDTO>("GET", "/auth/me");
}

/** Exchange a still-valid token for a fresh one. A 401 (expired/revoked) goes through the onUnauthorized hook. */
export function refreshToken(): Promise<RefreshResponse> {
  return request<RefreshResponse>("POST", "/auth/refresh", { body: {}, timeoutMs: TIMEOUT.auth, retry: false });
}
