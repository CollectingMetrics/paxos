# Android releases

SafeTrack ships as an APK attached to a GitHub release. This page covers installing it, building it, signing it and
publishing it.

## Installing the app (for users)

1. On the Android phone, tap
   **[Download SafeTrack](https://github.com/CollectingMetrics/safetrack/releases/latest/download/SafeTrack.apk)**.
   This link always gets the newest version.
2. Open the downloaded file. Android asks to allow installs from your browser or file manager: allow it, go back
   and tap **Install**.
3. Open SafeTrack and follow the setup. It asks for location (choose **Allow all the time**, needed so tracking
   keeps running with the screen off), notifications and battery settings.
4. Add at least one guardian and send them the Telegram link the app gives you. They tap **Start** in Telegram once.

On Xiaomi, Redmi and POCO phones, also turn on **Autostart** for SafeTrack and set **Battery saver** to **No
restrictions**; MIUI and HyperOS otherwise stop background apps. The app's setup screens link to both settings.

Requirements: Android 8.0 or newer, 64-bit ARM (every phone from the last several years).

## Building a release APK

Everything below runs on the maintainer's machine. You need the [toolchain](requirements.md) (Node 24, JDK 17,
Android SDK) and the release keystore described in the next section.

```bash
npm install --prefix apps/mobile
(cd apps/mobile && npx expo prebuild --platform android --clean)   # regenerates android/ and applies the plugin
SAFETRACK_CLOUD_URL=https://<your-server> npm run phone:build:cloud
```

The build script refuses anything but an `https://` URL on a public host, bakes it into the app as
`EXPO_PUBLIC_API_URL`, runs `gradlew assembleRelease` and writes `apps/mobile/dist/app-cloud.apk`. A release build
refuses to start with an `http://` API URL. `android/` is generated and git-ignored: run the prebuild step again
after changing `app.json`, `plugins/` or a native dependency.

Other variants:

| Command | Produces |
|---|---|
| `npm run phone:build:cloud` | The public release, pointed at `SAFETRACK_CLOUD_URL` |
| `npm run phone:build:standalone` | A release build pointed at `EXPO_PUBLIC_API_URL` from `apps/mobile/.env` |
| `npm run phone:build:testing` | A demo build that runs without any server (fake responses) |

Before each release, bump `expo.version` in `apps/mobile/app.json` (and `android.versionCode` if you set one), so
Android treats the new APK as an update.

## Signing

Release builds are signed with a private key kept outside the repository. Android installs an update only if it is
signed with the same key as the installed app, so **losing the key means users must uninstall and lose their local
data to upgrade.** Back it up in a password manager.

The Expo config plugin `apps/mobile/plugins/withAndroidHardening.js` rewrites the generated Gradle file on every
prebuild so that release builds:

- are signed with `~/.safetrack/release.keystore`, with passwords from `~/.gradle/gradle.properties`;
- fail with a clear message if either is missing, instead of silently using the public debug key;
- allow HTTPS only (cleartext to `localhost` is allowed in debug builds only);
- disable Android backup and device-to-device transfer of the app's data.

Create the key once per machine:

```bash
mkdir -p ~/.safetrack && chmod 700 ~/.safetrack
keytool -genkeypair -v -storetype PKCS12 \
  -keystore ~/.safetrack/release.keystore -alias safetrack \
  -keyalg RSA -keysize 4096 -validity 10000 \
  -dname "CN=SafeTrack, O=SafeTrack, C=IN"
chmod 600 ~/.safetrack/release.keystore
```

`keytool` comes with JDK 17. It asks for a password; with PKCS12 the key password is the same. Then add to
`~/.gradle/gradle.properties` and `chmod 600` that file:

```properties
SAFETRACK_RELEASE_STORE_PASSWORD=<the password>
SAFETRACK_RELEASE_KEY_ALIAS=safetrack
SAFETRACK_RELEASE_KEY_PASSWORD=<the same password>
# Optional, if the keystore lives elsewhere:
# SAFETRACK_RELEASE_STORE_FILE=/absolute/path/to/release.keystore
```

For a local smoke test without the key (never distribute the result):

```bash
cd apps/mobile/android && ./gradlew assembleRelease -PSAFETRACK_ALLOW_DEBUG_SIGNED_RELEASE=true
```

## Checking a build before publishing

```bash
APK=apps/mobile/dist/app-cloud.apk
"$ANDROID_HOME"/build-tools/*/apksigner verify --print-certs "$APK"   # must show CN=SafeTrack, not "Android Debug"
"$ANDROID_HOME"/build-tools/*/aapt dump xmltree "$APK" AndroidManifest.xml | grep -E "allowBackup|usesCleartextTraffic"
```

`allowBackup` and `usesCleartextTraffic` must both be false. Then install it on a phone with mobile data only (no
USB, no Wi-Fi), sign up, and check **Settings → Safety check** shows the server as reachable.

## Publishing

```bash
cp "$APK" SafeTrack.apk
shasum -a 256 SafeTrack.apk > SafeTrack.apk.sha256
gh release create v1.0.0 SafeTrack.apk SafeTrack.apk.sha256 --title "SafeTrack 1.0.0" --notes "…"
```

Always name the file `SafeTrack.apk`: the download link in the README
(`releases/latest/download/SafeTrack.apk`) then points at the newest release without edits. Publish the SHA-256
alongside it so users can check the download wasn't tampered with.

## Known security trade-off

The phone's offline outbox (SQLite) keeps unsent location points unencrypted at rest. Rows are deleted after
delivery, after 48 hours, when the queue is full, and at logout, and Android backup is disabled, so reading them
needs root or forensic access to the phone. Encrypting the database with SQLCipher (`expo-sqlite` supports it, with
the key in SecureStore) is the fix if that threat matters for your deployment.
