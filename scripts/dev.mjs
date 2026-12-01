#!/usr/bin/env node
/**
 * `npm run dev`: start the Postgres container, then the API (:3000) and the web app (:5173) side by side.
 * Plain Node (no bash `&` / `wait`), so it behaves the same in PowerShell, cmd, zsh and bash.
 * Ctrl+C stops both servers; if either one exits, the other is stopped too.
 */
import { spawn, spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const isWindows = process.platform === "win32";
const npm = isWindows ? "npm.cmd" : "npm";

const db = spawnSync(npm, ["run", "db:up"], { cwd: root, stdio: "inherit", shell: isWindows });
if (db.status !== 0) {
  console.error("\n✗ Could not start the database. Is Docker Desktop running?");
  process.exit(db.status ?? 1);
}

const colors = { api: "\x1b[36m", web: "\x1b[35m" };
const children = [];

function start(name, script) {
  const child = spawn(npm, ["run", script], { cwd: root, shell: isWindows, env: { ...process.env, FORCE_COLOR: "1" } });
  const prefix = `${colors[name]}[${name}]\x1b[0m `;
  for (const stream of [child.stdout, child.stderr]) {
    let pending = "";
    stream.on("data", (chunk) => {
      const lines = (pending + chunk.toString()).split(/\r?\n/);
      pending = lines.pop() ?? "";
      for (const line of lines) process.stdout.write(prefix + line + "\n");
    });
  }
  child.on("exit", (code) => {
    console.log(`${prefix}exited with code ${code}`);
    stopAll(code ?? 0);
  });
  children.push(child);
}

let stopping = false;
function stopAll(code) {
  if (stopping) return;
  stopping = true;
  for (const child of children) {
    if (child.exitCode !== null) continue;
    // On Windows, npm runs inside cmd.exe: kill the whole process tree, not just the shell.
    if (isWindows) spawnSync("taskkill", ["/pid", String(child.pid), "/T", "/F"], { stdio: "ignore" });
    else child.kill("SIGTERM");
  }
  process.exitCode = code;
}

process.on("SIGINT", () => stopAll(0));
process.on("SIGTERM", () => stopAll(0));

start("api", "dev:api");
start("web", "dev:web");
