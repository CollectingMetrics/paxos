#!/usr/bin/env node
/**
 * Cross-platform Android build helper (works in PowerShell, cmd, zsh and bash).
 *
 * node scripts/android.mjs → dev build on a USB phone (expo run:android, arm64-v8a)
 * node scripts/android.mjs --emulator → dev build on this PC's emulator (x86_64 on Intel/AMD, arm64-v8a on ARM)
 * node scripts/android.mjs --apk → production release APK (gradlew assembleRelease, arm64-v8a)
 * node scripts/android.mjs --apk --cloud → cloud release APK (SAFETRACK_CLOUD_URL=https://...)
 * node scripts/android.mjs --apk --testing → standalone testing APK (EXPO_PUBLIC_APP_MODE=testing)
 *
 * Any other arguments are passed through, e.g. `npm run android -- --device "Pixel 7"`.
 *
 * Building one ABI instead of four roughly quarters native compile time. Gradle reads the
 * ORG_GRADLE_PROJECT_reactNativeArchitectures environment variable as the reactNativeArchitectures property.
 */
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const mobileDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const isWindows = process.platform === "win32";
const OWN_FLAGS = ["--emulator", "--apk", "--offline", "--test", "--testing", "--prod", "--cloud"];
const args = new Set(process.argv.slice(2));
const passThrough = process.argv.slice(2).filter((a) => !OWN_FLAGS.includes(a));

/** Loopback / emulator-host / RFC 1918 hostnames (from src/config.ts isPrivateHost). */
function isPrivateHost(hostname) {
  const h = hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (h === "localhost" || h === "::1") return true;
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(h);
  if (!m) return false;
  const [a, b] = [Number(m[1]), Number(m[2])];
  if ([a, b, Number(m[3]), Number(m[4])].some((n) => n > 255)) return false;
  return a === 127 || a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168);
}

const isTesting = args.has("--offline") || args.has("--test") || args.has("--testing");
const isCloud = args.has("--cloud");
let cloudUrl = "";

if (isCloud && isTesting) {
  console.error("✗ Cannot specify both --cloud and testing flags (--offline, --test, --testing)");
  process.exit(1);
}

if (isCloud) {
  const rawUrl = process.env.SAFETRACK_CLOUD_URL;
  if (!rawUrl || !rawUrl.trim()) {
    console.error("✗ --cloud requires SAFETRACK_CLOUD_URL environment variable to be set (e.g. SAFETRACK_CLOUD_URL=https://safetrack.onrender.com)");
    process.exit(1);
  }
  cloudUrl = rawUrl.trim().replace(/\/$/, "");
  if (!cloudUrl.startsWith("https://")) {
    console.error(`✗ SAFETRACK_CLOUD_URL must start with "https://" (got: "${cloudUrl}")`);
    process.exit(1);
  }
  let hostname = "";
  try {
    const parsed = new URL(cloudUrl);
    hostname = parsed.hostname;
  } catch (err) {
    console.error(`✗ SAFETRACK_CLOUD_URL is not a valid URL: ${err.message}`);
    process.exit(1);
  }
  if (!hostname || isPrivateHost(hostname)) {
    console.error(`✗ SAFETRACK_CLOUD_URL cannot point to localhost or a private IP (${hostname || "invalid host"})`);
    process.exit(1);
  }
}

const abi = args.has("--emulator") && process.arch !== "arm64" ? "x86_64" : "arm64-v8a";
const env = { ...process.env, ORG_GRADLE_PROJECT_reactNativeArchitectures: abi };

if (isTesting) {
  env.EXPO_PUBLIC_APP_MODE = "testing";
  env.EXPO_PUBLIC_OFFLINE_TEST_MODE = "true";
  console.log("› Target: Standalone Testing Build (EXPO_PUBLIC_APP_MODE=testing)");
} else if (isCloud) {
  env.EXPO_PUBLIC_APP_MODE = "production";
  delete env.EXPO_PUBLIC_OFFLINE_TEST_MODE;
  env.EXPO_PUBLIC_API_URL = cloudUrl;
  env.EXPO_PUBLIC_ALLOW_LOCAL_HTTP = "false";
  delete env.SAFETRACK_ALLOW_DEBUG_SIGNED_RELEASE;
  delete env.ORG_GRADLE_PROJECT_SAFETRACK_ALLOW_DEBUG_SIGNED_RELEASE;
  console.log(`› Target: Cloud Production Build (${cloudUrl})`);
} else {
  env.EXPO_PUBLIC_APP_MODE = "production";
  delete env.EXPO_PUBLIC_OFFLINE_TEST_MODE;
  console.log("› Target: Golden Production Build (EXPO_PUBLIC_APP_MODE=production)");
}

console.log(`› Android ABI: ${abi}`);

const envLocalPath = path.join(mobileDir, ".env.local");
let envLocalContent = `EXPO_PUBLIC_APP_MODE=${isTesting ? "testing" : "production"}\nEXPO_PUBLIC_OFFLINE_TEST_MODE=${isTesting ? "true" : "false"}\n`;
if (isCloud) {
  envLocalContent += `EXPO_PUBLIC_API_URL=${cloudUrl}\nEXPO_PUBLIC_ALLOW_LOCAL_HTTP=false\n`;
}
fs.writeFileSync(envLocalPath, envLocalContent);

function cleanup() {
  if (fs.existsSync(envLocalPath)) {
    try {
      fs.unlinkSync(envLocalPath);
    } catch {}
  }
}
process.on("exit", cleanup);
process.on("SIGINT", () => {
  cleanup();
  process.exit(130);
});
process.on("SIGTERM", () => {
  cleanup();
  process.exit(143);
});

try {
  if (args.has("--apk")) {
    const androidDir = path.join(mobileDir, "android");
    if (!fs.existsSync(androidDir)) {
      console.error("✗ apps/mobile/android does not exist yet. Run `npm run android` once (or `npm run prebuild`) first.");
      process.exit(1);
    }
    const cmd = isWindows ? "gradlew.bat" : "./gradlew";

    // Invalidate cached React Native JS bundle and intermediate assets to guarantee fresh packaging
    const pathsToClean = [
      path.join(androidDir, "app", "build", "generated", "assets", "react", "release"),
      path.join(androidDir, "app", "build", "intermediates", "assets", "release"),
      path.join(androidDir, "app", "build", "intermediates", "compressed_assets", "release"),
      path.join(androidDir, "app", "build", "outputs", "apk", "release", "app-release.apk"),
      path.join(androidDir, "app", "build", "outputs", "apk", "release", "app-cloud.apk"),
      path.join(androidDir, "app", "build", "outputs", "apk", "release", "app-testing.apk"),
      path.join(androidDir, "app", "build", "outputs", "apk", "release", "app-production.apk"),
    ];
    for (const p of pathsToClean) {
      if (fs.existsSync(p)) fs.rmSync(p, { recursive: true, force: true });
    }

    const result = spawnSync(cmd, [":app:cleanMergeReleaseAssets", ":app:cleanCompressReleaseAssets", ":app:cleanPackageRelease", "assembleRelease", "--no-build-cache", ...passThrough], {
      cwd: androidDir,
      env,
      stdio: "inherit",
      shell: isWindows,
    });

    if ((result.status ?? 1) !== 0) {
      process.exit(result.status ?? 1);
    }

    const outDir = path.join(androidDir, "app", "build", "outputs", "apk", "release");
    const baseApk = path.join(outDir, "app-release.apk");
    if (fs.existsSync(baseApk)) {
      const targetName = isCloud ? "app-cloud.apk" : isTesting ? "app-testing.apk" : "app-production.apk";
      const targetApk = path.join(outDir, targetName);
      fs.copyFileSync(baseApk, targetApk);

      const distDir = path.join(mobileDir, "dist");
      if (!fs.existsSync(distDir)) fs.mkdirSync(distDir, { recursive: true });
      const distApk = path.join(distDir, targetName);
      fs.copyFileSync(baseApk, distApk);

      console.log(`\n🎉 Success! Built ${targetName} (${(fs.statSync(distApk).size / (1024 * 1024)).toFixed(1)} MB)`);
      console.log(`📁 Distribution Artifact: ${distApk}`);
      console.log(`📁 Gradle Output: ${targetApk}`);
    }
    process.exit(0);
  } else {
    const result = spawnSync(isWindows ? "npx.cmd" : "npx", ["expo", "run:android", ...passThrough], {
      cwd: mobileDir,
      env,
      stdio: "inherit",
      shell: isWindows,
    });
    process.exit(result.status ?? 1);
  }
} finally {
  cleanup();
}
