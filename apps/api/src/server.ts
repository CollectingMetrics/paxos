import { createServer } from "node:http";
import { createApp } from "./app.js";
import { prisma } from "./db.js";
import { env } from "./env.js";
import { logger } from "./lib/logger.js";
import { drainIncidentJobs, startIncidentJobs, stopIncidentJobs } from "./modules/incidents/jobs.js";
import { startTelegramBot, stopTelegramBot } from "./modules/notify/telegram.js";
import { closeSocket, initSocket } from "./realtime/socket.js";

// backstop: one bad promise somewhere must never take down SOS activation for everyone.
// Handlers still validate and catch their own errors; this only logs what slipped through.
process.on("unhandledRejection", (reason) => logger.error({ err: reason }, "unhandled rejection (kept running)"));
process.on("uncaughtException", (err) => logger.error({ err }, "uncaught exception (kept running)"));

const app = createApp();
const server = createServer(app);
initSocket(server);

// A port clash (EADDRINUSE) or permission error is reported clearly, then we exit for the supervisor.
server.on("error", (err: NodeJS.ErrnoException) => {
  logger.fatal({ err, port: env.PORT }, "HTTP server failed to listen");
  process.exit(1);
});

server.listen(env.PORT, () => {
  logger.info(`🛡️  SafeTrack API listening on http://localhost:${env.PORT} (${env.NODE_ENV})`);
  startIncidentJobs();
});

startTelegramBot();

const SHUTDOWN_TIMEOUT_MS = 10_000;
let shuttingDown = false;

/**
 * Stop taking new work, let in-flight activations/dispatches finish (so nothing is cut between
 * ACTIVE and its alerts), close sockets and HTTP, then the DB. A hard timeout guarantees we exit.
 */
async function shutdown(signal: string) {
  if (shuttingDown) return;
  shuttingDown = true;
  logger.info(`${signal} received, shutting down`);
  const hard = setTimeout(() => {
    logger.error("shutdown timed out, exiting");
    process.exit(1);
  }, SHUTDOWN_TIMEOUT_MS);
  hard.unref();
  try {
    stopIncidentJobs();
    await stopTelegramBot();
    await drainIncidentJobs(SHUTDOWN_TIMEOUT_MS - 2000);
    server.closeIdleConnections();
    await closeSocket(); // io.close also closes the HTTP server once open requests finish
    if (server.listening) await new Promise<void>((resolve) => server.close(() => resolve()));
    await prisma.$disconnect();
    process.exit(0);
  } catch (err) {
    logger.error({ err }, "shutdown failed");
    process.exit(1);
  }
}
process.on("SIGTERM", () => void shutdown("SIGTERM"));
process.on("SIGINT", () => void shutdown("SIGINT"));
