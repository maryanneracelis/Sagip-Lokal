# CDRMS---SagipLokal-Appplication-System

## Resident fingerprint sign-in device test

Use an isolated test account and database. Apply `db/resident-fingerprint.sql`
after the normal Resident schema migrations. Start the test backend with
`NODE_ENV=development` and `RESIDENT_FINGERPRINT_DEBUG=1`. Production mode
keeps the fingerprint endpoints disabled.

In a temporary test copy, point the Resident API base in `api.js` at the
isolated HTTPS backend with a certificate trusted by the test phone. Run
`npm run sync:android`, then from `android` run
`gradlew.bat :app:assembleDebug -PresidentFingerprintDebug=true -PresidentFixtureInstall`
with JDK 21, which also matches the Capacitor Java compile target. Install
the debug APK on an authorized test phone. The fixture
application ID suffix keeps it separate from the regular app. The release
build does not register the fingerprint bridge.

1. Enable both face unlock and fingerprint in Android settings. Keep the
   phone's PIN enabled. Use a test Resident account with recovery email setup
   already complete.
2. Sign in with the SagipLokal passcode and select **Not now**. Sign out, sign
   in with the passcode again, and select **Enable**. Present a registered
   fingerprint to complete setup. Sign out.
3. Tap **Sign in with fingerprint**. Look at the phone without touching the
   sensor. Verify the dialog remains open and the app stays signed out.
   Try an unregistered finger and verify an error without a new session.
4. Verify the fingerprint dialog has no phone PIN option. Lock and unlock
   the phone with its PIN while a fingerprint attempt is open. Return to the
   app and verify the prior attempt is canceled and the app stays signed out.
   Repeat with Android face unlock.
5. Start another fingerprint attempt, tap **Cancel**, and verify the regular
   login form remains usable. Attempt again with the enrolled finger and
   verify the app signs in and loads the correct resident's records.
6. Change the SagipLokal passcode in Settings and sign out. Verify the old
   fingerprint credential no longer signs in. Try an Android profile without
   an enrolled fingerprint and a device without fingerprint hardware. Verify
   the explanation and regular passcode fallback in both cases.

The debug backend verifies possession of the enrolled public key and consumes
each signed challenge once. It does not independently attest the hardware
origin of a public key. Keep the feature in the isolated debug environment
while validating the fingerprint-only native path on supported devices.
SagipLokal is an initial prototype and system skeleton for a Community Complaint and Disaster Reporrting Management System, focusing on database integration, authentication, role-based access, and core system workflows.

## Resident backend on Render

Use a Node web service with the repository root as the service root. Use Node 24,
`npm ci` for the build, `npm start` to run the service, and `/api/health` for its
health check. The server binds to `0.0.0.0` and reads the port from `PORT`.

Before deploying structured complaint references, apply
`db/resident-report-references.sql` to the shared database. The first complaint
for a registered block and lot in a Manila calendar month uses
`YYYY-MM-BB-LL`; subsequent complaints add `-02`, `-03`, and so on.
The migration leaves saved references intact and stores submission retry keys
separately from the public reference.

Set the service environment variables in the Render dashboard:

- `DATABASE_URL` for the intended Neon database. Confirm the database has the
  shared resident and dispatcher schema before running the service.
- `OTP_SECRET` with at least 32 characters.
- `UNISMS_API_KEY` and `UNISMS_SENDER_ID` for live verification.
- `EMAIL_USER` for the Gmail sending account and `GMAIL_CLIENT_ID`,
  `GMAIL_CLIENT_SECRET`, and `GMAIL_REFRESH_TOKEN` for email enrollment, recovery,
  and account email changes. Enable the Gmail API in Google Cloud and authorize
  the sending account with the `https://www.googleapis.com/auth/gmail.send`
  scope. Keep these values in the backend service environment.
- `CORS_ORIGINS` with any additional allowed frontend origins, separated by commas.

The web and Android clients load the API URL from `window.SAGIP_API_BASE_URL`
when set before `api.js`. Point that configuration to the service's HTTPS URL
before releasing the frontend. The existing LAN URL remains the local default.

Capacitor's `www` is generated from the checked-in frontend files. Run
`npm run sync:android` before building the Android APK from a fresh checkout.
