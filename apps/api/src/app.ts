import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import compression from "compression";
import cookieParser from "cookie-parser";
import cors from "cors";
import express from "express";
import helmet from "helmet";
import { pinoHttp } from "pino-http";
import { prisma } from "./db.js";
import type { HealthDTO } from "./contracts.js";
import { env, isProd } from "./env.js";
import { logger, redactUrl } from "./lib/logger.js";
import { errorHandler, notFoundHandler } from "./middleware/errorHandler.js";
import { apiLimiter } from "./middleware/rateLimit.js";
import { authRouter } from "./modules/auth/auth.routes.js";
import { guardiansRouter } from "./modules/guardians/guardians.routes.js";
import { incidentsRouter } from "./modules/incidents/incidents.routes.js";
import { responderRouter } from "./modules/responder/responder.routes.js";
import { jobsHealth } from "./modules/incidents/jobs.js";
import { telegramIssue, telegramState } from "./modules/notify/telegram.js";
import { locationsRouter, publicRouter, sharesRouter } from "./modules/tracking/tracking.routes.js";

/**
 * Browsers may only call us from our own origin in production (the web app is served
 * from PUBLIC_URL). Requests without an Origin header (the Android app, curl) are unaffected by CORS.
 */
export const corsOrigin = (): string[] | boolean => (isProd ? [new URL(env.PUBLIC_URL).origin] : true);

/**
 * Paths that get the single-page app's index.html. Dotfiles and anything that looks like a file (`/.env`,
 * `/package.json`) get a plain 404 instead, so a scanner never sees "200 OK" for a file that isn't there.
 */
export function isSpaPath(p: string): boolean {
  if (p.startsWith("/api") || p.startsWith("/socket.io")) return false;
  return !p.split("/").some((seg) => seg.startsWith(".") || /\.[a-z0-9]{1,8}$/i.test(seg));
}

const here = path.dirname(fileURLToPath(import.meta.url));
// In the Docker image the built web app is copied to /app/public (see Dockerfile).
const webDist = [path.resolve(here, "../public"), path.resolve(here, "../../web/dist")].find((p) =>
  existsSync(path.join(p, "index.html")),
);

export function createApp() {
  const app = express();
  app.set("trust proxy", 1); // Render / any reverse proxy terminates TLS in front of us

  app.use(
    helmet({
      contentSecurityPolicy: {
        directives: {
          "img-src": ["'self'", "data:", "blob:", "https://*.tile.openstreetmap.org", "https://*.basemaps.cartocdn.com", "https://tiles.openfreemap.org"],
          // Production only talks to its own host (REST + Socket.io) and the map tiles.
          "connect-src": isProd
            ? ["'self'", `wss://${new URL(env.PUBLIC_URL).host}`, "https://tiles.openfreemap.org"]
            : ["'self'", "ws:", "wss:", "https://tiles.openfreemap.org"],
          "worker-src": ["'self'", "blob:"],
          "child-src": ["'self'", "blob:"],
          "media-src": ["'self'", "data:"],
          "upgrade-insecure-requests": null, // Render already serves HTTPS; this would break http://localhost checks
        },
      },
    }),
  );
  app.use(cors({ origin: corsOrigin() }));
  // Gzip/deflate for JSON and static files (Render doesn't compress for us). Tiny bodies stay raw.
  app.use(compression({ threshold: 1024 }));
  app.use(cookieParser()); // St_session
  app.use(express.json({ limit: "200kb" }));
  app.use(
    pinoHttp({
      logger,
      autoLogging: { ignore: (req) => req.url === "/api/health" || !req.url?.startsWith("/api") },
      serializers: {
        req: (req: { method: string; url: string }) => ({ method: req.method, url: redactUrl(req.url) }),
        res: (res: { statusCode: number }) => ({ status: res.statusCode }),
      },
    }),
  );

  /**
 * deep health (Render health check + UptimeRobot): 503 when the DB is down or the grace loop that
 * activates SOS alerts hasn't ticked for > 10 s. Telegram state is reported but doesn't fail the check
 * (a Telegram outage must not make Render restart a healthy API mid-SOS).
 */
  app.get("/api/health", async (_req, res) => {
    let db: "up" | "down" = "up";
    try {
      await prisma.$queryRaw`SELECT 1`;
    } catch {
      db = "down";
    }
    const jobs = jobsHealth();
    const ok = db === "up" && jobs.ok;
    const telegramProblem = telegramIssue();
    const body: HealthDTO = {
      ok,
      db,
      telegram: telegramState(),
      ...(telegramProblem ? { telegramIssue: telegramProblem } : {}),
      jobs,
      time: new Date().toISOString(),
    };
    res.status(ok ? 200 : 503).setHeader("Cache-Control", "no-store").json(body);
  });

  app.use("/api", apiLimiter);
  app.use("/api/auth", authRouter);
  app.use("/api/guardians", guardiansRouter);
  app.use("/api/locations", locationsRouter);
  app.use("/api/shares", sharesRouter);
  app.use("/api/public", publicRouter);
  app.use("/api/incidents", incidentsRouter);
  app.use("/api/responder", responderRouter);

  app.use("/api", notFoundHandler);

  // Web dashboard + guardian live page (single-page app). In dev, Vite serves it on:5173 instead.
  if (webDist) {
    // Vite's hashed /assets/* never change → cached for a year; everything else revalidates.
    app.use(
      "/assets",
      express.static(path.join(webDist, "assets"), { index: false, immutable: true, maxAge: "365d" }),
      (_req: express.Request, res: express.Response) => res.status(404).end(), // never serve index.html as a JS chunk
    );
    app.use(express.static(webDist, { index: false, maxAge: 0, setHeaders: (res) => res.setHeader("Cache-Control", "no-cache") }));
    app.get(/^(?!\/api|\/socket\.io).*/, (req, res) => {
      if (!isSpaPath(req.path)) {
        res.status(404).type("text/plain").send("Not found");
        return;
      }
      res.setHeader("Cache-Control", "no-cache"); // index.html: always revalidate so a deploy is picked up
      res.sendFile(path.join(webDist, "index.html"));
    });
  }

  app.use(errorHandler);
  return app;
}
