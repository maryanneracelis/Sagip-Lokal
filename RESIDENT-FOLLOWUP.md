# Resident follow-up on mary

See [the baseline implementation report](RESIDENT-IMPLEMENTATION.md) for the existing file inventory, previous emulator receipt test, and earlier migration rollout.

| Request | Result |
| --- | --- |
| 1–2. Design and desktop | Preserved the historical desktop frame dimensions, gaps, radius, and scaling code. Its iframe now enters through the startup page. Browser geometry is still unverified. |
| 3–5. Startup, session, account creation | Added the 2-second minimum alongside session validation, startup Retry, and revocation of the previous session before account switching. The existing native Keystore persistence is reused. |
| 6. Terms | Styled the existing modal and kept the unchecked agreement and versioned backend requirement. |
| 7–10. Language and order | Registration and Settings load the same option CSS and radio-row markup pattern. Registration immediately proceeds to Name, without Next or the old startup popups. No pixel comparison was completed. |
| 11–14. Age, address, OTP, restrictions | Reused the previously implemented Manila date validation, structured address, and split mobile OTP flow. The automated OTP test passed. Latest previously verified Hanah contract separates review flags from deactivation. |
| 15. Global language | New notification and startup text uses the shared dictionary. Complete coverage of all legacy text and layout overflow remains unverified. |
| 16–21. Category and chat | Reused Others, latest real message timestamps, attachment preview, message-ID search, dispatcher-name search, and shared information-header alignment. Full visual regression is open. |
| 22–25. Downloads, receipts and deletion | Reused native document saving and numbered receipt sections. PostgreSQL tests passed for file names and contents, access isolation, report/conversation independence, and resurfacing. Prior emulator verified a synthetic PDF save. |
| 26–27. Email and SMS | Existing durable report-status event path and separate OTP transport usage remain. Mock tests passed. Production UniSMS sender approval and carrier coverage remain unverified. |
| 28. Delivery indicators | Resident chat displays only Delivered and Seen at 12px. Seen excludes admin activity and uses dispatcher receipt data. Current Mya patch still needs teammate adoption. Dispatcher viewport-level reading behavior remains open. |
| 29–31. Notification menu and mark all | The menu is in the New row. PostgreSQL tests covered both categories, request snapshot isolation, ownership, and preservation of chat unread counts. Visual alignment and Android Back behavior remain unverified. |
| 32. Real push | Added Capacitor/FCM registration, session-bound devices, token refresh, an event queue, private localized payloads, and ownership-checked navigation. PostgreSQL verified event creation, refresh, and logout cleanup. Firebase configuration and live authorized-device delivery remain outstanding. |
| 33–36. Loading | Added reusable reduced-motion skeleton and heartbeat styles. Complaints and notifications distinguish initial load, empty results, and error with Retry. Added initial placeholders in chat, reports, archive, and Settings. Heartbeat covers message sends and bulk notification reads. The remaining per-screen skeletons and per-operation heartbeats are incomplete. |
| 37–38. Database and integration | Added one additive push migration following the earlier four resident migrations. Tested on the isolated local PostgreSQL instance. No production migration or teammate branch change. |
| 39–40. QA and packaging | Node suite passed 20 tests including PostgreSQL, with the browser run excluded. The separate browser check was attempted. Web asset build and Capacitor sync passed with the push plugin. |
| 41–42. Boundaries and report | No production writes, SMS, email, live push, Git push, or Render deploy. |

## Files changed by this follow-up

- Startup and UI: `auth.js`, `api.js`, `desktop.html`, `login.html`, `login.css`, `language-options.css`, `settings.html`, `settings.css`, `settings-language.js`, `switch-login.html`, `index.html`, `app.js`, `app.css`, `loading.css`, `notification.html`, `chat.html`, `archive.html`, and `reports.html`.
- Server and migration: `settings-routes.js`, `server.js`, `resident-push.js`, and `db/resident-push.sql`.
- Build: `package.json`, `package-lock.json`, `capacitor.config.json`, `scripts/copy-web.cjs`, the generated Capacitor Gradle project files, AndroidManifest, and `sagip_notification_icon.xml`.
- Tests: `test/resident-browser.test.js`, `test/resident-postgres.test.js`, and `test/resident-changes.test.js`.

## Firebase setup and rollout

1. In Firebase, register the existing Android package `com.sagiplokal.resident`. Obtain the matching `google-services.json` and put it in `android/app/`. Keep the server credential separate from that Android file.
2. Enable FCM HTTP v1 and grant the backend service account Firebase Cloud Messaging API Admin permission on the target project. Put its credential in a Render secret file. Set `GOOGLE_APPLICATION_CREDENTIALS` to the secret file path and `FIREBASE_PROJECT_ID` to the target project ID. Keep the service-account private key outside Git and Android assets.
3. Apply the four earlier resident migrations in their documented order, then apply `db/resident-push.sql` with `psql -X -v ON_ERROR_STOP=1 -f db/resident-push.sql` on a dedicated test database first. The migration does not backfill historic push notifications. Leave `RESIDENT_PUSH_ENABLED` unset until an authorized device test is ready. Enable it with value `1` only on the intended Render service after explicit deployment approval.
4. Run `npm.cmd ci`, `npm.cmd run build:web`, and `npx.cmd cap sync android`. Use JDK 21 and run `android\gradlew.bat -p android :app:assembleDebug` for a debug APK. On the authorized device, install the expected build with `adb install -r android/app/build/outputs/apk/debug/app-debug.apk`.
5. To roll back, unset `RESIDENT_PUSH_ENABLED` and redeploy the approved previous commit. Retain the additive tables. If rolling back the database triggers, drop only the two push enqueue triggers after checking migration dependencies and approval.

Push jobs are claimed once to avoid resending ambiguous provider outcomes. A process failure or provider error after claim can drop a push. The original in-app notification remains available. Neither the push queue nor notification read state changes message Seen receipts.

Official setup references are [Capacitor Push Notifications](https://capacitorjs.com/docs/v8/apis/push-notifications) and [Firebase Admin SDK messaging](https://firebase.google.com/docs/cloud-messaging/send/admin-sdk).
