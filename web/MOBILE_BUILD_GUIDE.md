# Taskify Mobile Build Guide (Android APK & iOS)

Taskify is built as an **offline-first Progressive Web App (PWA)** wrapped with **Capacitor**, enabling **1-click cloud Android APK builds via GitHub Actions**, instant browser PWA installation, and local **Android APK** / **iOS** builds with high-priority offline Lock-Screen alarms via `@capacitor/local-notifications`.

---

## Option A: 1-Click Cloud Android APK via GitHub Actions (Recommended — No Android Studio Needed!)

Build and download an installable **`Taskify-Android.apk`** directly from GitHub in 3 steps without installing Java, Gradle, or Android Studio on your PC:

1. **Push this repository to GitHub** (to the `main` branch). The workflow at `.github/workflows/build-android-apk.yml` automatically starts building on every push to `main` (or trigger it manually anytime from the **Actions** tab → **Build Taskify Android APK** → **Run workflow**).
2. **Wait ~3–5 minutes** for the **Build Taskify Android APK** run to turn green. It automatically builds the web app, scaffolds Capacitor Android, runs `node scripts/patch-android-alarms.mjs` (injecting Android Lock-Screen alarm permissions + Taskify launcher icons), and compiles the APK.
3. **Download & install on your phone:** Open the finished workflow run → scroll to **Artifacts** → click **`Taskify-Android-APK`** → unzip it to get **`Taskify-Android.apk`**, transfer it to your Android phone, and tap to install (enable *Install unknown apps* if prompted).

> **Tip:** Built APK artifacts are retained on GitHub for **90 days**.

---

## Option B: Install Instantly as a PWA (No SDK Required)

Once hosted over HTTPS (for example on Vercel or Netlify):

- **Android (Chrome / Edge):** Open the Taskify URL → tap the browser menu (`⋮`) → **Install app** (or **Add to Home screen**).
- **iOS (Safari):** Open the Taskify URL → tap **Share** (`↑`) → **Add to Home Screen**.
- **Desktop (Chrome / Edge):** Click the install icon in the address bar.

Taskify's service worker (`public/sw.js`) caches the app shell and static assets for full offline launches while keeping Supabase sync API traffic uncached and live.

---

## Option C: Build a Native Android APK Locally with Capacitor

### 1. Prerequisites

- **Node.js 20+** and **npm**
- **Java Development Kit (JDK) 17** (`JAVA_HOME` configured — Capacitor 6 LTS requirement)
- **Android Studio** (with **Android SDK Platform 34+**, **Android SDK Build-Tools**, and **Platform-Tools** installed)

### 2. Configure Environment (Optional for Cloud Sync)

From the `web/` directory:

```bash
cp .env.example .env
```

Fill in `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` in `web/.env` if you want cross-device cloud sync baked into the APK.

### 3. Install Dependencies & Build Web Bundle

```bash
cd web
npm install
npm run build
```

### 4. Add, Patch, & Sync the Android Native Project

Run once to scaffold the native `android/` project:

```bash
npm run mobile:add-android
# equivalent to: npx cap add android
```

Patch `AndroidManifest.xml` with Lock-Screen alarm permissions (`POST_NOTIFICATIONS`, `SCHEDULE_EXACT_ALARM`, `USE_EXACT_ALARM`, `WAKE_LOCK`, `RECEIVE_BOOT_COMPLETED`, `VIBRATE`, `USE_FULL_SCREEN_INTENT`), `showWhenLocked`/`turnScreenOn` on `MainActivity`, and copy Taskify's launcher icons into Android `mipmap-*` folders:

```bash
npm run mobile:patch-android
# equivalent to: node scripts/patch-android-alarms.mjs
```

Sync the compiled `dist/` bundle and Capacitor plugins (`@capacitor/local-notifications`) into Android:

```bash
npx cap sync android
```

> Whenever you edit web code later, run `npm run mobile:sync` (which executes `npm run build && npx cap sync`) to update the native project.

### 5. Export a Debug Android APK

#### Method 1 — Command Line (Gradle, Fast & Scriptable)

**Windows (PowerShell):**

```powershell
cd android
.\gradlew.bat assembleDebug
```

**macOS / Linux:**

```bash
cd android
./gradlew assembleDebug
```

Your installable debug APK is generated at:

```text
web/android/app/build/outputs/apk/debug/app-debug.apk
```

To install directly onto a USB-connected Android phone with USB Debugging enabled:

```bash
adb install -r android/app/build/outputs/apk/debug/app-debug.apk
```

#### Method 2 — Android Studio GUI

```bash
npm run mobile:open-android
# equivalent to: npx cap open android
```

1. Wait for Gradle Sync to finish.
2. Choose **Build → Build Bundle(s) / APK(s) → Build APK(s)**.
3. Click **locate** in the notification banner to open `android/app/build/outputs/apk/debug/app-debug.apk`.

---

### 6. Export a Signed Release Android APK / Play Store AAB

#### Generate a Release Keystore (First Time Only)

```bash
keytool -genkey -v -keystore taskify-release.jks \
  -keyalg RSA -keysize 2048 -validity 10000 \
  -alias taskify
```

> Keep `taskify-release.jks` and its passwords out of version control.

#### Build Signed APK / AAB in Android Studio (Recommended)

1. Run `npm run mobile:patch-android`, `npm run mobile:sync`, and `npm run mobile:open-android`.
2. Go to **Build → Generate Signed App Bundle / APK...**
3. Select **APK** (for direct sideload distribution) or **Android App Bundle (AAB)** (for Google Play).
4. Point to `taskify-release.jks`, enter your alias and passwords, select the **release** build variant, and click **Create**.

#### Or Build via Gradle CLI (Once `signingConfigs` Is Added in `android/app/build.gradle`)

```powershell
cd android
.\gradlew.bat assembleRelease   # Outputs android/app/build/outputs/apk/release/app-release.apk
.\gradlew.bat bundleRelease     # Outputs android/app/build/outputs/bundle/release/app-release.aab
```

---

### 7. Android Offline Lock-Screen Alarm Details (Android 12 / 13+)

Taskify automatically detects the Capacitor native runtime and configures a dedicated high-priority Android Notification Channel (`taskify_alarms`, `importance: 5`, `visibility: 1` PUBLIC) with interactive Lock-Screen actions (`Mark Done`, `Snooze 15m`, and `Snooze / Reschedule`) through `src/lib/nativeNotifications.ts`.

- All scheduled alarms use `allowWhileIdle: true` so they fire reliably even during Android Doze mode.
- Running `npm run mobile:patch-android` (automatically executed by GitHub Actions) injects exact-alarm and lock-screen wake permissions plus `android:showWhenLocked="true"` and `android:turnScreenOn="true"` on `.MainActivity`.
- On Android 13+, grant **Notifications** and (if prompted in App Info → Alarms & reminders) **Allow setting alarms and reminders** for exact offline timing.

---

## Option D: Build for iOS (macOS + Xcode Required)

```bash
cd web
npm install @capacitor/ios
npm run build
npx cap add ios
npx cap sync ios
npx cap open ios
```

In Xcode, select your Apple Developer Signing Team under **Signing & Capabilities**, connect an iPhone or Simulator, and press **Run (`⌘R`)** or **Product → Archive** to distribute.
