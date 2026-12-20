# ALERTX Android Build Guide (Capacitor 7)

## Prerequisites
- Node.js `>= 20`
- Android Studio (with Android SDK API 34+ and Build Tools)
- JDK 17 (bundled with Android Studio)

## 1. Build web bundle & sync Android project
```bash
cd frontend
cp .env.example .env
# Set VITE_API_BASE_URL to your live HTTPS backend URL (do not use localhost on device)
npm install
npm run build
npx cap sync android
```

## 2. Firebase Cloud Messaging (optional push alerts)
If Android FCM push notifications are enabled:
1. Download `google-services.json` from the Firebase Console for package `in.alertx.app`.
2. Place it at `frontend/android/app/google-services.json` (do **not** commit credentials).
3. Configure `FIREBASE_SERVICE_ACCOUNT_PATH` or `FIREBASE_SERVICE_ACCOUNT_JSON` on the backend.

## 3. Build a Debug APK
From `frontend/android/`:
```bash
# Windows PowerShell
.\gradlew.bat assembleDebug

# macOS / Linux
./gradlew assembleDebug
```
Output APK:
`frontend/android/app/build/outputs/apk/debug/app-debug.apk`

Install onto a connected device / emulator:
```bash
adb install -r android/app/build/outputs/apk/debug/app-debug.apk
```

## 4. Build a Signed Release APK / AAB

### Generate an upload keystore (keep offline and never commit!)
```bash
keytool -genkey -v -keystore alertx-release.jks -keyalg RSA -keysize 2048 -validity 10000 -alias alertx
```

### Option A: Android Studio GUI
1. Run `npx cap open android` from `frontend/`.
2. Select **Build → Generate Signed App Bundle / APK**.
3. Choose **Android App Bundle (AAB)** for Play Store or **APK** for direct distribution.
4. Select `alertx-release.jks`, enter keystore credentials, pick `release`, and finish.

### Option B: Command-line Gradle build
Set environment variables (do not commit passwords) or configure `frontend/android/keystore.properties` (gitignored):
```bash
# Build release AAB
.\gradlew.bat bundleRelease

# Build release APK
.\gradlew.bat assembleRelease
```
Outputs:
- `frontend/android/app/build/outputs/bundle/release/app-release.aab`
- `frontend/android/app/build/outputs/apk/release/app-release.apk`
