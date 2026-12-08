# CDRMS---SagipLokal-Appplication-System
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
