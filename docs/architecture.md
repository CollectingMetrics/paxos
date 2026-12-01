# SafeTrack System Architecture & Technical Design

## 1. System Overview & Architectural Style

### 1.1 Architectural Style: Decoupled Modular Monolith
SafeTrack is architected as a Decoupled Modular Monolith paired with specialized thin clients.

Rather than adopting a distributed microservice topology—which introduces substantial operational complexity, network latency, distributed transaction boundaries, and serialization overhead—the system consolidates all business capabilities into a single, cohesive Node.js/Express service backed by PostgreSQL. Modular boundaries are strictly enforced at the directory and interface layers (`auth`, `guardians`, `incidents`, `notify`, `responder`, `tracking`).

```
+-----------------------------------------------------------------------------------+
|                                SAFETRACK ECOSYSTEM                                |
+-----------------------------------------------------------------------------------+
|                                                                                   |
|  [Android Mobile Client]       [Responder Web Command]     [Guardian Web View]    |
|   Expo SDK 57 (RN 0.86)         React 19 + MapLibre GL      React 19 + MapLibre   |
|   Foreground Service (FGS)      60 FPS WebGL / Web Audio    Tokenized URL         |
|             |                             |                       |               |
|   HTTPS POST| (Batched GPS / SOS)         |HTTPS / Socket.io      |HTTPS/Socket.io|
|             v                             v                       v               |
|  +-----------------------------------------------------------------------------+  |
|  |                   SAFETRACK BACKEND (Modular Monolith)                      |  |
|  |                                                                             |  |
|  |  +--------------------+  +--------------------+  +-----------------------+  |  |
|  |  |  Tracking Engine   |  |   SOS Lifecycle    |  |  Response Management  |  |  |
|  |  |  Batched Ingestion |  |   5s Grace Window  |  |  Triage & Audit Log   |  |  |
|  |  +--------------------+  +--------------------+  +-----------------------+  |  |
|  |  +--------------------+  +--------------------+  +-----------------------+  |  |
|  |  |  Authentication   |  | Guardian Registry  |  | Telegram Dispatcher   |  |  |
|  |  |  JWT + LoginGuard  |  | Link Token Auth    |  | grammY Bot API Engine |  |  |
|  |  +--------------------+  +--------------------+  +-----------------------+  |  |
|  +-----------------------------------------------------------------------------+  |
|                                       |                                           |
|                                       v                                           |
|                         [PostgreSQL 16 Database]                                  |
|                          Single Source of Truth                                   |
|                          Partial Unique Indexes                                   |
|                                                                                   |
+-----------------------------------------------------------------------------------+
```

### 1.2 Specialized Client Architecture
The system employs two specialized client runtimes:
1. Native Mobile Client (`apps/mobile`): Android development build (Expo SDK 57 / React Native 0.86) engineered specifically for low-latency emergency triggers, silent haptic feedback, background GPS telemetry via an Android Foreground Service, and offline resilience via an embedded SQLite queue.
2. Web Command Center (`apps/web`): React 19 single-page application engineered for high-density situational awareness, zero-latency WebGL map rendering (MapLibre GL JS 6), Web Audio API emergency siren chiming, and real-time Socket.io state synchronization.

---

## 2. Architectural Decision Records (ADRs) Summary

The architecture is governed by three foundational Architectural Decision Records (ADRs):

### ADR-001: Modular Monolith on Node.js and PostgreSQL
- Context: The original specifications evaluated distributed microservices (Go, Envoy, NATS, TimescaleDB, Redis Cluster). For a high-assurance emergency response platform requiring rapid deployment and bulletproof reliability, distributed consensus and cross-network transactions introduce failure modes unacceptable during an emergency.
- Decision: Consolidate the backend into a single Node 24 process executing Express 5, Socket.io 4, Prisma 7, and an in-process durable scheduler, backed by a single PostgreSQL 16 database.
- Consequences: Eliminates network hops and distributed consensus overhead. Restarts are completely safe because timers, leases, and pending events reside durably in PostgreSQL. Horizontal scaling remains possible by adding the Socket.io Redis adapter.

### ADR-002: HTTPS Batched Ingestion with Socket.io Server Fanout
- Context: Operating system battery optimization frameworks (Android Doze, OEM background killers) terminate background WebSocket connections when an application is minimized or the screen is locked. Conversely, an OS background location task reliably executes short HTTPS network requests upon receiving GPS fixes.
- Decision: 
  - Ingestion: The mobile client uploads GPS fixes via `POST /api/locations` in batches, using client-generated UUIDs for idempotency.
  - State Mutation: Clients never mutate state over WebSockets; all commands flow over HTTPS REST.
  - Fanout: Socket.io is used exclusively for unidirectional server-to-client broadcasts (to the responder dashboard, guardian live view `/t/:token`, and the foreground mobile app).
  - Ordering: The current position is updated only when incoming `recordedAt` timestamps are strictly newer than stored timestamps (monotonic guard). Historical telemetry preserves all valid fixes.
- Consequences: Tracking survives deep background states, app restarts, and cellular connectivity dead zones without clock-skew anomalies.

### ADR-003: Server-Held SOS Grace Window and In-System Response Lifecycle
- Context: Traditional SOS applications rely on the mobile device to complete a client-side countdown before transmitting the emergency alert. If the device is smashed, snatched, or disconnected during the countdown, no alert reaches emergency services. Furthermore, public emergency dispatch APIs (such as India ERSS-112) do not offer automated ingestion APIs.
- Decision:
  - Fail-Safe Activation: When the user triggers SOS, the phone transmits a single idempotent `POST /api/incidents` payload immediately (carrying a client-generated UUID). The server persists the incident in `PENDING` status with `graceUntil = now + 5s`.
  - In-Process Scheduler: Unless an explicit cancel request (`POST /api/incidents/:id/cancel`) is received within 5 seconds, the server atomically transitions the incident to `ACTIVE` and initiates notification dispatch. If the device is destroyed immediately after triggering, the alert fires regardless.
  - Concurrency Guard: Enforced by a raw PostgreSQL partial unique index `incident_one_open_per_user`, repeated button presses fold into the active incident.
  - In-System Triage: Responders operate an authenticated command dashboard transitioning incidents through a strict state machine: `PENDING` -> `ACTIVE` -> `ACKNOWLEDGED` -> `EN_ROUTE` -> `RESOLVED` (or `CANCELLED` / `FALSE_ALARM`).
  - Offline Redundancy: Direct SMS sent straight from the device's telephony stack serves as an automatic fallback if cellular data is unavailable.

---

## 3. System Context & Container Flowcharts

### 3.1 Level 1: System Context Diagram

```mermaid
flowchart TD
    User["Victim / User<br/>(Android Mobile App)"]
    Guardian["Guardian / Emergency Contact<br/>(Telegram / Browser Live View)"]
    Responder["Control Room Operator<br/>(Web Command Dashboard)"]

    subgraph SafeTrackSystem["SafeTrack Emergency Management Platform"]
        CloudCore["SafeTrack Cloud Backend<br/>(API, Realtime & Persistence)"]
    end

    ExternalTelegram["Telegram Bot Infrastructure<br/>(grammY API Gateway)"]
    VectorTiles["OpenFreeMap CDN<br/>(Vector Basemap Tiles)"]

    User -->|"HTTPS: Batched GPS Telemetry & SOS Triggers"| CloudCore
    CloudCore -->|"Socket.io: Incident State Updates (Foreground)"| User
    User -.->|"SMS Fallback (Offline Telephony)"| Guardian

    CloudCore -->|"Bot API: Instant Alert Dispatch"| ExternalTelegram
    ExternalTelegram -->|"Push Notifications & Tracking Links"| Guardian
    Guardian -->|"HTTPS / Socket.io: View /t/:token"| CloudCore

    Responder -->|"HTTPS / Socket.io: Triage & Incident Command"| CloudCore

    CloudCore -.->|"Vector Tile Requests"| VectorTiles
    Guardian -.->|"Vector Tile Requests"| VectorTiles
    Responder -.->|"Vector Tile Requests"| VectorTiles
```

### 3.2 Level 2: Container Architecture Diagram

```mermaid
flowchart TB
    subgraph ClientLayer["Client Layer"]
        MobileApp["Mobile Client (apps/mobile)<br/>Expo SDK 57 / React Native 0.86<br/>Foreground Service (FGS)<br/>SQLite Local Queue"]
        WebDashboard["Command Center (apps/web)<br/>React 19 + Vite 8<br/>MapLibre GL JS 6 (WebGL)<br/>Web Audio API Alarm Engine"]
        GuardianView["Guardian Live Page (apps/web)<br/>React 19 + MapLibre GL JS<br/>Tokenized URL (/t/:token)"]
    end

    subgraph ApplicationLayer["Application Core (apps/api - Docker Container)"]
        HTTPGateway["Express 5 HTTP Router<br/>Zod Middleware Validation<br/>LoginGuard & Rate Limiting"]
        RealtimeEngine["Socket.io 4 Gateway<br/>Channel / Room Fanout"]
        
        subgraph InternalModules["Modular Monolith Domains"]
            AuthModule["Auth & Session Module<br/>jose JWT / Cookie Auth"]
            TrackingModule["Tracking Ingestion Engine<br/>Monotonic Timestamp Guard"]
            IncidentModule["Incident State Machine<br/>Grace Window Scheduler"]
            NotifyModule["Notification Dispatcher<br/>grammY Telegram Engine"]
        end

        PrismaORM["Prisma 7 ORM<br/>@prisma/adapter-pg Driver"]
    end

    subgraph DataLayer["Persistence Layer"]
        PostgresDB[("PostgreSQL 16 Database<br/>Supabase / Docker<br/>Partial Unique Index Guard")]
    end

    MobileApp -->|"HTTPS POST /api/locations<br/>HTTPS POST /api/incidents"| HTTPGateway
    WebDashboard -->|"HTTPS REST + Cookie Auth"| HTTPGateway
    GuardianView -->|"HTTPS GET /api/shares/:token"| HTTPGateway

    RealtimeEngine -.->|"WSS: Global Alerts"| WebDashboard
    RealtimeEngine -.->|"WSS: Token Room Broadcasts"| GuardianView
    RealtimeEngine -.->|"WSS: Status Sync"| MobileApp

    HTTPGateway --> InternalModules
    InternalModules --> PrismaORM
    InternalModules --> RealtimeEngine
    PrismaORM --> PostgresDB
```

---

## 4. Core Subsystems Deep Dive

### 4.1 Mobile Client Architecture (`apps/mobile`)

#### 4.1.1 Expo Router & User Experience Tree
The mobile client uses Expo Router for deterministic, file-based routing. The design enforces zero cognitive overhead during distress:
- Root Route (`app/index.tsx`): Bootstraps token session, verifies hardware permissions, and determines whether an active incident exists.
- Home Screen (`app/(app)/home.tsx`): The home screen is the SOS screen. There are no tab bars, drawer menus, or multi-step navigation paths. Everything is reachable within at most 1 tap.
- Incident Modal: Visual countdown display with instant one-tap cancellation ("Cancel - I'm OK").

#### 4.1.2 Background Location Foreground Service (FGS)
To guarantee location transmission when the device is locked or minimized:
- The background task is registered in root `index.ts` using `expo-task-manager` prior to invoking `expo-router/entry`.
- `expo-location` executes an Android Foreground Service with a sticky persistent notification in the Android system drawer.
- Tracking cadence is dynamically switched based on state:
  - Standard Tracking (`SHARING`): Interval 10 seconds, distance threshold 0 meters, balanced accuracy.
  - Emergency Tracking (`SOS`): Interval 3 seconds, distance threshold 0 meters, highest navigation accuracy.

#### 4.1.3 SQLite Offline Queuing Policy & Flush Engine
Network dead zones cannot cause data loss. The offline architecture consists of:
- Embedded Database: `expo-sqlite` stores unsent GPS coordinates in a durable table (`LocationPointOutbox`).
- Enqueue Pipeline: The background location callback writes points into SQLite synchronously with client-generated UUIDs.
- Automatic Flush Engine: A background worker monitors connectivity via `@react-native-community/netinfo`.
- Backoff Retry Policy: Flushes occur in batches of up to 50 points. Upon HTTP 5xx or network drop, the engine backs off exponentially with random jitter (1s, 2s, 4s, up to 30s) to prevent stampeding the server upon reconnection.

#### 4.1.4 Pure SOS State Machine
The core incident lifecycle on the phone is managed by a pure, decoupled state machine (`src/sos/machine.ts`):
- States: `IDLE` -> `COUNTDOWN` -> `ACTIVE` -> `CANCELLED` / `RESOLVED`.
- Accidental Trigger Protection: Triggering requires a 1.5-second continuous press followed by a 5-second cancel countdown.
- Silent Operation: SOS activates without loud audio cues on the handset; only subtle tactile haptics are emitted (`expo-haptics`), preventing an assailant from noticing the alert.
- Device SMS Fallback: If network requests fail repeatedly or if device connectivity is offline when SOS is triggered, `expo-sms` directly formats and transmits SMS distress alerts to registered guardian numbers via the Android telephony manager.

```mermaid
stateDiagram-v2
    [*] --> IDLE
    IDLE --> COUNTDOWN: Hold SOS Button (1.5s)
    COUNTDOWN --> CANCELLED: Tap "Cancel - I'm OK" (Within 5s)
    COUNTDOWN --> ACTIVE: Grace Timeout Expired (5s)
    ACTIVE --> RESOLVED: Tap "I'm Safe" & Confirm
    CANCELLED --> IDLE: Reset
    RESOLVED --> IDLE: Reset
```

---

### 4.2 Backend API Architecture (`apps/api`)

#### 4.2.1 Modular Route Structure & Zod Validation
The API is organized into domain modules inside `apps/api/src/modules/`:
- `auth`: Registration, credential verification, JWT issuance, token revocation (`tokenVersion`).
- `guardians`: Emergency contact linking, single-use invite tokens, Telegram pairing.
- `incidents`: Emergency alert creation, cancelation, grace window resolution, incident timeline.
- `notify`: Multi-channel notification dispatchers and audit logging.
- `responder`: Control room triage, assignment, status transitions (`ACKNOWLEDGED`, `EN_ROUTE`, `RESOLVED`).
- `tracking`: Batched GPS fix ingestion, monotonic filtering, live position cache.

Every incoming request is parsed by Zod schemas in `middleware/validate.ts`. Payloads failing validation are rejected at the edge with HTTP 400 and structured error responses, protecting downstream business logic.

#### 4.2.2 Prisma 7 with Native PostgreSQL Driver
The persistence layer utilizes Prisma 7.10 configured with the `@prisma/adapter-pg` driver adapter.
- Native PostgreSQL Pool: Node `pg` Pool manages low-latency connection pooling.
- ESM Compilation: Prisma client is generated into `apps/api/src/generated/prisma` with explicit ECMAScript module imports.
- Zero Drift Guarantee: Schema migrations are strictly managed through Prisma Migrate.

#### 4.2.3 Raw Partial Unique Index: `incident_one_open_per_user`
To prevent race conditions where a panicked user triggers multiple concurrent emergency incidents, PostgreSQL enforces a partial unique constraint:
```sql
CREATE UNIQUE INDEX "incident_one_open_per_user" ON "Incident"("userId")
WHERE "status" IN ('PENDING', 'ACTIVE', 'ACKNOWLEDGED', 'EN_ROUTE');
```
When a duplicate SOS request arrives while an incident is open, the server identifies the active incident and folds the request into the existing timeline rather than creating duplicate state.

#### 4.2.4 In-Memory Login Guard & Rate Limiting
- Login Guard (`lib/loginGuard.ts`): Tracks failed authentication attempts per IP and per account. Automatically institutes exponential backoff lockouts upon consecutive failures to defeat credential stuffing and brute-force attacks.
- Route Rate Limiters (`middleware/rateLimit.ts`): Strict per-minute windows for sensitive endpoints (auth, SOS creation, share token generation) preventing denial-of-service abuse.

#### 4.2.5 Telegram Bot Dispatcher (grammY)
Guardian notifications are powered by the official Telegram Bot framework grammY:
- Zero Barrier Onboarding: Avoids cumbersome Indian SMS DLT registration requirements.
- Single-Tap Binding: Guardians receive an invitation link (`t.me/<bot>?start=<linkToken>`). Tapping "Start" binds their Telegram `chatId` to the user's account with verified consent.
- Immediate Dispatch: Upon incident activation, the dispatcher immediately delivers alerts containing the victim's name, timestamp, and a direct link to the real-time web tracking dashboard (`/t/:token`).

---

### 4.3 Web Response Command Center (`apps/web`)

#### 4.3.1 React 19 & Tailwind 4 Architecture
The frontend web application is constructed with React 19, Vite 8, and Tailwind CSS 4. It provides two operational views:
1. Control Room Responder Dashboard (`/dashboard`): Authenticated interface for dispatchers and emergency responders.
2. Guardian Live Tracking Page (`/t/:token`): Publicly accessible, tokenized view for authorized guardians requiring no account creation.

#### 4.3.2 MapLibre GL JS 6 with OpenFreeMap Vector Tiles
The mapping subsystem is built on hardware-accelerated WebGL vector rendering:
- Engine: MapLibre GL JS 6 delivering 60 to 120 FPS rendering.
- Vector Tiles: Served via OpenFreeMap (`https://tiles.openfreemap.org`), eliminating API key dependencies, usage billing quotas, and external 401 authorization failures.
- Beacon Theme Recolouring (`mapStyle.ts`): Dynamic runtime palette transformation applying the custom Calm Signal design tokens:
  - Dark Scheme ("Night"): Used by the responder control room for tactical readability.
  - Light Scheme ("Positron Day"): Used for guardian tracking views.
- Dynamic Layers: GPU-accelerated polyline interpolation for breadcrumb trails, pulsating accuracy circles, and moving victim beacons.

#### 4.3.3 Web Audio API Emergency Siren Engine
The command dashboard incorporates an audio siren engine (`src/lib/alarm.ts`) built directly on the Web Audio API:
- Audio Synthesis: Synthesizes a three-tone emergency alert chime using native oscillators (880 Hz A5, 1320 Hz E6, 1760 Hz A6) with exponential gain falloffs. No external audio assets or MP3 downloads are required.
- Autoplay Policy Unlocking: Automatically hooks global `pointerdown` and `keydown` gestures to unlock the browser's suspended `AudioContext` on the first user interaction.
- Repeating Alert Loop: While any active emergency incident remains in `ACTIVE` (unacknowledged) status, the chime repeats every 2.5 seconds.
- Resource Governance: Audio nodes are explicitly disconnected upon tone completion to prevent memory leaks during extended operation.

#### 4.3.4 Real-Time Socket.io Synchronization
State synchronization combines REST queries with Socket.io push events:
- On connection, clients subscribe to relevant event streams (`incident:new`, `incident:update`, `location:new`).
- Optimistic UI updates reconcile immediately with server broadcasts.
- Automatic reconnection handlers re-fetch the active incident queue upon network recovery.

---

### 4.4 Cloud Deployment Topology

#### 4.4.1 Multi-Stage Docker Build
The deployment bundle is unified into a single multi-stage Docker container (`Dockerfile`):

```
Stage 1: Web Builder (node:24-alpine)
  -> Compiles React 19 SPA via Vite into production bundle (/web/dist)

Stage 2: API Builder (node:24-alpine)
  -> Generates Prisma 7 client
  -> Compiles TypeScript backend via tsc (/app/dist)

Stage 3: Production Dependencies (node:24-alpine)
  -> Installs pruned production-only dependencies (npm ci --omit=dev)

Stage 4: Runtime Image (node:24-alpine + Tini)
  -> Copies compiled API (/app/dist) and node_modules
  -> Mounts compiled Web SPA into /public
  -> Runs under unprivileged user 'node'
  -> Supervised by Tini init process
```

#### 4.4.2 Render Hosting & Static File Serving
The compiled Docker image is hosted on Render as a Web Service. The Express 5 backend directly serves the pre-compiled React single-page application from `/public`, allowing API endpoints (`/api/*`), WebSocket connections (`/socket.io/*`), and static web pages (`/dashboard`, `/t/:token`) to coexist on a single port (3000) behind a single TLS endpoint.

#### 4.4.3 Managed PostgreSQL (Supabase, Singapore)
The reference deployment uses Supabase's free PostgreSQL in Singapore (`ap-southeast-1`), close to users in South
Asia, through its **session pooler** (Render has no IPv6 egress, and session mode supports the advisory locks
`prisma migrate deploy` needs). Any PostgreSQL 16 works. Neon's free plan doesn't: the background jobs query the
database every few seconds, so it never scales to zero and runs past the monthly compute cap. Set `DATABASE_CA_CERT`
to the provider's CA certificate so the API verifies the database's TLS certificate.

#### 4.4.4 UptimeRobot Availability Ping
To prevent Render's free tier from entering sleep states after 15 minutes of inactivity:
- UptimeRobot executes an automated HTTP GET request to `https://<app-domain>/api/health` every 5 minutes.
- The `/api/health` endpoint verifies database connectivity with a lightweight `SELECT 1` probe, keeping both the Render instance and the database connection pool warm.

```
+-----------------------------------------------------------------------------------------+
|                               CLOUD TOPOLOGY DEPLOYMENT                                 |
+-----------------------------------------------------------------------------------------+
|                                                                                         |
|   [UptimeRobot]               [Android Devices]              [Web Browsers]             |
|   5-min Ping                   HTTPS Ingestion                HTTPS / WebSockets        |
|         |                            |                               |                  |
|         +----------------------------+-------------------------------+                  |
|                                      |                                                  |
|                                      v                                                  |
|                   +------------------------------------+                                |
|                   |   Render Web Service (Docker)      |                                |
|                   |   Express 5 + Socket.io 4 + Tini   |                                |
|                   |   Static Assets in /public         |                                |
|                   +------------------------------------+                                |
|                                      |                                                  |
|                                      v TLS 5432                                         |
|                   +------------------------------------+                                |
|                   |   Managed PostgreSQL (Supabase)    |                                |
|                   |   Region: Singapore (ap-se-1)      |                                |
|                   +------------------------------------+                                |
|                                                                                         |
+-----------------------------------------------------------------------------------------+
```

---

## 5. End-to-End Data Flow & Sequence Diagrams

### 5.1 SOS Alert Ingestion & Server-Held Grace Sequence

```mermaid
sequenceDiagram
    autonumber
    actor Victim as Victim (Mobile App)
    participant API as SafeTrack API
    participant DB as PostgreSQL
    participant Scheduler as In-Process Scheduler
    participant Telegram as Telegram Bot
    actor Guardian as Guardian
    actor Responder as Control Room

    Victim->>Victim: Hold SOS Button 1.5s
    Victim->>Victim: Start 5s countdown UI
    Victim->>API: POST /api/incidents (id: UUID, lat, lng, grace: 5s)
    API->>DB: INSERT Incident (status: PENDING, graceUntil: now + 5s)
    API-->>Victim: HTTP 201 Created (incidentId)

    Note over API,Scheduler: Scenario A: User cancels within 5s
    opt User cancels alert
        Victim->>API: POST /api/incidents/:id/cancel
        API->>DB: UPDATE Incident SET status = 'CANCELLED'
        API-->>Victim: HTTP 200 OK
    end

    Note over API,Scheduler: Scenario B: Grace window expires (Activation)
    Scheduler->>DB: Check pending incidents (now >= graceUntil)
    Scheduler->>DB: UPDATE Incident SET status = 'ACTIVE', activatedAt = now
    Scheduler->>DB: INSERT IncidentEvent (type: 'ACTIVATED')
    
    par Real-Time Broadcast
        Scheduler->>Responder: Socket.io emit ('incident:new')
        Note over Responder: Web Audio Siren triggers chime
    and Guardian Telegram Alert
        Scheduler->>Telegram: Send Alert Message + Live Link (/t/:token)
        Telegram->>Guardian: Deliver message with live tracking URL
    end

    Responder->>API: POST /api/incidents/:id/acknowledge
    API->>DB: UPDATE Incident SET status = 'ACKNOWLEDGED'
    API->>Responder: Socket.io emit ('incident:update')
    Note over Responder: Siren chime stops ringing
```

### 5.2 Real-Time GPS Telemetry & WebGL Map Fanout

```mermaid
sequenceDiagram
    autonumber
    actor Victim as Victim (Mobile App)
    participant FGS as Location Foreground Service
    participant SQLite as Local SQLite Outbox
    participant API as SafeTrack API
    participant DB as PostgreSQL
    actor Responder as Control Room (MapLibre GL)
    actor Guardian as Guardian Live View (/t/:token)

    FGS->>FGS: GPS Fix received from Android LocationManager
    FGS->>SQLite: Insert LocationPoint (id: UUID, lat, lng, recordedAt)
    
    alt Online
        SQLite->>API: POST /api/locations (points: [...])
        API->>DB: Verify monotonic recordedAt > user.lastAt
        API->>DB: INSERT LocationPoints batch & UPDATE User.lastLat/Lng
        API-->>SQLite: HTTP 200 OK (incidentStatus)
        SQLite->>SQLite: Delete uploaded points from outbox

        par Fanout to Responders
            API->>Responder: Socket.io emit ('location:new')
            Note over Responder: MapLibre GL moves marker & updates polyline at 60 FPS
        and Fanout to Guardians
            API->>Guardian: Socket.io emit ('location:new')
            Note over Guardian: MapLibre GL smoothly interpolates trail
        end
    else Offline / Dead Zone
        Note over SQLite: Points accumulate in SQLite
        Note over SQLite: Exponential backoff retry loop active
        Note over SQLite: Flushes batch automatically upon reconnection
    end
```

---

## 6. Security, Privacy & Invariants

### 6.1 Authentication & Authorization
- Mobile Clients: Authenticate via JSON Web Tokens (JWT) signed with HMAC-SHA256 using `jose`. Tokens contain user claims and a `tokenVersion` (`tv`). Changing passwords or logging out increments `tokenVersion`, invalidating previously issued tokens instantly.
- Responder Dashboard: Authenticates using secure, HTTP-only, SameSite=Strict session cookies, preventing token exfiltration via cross-site scripting (XSS).
- Role-Based Access Control: Enforced at the route middleware level (`middleware/auth.ts`). Endpoints verify explicit roles (`USER`, `RESPONDER`).

### 6.2 Guardian Share Token Privacy
- Incident sharing links use high-entropy 128-bit random tokens (`/t/:token`).
- Tokens are never stored in plaintext in the database. Only their SHA-256 hash digest (`tokenHash`) is persisted. A database compromise cannot be leveraged to track active users.
- Share sessions feature strictly enforced expiration timestamps (`expiresAt`).

### 6.3 State Immutability & Audit Trail
Every incident modification writes an immutable record to the `IncidentEvent` table:
- Logged attributes: `incidentId`, `type` (`CREATED`, `ACTIVATED`, `CANCELLED`, `ACKNOWLEDGED`, `EN_ROUTE`, `RESOLVED`), `actor` (`USER`, `RESPONDER:<name>`, `SYSTEM`), and timestamp.
- Historical location points (`LocationPoint`) are append-only and cannot be updated or deleted by client requests.
