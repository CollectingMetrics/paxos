# System Requirements

What a machine needs to develop, build and deploy SafeTrack. Windows, macOS and Linux are all supported natively. WSL is not needed.

- For **npm packages** (installed automatically), see [dependencies](dependencies.md).
- For the **step-by-step first run**, see [getting started](getting-started.md).

---

## 1. What you need for which part

| You want to… | You need |
|---|---|
| Run the API + web dashboard | Node.js 24, Docker Desktop, Git |
| Build and run the Android app | All of the above, plus JDK 17, Android SDK (platform 36, NDK 27.1), and an Android phone with USB debugging (or an emulator) |
| Deploy to the cloud | A Render account, a PostgreSQL database (Supabase free tier works) and a Telegram bot. See [deployment](deployment.md) |

## 2. Hardware

| | Minimum | Recommended |
|---|---|---|
| CPU | 4 cores (x64 or ARM64) | 8 cores |
| RAM | 8 GB (use a real phone, not an emulator) | 16 GB+ (Docker + emulator + Metro + IDE together) |
| Free disk | 30 GB SSD | 50 GB SSD |

Disk breakdown: Android SDK + NDK ≈ 9 GB · Gradle cache ≈ 5 GB · Docker images and the DB volume ≈ 5 GB · `node_modules` for the 3 apps ≈ 4 GB.

## 3. Toolchain versions

These versions are pinned. Newer majors (especially Java 21+) break the Android build.

| Tool | Version | Used for |
|---|---|---|
| Node.js | **24.x** (npm 11) | API, web build, Expo CLI. Pinned in `.node-version` and `engines` |
| Docker Desktop | Compose v2 | Local PostgreSQL 16 (`docker-compose.yml`), production image |
| Git | 2.40+ | Source control |
| JDK | **17** | Gradle / Android build |
| Android SDK Platform | 36 (`compileSdk`/`targetSdk` 36, `minSdk` 24 = Android 7+) | Android build |
| Android Build-Tools | 36.0.0 | APK packaging |
| Android NDK | 27.1.12297006 | Native modules (pinned by React Native 0.86) |
| CMake | 3.22.1 | Native modules |
| Gradle / AGP / Kotlin | 9.3.1 / 8.12 / 2.1.20 | Downloaded automatically by the Gradle wrapper. Don't install them yourself |

Android Studio is optional. It is simply the easiest way to get the SDK. The build itself runs from the command line.

---

## 4. Install by operating system

### Windows 10/11 (x64 or ARM64)

Run in **PowerShell**:

```powershell
winget install Git.Git
winget install Schniz.fnm                 # Node version manager (reads .node-version)
winget install Docker.DockerDesktop       # uses its own WSL2 backend; you don't need to use WSL yourself
winget install Microsoft.OpenJDK.17
winget install Google.AndroidStudio       # SDK installer + optional emulator

# Node 24 through fnm (restart PowerShell after installing fnm first)
fnm env --use-on-cd | Out-String | Invoke-Expression   # add this line to your $PROFILE as well
fnm install 24
fnm use 24
```

Open Android Studio once and go to **More Actions → SDK Manager**. In **SDK Platforms**, tick Android 16 (API 36). In **SDK Tools**, tick *Show Package Details*, then select Build-Tools 36.0.0, NDK 27.1.12297006, CMake 3.22.1, Platform-Tools and *Google USB Driver*. The SDK installs to `%LOCALAPPDATA%\Android\Sdk`.

Set environment variables (once, then **open a new terminal**):

```powershell
$jdk = (Get-ChildItem "C:\Program Files\Microsoft\jdk-17*" | Select-Object -First 1).FullName
[Environment]::SetEnvironmentVariable("JAVA_HOME", $jdk, "User")
[Environment]::SetEnvironmentVariable("ANDROID_HOME", "$env:LOCALAPPDATA\Android\Sdk", "User")
$userPath = [Environment]::GetEnvironmentVariable("Path", "User")
[Environment]::SetEnvironmentVariable("Path", "$userPath;$env:LOCALAPPDATA\Android\Sdk\platform-tools;$env:LOCALAPPDATA\Android\Sdk\emulator", "User")
```

Windows-specific notes:

- **Clone to a short path with no spaces**, e.g. `C:\dev\safetrack`. Native Android builds (CMake/Ninja) fail on long paths.
- **Enable long paths** once, from an *Administrator* PowerShell:
  ```powershell
  New-ItemProperty -Path "HKLM:\SYSTEM\CurrentControlSet\Control\FileSystem" -Name LongPathsEnabled -Value 1 -PropertyType DWORD -Force
  git config --system core.longpaths true
  ```
- **USB drivers:** Pixel phones use the *Google USB Driver* (SDK Tools above). Xiaomi/POCO, Samsung, OnePlus and other brands need the manufacturer's USB driver if `adb devices` shows nothing.
- Line endings are handled by `.gitattributes`, so shell scripts used inside Docker stay LF on a Windows checkout. No `core.autocrlf` changes are needed.

### macOS 13+ (Apple Silicon or Intel)

```bash
brew install git node@24 openjdk@17
brew install --cask docker android-studio      # or: brew install --cask android-commandlinetools
```

Add to `~/.zshrc`, then `source ~/.zshrc`:

```bash
export JAVA_HOME="$(brew --prefix openjdk@17)/libexec/openjdk.jdk/Contents/Home"
export ANDROID_HOME="$HOME/Library/Android/sdk"
export PATH="$(brew --prefix node@24)/bin:$JAVA_HOME/bin:$ANDROID_HOME/platform-tools:$ANDROID_HOME/emulator:$PATH"
```

Install the SDK packages with Android Studio's SDK Manager (same list as Windows, minus the USB driver), or use the command line in [§5](#5-android-sdk-packages-command-line).

### Linux (Ubuntu 22.04+/Debian 12)

```bash
sudo apt-get update && sudo apt-get install -y git curl unzip openjdk-17-jdk
curl -fsSL https://fnm.vercel.app/install | bash && fnm install 24    # or Node 24 from nodejs.org
# Docker Engine + Compose plugin: https://docs.docker.com/engine/install/
```

Add to `~/.bashrc`:

```bash
export JAVA_HOME="/usr/lib/jvm/java-17-openjdk-amd64"   # -arm64 on ARM
export ANDROID_HOME="$HOME/Android/Sdk"
export PATH="$JAVA_HOME/bin:$ANDROID_HOME/platform-tools:$ANDROID_HOME/emulator:$PATH"
```

For USB debugging, add yourself to the `plugdev` group and install the `android-sdk-platform-tools-common` udev rules. The emulator needs KVM (`/dev/kvm`).

---

## 5. Android SDK packages (command line)

Use this instead of the Android Studio GUI if you prefer. `sdkmanager` comes from the *Android SDK Command-line Tools* package (on Windows it is `sdkmanager.bat`).

```bash
sdkmanager --licenses
sdkmanager "platform-tools" "platforms;android-36" "build-tools;36.0.0" "ndk;27.1.12297006" "cmake;3.22.1"
# Optional emulator (use x86_64 on Intel/AMD PCs, arm64-v8a on Apple Silicon / ARM):
sdkmanager "emulator" "system-images;android-36;google_apis;x86_64"
avdmanager create avd -n safetrack -k "system-images;android-36;google_apis;x86_64" -d pixel_7
```

## 6. Verify your setup

```bash
node -v                    # v24.x
java -version              # openjdk version "17.x"
docker compose version     # Docker Compose version v2.x
adb version                # Android Debug Bridge …
adb devices                # your phone listed as "device" (not "unauthorized")
```

Check `ANDROID_HOME` with `echo $ANDROID_HOME` (macOS/Linux) or `echo $env:ANDROID_HOME` (PowerShell).

---

## 7. Ports used locally

| Port | Service |
|---|---|
| 3000 | API (REST + Socket.io) |
| 5173 | Web dev server (Vite). Proxies `/api` and `/socket.io` to :3000 |
| 5432 | PostgreSQL (Docker) |
| 8081 | Metro bundler (mobile dev) |
| 8080 | Production image via `npm run prod:local` |
| 5555 | Prisma Studio |

The phone reaches 3000 and 8081 on your computer through `adb reverse` (`npm run phone:connect`).

## 8. External accounts (deployment and alerts)

| Service | Needed for | Config |
|---|---|---|
| Telegram (`@BotFather`) | Guardian SOS alerts. Optional in dev; the API runs without it | `TELEGRAM_BOT_TOKEN`, `TELEGRAM_BOT_USERNAME`. Use separate dev and prod bots |
| Supabase (or any PostgreSQL 16) | Production database | `DATABASE_URL`: the **session pooler** URI; `DATABASE_CA_CERT`: the provider's CA certificate |
| Render | Hosting the Docker image | `render.yaml` blueprint |
| UptimeRobot (or similar) | Keeping the free Render instance awake | Ping `https://<your-app>/api/health` every 5 minutes |
