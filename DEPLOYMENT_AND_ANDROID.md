# MOD STYLE | مد استایل — Deployment, SMS, Database & Android APK Guide

This repository contains **one integrated three-interface platform** sharing the exact same Express backend, **Cloud SQL (PostgreSQL)** database via Drizzle ORM, **Firebase Authentication** (Google Sign-In), real Iranian Phone OTP adapter, transactional booking engine, and scheduled SMS notification system:

1. **Public Responsive Website**: `/` (and `/booking`, `/dashboard`)
2. **Mobile-First Installable Android App (PWA + Capacitor)**: `/app`
3. **Separate Protected Admin Portal**: `/admin` (Primary Super Admin: `09369165097`)

---

## 1. Required Server-Side Secrets / Environment Variables

Configure these in **Settings > Secrets** (never commit API keys to git):

| Variable | Purpose |
| :--- | :--- |
| `GEMINI_API_KEY` | Smart multimodal style matching (`gemini-embedding-2`) |
| `APP_URL` | Hosted HTTPS URL (used in SMS follow-up booking links & Capacitor live mode) |
| `SESSION_SECRET` | Strong random secret used for HMAC-hashing OTP verification codes |
| `SMS_GATEWAY_PROVIDER` | One of: `kavenegar`, `sms_ir`, `melipayamak`, `ippanel`, `custom_webhook` |
| `SMS_GATEWAY_API_KEY` | Server-side API key from your Iranian SMS provider |
| `SMS_GATEWAY_SENDER` | Dedicated sender line number (when required by provider) |
| `SMS_OTP_TEMPLATE_NAME` | Kavenegar `verify/lookup` template name (recommended for fast OTP delivery) |
| `SMS_OTP_TEMPLATE_ID` | SMS.ir template ID (with `CODE` parameter) |
| `SQL_HOST`, `SQL_USER`, `SQL_PASSWORD`, `SQL_DB_NAME` | Automatically injected by Cloud SQL |

> **Honest Status Note**: Without `SMS_GATEWAY_API_KEY`, the server does **not** fake or simulate OTP delivery; it returns an explicit `503` notice and keeps Google Sign-In active. Booking notification jobs (`booking_confirmation`, `admin_new_booking`, `reminder_20m`, and `followup` — e.g. 14 days after `فید ریش`) are still persisted in PostgreSQL `notification_jobs`.

---

## 2. Scheduled 20-Minute Reminders & 14-Day Follow-Up Cron

To ensure reminders run reliably even when no user has the website open, configure **Cloud Scheduler** (or any cron service) to call the queue processor every 1–5 minutes, or trigger it manually from **پنل مدیریت > پیامک و گزارشات > اجرای صف پیامک‌های سررسید** (`POST /api/admin/notifications/run`).

---

## 3. Building the Android APK (Capacitor)

> **Important**: This cloud workspace does not bundle the Android SDK or Gradle daemon, so an `.apk` binary has **not** been compiled here. Run the commands below on a machine with **Node.js 20+**, **JDK 17+**, and **Android Studio / Android SDK** installed.

### Step A — Install Capacitor CLI & Android Platform
```bash
npm install
npm install @capacitor/core @capacitor/android @capacitor/app @capacitor/status-bar @capacitor/splash-screen @capacitor/push-notifications @capacitor/local-notifications
npm install -D @capacitor/cli
```

### Step B — Build Web Bundle & Initialize Android Project
Set `CAPACITOR_SERVER_URL` to your deployed Cloud Run / production HTTPS URL so the Android app talks to your shared backend and database securely:
```bash
export CAPACITOR_SERVER_URL="https://YOUR-DEPLOYED-APP-URL"
npm run build
npx cap add android
npx cap sync android
```

### Step C — Configure Android Deep Links (`android/app/src/main/AndroidManifest.xml`)
Add inside your main `<activity>` block to handle `modstyle://booking`, `modstyle://dashboard`, and `https://` links:
```xml
<intent-filter>
    <action android:name="android.intent.action.VIEW" />
    <category android:name="android.intent.category.DEFAULT" />
    <category android:name="android.intent.category.BROWSABLE" />
    <data android:scheme="modstyle" />
</intent-filter>
```

### Step D — Generate Debug APK
```bash
cd android
./gradlew assembleDebug
# Output: android/app/build/outputs/apk/debug/app-debug.apk
```

### Step E — Generate Signed Release APK / Play Store AAB
1. Create a release keystore:
   ```bash
   keytool -genkey -v -keystore modstyle-release.keystore -alias modstyle -keyalg RSA -keysize 2048 -validity 10000
   ```
2. Configure `signingConfigs.release` in `android/app/build.gradle` (never commit the keystore or passwords).
3. Build:
   ```bash
   cd android
   ./gradlew assembleRelease   # Signed APK -> android/app/build/outputs/apk/release/app-release.apk
   ./gradlew bundleRelease     # Play Store AAB -> android/app/build/outputs/bundle/release/app-release.aab
   ```

---

## 4. Instant Install on Android (Without Android Studio)

Because `/public/manifest.webmanifest` and `/public/sw.js` are already included, Android users can open your hosted URL in Chrome and tap **نصب اپلیکیشن (Install App / Add to Home Screen)** to install **MOD STYLE** as a standalone fullscreen app immediately.
