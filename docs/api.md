# SafeTrack REST API and Realtime Protocol Specification

This document is the authoritative engineering specification for the SafeTrack API (`apps/api`). It details protocol conventions, authentication schemes, error formats, rate limits, HTTP REST endpoints, and the Socket.io realtime event architecture.

---

## 1. Protocol Conventions and Architecture

### 1.1 Base URLs

- Development Local: `http://localhost:3000/api`
- Production (Render): `https://<configured-host>/api`
- Realtime WebSocket: `ws://localhost:3000/socket.io` or `wss://<configured-host>/socket.io`

### 1.2 Data Formats and Encoding

- Content-Type: `application/json; charset=utf-8` on all request and response bodies.
- Identifiers: Universally Unique Identifiers (UUID v4) encoded as strings (`string`).
- Timestamps: ISO-8601 strings in Coordinated Universal Time (UTC), e.g., `2026-10-10T12:00:00.000Z`.
- Geodetic Coordinates: WGS-84 decimal degrees (`latitude`: `-90.0` to `90.0`, `longitude`: `-180.0` to `180.0`).
- Accuracy: Horizontal accuracy radius in metres (`number`, `>= 0`).
- Battery: Device battery percentage (`integer`, `0` to `100`).

### 1.3 Authentication Mechanisms

SafeTrack enforces dual authentication mechanisms tailored to client platforms:

#### Mobile Clients (Bearer JWT)
Mobile clients transmit an HTTP header on every authenticated request:
```http
Authorization: Bearer <jwt-token>
```
- Signing Algorithm: HMAC-SHA256 (`HS256`) signed with `JWT_SECRET`.
- Expiration: 7 days (604,800 seconds).
- Payload Claims:
  - `sub`: User UUID string.
  - `role`: Account role (`USER` or `RESPONDER`).
  - `name`: Display name.
  - `tv`: User `tokenVersion` counter at issuance time.
  - `iat`: Epoch seconds of issuance.
  - `exp`: Epoch seconds of expiration.
- Instant Revocation: Every authenticated request performs a lightweight database lookup verifying that the JWT `tv` claim equals the user record's current `tokenVersion`. Incrementing `tokenVersion` (via logout or account deletion) immediately revokes all active tokens across devices.

#### Web Responder Dashboard (HttpOnly Session Cookie)
Web browsers interacting with the Command Room dashboard authenticate via an HttpOnly cookie to eliminate script-accessible credential storage:
- Cookie Name: `st_session`
- Flags: `HttpOnly; SameSite=Strict; Path=/; Max-Age=604800` (plus `Secure` in production).
- Issuance: Set by `POST /api/auth/login` when the request body contains `"web": true` or the request includes `X-SafeTrack-Client: web`. Only issued to accounts with the `RESPONDER` role.
- Anti-CSRF Guard: In addition to `SameSite=Strict`, all non-idempotent HTTP methods (`POST`, `PUT`, `PATCH`, `DELETE`) authenticated via cookie must include the header:
  ```http
  X-SafeTrack-Client: web
  ```
  Requests lacking this header are rejected with HTTP 403 (`CSRF_REJECTED`). Requests using `Authorization: Bearer` bypass this check.

#### Public Tracking Links (High-Entropy Shared Token)
Public guardian tracking requires no user registration or session cookie. Access is granted via a 32-character cryptographically secure token embedded in the URL path (`/api/public/track/:token`). The database stores only the SHA-256 hash (`tokenHash`) of the token.

---

## 2. Error Response Contract

All error responses from the API adhere to a standard JSON envelope:

```json
{
  "error": {
    "code": "STRING_IDENTIFIER",
    "message": "Human readable description of the error"
  }
}
```

### 2.1 HTTP Status Codes

- `400 Bad Request`: Input validation failed (`VALIDATION_ERROR`), malformed JSON syntax (`BAD_JSON`), or business rule limit exceeded (e.g., maximum 10 guardians).
- `401 Unauthorized`: Missing, invalid, or expired credentials. The error code provides the specific failure cause:
  - `UNAUTHORIZED`: Login required or incorrect login credentials.
  - `TOKEN_EXPIRED`: JWT token has passed its expiration timestamp.
  - `TOKEN_REVOKED`: `tokenVersion` mismatch following logout or credential reset.
- `403 Forbidden`: Authenticated user lacks required permissions (`FORBIDDEN`), or CSRF header is missing on cookie authentication (`CSRF_REJECTED`).
- `404 Not Found`: Target entity or route does not exist (`NOT_FOUND`), or public share link was not found (`SHARE_NOT_FOUND`). For responders, unactivated incidents in their 5-second grace window return 404 to guarantee caller privacy.
- `409 Conflict`: Resource state prevents the action. Includes duplicate phone registration (`PHONE_TAKEN`), attempt to delete account during an open SOS (`SOS_OPEN`), illegal incident status transition (`INVALID_TRANSITION`), concurrent duplicate generation (`ID_CONFLICT`), or attempting to alert guardians on a closed incident (`INCIDENT_CLOSED`).
- `410 Gone`: Resource previously existed but has ended or expired (`PublicTrackEndedDTO`).
- `429 Too Many Requests`: Rate limit threshold exceeded (`RATE_LIMITED`). Accompanied by standard `Retry-After` header.
- `500 Internal Server Error`: Unhandled server exception (`INTERNAL`). Internal details and database errors are scrubbed from the response.
- `503 Service Unavailable`: Deep health check failure (`/api/health`) caused by database disconnection or stalled background job loops.

---

## 3. Rate Limiting Budgets

All limits use fixed 60-second windows and send the standard `RateLimit` (draft-8) headers. A limited request gets
`429` with `{ "error": { "code": "RATE_LIMITED" } }` and a `Retry-After` header. Counters live in memory, which is
correct for the single instance the app runs as (`render.yaml` pins `numInstances: 1`); more instances need a
shared store such as Redis. The server trusts exactly one proxy hop (`trust proxy` = 1) to find the client IP, so it
must run behind one reverse proxy (Render's) and never be exposed directly.

**Global ceiling.** Every `/api` request counts against 300 requests per minute. Signed-in users are counted per
user and everyone else per IP, so phones that share a carrier IP don't block each other. Only a token whose
signature and expiry verify counts as signed in; a forged or expired token is counted against its IP. `GET /api/health`,
`POST /api/incidents` and `POST /api/incidents/:id/cancel` are exempt: an emergency never fails because the same
phone was busy. They keep their own limits below.

| Route | Budget per minute | Counted per |
|---|---|---|
| `POST /api/auth/register` | 10 | IP |
| `POST /api/auth/login` | 10 (5 for email logins, i.e. responders) | IP |
| Login lockout guard | 10 failures per 15 min (5 for responders); 50 per account across all IPs | login + IP |
| `POST /api/auth/refresh` | 20 | user |
| `POST /api/auth/logout` | 30 | IP |
| `DELETE /api/auth/me` | 5 | user |
| `POST /api/incidents` (SOS) | 10 | user |
| `POST /api/incidents/:id/cancel` | 30 | user |
| `POST /api/locations` | 120 | user |
| `POST /api/shares` | 10 | user |
| `DELETE /api/shares/:id` | 30 | user |
| `POST /api/guardians`, `POST /api/guardians/:id/link`, `DELETE /api/guardians/:id` | 20 | user |
| `POST /api/guardians/:id/test` | 3 | user |
| `GET /api/public/track/:token` | 60 | IP |
| Responder actions: ack, en route, resolve, note | 120 | user |
| `POST /api/responder/incidents/:id/notifications/:nid/resend` | 10 | user |
| Socket.io: new connections | 60 | IP |
| Socket.io: `join:incident` / `leave:incident` | 60 per socket (extra events are dropped) | socket |

A test (`apps/api/test/rate-limit.test.ts`) walks every router and fails if a route that changes data has no limit.

---|---|---|---|
| `POST /api/auth/register` | 10 req / min | Client IP | Returns 429 `RATE_LIMITED` |
| `POST /api/auth/login` (General) | 10 req / min | Client IP | Returns 429 `RATE_LIMITED` |
| `POST /api/auth/login` (Email / Responder) | 5 req / min | Client IP | Targeted protection against credential stuffing |
| Account Lockout Guard | Progressive | Normalized Login + IP | Triggers 429 with `Retry-After` on consecutive failures |
| `POST /api/auth/refresh` | 20 req / min | User ID / IP | Separate budget from login |
| `DELETE /api/auth/me` | 5 req / min | User ID | Account deletion rate ceiling |
| `GET /api/public/track/:token` | 60 req / min | Client IP | High budget for live map polling |
| `POST /api/incidents` (SOS trigger) | 10 req / min | User ID / IP | Prevents duplicate flood |
| `POST /api/locations` (Tracking batch) | 120 req / min | User ID | Accommodates rapid GPS outbox flushes |
| `POST /api/shares` (Share generation) | 10 req / min | User ID | Personal share creation |
| `POST /api/guardians` (Creation / Link) | 20 req / min | User ID | Guardian updates |
| `POST /api/guardians/:id/test` | 3 req / min | User ID | Throttles Telegram outbound messaging |

---

## 4. Authentication Endpoints

Base Route: `/api/auth`

### 4.1 Register New User
Creates a new citizen user account (`ROLE: USER`).

- Method: `POST`
- Path: `/api/auth/register`
- Auth Required: No
- Rate Limit: 10 requests / minute per IP

#### Request Headers
```http
Content-Type: application/json
```

#### Request Body
| Field | Type | Required | Description |
|---|---|---|---|
| `name` | string | Yes | Full name (2 to 60 characters). |
| `phone` | string | Yes | Mobile number formatted in E.164 (e.g., `+919876543210`). |
| `password` | string | Yes | Plaintext password (8 to 100 characters; rejected if in common password blocklist). |

```json
{
  "name": "Priya Sharma",
  "phone": "+919876543210",
  "password": "SecurePassword1234!"
}
```

#### Response (201 Created)
```json
{
  "token": "<JWT>",
  "user": {
    "id": "7b088b77-3a17-48a0-9c29-87c2fb8bce91",
    "name": "Priya Sharma",
    "phone": "+919876543210",
    "email": null,
    "role": "USER"
  }
}
```

#### Errors
- `400 Bad Request` (`VALIDATION_ERROR`): Invalid phone syntax or common password.
- `409 Conflict` (`PHONE_TAKEN`): An account with this phone number already exists.
- `429 Too Many Requests` (`RATE_LIMITED`): IP rate limit exceeded.

---

### 4.2 Login
Authenticates an existing citizen or command room responder.

- Method: `POST`
- Path: `/api/auth/login`
- Auth Required: No
- Rate Limit: 10 requests / minute per IP (5 requests / minute for email logins)

#### Request Body
| Field | Type | Required | Description |
|---|---|---|---|
| `login` | string | Yes | E.164 phone number or responder email address (3 to 254 characters). |
| `password` | string | Yes | Plaintext password. |
| `web` | boolean | No | Optional. If `true` or header `X-SafeTrack-Client: web` is supplied, sets `st_session` cookie for responders. |

```json
{
  "login": "+919876543210",
  "password": "SecurePassword1234!",
  "web": false
}
```

#### Response for Mobile Clients (200 OK)
```json
{
  "token": "<JWT>",
  "user": {
    "id": "7b088b77-3a17-48a0-9c29-87c2fb8bce91",
    "name": "Priya Sharma",
    "phone": "+919876543210",
    "email": null,
    "role": "USER"
  }
}
```

#### Response for Web Responders (200 OK)
Sets header `Set-Cookie: st_session=<jwt>; HttpOnly; SameSite=Strict; Path=/`.
```json
{
  "user": {
    "id": "d9f82631-01f1-4db8-b4b3-b5f7e71bbce3",
    "name": "Officer Rajesh Kumar",
    "phone": "+919000000202",
    "email": "responder@example.org",
    "role": "RESPONDER"
  }
}
```

#### Errors
- `401 Unauthorized` (`UNAUTHORIZED`): Incorrect login identifier or password.
- `429 Too Many Requests` (`RATE_LIMITED`): Rate limit or account lockout threshold reached.

---

### 4.3 Refresh Session Token
Renews an unexpired session token, returning a fresh 7-day token.

- Method: `POST`
- Path: `/api/auth/refresh`
- Auth Required: Yes (`USER` or `RESPONDER`)
- Rate Limit: 20 requests / minute per user

#### Request Headers
```http
Authorization: Bearer <jwt-token>
```
Or web cookie `st_session` with `X-SafeTrack-Client: web`.

#### Request Body
None.

#### Response for Bearer Clients (200 OK)
```json
{
  "token": "<JWT>",
  "user": {
    "id": "7b088b77-3a17-48a0-9c29-87c2fb8bce91",
    "name": "Priya Sharma",
    "phone": "+919876543210",
    "email": null,
    "role": "USER"
  }
}
```

#### Response for Cookie Clients (200 OK)
Sets updated `st_session` cookie header and returns:
```json
{
  "user": {
    "id": "d9f82631-01f1-4db8-b4b3-b5f7e71bbce3",
    "name": "Officer Rajesh Kumar",
    "phone": "+919000000202",
    "email": "responder@example.org",
    "role": "RESPONDER"
  }
}
```

#### Errors
- `401 Unauthorized` (`TOKEN_EXPIRED`, `TOKEN_REVOKED`, `UNAUTHORIZED`): Session invalid.

---

### 4.4 Logout
Terminates the active session across all devices.

- Method: `POST`
- Path: `/api/auth/logout`
- Auth Required: Optional (always returns 204)
- Rate Limit: Standard IP budget

#### Request Headers
```http
Authorization: Bearer <jwt-token>
```
Or cookie `st_session` with `X-SafeTrack-Client: web`.

#### Request Body
None.

#### Behavior
Clears the `st_session` cookie. If an authenticated caller is identified, increments `User.tokenVersion` in PostgreSQL, invalidating all issued mobile and web tokens, and forcefully disconnects all live Socket.io connections in room `session:<userId>`.

#### Response (204 No Content)
Empty body.

---

### 4.5 Get Current Profile
Fetches the authenticated user profile.

- Method: `GET`
- Path: `/api/auth/me`
- Auth Required: Yes (`USER` or `RESPONDER`)

#### Response (200 OK)
```json
{
  "id": "7b088b77-3a17-48a0-9c29-87c2fb8bce91",
  "name": "Priya Sharma",
  "phone": "+919876543210",
  "email": null,
  "role": "USER"
}
```

---

### 4.6 Delete Account
Permanently erases the user profile and all associated personal data.

- Method: `DELETE`
- Path: `/api/auth/me`
- Auth Required: Yes (`USER` only)
- Rate Limit: 5 requests / minute

#### Behavior
Cascades deletion to all user incidents, incident events, notifications, location breadcrumbs, shares, and guardian records. Forcefully terminates any open shares and disconnects user sockets. Blocked if the user has an active or pending emergency.

#### Response (204 No Content)
Empty body.

#### Errors
- `403 Forbidden` (`FORBIDDEN`): Responders cannot delete their accounts through this endpoint.
- `409 Conflict` (`SOS_OPEN`): User has an active or pending SOS in progress.

---

## 5. Guardian Endpoints

Base Route: `/api/guardians`
Access Restriction: `USER` role only.

### 5.1 List Guardians
Retrieves all trusted emergency guardians registered by the authenticated user.

- Method: `GET`
- Path: `/api/guardians`
- Auth Required: Yes (`USER`)

#### Response (200 OK)
```json
[
  {
    "id": "3c847d92-2826-4444-9f20-91280ba1e48f",
    "name": "Aunt Sunita",
    "phone": "+919876500001",
    "linked": true,
    "telegramLink": null,
    "createdAt": "2026-10-09T08:00:00.000Z",
    "telegramName": "Sunita Sharma",
    "linkedAt": "2026-10-09T08:15:00.000Z",
    "linkExpiresAt": null
  },
  {
    "id": "9b12a833-2891-4cf6-ba64-cf368f9b90c1",
    "name": "Brother Rohan",
    "phone": "+919876500002",
    "linked": false,
    "telegramLink": "https://t.me/SafeTrackAlertBot?start=4b9b9f7a8109d431f9b2c3d4e5f6a7b8",
    "createdAt": "2026-10-10T12:00:00.000Z",
    "telegramName": null,
    "linkedAt": null,
    "linkExpiresAt": "2026-10-11T12:00:00.000Z"
  }
]
```

---

### 5.2 Add Guardian
Registers a new guardian and generates an initial single-use 24-hour Telegram bot link.

- Method: `POST`
- Path: `/api/guardians`
- Auth Required: Yes (`USER`)
- Rate Limit: 20 requests / minute

#### Request Body
| Field | Type | Required | Description |
|---|---|---|---|
| `name` | string | Yes | Guardian full name (2 to 60 characters). |
| `phone` | string | No | Optional phone number in E.164 format (used for mobile fallback). |

```json
{
  "name": "Brother Rohan",
  "phone": "+919876500002"
}
```

#### Response (201 Created)
```json
{
  "id": "9b12a833-2891-4cf6-ba64-cf368f9b90c1",
  "name": "Brother Rohan",
  "phone": "+919876500002",
  "linked": false,
  "telegramLink": "https://t.me/SafeTrackAlertBot?start=4b9b9f7a8109d431f9b2c3d4e5f6a7b8",
  "createdAt": "2026-10-10T12:00:00.000Z",
  "telegramName": null,
  "linkedAt": null,
  "linkExpiresAt": "2026-10-11T12:00:00.000Z"
}
```

#### Errors
- `400 Bad Request` (`BAD_REQUEST`): User already has 10 registered guardians.

---

### 5.3 Delete Guardian
Removes a guardian by ID.

- Method: `DELETE`
- Path: `/api/guardians/:id`
- Auth Required: Yes (`USER`, owner)

#### Path Parameters
| Parameter | Type | Description |
|---|---|---|
| `id` | string | Guardian UUID v4. |

#### Response (204 No Content)
Empty body.

#### Errors
- `404 Not Found` (`NOT_FOUND`): Guardian not found or belongs to another user.

---

### 5.4 Re-issue Guardian Bot Link
Generates a fresh single-use 24-hour Telegram bot linking URL (`/bot-link` / `:id/link`).

- Method: `POST`
- Path: `/api/guardians/:id/link`
- Alias / Note: Corresponds to guardian Telegram bot link generation (`POST /api/guardians/bot-link`).
- Auth Required: Yes (`USER`, owner)
- Rate Limit: 20 requests / minute

#### Path Parameters
| Parameter | Type | Description |
|---|---|---|
| `id` | string | Guardian UUID v4. |

#### Request Body
None.

#### Behavior
Creates a new 16-byte random token with a 24-hour expiration (`linkExpiresAt`). Any previous unused link token is immediately invalidated. If the guardian was already connected to Telegram, their existing link remains functional until the new link is activated in Telegram by a new chat.

#### Response (200 OK)
```json
{
  "id": "9b12a833-2891-4cf6-ba64-cf368f9b90c1",
  "name": "Brother Rohan",
  "phone": "+919876500002",
  "linked": false,
  "telegramLink": "https://t.me/SafeTrackAlertBot?start=7c1a8e990234b5c6d7e8f9a0b1c2d3e4",
  "createdAt": "2026-10-10T12:00:00.000Z",
  "telegramName": null,
  "linkedAt": null,
  "linkExpiresAt": "2026-10-11T12:00:00.000Z"
}
```

---

### 5.5 Test Guardian Telegram Alert
Dispatches a non-emergency test alert to verify Telegram bot connectivity.

- Method: `POST`
- Path: `/api/guardians/:id/test`
- Auth Required: Yes (`USER`, owner)
- Rate Limit: 3 requests / minute

#### Path Parameters
| Parameter | Type | Description |
|---|---|---|
| `id` | string | Guardian UUID v4. |

#### Request Body
None.

#### Response (200 OK)
```json
{
  "sent": true
}
```

#### Errors
- `400 Bad Request` (`NOT_LINKED`): Guardian has not completed Telegram bot connection.

---

## 6. Live Tracking and Sharing Endpoints

### 6.1 Upload Batched Location Points
Receives batched GPS breadcrumbs from the mobile background service.

- Method: `POST`
- Path: `/api/locations`
- Auth Required: Yes (`USER`)
- Rate Limit: 120 requests / minute

#### Request Body
| Field | Type | Required | Description |
|---|---|---|---|
| `points` | array | Yes | Array of 1 to 100 geodetic breadcrumb points. |
| `points[].id` | string | Yes | Client-generated UUID v4 for outbox idempotency. |
| `points[].lat` | number | Yes | Latitude between `-90.0` and `90.0`. |
| `points[].lng` | number | Yes | Longitude between `-180.0` and `180.0`. |
| `points[].accuracy` | number | No | Accuracy radius in metres (`0` to `100000`). |
| `points[].battery` | number | No | Device battery percentage (`0` to `100`). |
| `points[].recordedAt` | string | Yes | ISO-8601 UTC timestamp when fix was sampled. |

```json
{
  "points": [
    {
      "id": "e4a2d7f8-958b-4ef9-bbfa-61c028a3f820",
      "lat": 12.9716,
      "lng": 77.5946,
      "accuracy": 8.5,
      "battery": 78,
      "recordedAt": "2026-10-10T12:00:00.000Z"
    }
  ]
}
```

#### Processing Rules
1. Clocks running ahead are clamped to current server time (`+5000ms` skew limit).
2. Monotonic deduplication: Inserted via `ON CONFLICT (id) DO NOTHING`. Re-sent IDs are accepted as idempotent acknowledgments.
3. Points are associated with incidents whose lifespan overlaps `recordedAt`.
4. The newest recorded point updates `User.lastLat`, `lastLng`, and `lastAt`.
5. Updates are broadcast in realtime to active `share:<shareId>` rooms and, if an SOS is active, to `incident:<id>` and `responders` rooms.

#### Response (200 OK)
```json
{
  "accepted": [
    "e4a2d7f8-958b-4ef9-bbfa-61c028a3f820"
  ],
  "mode": "OFF",
  "incidentStatus": null
}
```
`mode` values: `"OFF"`, `"SHARING"` (personal share active), or `"SOS"` (incident in progress).

---

### 6.2 Create Personal Location Share Link
Generates a time-limited public tracking link for routine journeys.

- Method: `POST`
- Path: `/api/shares`
- Auth Required: Yes (`USER`)
- Rate Limit: 10 requests / minute

#### Request Body
| Field | Type | Required | Description |
|---|---|---|---|
| `minutes` | integer | No | Validity duration (15 to 1440 minutes, default `120`). |

```json
{
  "minutes": 60
}
```

#### Behavior
Closes any existing personal share session for this user. Generates a 32-character random token, stores its SHA-256 hash in `ShareSession`, and returns the public link.

#### Response (201 Created)
```json
{
  "id": "8937daec-1234-4567-890a-bcdef1234567",
  "url": "https://safetrack.live/t/a1b2c3d4e5f6g7h8i9j0k1l2m3n4o5p6",
  "expiresAt": "2026-10-10T13:00:00.000Z"
}
```

---

### 6.3 Get Current Personal Share
Fetches metadata for the user's currently active personal share session.

- Method: `GET`
- Path: `/api/shares/current`
- Auth Required: Yes (`USER`)

#### Response (200 OK)
```json
{
  "id": "8937daec-1234-4567-890a-bcdef1234567",
  "expiresAt": "2026-10-10T13:00:00.000Z"
}
```
Returns `null` if no active personal share exists.

---

### 6.4 End Share Session
Terminates an active share session by ID.

- Method: `DELETE`
- Path: `/api/shares/:id`
- Alias / Note: To end the current share, clients pass the session ID obtained from `GET /api/shares/current` (`DELETE /api/shares/current` flow).
- Auth Required: Yes (`USER`, owner)

#### Path Parameters
| Parameter | Type | Description |
|---|---|---|
| `id` | string | Share session UUID v4. |

#### Behavior
Sets `endedAt = now`, emits `share:ended` to connected guardian sockets, and removes them from the Socket.io room. Idempotent.

#### Response (204 No Content)
Empty body.

#### Errors
- `404 Not Found` (`NOT_FOUND`): Share session not found or does not belong to the caller.

---

### 6.5 Get Public Guardian Tracking View
Fetches public live tracking data for a shared link token.

- Method: `GET`
- Path: `/api/public/track/:token`
- Auth Required: No (Public)
- Rate Limit: 60 requests / minute per IP

#### Path Parameters
| Parameter | Type | Description |
|---|---|---|
| `token` | string | 32-character high-entropy secret token from the link URL. |

#### Query Parameters
| Parameter | Type | Required | Description |
|---|---|---|---|
| `since` | string | No | ISO-8601 UTC timestamp. If provided, returns only trail points recorded after this time. |

#### Response for Active Share (200 OK)
```json
{
  "user": {
    "firstName": "Priya"
  },
  "contact": {
    "firstName": "Priya",
    "phone": "+919876543210"
  },
  "position": {
    "lat": 12.9716,
    "lng": 77.5946,
    "accuracy": 8.5,
    "battery": 78,
    "recordedAt": "2026-10-10T12:00:00.000Z"
  },
  "trail": [
    {
      "lat": 12.9714,
      "lng": 77.5942,
      "recordedAt": "2026-10-10T11:58:00.000Z"
    },
    {
      "lat": 12.9716,
      "lng": 77.5946,
      "recordedAt": "2026-10-10T12:00:00.000Z"
    }
  ],
  "share": {
    "expiresAt": "2026-10-10T14:00:00.000Z",
    "endedAt": null
  },
  "incident": {
    "id": "f8a00277-c918-4d3e-9081-325bdfa57930",
    "status": "ACTIVE",
    "triggeredAt": "2026-10-10T11:59:55.000Z",
    "events": [
      {
        "id": 101,
        "type": "CREATED",
        "actor": "USER",
        "note": null,
        "at": "2026-10-10T11:59:55.000Z"
      },
      {
        "id": 102,
        "type": "ACTIVATED",
        "actor": "SYSTEM",
        "note": "Grace period ended",
        "at": "2026-10-10T12:00:00.000Z"
      }
    ]
  }
}
```
*Privacy Guard*: `contact` is only present on incident shares. Events are filtered to `PUBLIC_EVENT_TYPES` with actor names and notes stripped.

#### Response for Ended or Expired Share (410 Gone)
```json
{
  "ended": true,
  "reason": "RESOLVED",
  "outcome": "SAFE",
  "endedAt": "2026-10-10T12:15:00.000Z",
  "firstName": "Priya"
}
```
`reason` values: `"RESOLVED"`, `"CANCELLED"`, or `"EXPIRED"`.

#### Errors
- `404 Not Found` (`SHARE_NOT_FOUND`): Unknown or deleted token.

---

## 7. SOS Incident Lifecycle Endpoints

Base Route: `/api/incidents`
Access Restriction: `USER` role only.

### 7.1 State Machine Specification

```
(none) ──create──► PENDING (5s grace)
PENDING ──cancel (user)──► CANCELLED
PENDING ──grace expired (system)──► ACTIVE
ACTIVE ──ack (responder)──► ACKNOWLEDGED ──enroute (responder)──► EN_ROUTE
ACTIVE | ACKNOWLEDGED | EN_ROUTE ──resolve (responder)──► RESOLVED
ACTIVE | ACKNOWLEDGED | EN_ROUTE ──"I'm safe" (user)──► RESOLVED (outcome: SAFE)
```

- Open Statuses: `PENDING`, `ACTIVE`, `ACKNOWLEDGED`, `EN_ROUTE`.
- Live Statuses: `ACTIVE`, `ACKNOWLEDGED`, `EN_ROUTE`.
- Illegal Transitions: Rejected with HTTP 409 (`INVALID_TRANSITION`).

---

### 7.2 Trigger SOS Incident
Creates an emergency alert with a server-held 5-second grace window.

- Method: `POST`
- Path: `/api/incidents`
- Auth Required: Yes (`USER`)
- Rate Limit: 10 requests / minute

#### Request Body
| Field | Type | Required | Description |
|---|---|---|---|
| `id` | string | Yes | Client-generated UUID v4 for outbox idempotency. |
| `lat` | number | No | Initial GPS latitude (null if GPS fix pending). |
| `lng` | number | No | Initial GPS longitude (null if GPS fix pending). |
| `accuracy` | number | No | Accuracy radius in metres. |
| `battery` | number | No | Device battery percentage (`0` to `100`). |
| `fixAt` | string | No | ISO-8601 timestamp when fix was recorded. |
| `triggeredAt` | string | Yes | ISO-8601 timestamp when user pressed SOS. |
| `trigger` | string | No | `"APP_BUTTON"` or `"NOTIFICATION_ACTION"` (default `"APP_BUTTON"`). |

```json
{
  "id": "f8a00277-c918-4d3e-9081-325bdfa57930",
  "lat": 12.9716,
  "lng": 77.5946,
  "accuracy": 8.5,
  "battery": 78,
  "fixAt": "2026-10-10T11:59:54.000Z",
  "triggeredAt": "2026-10-10T11:59:55.000Z",
  "trigger": "APP_BUTTON"
}
```

#### Lifecycle and Idempotency Rules
1. Grace Window: The incident is created with status `PENDING` and `graceUntil = now + 5000ms`. During this window, command room responders cannot view the incident and no Telegram messages are dispatched.
2. Idempotent Retry: If the same `id` is posted again, the existing incident record is returned with HTTP 200.
3. Open Incident Folding: If the user already has an open incident, the request folds into the existing incident. If the existing incident is older than 10 minutes, a `RETRIGGERED` event is recorded and guardians are re-alerted.
4. Activation Sweep: At `graceUntil`, a background timer executes atomic activation to `ACTIVE`, creates a dedicated incident share link, emits `incident:new` to responders, and dispatches Telegram notifications to all linked guardians.

#### Response (201 Created for new, 200 OK for retry/fold)
```json
{
  "id": "f8a00277-c918-4d3e-9081-325bdfa57930",
  "status": "PENDING",
  "trigger": "APP_BUTTON",
  "triggeredAt": "2026-10-10T11:59:55.000Z",
  "graceUntil": "2026-10-10T12:00:00.000Z",
  "activatedAt": null,
  "acknowledgedAt": null,
  "resolvedAt": null,
  "dispatchedAt": null,
  "responderName": null,
  "outcome": null
}
```

---

### 7.3 Cancel or Resolve SOS
Cancels an accidental trigger during the grace countdown, or reports "I'm safe" on an active emergency.

- Method: `POST`
- Path: `/api/incidents/:id/cancel`
- Alias / Note: Corresponds to `/api/incidents/cancel` lifecycle action referencing the active incident ID.
- Auth Required: Yes (`USER`, owner)

#### Path Parameters
| Parameter | Type | Description |
|---|---|---|
| `id` | string | Incident UUID v4. |

#### Request Body
Empty object `{}`.

#### Behavior
- If status is `PENDING`: Transition to `CANCELLED`. Activation timer is disarmed. No alerts are ever dispatched.
- If status is `ACTIVE`, `ACKNOWLEDGED`, or `EN_ROUTE`: Acts as "I'm safe". Transition to `RESOLVED` with outcome `SAFE`. Closes incident share session and dispatches Telegram resolution update to guardians.

#### Response (200 OK)
```json
{
  "status": "CANCELLED"
}
```
Or `{ "status": "RESOLVED" }`.

#### Errors
- `404 Not Found` (`NOT_FOUND`): Incident not found or belongs to another user.
- `409 Conflict` (`INVALID_TRANSITION`): Incident is already in a terminal state (`RESOLVED` or `CANCELLED`).

---

### 7.4 Get Current Incident
Returns the user's active incident or the most recently closed incident within the last 10 minutes.

- Method: `GET`
- Path: `/api/incidents/current`
- Auth Required: Yes (`USER`)

#### Response (200 OK)
```json
{
  "id": "f8a00277-c918-4d3e-9081-325bdfa57930",
  "status": "ACTIVE",
  "trigger": "APP_BUTTON",
  "triggeredAt": "2026-10-10T11:59:55.000Z",
  "graceUntil": "2026-10-10T12:00:00.000Z",
  "activatedAt": "2026-10-10T12:00:00.000Z",
  "acknowledgedAt": null,
  "resolvedAt": null,
  "dispatchedAt": "2026-10-10T12:00:02.000Z",
  "responderName": null,
  "outcome": null,
  "events": [
    {
      "id": 101,
      "type": "CREATED",
      "actor": "USER",
      "note": "APP_BUTTON",
      "at": "2026-10-10T11:59:55.000Z"
    },
    {
      "id": 102,
      "type": "ACTIVATED",
      "actor": "SYSTEM",
      "note": "Grace period ended",
      "at": "2026-10-10T12:00:00.000Z"
    }
  ],
  "notifications": [
    {
      "id": "713401fa-8a19-4841-861c-cf311a2e8312",
      "guardianId": "3c847d92-2826-4444-9f20-91280ba1e48f",
      "guardianName": "Aunt Sunita",
      "channel": "TELEGRAM",
      "status": "SENT",
      "attempts": 1,
      "sentAt": "2026-10-10T12:00:02.000Z",
      "lastError": null
    }
  ]
}
```
Returns `null` if no incident is open or recently resolved.

---

## 8. Responder Command Room Endpoints

Base Route: `/api/responder`
Access Restriction: `RESPONDER` role only.

### 8.1 List Incidents
Retrieves incidents for the responder dispatch queue.

- Method: `GET`
- Path: `/api/responder/incidents`
- Auth Required: Yes (`RESPONDER`)

#### Query Parameters
| Parameter | Type | Required | Description |
|---|---|---|---|
| `scope` | string | No | `"open"` (default) or `"closed"`. |

#### Ordering Rules
- Scope `"open"`: Returns all live incidents (`ACTIVE`, `ACKNOWLEDGED`, `EN_ROUTE`). Unacknowledged emergencies (`ACTIVE`) are placed first, ordered by oldest activation time.
- Scope `"closed"`: Returns up to 100 incidents resolved or cancelled in the last 7 days, ordered by `resolvedAt` descending.
- PENDING incidents and incidents cancelled during grace are never visible to responders.

#### Response (200 OK)
```json
[
  {
    "id": "f8a00277-c918-4d3e-9081-325bdfa57930",
    "status": "ACTIVE",
    "trigger": "APP_BUTTON",
    "triggeredAt": "2026-10-10T11:59:55.000Z",
    "graceUntil": "2026-10-10T12:00:00.000Z",
    "activatedAt": "2026-10-10T12:00:00.000Z",
    "acknowledgedAt": null,
    "resolvedAt": null,
    "dispatchedAt": "2026-10-10T12:00:02.000Z",
    "responderName": null,
    "outcome": null,
    "user": {
      "id": "7b088b77-3a17-48a0-9c29-87c2fb8bce91",
      "name": "Priya Sharma",
      "phone": "+919876543210"
    },
    "start": {
      "lat": 12.9716,
      "lng": 77.5946
    },
    "lastPosition": {
      "lat": 12.9718,
      "lng": 77.5951,
      "accuracy": 6.0,
      "battery": 76,
      "recordedAt": "2026-10-10T12:02:15.000Z"
    },
    "unacknowledgedSeconds": 135,
    "noGuardianReachable": false
  }
]
```

---

### 8.2 Get Incident Detail
Fetches comprehensive incident inspection data including breadcrumb trail and events.

- Method: `GET`
- Path: `/api/responder/incidents/:id`
- Auth Required: Yes (`RESPONDER`)

#### Path Parameters
| Parameter | Type | Description |
|---|---|---|
| `id` | string | Incident UUID v4. |

#### Response (200 OK)
```json
{
  "id": "f8a00277-c918-4d3e-9081-325bdfa57930",
  "status": "ACTIVE",
  "trigger": "APP_BUTTON",
  "triggeredAt": "2026-10-10T11:59:55.000Z",
  "graceUntil": "2026-10-10T12:00:00.000Z",
  "activatedAt": "2026-10-10T12:00:00.000Z",
  "acknowledgedAt": null,
  "resolvedAt": null,
  "dispatchedAt": "2026-10-10T12:00:02.000Z",
  "responderName": null,
  "outcome": null,
  "user": {
    "id": "7b088b77-3a17-48a0-9c29-87c2fb8bce91",
    "name": "Priya Sharma",
    "phone": "+919876543210"
  },
  "start": {
    "lat": 12.9716,
    "lng": 77.5946
  },
  "lastPosition": {
    "lat": 12.9718,
    "lng": 77.5951,
    "accuracy": 6.0,
    "battery": 76,
    "recordedAt": "2026-10-10T12:02:15.000Z"
  },
  "unacknowledgedSeconds": 135,
  "events": [
    {
      "id": 101,
      "type": "CREATED",
      "actor": "USER",
      "note": "APP_BUTTON",
      "at": "2026-10-10T11:59:55.000Z"
    },
    {
      "id": 102,
      "type": "ACTIVATED",
      "actor": "SYSTEM",
      "note": "Grace period ended",
      "at": "2026-10-10T12:00:00.000Z"
    }
  ],
  "notifications": [
    {
      "id": "713401fa-8a19-4841-861c-cf311a2e8312",
      "guardianId": "3c847d92-2826-4444-9f20-91280ba1e48f",
      "guardianName": "Aunt Sunita",
      "channel": "TELEGRAM",
      "status": "SENT",
      "attempts": 1,
      "sentAt": "2026-10-10T12:00:02.000Z",
      "lastError": null
    }
  ],
  "trail": [
    {
      "lat": 12.9716,
      "lng": 77.5946,
      "accuracy": 8.5,
      "recordedAt": "2026-10-10T12:00:00.000Z"
    },
    {
      "lat": 12.9718,
      "lng": 77.5951,
      "accuracy": 6.0,
      "recordedAt": "2026-10-10T12:02:15.000Z"
    }
  ]
}
```

#### Errors
- `404 Not Found` (`NOT_FOUND`): Incident does not exist or is currently PENDING.

---

### 8.3 Acknowledge Incident
Assigns the responder to the incident and transitions status to `ACKNOWLEDGED`.

- Method: `POST`
- Path: `/api/responder/incidents/:id/ack`
- Auth Required: Yes (`RESPONDER`)

#### Path Parameters
| Parameter | Type | Description |
|---|---|---|
| `id` | string | Incident UUID v4. |

#### Request Body
None.

#### Behavior
Sets status to `ACKNOWLEDGED`, updates `acknowledgedAt`, assigns `responderName`, appends an `ACKNOWLEDGED` event, broadcasts `incident:update`, and dispatches an acknowledgment notice to guardians via Telegram.

#### Response (200 OK)
Returns updated `ResponderIncidentDetail` DTO.

#### Errors
- `404 Not Found` (`NOT_FOUND`): Incident not found or in grace window.
- `409 Conflict` (`INVALID_TRANSITION`): Incident not in `ACTIVE` state.

---

### 8.4 Dispatch Responders En-Route
Marks responder unit as dispatched to the victim's location.

- Method: `POST`
- Path: `/api/responder/incidents/:id/enroute`
- Alias / Note: Also referenced as `/api/responder/incidents/:id/en-route`.
- Auth Required: Yes (`RESPONDER`)

#### Path Parameters
| Parameter | Type | Description |
|---|---|---|
| `id` | string | Incident UUID v4. |

#### Request Body
None.

#### Behavior
Transitions status from `ACTIVE` or `ACKNOWLEDGED` to `EN_ROUTE`. Writes an `EN_ROUTE` event, broadcasts `incident:update`, and notifies guardians that assistance is travelling.

#### Response (200 OK)
Returns updated `ResponderIncidentDetail` DTO.

#### Errors
- `409 Conflict` (`INVALID_TRANSITION`): Incident not in `ACTIVE` or `ACKNOWLEDGED` state.

---

### 8.5 Resolve Incident
Closes an open emergency with an official response outcome.

- Method: `POST`
- Path: `/api/responder/incidents/:id/resolve`
- Auth Required: Yes (`RESPONDER`)

#### Path Parameters
| Parameter | Type | Description |
|---|---|---|
| `id` | string | Incident UUID v4. |

#### Request Body
| Field | Type | Required | Description |
|---|---|---|---|
| `outcome` | string | Yes | Official outcome code: `"SAFE"`, `"ASSISTED"`, `"FALSE_ALARM"`, or `"ESCALATED_112"`. |
| `note` | string | No | Optional incident resolution report (up to 500 characters). |

```json
{
  "outcome": "SAFE",
  "note": "Victim verified safe at local police station"
}
```

#### Behavior
Transitions status to `RESOLVED`, sets `resolvedAt`, records `RESOLVED` event, ends the public incident tracking link, broadcasts `incident:update`, and notifies guardians of resolution.

#### Response (200 OK)
Returns updated `ResponderIncidentDetail` DTO.

#### Errors
- `409 Conflict` (`INVALID_TRANSITION`): Incident is not currently live.

---

### 8.6 Add Incident Operational Note
Appends an internal note to the incident timeline without changing status.

- Method: `POST`
- Path: `/api/responder/incidents/:id/note`
- Alias / Note: Also referenced as `/api/responder/incidents/:id/notes`.
- Auth Required: Yes (`RESPONDER`)

#### Path Parameters
| Parameter | Type | Description |
|---|---|---|
| `id` | string | Incident UUID v4. |

#### Request Body
| Field | Type | Required | Description |
|---|---|---|---|
| `text` | string | Yes | Operational note content (1 to 500 characters). |

```json
{
  "text": "Patrol vehicle PCR-4 arrived on scene at East Gate"
}
```

#### Response (200 OK)
Returns updated `ResponderIncidentDetail` DTO.

---

### 8.7 Resend Guardian Notification
Manually retries a failed Telegram notification delivery for a live incident.

- Method: `POST`
- Path: `/api/responder/incidents/:id/notifications/:nid/resend`
- Auth Required: Yes (`RESPONDER`)

#### Path Parameters
| Parameter | Type | Description |
|---|---|---|
| `id` | string | Incident UUID v4. |
| `nid` | string | Notification UUID v4. |

#### Request Body
None.

#### Response (200 OK)
```json
{
  "id": "713401fa-8a19-4841-861c-cf311a2e8312",
  "guardianId": "3c847d92-2826-4444-9f20-91280ba1e48f",
  "guardianName": "Aunt Sunita",
  "channel": "TELEGRAM",
  "status": "SENT",
  "attempts": 2,
  "sentAt": "2026-10-10T12:05:00.000Z",
  "lastError": null
}
```

#### Errors
- `409 Conflict` (`INCIDENT_CLOSED`): Incident is no longer live.
- `409 Conflict` (`NOT_LINKED`): Guardian is not linked to Telegram.

---

## 9. Socket.io Realtime Protocol

Realtime communication is server-to-client only. All state transitions must occur via REST endpoints; Socket.io broadcasts the outcomes across room channels.

### 9.1 Handshake Authentication

The Socket.io server listens on the root namespace `/` over WebSocket (`transports: ["websocket"]`).

#### Mobile Handshake
Passes the Bearer token in the handshake authentication dictionary:
```ts
const socket = io(API_URL, {
  auth: { token: "<JWT>" },
  transports: ["websocket"]
});
```

#### Web Responder Handshake
Transmits the `st_session` cookie automatically in HTTP handshake headers:
```ts
const socket = io(API_URL, {
  withCredentials: true,
  transports: ["websocket"]
});
```

#### Guardian Tracking Page Handshake
Passes the public share link token:
```ts
const socket = io(API_URL, {
  auth: { shareToken: "<share token>" },
  transports: ["websocket"]
});
```

#### Handshake Rejection
If authentication fails, the server triggers the client's `connect_error` event with an Error message:
- `TOKEN_EXPIRED`: JWT token has expired.
- `TOKEN_REVOKED`: `tokenVersion` has incremented.
- `UNAUTHORIZED`: Missing credentials or invalid signature.
- `SHARE_EXPIRED`: Share link token does not exist, has expired, or was terminated.

Sockets are automatically terminated via `socket.disconnect(true)` when their authorization expires.

---

### 9.2 Room Taxonomy

| Room | Membership | Broadcast Scope |
|---|---|---|
| `user:<userId>` | Authenticated citizen mobile client. | User-specific incident state changes. |
| `session:<userId>` | All sockets associated with a given user ID. | Administrative bulk disconnection on logout. |
| `responders` | All authenticated accounts with `role: RESPONDER`. | Emergency alerts, new incidents, fleet location points. |
| `share:<shareId>` | Public guardian viewers watching a specific share link. | Privacy-sanitized location updates and status events. |
| `incident:<incidentId>` | Incident owner and active responders viewing that incident. | High-frequency telemetry, notes, and delivery updates. |

---

### 9.3 Client-to-Server Events

#### `join:incident`
Requests membership in an incident room to inspect live telemetry.
- Authorization: Must be the incident owner or an authenticated responder. PENDING incidents cannot be joined.
- Payload:
  ```json
  {
    "id": "f8a00277-c918-4d3e-9081-325bdfa57930"
  }
  ```

#### `leave:incident`
Relinquishes membership in an incident room.
- Payload:
  ```json
  {
    "id": "f8a00277-c918-4d3e-9081-325bdfa57930"
  }
  ```

---

### 9.4 Server-to-Client Events

#### `incident:new`
Emitted to room `responders` when an incident completes its 5-second grace period and activates.

Payload (`IncidentNewEvent`):
```json
{
  "id": "f8a00277-c918-4d3e-9081-325bdfa57930",
  "status": "ACTIVE",
  "trigger": "APP_BUTTON",
  "triggeredAt": "2026-10-10T11:59:55.000Z",
  "graceUntil": "2026-10-10T12:00:00.000Z",
  "activatedAt": "2026-10-10T12:00:00.000Z",
  "acknowledgedAt": null,
  "resolvedAt": null,
  "dispatchedAt": "2026-10-10T12:00:02.000Z",
  "responderName": null,
  "outcome": null,
  "userName": "Priya Sharma"
}
```

---

#### `incident:update`
Emitted to `incident:<id>`, `user:<userId>`, `responders`, and `share:<shareId>` when status changes or a note is appended.

Payload (`IncidentUpdateEvent`):
```json
{
  "id": "f8a00277-c918-4d3e-9081-325bdfa57930",
  "status": "ACKNOWLEDGED",
  "event": {
    "id": 103,
    "type": "ACKNOWLEDGED",
    "actor": "RESPONDER:Officer Rajesh Kumar",
    "note": null,
    "at": "2026-10-10T12:03:00.000Z"
  },
  "lastEvent": {
    "id": 103,
    "type": "ACKNOWLEDGED",
    "actor": "RESPONDER:Officer Rajesh Kumar",
    "note": null,
    "at": "2026-10-10T12:03:00.000Z"
  }
}
```
*Public Sanitization*: On `share:<shareId>`, the actor is reduced to `"RESPONDER"`, and non-system notes are set to `null`.

---

#### `location` (also referenced as `location:new`)
Emitted when a new GPS coordinate moves the user's latest recorded location point.

Payload for Responders and Incident Rooms:
```json
{
  "userId": "7b088b77-3a17-48a0-9c29-87c2fb8bce91",
  "lat": 12.9718,
  "lng": 77.5951,
  "accuracy": 6.0,
  "battery": 76,
  "recordedAt": "2026-10-10T12:02:15.000Z"
}
```

Payload for Public Guardian Share Rooms (`share:<shareId>`):
`userId` is omitted for privacy.
```json
{
  "lat": 12.9718,
  "lng": 77.5951,
  "accuracy": 6.0,
  "battery": 76,
  "recordedAt": "2026-10-10T12:02:15.000Z"
}
```

---

#### `notification:update`
Emitted to `incident:<id>`, `user:<userId>`, and `responders` when a Telegram alert delivery status updates.

Payload (`NotificationUpdateEvent`):
```json
{
  "incidentId": "f8a00277-c918-4d3e-9081-325bdfa57930",
  "notification": {
    "id": "713401fa-8a19-4841-861c-cf311a2e8312",
    "guardianId": "3c847d92-2826-4444-9f20-91280ba1e48f",
    "guardianName": "Aunt Sunita",
    "channel": "TELEGRAM",
    "status": "SENT",
    "attempts": 1,
    "sentAt": "2026-10-10T12:00:02.000Z",
    "lastError": null
  }
}
```

---

#### `share:ended`
Emitted to room `share:<shareId>` when the location share ends, prompting the web page to load the resolution screen.

Payload:
```json
{
  "id": "8937daec-1234-4567-890a-bcdef1234567"
}
```

---

## 10. Health Check Endpoint

Deep liveness check used by cloud orchestrators (Render) and external uptime monitors.

- Method: `GET`
- Path: `/api/health`
- Auth Required: No

#### Response (200 OK when healthy, 503 Service Unavailable when degraded)
```json
{
  "ok": true,
  "db": "up",
  "telegram": "polling",
  "jobs": {
    "running": true,
    "graceTickAgeMs": 1840,
    "ok": true
  },
  "time": "2026-10-10T12:00:00.000Z"
}
```

- `ok`: `true` if database connection succeeds and the SOS grace activation loop has ticked within 10 seconds.
- `telegram`: `"off"`, `"starting"`, `"polling"`, or `"error"`. Reported for observability; Telegram downtime does not fail the container health check.
- `telegramIssue` (only when Telegram isn't working): `not_configured`, `invalid_token`, `conflict`, `network`, `username_mismatch` or `other`. See [changing the Telegram bot](deployment.md#changing-the-telegram-bot).
- `jobs`: Reports SOS sweep worker health and age of the last sweep loop tick.
