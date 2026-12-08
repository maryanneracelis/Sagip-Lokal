# CDRMS – SagipLokal Application System

Technical handoff for an AI assistant without repository access. Source reviewed on 2026-12-08 (Asia/Manila).

## 1. System overview and evidence

SagipLokal is a Community Complaint and Disaster Reporting Management System for barangay operations. Residents submit and track complaints and communicate with dispatchers. Admin staff monitor cases and manage accounts. Dispatchers review, assign, respond to, communicate about, and close complaints. Older records and screens may include emergency report categories. The current resident submission route accepts general complaints.

| Evidence source | Snapshot | Scope |
|---|---|---|
| Current resident checkout, `mary` | `80b8c89` plus working-tree edits | Resident web/Android app, resident API and shared migrations. Complaint validation and structured references are in the working tree. |
| `origin/hanah` | Local remote-tracking snapshot `71880aa` | Admin console, Admin API, older resident endpoints. The separate checked-out Admin branch is at `7799c06`. |
| `origin/mya` | Local remote-tracking snapshot `3287c99` | Dispatch console and independent backend. Local `mya` points at an older initial commit. |
| Root staff integration `*.patch` files | Local artifacts | Possible integrations; existence does not establish application or deployment. |

**Evidence terms:** *Source-backed* means the implementation/SQL was inspected. *Fixture-verified* means a synthetic or mocked test exercised it. Production deployment, database catalog, service settings, credentials, actual delivery, and installed APK contents were not inspected. Branch refs are locally available snapshots. Route coverage is by service, since identical paths can have different semantics.

**Architecture:** Vanilla HTML/CSS/JavaScript clients use Fetch, page-local DOM handlers/storage, and shared helpers. Admin dynamically renders view modules; Dispatch is principally one console page with views. Resident also packages the web application with Capacitor and native Java bridge code. Node.js/Express backends connect through `pg` to shared PostgreSQL records; the resident deployment documentation targets Render/Neon. Integrations are UniSMS, Gmail API and Firebase Cloud Messaging. There is no central cross-branch router. Resident bearer sessions, Admin cookies and Dispatch bearer middleware are separate trust boundaries.

**Stack:** Express, CORS, dotenv, PostgreSQL/pg, Axios, Multer, Sharp, Google APIs/Nodemailer, Firebase Admin, jsPDF, Capacitor Android/Push Notifications, Gradle, Node test runner and optional Playwright browser fixtures. Exact dependency declarations are in each applicable `package.json`/lock file.

## 2. Project and configuration map

| Resident path | Responsibility |
|---|---|
| `login.html` / `login.css` / `auth.js` | Startup, language, Terms, registration, login, recovery and email enrollment; `showPage` switches screens. |
| `registration-mobile.js`, `registration-birthday.js`, `registration-terms.js` | Philippine mobile parsing, Manila-aware age cutoff/calendar and shared Terms version. |
| `index.html` / `app.js` / `app.css` / `style.css` | Conversation cards/search, notifications/navigation, home shell and shared visuals. |
| `desktop.html` / `desktop.css` / `tablet.css` | Responsive shells, fixed desktop sidebar, split conversation frame and tablet layout. |
| `chat.html` | Thread display, intake and send, attachment preview/download, delivery/seen, polling. |
| `create-complaint.html` / `complaint.css` | Complaint entry, restoring/saving drafts, custom dropdowns, Next checks, popup and styling. |
| `confirmation.html` / `sucessful.html` | Read-only review, submit and receipt/success presentation. The historical standalone success file remains packaged. |
| `reports.html` / `archive.html` / `archive.css` | Search, report receipt/history, archive, restore/remove and PDF/attachment actions. |
| `notification.html` | Notifications, read-state actions and context links. |
| `menu.html` / `manage-profile.html` / `manage-profile.css` / `profile-picture.js` / `profile-picture.css` | Account controls, picture/gallery/camera/remove, sign-out confirmation. |
| `settings.html` / `settings.js` / `settings.css` | Profile/address/password/contact/preferences and account removal. `open`, `screen`, `field` and `otpScreen` build subviews. |
| `switch-login.html` / `switch-login.css` | Signed-out/login entry presentation. Cross-check current route changes in `menu.html` and `auth.js`. |
| `api.js` / `loading.css` / `interaction.css` | `window.SagipApi`, shared loading/back/session utilities, polling and badges. |
| `resident-validation.js` / `settings-language.js` / `language-options.css` | Shared browser/server validation, bilingual DOM localization and language UI. |
| `save-document.js` / `images/` / `libs/` | PDF export, illustration/icons, packaged vendor assets. |
| `server.js` / `config.js` | API, pool, role/rate checks, registration, report/chat/analytics routes, location defaults, worker startup. |
| `settings-routes.js` / `archive-routes.js` / `recovery-routes.js` / `email-enrollment.js` | Mounted settings/notifications, archive actions, account recovery and enrollment routes. |
| `sms-delivery.js` / `email-delivery.js` / `report-followup.js` / `resident-push.js` / `resident-profile-picture.js` | Provider abstractions, worker queues, device registration, image processing. |
| `db/` / `test/` / `scripts/` | Baseline and additive SQL, Node/browser/PostgreSQL tests, web packing and isolated SMS mock runner. |
| `script.js` / `script-backup.js` / `README.md` / `RESIDENT-IMPLEMENTATION.md` / `RESIDENT-FOLLOWUP.md` | General/legacy interaction scripts, deployment and integration notes. Check actual script tags and packaging allowlist before editing a historical file. |

**Admin branch:** `index.html`, `screens.js`, `views/*.js`, `admin.js`, `admin.css`, `assets/`, `server.js` and `migrations/001…006`. View families include login/recovery, dashboard, dispatchers, resident accounts, requests, activity, settings and modal/filter/preview variants. `admin.js` connects live data through functions including `loadView`, `showDialog`, `loadDispatchers`, `loadResidentDirectory`, `loadAdminActivity`, `showResidentActions`, `showRequestDetails` and `showRequestsPreview`.

**Dispatch branch:** `CDRMS---SagipLokal-Application-System/{dispatch.html,script.js,style.css,materials/}` and `server/{server.js,package.json,package-lock.json,schema.sql,schema-statuses.sql,schema-dispatch-assignment.sql,create-dispatcher.js,test-db.js}`. Client functions include `showDashboard`, `loadComplaints`, `openDispatchPanel`, `renderActiveDispatches`, `loadArchive`, `openRecordModal`, `renderAnalytics`, `openExportModal`, `renderTanodDirectory`, `renderInbox`, `openThread` and `openSignOutModal`.

**Configuration:** `api.js` accepts `window.SAGIP_API_BASE_URL` and has a checked-in backend fallback. `config.js` exports `LOCATION_SETTINGS` for Phase III, Yakal, Silang, Cavite, Philippines with designated-location overrides. Resident variable names include `DATABASE_URL` or `DB_*`, `PORT`, `CORS_ORIGINS`, `OTP_SECRET`, `SMS_MODE`, `UNISMS_API_KEY`, `UNISMS_SENDER_ID`, `UNISMS_REPORT_SENDER_ID`, `EMAIL_USER`, `GMAIL_CLIENT_ID`, `GMAIL_CLIENT_SECRET`, `GMAIL_REFRESH_TOKEN`, `RESIDENT_PUSH_ENABLED`, `FIREBASE_PROJECT_ID` and `REPORT_FOLLOWUP_ENABLED`. Staff services have independent configuration. Environment files and values are excluded.

**Android:** `capacitor.config.json` uses `com.sagiplokal.resident`, `www`, HTTPS Android scheme and `/login.html` startup. `scripts/copy-web.cjs` is the frontend allowlist. `npm run build:web` populates `www`; `npm run sync:android` copies to the native build. `android/app/build.gradle`, `android/app/src/main/AndroidManifest.xml` and `android/app/src/main/java/com/sagiplokal/resident/{MainActivity,ResidentSessionPlugin,ResidentMessagingService,SaveDocumentPlugin}.java` configure packaging, native session, notifications and document saving. Source, generated files and installed APK can differ.

## 3. Roles, features and controls

| Resident surface | User actions and permissions |
|---|---|
| Onboarding/registration | Register, accept Terms, Continue. Back arrows navigate, and Next advances name, date/calendar, location and contact. Email Send/Verify/Resend and SMS Send/Verify/Resend prove contacts. Next advances to creating and confirming a six-digit passcode; eye icons toggle visibility. |
| Login/recovery | Login with mobile/passcode; Forgot Passcode selects destination, sends code, verifies and resets. Existing-account email enrollment can be invoked for account setup. |
| Home | Search reference/card metadata, open conversation, start complaint, use mobile bottom nav or desktop sidebar to switch views. |
| Create/confirm complaint | Edit details, follow-up method, category and description; Next validates and opens review. Cancel discards the draft through its existing action. Back restores draft; Submit creates persisted report and displays its reference. |
| Report/Archive | Search/filter, view status timeline and receipt, export PDF, access eligible attachments, archive or remove in the relevant context, restore from archive. Separate report/conversation flags affect visibility. |
| Chat | Read owned thread, send text/file/image, view attachment, navigate back. Send/seen/delivered state depends on server metadata and branch integration. |
| Notifications | Read individual events, batch mark seen and open related context. |
| Profile/Settings | Browse/change/remove profile image, update personal details/address/passcode, verify changed email/mobile, change language/preferences, request account removal, confirm sign-out. |
| Authorization | Report/message/attachment ownership and scope are enforced by resident API; resident sessions cannot use staff status/referral operations. |

| Admin surface | User actions and restrictions |
|---|---|
| Login/Settings | Admin ID/password, Remember Me, session checks, theme/preferences, logout. Forgot-password view variants exist; no matching end-to-end Admin reset route was found. |
| Dashboard/Requests | All/Unassigned/Urgent metrics and queues, search, type/status/date filters, pagination, row detail with reference and history, preview/export layouts. Primary Admin request route reads visible Yakal requests. |
| Dispatchers | Presence/search filters, Add Dispatcher wizard, detail/edit, password/access review controls and activity. Verify button wiring in `admin.js` for each overlay variant. |
| Residents | Search/detail, OTP-verified/flagged views, review and recovery referral actions, access controls including suspend/restore. Account changes affect access; complaint deployment belongs to Dispatch. |
| Activity | Activity filters, per-dispatcher history, preview/export surfaces. Admin server controls staff permissions through `requireAdmin`. |

| Dispatch surface | User actions and restrictions |
|---|---|
| Login/dashboard | Dispatcher-ID/password exchange, duty control, cards for unassigned/active/available/resolved/inbox and volume. Side panels expose queues. |
| Queue/deployment | Review, open dispatch controls, choose unit/assignment details, confirm deployment. Tracks shared report ID/reference. |
| Active and archive | Set En Route/On-Site, resolve or close, review archived record, escalate with notes/hearing where applicable, export reporting rows and change analytics period. |
| Threads | Open by reference, send text/photo/attachments, mark read, download files. Shared report/message data deliver resident-side updates. |
| Directory/shift/settings | Tanod and responder directory and duty/log actions, account profile, preferences, session activity and sign-out/handover. Tanod entries are directory entities; a separate tanod login is not established by this source. |

## 4. UI and UX

| Area | Visual reference |
|---|---|
| Resident brand | Albert Sans; `style.css` and `login.css` define red `#c91f2b`, orange `#f4511e`, burgundy `#851b2b`, text `#262626`, muted `#777`. Gradient actions, rounded white panels and navigation icons. |
| Auth | `.register-screen`, `.register-panel`, OTP/passcode cells with paste/reveal interactions, language cards, native date picker accessed by calendar trigger, plus mobile/short-height rules in `login.css`. |
| Complaint | `complaint.css`: `#c9152b`, gradient `#ff5722` → `#c9152b`, border `#bdbdbd`, focus `#363636`, text `#111`, max mobile frame 430px. Red heading, rounded scrollable white panel, footer actions, label/input groups, two-column Block/Lot, custom select trigger and description count. |
| Popup | `dialog#app-alert-modal`, `#app-alert-title`, `#app-alert-message`, `#app-alert-ok` and `window.showAppAlert` in `create-complaint.html`. Native dialog, existing icon/backdrop and OK button, promise resolves on close. |
| Resident responsive | `tablet.css` widens layout around 600px with 84px navigation height; `desktop.css` begins desktop shell rules around 1024px with orientation/size constraints. Sidebar/split conversation iframe, burgundy `#851b2b`/`#651321`, blue `#354d94`, surface `#f5f5f7`, text `#252329`, muted `#72717a`, border `#e5e3e7` and active `#f9ebed` in later rules. Earlier variables include `#f5f6f9` and `#20232a`. |
| Profile/archive/chat | `settings.css` and `archive.css` preserve shared red/orange, 430px narrow frames, neutral borders and card/group layouts. `chat.html`/`app.css` use message bubbles, avatars, timestamps, attachments and receipt icons. |
| Admin | `admin.css` loads local Google Sans Flex, uses a scaled 1440×1024 design frame, dark `#211e1e`, gradient `#fe8b43` → `#c31a26` and light surface accents such as `#f1eeea`. View templates include sidebar, metrics, tables, filters, dialogs, light/dark and empty/feedback layouts. |
| Dispatch | Calibri/Carlito with Arial/Helvetica fallback. `style.css` defines accent `#d9362b`, darker `#a91f1b`, white `#fff`, dark scroll `#302b2a`/`#4b4240`, light `#f6f3f0`/`#e4ddd8`. Cards/table, control panels, status, responder, deployment, export and record dialogs. Media queries adapt the console across viewport widths. |

Animations include loading/startup, dropdowns, status and hover transitions and reduced-motion desktop controls. Reuse native dialogs, form label associations, mobile back handling and the shared language layer. Mark report references and user-generated text `data-no-translate` where existing rendering expects it. Do not assume matching selectors or CSS breakpoints across branches.

## 5. Backend and API

The service and file are part of each API contract. `:id` usually means a database ID; `:reference` is the stored public report identifier. Resident JSON responses commonly use `{success, message?, code?, …}`. Expect route-specific 400 validation, 401 missing/expired credentials, 403 role restrictions, 404 missing/inaccessible resources, 409 conflicts, 429 throttling and 503 dependency failures. Upload and download responses differ from JSON. Resident `requireAuth` looks up expiring hashed bearer sessions in PostgreSQL; role helpers and SQL ownership/location restrictions enforce scope. Admin `requireAdmin` and Dispatch `app.use("/api", …)` apply their own session models. Parameter paths shown here are relative to the named service.

### Resident routes

| Method and path | Input and output/purpose |
|---|---|
| GET `/api/health`; GET `/api/db-health`; GET `/api/config` | Liveness, database reachability, configured location. |
| POST `/api/auth/check-account` | `mobileNumber`; account/onboarding lookup. |
| POST `/api/auth/send-otp` | First/last name, ISO birthday, barangay, phase, streetNumber, mobileNumber and termsVersion. Validates, stages hashed SMS OTP and returns request status. |
| POST `/api/auth/verify-otp` | Mobile/OTP and `confirmOnly` for registration proof; final call supplies proof, passcode, emailEnrollmentToken, termsVersion and language. Returns proof or account creation status. |
| POST `/api/auth/register` | Guarded legacy entry point; instructs use of verified signup. |
| POST `/api/auth/login` | `mobileNumber/passcode`; authenticated session and account state. |
| GET `/api/auth/me`; POST `/api/auth/logout` | Profile/verified contacts/role; revoke current session. |
| POST `/api/auth/email/send-otp`; POST `/api/auth/email/verify-otp` | Email, optional enrollment token and registration context, then OTP; issues/verifies email enrollment or updates verified contact in authenticated flow. `email-enrollment.js`. |
| POST `/api/auth/recovery/send-otp`; POST `/api/auth/recovery/verify-otp`; POST `/api/auth/recovery/reset-passcode` | Method and destination, then challenge/code, then reset proof and new matching passcode. `recovery-routes.js` owns challenge state and error handling. |
| POST `/api/reports` | Resident complaint: `name,contact,followup,reportType,category,categoryOther?,description,blockNumber,lotNumber,barangay,requestId?` plus optional multipart `attachments`. Success 201 returns `report{id,reference,status,created_at,attachments}`. |
| GET `/api/reports`; GET `/api/reports/:id` | Scoped list/detail including status and record metadata. `view=conversation` changes list scope; detail can include status history, attachments and referrals. |
| GET `/api/reports/:id/messages`; POST `/api/reports/:id/messages` | Scoped thread; resident send with text `message`, optional attachments and optional UUID retry key. Session supplies identity. |
| POST `/api/reports/:id/messages/:receipt` | `delivered` or `seen`, `{ids:[string message IDs]}`; acknowledges eligible Dispatch messages, 204. |
| GET `/api/reports/:id/attachments/:attachmentId` | Binary download with ownership/context and attachment association checks. |
| PATCH `/api/reports/:id/status`; POST `/api/reports/:id/referrals` | Staff role in Resident API. Status/notes or external referral metadata; writes status/referral records. |
| GET `/api/dispatch/analytics` | Staff counts, recent events/referrals on Resident API. Distinct from Dispatch host analytics. |
| DELETE `/api/reports/:id`; GET `/api/archive`; PATCH `/api/archive/:id/restore`; DELETE `/api/archive/:id` | Archive, list, restore/remove. Report or conversation context controls flags and scopes. `archive-routes.js`. |
| GET `/api/settings` | Resident settings and profile (no-store). `settings-routes.js`. |
| PATCH `/api/settings/personal` | `firstName,lastName,birthday,currentPasscode`; updated profile. |
| PATCH `/api/settings/address` | `barangay,phase,blockNumber,lotNumber,currentPasscode` or compatible `streetNumber`; updated address. |
| PATCH `/api/settings/passcode` | `currentPasscode,newPasscode,confirmPasscode`; validates a new six-digit passcode. |
| POST `/api/settings/send-otp`; POST `/api/settings/verify-otp` | Start with `kind,destination,currentPasscode`; verify with `kind,challengeId,otp`; session-bound contact update. |
| PATCH `/api/settings/preferences` | `language` in `en/tl`, `reportStatus,messages,sms` booleans. |
| DELETE `/api/settings/account` | `confirm:true,currentPasscode`; retention checks and transactional cleanup. |
| GET `/api/notifications`; POST `/api/notifications/read-all`; POST `/api/notifications/:type/:notificationId/read` | Derived event list; batch `items` or keyed single read acknowledgment. |
| GET `/api/resident/unread` | Scoped unread counters for nav/badges. |
| PUT `/api/resident/push-device` | `token` and optional previousToken; register/replace association for active session, 204. `resident-push.js`. |
| GET/PUT/DELETE `/api/resident/profile-picture` | Fetch binary, upload and normalize, or remove resident picture. `resident-profile-picture.js`. |

### Admin routes — `origin/hanah:server.js`

| Method and path | Input and outcome |
|---|---|
| POST `/api/admin/login`; GET `/api/admin/session`; POST `/api/admin/logout` | Admin ID/password/rememberMe; issue, verify, clear Admin session. |
| PATCH `/api/admin/preferences` | Preferences object; persists configured notification settings. |
| GET `/api/admin/activity`; GET `/api/admin/dispatchers/:id/activity` | Combined/per-operator activity records for filters and details. |
| GET/POST `/api/admin/dispatchers`; PATCH `/api/admin/dispatchers/:id` | List accounts/presence; create with name/email/password; update by operation and relevant data/reason. |
| GET `/api/admin/residents`; PATCH `/api/admin/residents/:id/access`; PATCH `/api/admin/residents/:id/review` | Resident directory; access/review operations, reason when applicable. |
| GET `/api/admin/requests`; GET `/api/admin/requests/:reference` | Yakal-scoped visible list; exact-reference detail and history. |
| GET `/api/health`; GET `/api/db-health` | Host diagnostic endpoints. |

Legacy Admin-host resident APIs are separately implemented: POST `/api/auth/check-account`, `/api/auth/send-otp`, `/api/auth/verify-otp`, `/api/auth/register`, `/api/auth/login`; PATCH `/api/account/profile` and `/api/account/passcode`; GET/POST `/api/reports`; GET/POST/DELETE `/api/reports/:id/messages`; GET `/api/notifications`; PATCH `/api/notifications/:id/read`; GET `/api/attachments/:id`; PATCH/DELETE `/api/reports/:id`. These handle older credentials/profile, chat state, notification, attachment, report mutation and random-reference creation. Their request/response state and protections differ from the resident host. The Admin console's primary read path is the authenticated `/api/admin/*` family.

### Dispatch routes — `origin/mya:server/server.js`

| Method and path | Input and outcome |
|---|---|
| GET `/api/health`; POST `/api/login` | Health and `dispatchId/password` exchange for dispatcher identity/session. |
| GET `/api/complaints`; POST `/api/complaints/:reference/review` | Complaint queue and review mutation using public reference. |
| POST/GET `/api/dispatches` | Create deployment with report/unit and assignment details; list active assignments. |
| PATCH `/api/dispatches/:reference/status` | `status` constrained to En Route/On-Site transitions. |
| POST `/api/dispatches/:reference/resolve`; POST `/api/dispatches/:reference/close` | Record terminal action/outcome and related status/history. |
| GET `/api/archive`; GET `/api/archive/:reference` | Archived list and report record with latest dispatch and officer data. |
| POST `/api/escalations` | `report_id,action,hearing_at,notes`; save escalation and linked state. |
| GET `/api/me`; PATCH `/api/me/duty` | Current operator and `onDuty` changes. |
| GET/POST `/api/activity` | Session activity list and bounded action text creation. |
| GET `/api/handover-officers`; POST `/api/handover` | Available officers and shift handover record. |
| GET `/api/threads`; GET/POST `/api/threads/:reference/messages` | Thread/inbox list, history and dispatcher text creation. |
| POST `/api/threads/:reference/read` | Acknowledge eligible resident messages. |
| POST `/api/threads/:reference/photo`; POST `/api/threads/:reference/attachment`; GET `/api/attachments/:id` | Upload binary with file metadata and download stored attachment. |
| GET/PUT `/api/me/settings` | Dispatcher settings read/write. |
| GET `/api/tanods`; PATCH `/api/tanods/:id/status`; GET `/api/tanods/:id/log` | Directory, `status/sector/note` change, responder history. |
| GET `/api/analytics` | Period-based analytics for console charts. |

Supplementary route/field source index in the appendix records exact request destructuring and representative response keys directly from the handlers. SQL and authorization conditions in a handler remain authoritative for optionality and edge conditions.

## 6. Database and persistence

PostgreSQL/Neon with separately managed migration sets and shared report identity. `public.reports.id` is the join key and `reports.reference` is a globally unique public string. Treat references, mobile numbers, block/lot, passcodes, and opaque IDs as strings. `pg` may serialize large IDs as strings.

- `users`, `registration_otps` and `account_sessions` hold resident profile/address, hashed credentials, temporary registration challenges and expiring hashed sessions. Registration persists `terms_version` and `terms_accepted_at`. Other challenge flows use temporary state in their handler modules.
- `reports` links resident, complaint and status; `report_attachments` stores metadata and BYTEA; `report_status_history` and `external_referrals` preserve process records. `report_reference_counters` and `submission_request_id` implement allocation/retry. Older records may use separate legacy archive storage. Report/conversation removal applies different columns and state.
- `report_messages` joins report/sender/attachment. `report_message_reads`, `report_message_deliveries`, `resident_message_submissions` and Dispatch read data support receipts and retries. Admin legacy communication tables are separate historical paths.
- `resident_notification_reads` stores in-app read markers. `resident_push_devices` and `resident_push_events` bind FCM to session and queue delivery. `report_followup_events` is the verified-destination delivery outbox. `resident_profile_pictures` holds processed photo data.
- Dispatch tables cover dispatcher accounts, dispatches, assignment, activity, handovers, escalations and responders. Admin migrations extend dispatcher/resident account state, activity, presence and preference storage. Some tables are assumed to exist before an additive staff migration.
- `db/schema.sql` and `db/resident-*.sql` define baseline plus compatibility and feature migrations. `db/dispatcher-report-statuses.sql` extends status checks. Staff SQL lives on those branches. Deployment-specific columns may exist beyond the checked-in definitions. Use the structural appendix for exact known columns, constraints, FK behavior, indexes and migration ownership. It is a source inventory and is not an executable migration sequence.

## 7. Workflows and business rules

### Registration, access and recovery

1. Accept current Terms, supply valid name, age-eligible birthday (18+ with Manila cutoff), and designated Phase III address. Registration saves `Block … Lot …`. Recovery email and SMS verification precede final account creation.
2. `auth.js` mobile Next calls `/api/auth/send-otp`. Server runs IP/mobile rate checks, validates Terms, date, address and local mobile syntax, rejects existing account, checks a 60-second cooldown and stores hashed OTP/challenge details. `sendUniSms` sends canonical local digits converted to `+63…` and checks provider acceptance. Frontend controls request state, timers and resend.
3. Confirm-only verification yields registration proof. `registrationDetails` supports proof reuse only for the relevant form state. `setupRegistrationPasscode` and `readRegistrationPasscode` manage creation/confirmation as strings. Leading zeros remain meaningful. Final verify enforces email proof/terms and creates the user in a transaction.
4. Login verifies active account/passcode and establishes an expiring bearer session; legacy passcodes have compatibility paths. `SagipApi` uses browser or native session storage and validates the session on protected views. Logout revokes and navigates to startup.
5. Recovery sends code to an eligible destination, verifies challenge, consumes reset authorization and updates passcode. Contact/Security settings perform their own credential verification, session-bound challenge and contact uniqueness check. Administrative account suspension can affect access.

### Resident complaint and reference

1. `loadComplaintForm` requests session and location; `updateContact` fills mobile or verified email based on follow-up. `saveComplaintDetails` persists input in session storage and upload draft code uses IndexedDB.
2. `fieldChecks` and `requiredFieldControl` govern Next. All blank required fields receive `complaint-required-empty` even after the existing dialog is dismissed. `clearRequiredHighlight` clears a border when the corresponding input becomes nonblank. Popup text is **“Please complete all required fields before proceeding to the next step.”** Optional details stay unmarked. Invalid filled values still use existing validation; no inline notices are added for blanks. Step 2 is a review screen with Submit.
3. The server enforces `Complaint` type; categories are Noise Complaint, Waste Management, Road and Infrastructure, Water and Drainage, Public Safety, Environmental Concern and Others. It validates name, local block/lot, designated jurisdiction, verified SMS/email contact, eligible attachments and a 500-character description without prohibited emoji. No browser field authorizes a server mutation by itself.
4. `confirmation.html` submits multipart with a stable request ID. `server.js` looks up replay under resident identity and a lock. Old resident code generated `CN-YYYY-…` randomly without an ID and deterministically from resident/request when present. A legacy lookup still returns already issued records on retry.
5. New reference uses `users.street_number` parsed by `parseHome`, not the complaint address fields. It uses transaction time in `Asia/Manila` and two-digit month, block and lot. Example `2026-12-05-18`. A second complaint at the same registered address/month gets `-02` and subsequent suffixes. Counter updates serialize concurrent writers and survive deletions; report reference uniqueness and retry key indexes preserve consistency. Missing registered address returns `REGISTERED_ADDRESS_REQUIRED`.
6. Report, attachments and initial history persist, and the receipt uses the saved reference. Subsequent reads/status changes preserve it. `reports.html`, `archive.html`, `app.js`, Admin requests and Dispatcher queues carry the saved value. Exact-reference staff routes accept both legacy and new strings.

### Processing, communication, tracking and archiving

1. Admin dashboard and Requests show shared records. Filters/search match stored values. `showRequestDetails(reference)` URL-encodes the public reference and requests detail/history. Admin independently manages resident/dispatcher account access and review.
2. Dispatch queue loads available complaints, marks review, creates deployment and updates status as responders progress. Deployments and history refer to internal report ID. Resolve, close and escalate capture outcomes/notes or hearings. Administrative and operational status vocabularies overlap; verify both SQL checks and transition handlers before introducing new statuses.
3. Thread operations create messages and attachments linked to report. Read/delivery receipts differ by direction and branch. Display names/avatars depend on dispatcher metadata. Message traversal and downloads retain ownership checks.
4. Resident notifications reflect report/message events; read state is persisted independently. `startReportFollowupWorker` claims events and sends to the verified selected channel. `startResidentPush` claims push events and rechecks device/session ownership; `api.js` and native Java open the right view. Production enablement requires environment flags and populated service configuration.
5. Report and conversation archiving are independent. Removal of a resident's conversation can hide earlier events via timestamp cutoff. Dispatcher-message resurfacing uses the database trigger where installed. Restore and delete actions must respect ownership and preserve shared tracking/record integrity.

## 8. Feature inventory by evidence

| Classification | Capabilities and evidence |
|---|---|
| Fully implemented in source with fixture coverage | Shared validation, Philippine mobile normalization, Manila birthday cutoff, OTP proof/registration flow under mock, Gmail/provider mock paths, report follow-up/push worker behavior, receipt PDF. Twenty-four focused Node tests passed during this review. |
| Fully implemented in current resident source with previous local browser/DB evidence | Complaint Next/popup/borders and navigation; create/report lookup and uniqueness, same-request retry, legacy compatibility and missing address rejection; ownership, resident archive, status tracking and messaging. The tests do not establish current deployed functionality. |
| Implemented in source; live prerequisites unverified | Resident signup/real delivery, settings, profile pictures, external SMS/email and Android push, migration rollout. Account creation without Terms columns was previously reproduced in a fixture; it succeeds there after additive migration. |
| Staff source-backed | Admin login/session, preferences, Requests, resident/dispatcher account controls and activity; Dispatch queue/review, assignment/status, messaging, archive, analytics/directory, shift handover. Admin detail and Dispatch archive SQL previously verified against local structured/suffixed/legacy references. No current end-to-end staff UI or production test was run. |
| Partial | Complaint evidence upload supported by backend/draft code but primary UI is CSS-hidden; staff message/profile integration artifacts can require branch application; desktop conversation layout has a previously observed failing height assertion. |
| Incomplete or unverified | Admin password recovery template family lacks matching server reset API in inspected snapshot. Static/mock/variant screens alone do not establish a functioning button. |
| Legacy | Admin-host older resident/report API and random creation; historic `CN-…` persisted values; legacy report archive and older chat structures; direct resident registration guard and packaged historical assets. |

## 9. Technical dependencies and impact

| Feature changed | Dependency chain and checks |
|---|---|
| Registration/validation | `login.html` → `auth.js` → shared Terms/birthday/mobile/validation modules → registration/email endpoints → challenge/profile/session schemas. Test leading zeros, proof reuse/expiry, new and legacy users. |
| Address/reference | Registration/settings → `users.street_number` → `parseHome` → allocation/counter/unique reference plus retry key → resident receipt/search, Admin request detail and Dispatch linkage/export. |
| Complaint Next | `fieldChecks` / `contactError` / `clearRequiredHighlight` → original dialog and `complaint.css` → draft/review → backend validation and verified contact. Dropdown border applies to trigger rather than hidden select. |
| Status and dispatch | Dispatch/API role/status constraints → `dispatches`, `reports`, `report_status_history` → Admin filters, resident timelines, push/follow-up triggers and archive logic. |
| Messages/read/avatar | Resident `chat.html` & Dispatch thread → messages/attachments/reads/deliveries, visibility cutoffs, profile and staff metadata → unread and worker queues. |
| Security/session | `SagipApi` and native storage → Resident session/role/ownership checks. Admin cookies and Dispatch bearer are independent. |
| Design/package | Root asset changes → desktop/tablet CSS and localization → copy allowlist → `www`/Android. Material/UI variants on staff branches are independent. |

## 10. Issues and limitations

- **Registration:** The timestamp and pending OTP are written before SMS delivery in `server.js`. A failed provider call can leave a row that enforces cooldown. This is a code-backed possibility, not confirmation of a production incident. Per-process IP/mobile counters, proxy configuration and timestamp interpretation need separate deployment evidence.
- **Schema:** Missing Terms or reference migration causes writes to fail. Field application of migration, permissions, or identical schema across branches has not been verified. Legacy/malformed registered addresses can block report creation; retain distinction between stored resident address and editable report address.
- **Legacy staff writer:** Admin's old report creation handler still uses random references, with no authenticated resident-address source. Several legacy handlers lack modern middleware in their route declaration. Confirm complete handler and ingress restrictions before treating them as safe publicly reachable routes.
- **Security/privacy considerations:** Do not use public reference as authorization. New references encode a home block/lot. Verify access checks for logs, receipts, exports and attachments; keep credentials/OTP/PII out of diagnostics. Session behavior differs across hosts.
- **Capacity and UI:** Memory-only challenges/rate limits can reset or diverge across processes. Browser polling and client filtering can increase requests at scale. BYTEA/buffered evidence should be included in upload capacity planning. A single address/month counter intentionally serializes that prefix. Desktop conversation height, hidden evidence UI and cross-branch component inconsistencies need targeted testing.
- **Production checks outstanding:** Deployed commits, staff API interoperability, exact live schema, provider acceptance/delivery, worker enablement, Android packaged assets, and any live data reconciliation.

## 11. Recent implementations

- Working tree adds `db/resident-report-references.sql` and resident generation in `server.js`. It preserves old references, supports collision suffixes and separates idempotency. Apply additive reference SQL before deploying the changed resident service.
- Current complaint Next retains the original popup, required-field message, persistent red borders only for blanks, automatic clearing and preservation of entered values. An earlier inline-message design is superseded in current source.
- History: `80b8c89` registration completion/passcode OTP-style cells; `36e7999` logout to startup; `b393f99` registration and verified follow-up; `71bef8a` resident OTP, six-digit passcodes, chat, address and follow-up; `e40c578` earlier reference restoration. Uncommitted auth, desktop, login/language and test changes coexist with complaint and reference edits; examine scoped diff before attributing them.

## 12. Guide for future Codex prompts

1. State the module, branch, user role, page, actual selector/handler, and observable expected result. Example: “On resident `create-complaint.html` change the `#next-complaint` handler only; reuse `showAppAlert` and keep draft/review flow.”
2. Trace every affected action from DOM to API to SQL to dependent views. Use camelCase in JavaScript and snake_case in SQL where those are the established conventions. Reuse `SagipApi`, `SagipValidation`, `SagipLanguage`, authenticated server helpers, and existing CSS/dialogs.
3. Specify behaviors to preserve: mobile/desktop layout, keyboard/paste/calendar handling, original modal design, existing records, report/chat archive distinction, leading zeros, role/ownership scope, retries and compatibility with legacy public references.
4. Require concrete synthetic tests: empty/partial/invalid/valid inputs, ownership, concurrency/retry, old records, offline/expiry, required migration, and relevant viewports. `test/resident-browser.test.js` and `test/resident-registration-browser.test.js` use `SAGIP_PLAYWRIGHT_MODULE` and `SAGIP_BROWSER_BINARY`; `test/resident-postgres.test.js` and `test/resident-registration-postgres.test.js` require explicit isolated PostgreSQL fixtures. A mock/provider stub cannot verify live delivery. No production fixture should be used by default.
5. Ask for an additive migration rollout order and a deployment/artifact compatibility check when relevant. Do not rebuild APK, modify production data, push/deploy, or edit sibling branch files unless authorized. For analysis requests, cite file/route/table and report what remains unverified.


## Appendix A. Schema and migration source inventory

The following structural statements come from the checked-in SQL on the inspected branches. They give exact column types, named constraints, keys and indexes, including columns added by compatibility migrations. Definitions can intentionally overlap. Runtime definitions appear separately. Statements below are excerpts, with migration data changes, function bodies, and procedural guards omitted. Use the original files to determine actual migration order and backfill behavior.

### `db/dispatcher-report-statuses.sql`

```sql
ALTER TABLE public.reports
    DROP CONSTRAINT IF EXISTS reports_status_check,
    ADD CONSTRAINT reports_status_check CHECK (status IN (
        'Received', 'Under Review', 'Pending',
        'Submitted', 'Reviewed', 'Dispatched', 'On-Site', 'Resolved',
        'Escalated', 'Out of Scope', 'Closed'
    )),
    ALTER COLUMN status SET DEFAULT 'Submitted';

ALTER TABLE public.report_status_history
    DROP CONSTRAINT IF EXISTS report_status_history_status_check,
    ADD CONSTRAINT report_status_history_status_check CHECK (status IN (
        'Received', 'Under Review', 'Pending',
        'Submitted', 'Reviewed', 'Dispatched', 'On-Site', 'Resolved',
        'Escalated', 'Out of Scope', 'Closed'
    ));
```

### `db/resident-auth-compatibility.sql`

```sql
ALTER TABLE public.users
    ADD COLUMN IF NOT EXISTS phase varchar(150),
    ADD COLUMN IF NOT EXISTS street_number varchar(150),
    ADD COLUMN IF NOT EXISTS recovery_email varchar(254),
    ADD COLUMN IF NOT EXISTS is_recovery_email_verified boolean NOT NULL DEFAULT false;

ALTER TABLE public.registration_otps
    ADD COLUMN IF NOT EXISTS phase varchar(150),
    ADD COLUMN IF NOT EXISTS street_number varchar(150);
```

### `db/resident-conversation-visibility.sql`

```sql
ALTER TABLE public.reports
            ADD COLUMN resident_conversation_archived_at timestamptz,
            ADD COLUMN resident_conversation_removed_at timestamptz,
            ADD COLUMN resident_messages_hidden_through timestamptz;

CREATE TRIGGER resurface_resident_conversation AFTER INSERT ON public.report_messages
    FOR EACH ROW EXECUTE FUNCTION public.resurface_resident_conversation();
```

Trigger/function definitions also include `public.resurface_resident_conversation`. Function bodies and backfills are in the migration.

### `db/resident-dispatch-compatibility.sql`

```sql
ALTER TABLE public.reports
    ADD COLUMN IF NOT EXISTS resident_archived_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS resident_removed_at TIMESTAMPTZ;

ALTER TABLE public.users
    ADD COLUMN IF NOT EXISTS settings_language TEXT NOT NULL DEFAULT 'en',
    ADD COLUMN IF NOT EXISTS notify_report_status BOOLEAN NOT NULL DEFAULT TRUE,
    ADD COLUMN IF NOT EXISTS notify_messages BOOLEAN NOT NULL DEFAULT TRUE,
    ADD COLUMN IF NOT EXISTS notify_sms BOOLEAN NOT NULL DEFAULT FALSE;

ALTER TABLE public.report_messages
    ADD COLUMN IF NOT EXISTS sender_name VARCHAR(120);
```

### `db/resident-message-delivery.sql`

```sql
CREATE TABLE IF NOT EXISTS public.report_message_deliveries (
    message_id bigint PRIMARY KEY REFERENCES public.report_messages(id) ON DELETE CASCADE,
    delivered_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.resident_message_submissions (
    report_id bigint NOT NULL REFERENCES public.reports(id) ON DELETE CASCADE,
    request_id uuid NOT NULL,
    messages jsonb NOT NULL,
    PRIMARY KEY (report_id, request_id)
);
```

### `db/resident-notification-reads.sql`

```sql
CREATE TABLE IF NOT EXISTS public.resident_notification_reads (
    user_id BIGINT NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
    notification_type TEXT NOT NULL CHECK (notification_type IN ('status', 'message')),
    notification_id TEXT NOT NULL,
    read_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (user_id, notification_type, notification_id)
);
```

### `db/resident-profile-pictures.sql`

```sql
CREATE TABLE IF NOT EXISTS public.resident_profile_pictures (
    user_id bigint PRIMARY KEY REFERENCES public.users(id) ON DELETE CASCADE,
    image_data bytea NOT NULL CHECK (octet_length(image_data) BETWEEN 1 AND 262144),
    updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.report_messages ADD COLUMN IF NOT EXISTS dispatcher_account_id bigint;
```

### `db/resident-push.sql`

```sql
CREATE TABLE IF NOT EXISTS public.resident_push_devices (
    token text PRIMARY KEY,
    session_hash char(64) NOT NULL REFERENCES public.account_sessions(token_hash) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS resident_push_devices_session_idx ON public.resident_push_devices(session_hash);

CREATE TABLE IF NOT EXISTS public.resident_push_events (
    id bigint GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
    report_id bigint NOT NULL REFERENCES public.reports(id) ON DELETE CASCADE,
    kind text NOT NULL CHECK (kind IN ('message','status')),
    status text,
    created_at timestamptz NOT NULL DEFAULT now(),
    claimed_at timestamptz
);

ALTER TABLE public.resident_push_events
    ADD COLUMN IF NOT EXISTS available_at timestamptz,
    ADD COLUMN IF NOT EXISTS completed_at timestamptz,
    ADD COLUMN IF NOT EXISTS sent_device_hashes text[] NOT NULL DEFAULT '{}';

ALTER TABLE public.resident_push_events ALTER COLUMN available_at SET DEFAULT now(),
    ALTER COLUMN available_at SET NOT NULL;

CREATE INDEX IF NOT EXISTS resident_push_ready_idx ON public.resident_push_events(available_at, id)
    WHERE completed_at IS NULL;

CREATE INDEX IF NOT EXISTS resident_push_unclaimed_idx ON public.resident_push_events(id) WHERE claimed_at IS NULL;

CREATE TRIGGER queue_resident_push_report AFTER INSERT OR UPDATE OF status ON public.reports
    FOR EACH ROW EXECUTE FUNCTION public.enqueue_resident_push();

CREATE TRIGGER queue_resident_push_message AFTER INSERT ON public.report_messages
    FOR EACH ROW EXECUTE FUNCTION public.enqueue_resident_push();
```

Trigger/function definitions also include `public.enqueue_resident_push`. Function bodies and backfills are in the migration.

### `db/resident-report-contact-email.sql`

```sql
ALTER TABLE public.reports ADD COLUMN IF NOT EXISTS contact_email varchar(254);
```

### `db/resident-report-followup.sql`

```sql
CREATE TABLE IF NOT EXISTS public.report_followup_events (
    id bigint GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
    report_id bigint NOT NULL REFERENCES public.reports(id) ON DELETE CASCADE,
    resident_id bigint NOT NULL,
    followup text NOT NULL CHECK (followup IN ('SMS', 'Email')),
    status text NOT NULL,
    state text NOT NULL DEFAULT 'pending'
        CHECK (state IN ('pending', 'sending', 'accepted', 'skipped', 'failed', 'uncertain')),
    attempts integer NOT NULL DEFAULT 0,
    available_at timestamptz NOT NULL DEFAULT now(),
    started_at timestamptz
);

CREATE INDEX IF NOT EXISTS report_followup_pending_idx
    ON public.report_followup_events (available_at, id) WHERE state = 'pending';

CREATE TRIGGER enqueue_resident_report_followup
    AFTER INSERT OR UPDATE OF status ON public.reports
    FOR EACH ROW EXECUTE FUNCTION public.enqueue_report_followup();
```

Trigger/function definitions also include `public.enqueue_report_followup`. Function bodies and backfills are in the migration.

### `db/resident-report-home-address.sql`

```sql
ALTER TABLE public.reports
    ADD COLUMN IF NOT EXISTS block_number varchar(12),
    ADD COLUMN IF NOT EXISTS lot_number varchar(12);
```

### `db/resident-report-references.sql`

```sql
ALTER TABLE public.reports ADD COLUMN IF NOT EXISTS submission_request_id varchar(41);

CREATE UNIQUE INDEX IF NOT EXISTS reports_resident_submission_request_idx
    ON public.reports (resident_id, submission_request_id)
    WHERE submission_request_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.report_reference_counters (
    reference_prefix varchar(13) PRIMARY KEY,
    last_number integer NOT NULL CHECK (last_number > 0)
);
```

### `db/resident-terms-acceptance.sql`

```sql
ALTER TABLE public.users
    ADD COLUMN IF NOT EXISTS terms_version text,
    ADD COLUMN IF NOT EXISTS terms_accepted_at timestamptz;
```

### `db/schema.sql`

```sql
CREATE TABLE IF NOT EXISTS public.users (
    id BIGSERIAL PRIMARY KEY,
    first_name VARCHAR(150) NOT NULL,
    last_name VARCHAR(150) NOT NULL,
    birthday DATE NOT NULL,
    mobile_number VARCHAR(11) NOT NULL UNIQUE,
    is_mobile_verified BOOLEAN NOT NULL DEFAULT FALSE,
    account_status VARCHAR(30) NOT NULL DEFAULT 'active',
    passcode_hash TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.reports (
    id BIGSERIAL PRIMARY KEY,
    reference VARCHAR(32) NOT NULL UNIQUE,
    name VARCHAR(150),
    contact VARCHAR(30),
    followup VARCHAR(30),
    report_type VARCHAR(50) NOT NULL,
    category VARCHAR(100) NOT NULL,
    category_other VARCHAR(150),
    description TEXT NOT NULL,
    address TEXT,
    barangay VARCHAR(150),
    status VARCHAR(30) NOT NULL DEFAULT 'Submitted'
        CHECK (status IN ('Submitted', 'Reviewed', 'Dispatched', 'On-Site',
            'Resolved', 'Escalated', 'Out of Scope', 'Closed')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.report_attachments (
    id BIGSERIAL PRIMARY KEY,
    report_id BIGINT NOT NULL REFERENCES public.reports(id) ON DELETE CASCADE,
    original_name TEXT NOT NULL,
    mime_type VARCHAR(255) NOT NULL,
    file_size INTEGER NOT NULL CHECK (file_size >= 0),
    file_data BYTEA NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.registration_otps (
    mobile_number VARCHAR(11) NOT NULL,
    first_name VARCHAR(150) NOT NULL,
    last_name VARCHAR(150) NOT NULL,
    birthday DATE NOT NULL,
    barangay VARCHAR(150),
    otp_hash CHAR(64) NOT NULL,
    expires_at TIMESTAMPTZ NOT NULL,
    attempts SMALLINT NOT NULL DEFAULT 0 CHECK (attempts BETWEEN 0 AND 5),
    last_sent_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.account_sessions (
    token_hash CHAR(64) PRIMARY KEY,
    user_id BIGINT NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    expires_at TIMESTAMPTZ NOT NULL
);

ALTER TABLE public.users
    ADD COLUMN IF NOT EXISTS role VARCHAR(30) NOT NULL DEFAULT 'resident';

ALTER TABLE public.users
    ADD COLUMN IF NOT EXISTS barangay VARCHAR(150);

ALTER TABLE public.users
    ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW();

ALTER TABLE public.registration_otps
    ADD COLUMN IF NOT EXISTS barangay VARCHAR(150);

ALTER TABLE public.reports
    ADD COLUMN IF NOT EXISTS resident_id BIGINT
        REFERENCES public.users(id) ON DELETE SET NULL;

ALTER TABLE public.reports
    ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ;

ALTER TABLE public.reports
    ADD COLUMN IF NOT EXISTS deleted_by BIGINT
        REFERENCES public.users(id) ON DELETE SET NULL;

CREATE TABLE IF NOT EXISTS public.report_status_history (
    id BIGSERIAL PRIMARY KEY,
    report_id BIGINT NOT NULL REFERENCES public.reports(id) ON DELETE CASCADE,
    status VARCHAR(30) NOT NULL
        CHECK (status IN ('Submitted', 'Reviewed', 'Dispatched', 'On-Site',
            'Resolved', 'Escalated', 'Out of Scope', 'Closed')),
    changed_by BIGINT REFERENCES public.users(id) ON DELETE SET NULL,
    notes TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.report_messages (
    id BIGSERIAL PRIMARY KEY,
    report_id BIGINT NOT NULL REFERENCES public.reports(id) ON DELETE CASCADE,
    sender_id BIGINT REFERENCES public.users(id) ON DELETE SET NULL,
    sender_role VARCHAR(30) NOT NULL
        CHECK (sender_role IN ('resident', 'dispatch', 'system_admin', 'admin')),
    message TEXT NOT NULL CHECK (length(message) BETWEEN 1 AND 2000),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.report_messages
    ADD COLUMN IF NOT EXISTS attachment_id BIGINT,
    ADD COLUMN IF NOT EXISTS sender_name VARCHAR(120);

CREATE TABLE IF NOT EXISTS public.report_message_reads (
    message_id BIGINT NOT NULL REFERENCES public.report_messages(id) ON DELETE CASCADE,
    user_id BIGINT NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
    read_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (message_id, user_id)
);

ALTER TABLE public.report_messages
            ADD CONSTRAINT report_messages_attachment_id_fkey
            FOREIGN KEY (attachment_id)
            REFERENCES public.report_attachments(id)
            ON DELETE SET NULL;

CREATE TABLE IF NOT EXISTS public.external_referrals (
    id BIGSERIAL PRIMARY KEY,
    report_id BIGINT NOT NULL REFERENCES public.reports(id) ON DELETE CASCADE,
    organization_name VARCHAR(200) NOT NULL,
    referral_reference VARCHAR(100),
    notes TEXT,
    referred_by BIGINT REFERENCES public.users(id) ON DELETE SET NULL,
    referred_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.legacy_resident_reports_archive (
    source_report_id BIGINT PRIMARY KEY,
    resident_id BIGINT NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
    reference VARCHAR(32) NOT NULL UNIQUE,
    name VARCHAR(150),
    contact VARCHAR(30),
    followup VARCHAR(30),
    report_type VARCHAR(50) NOT NULL,
    category VARCHAR(100) NOT NULL,
    category_other VARCHAR(150),
    description TEXT NOT NULL,
    address TEXT,
    barangay VARCHAR(150),
    status VARCHAR(30) NOT NULL,
    created_at TIMESTAMPTZ NOT NULL,
    archived_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    archive_reason VARCHAR(200) NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS registration_otps_mobile_number_uidx
    ON public.registration_otps (mobile_number);

CREATE INDEX IF NOT EXISTS registration_otps_expires_at_idx
    ON public.registration_otps (expires_at);

CREATE INDEX IF NOT EXISTS reports_created_at_idx
    ON public.reports (created_at DESC);

CREATE INDEX IF NOT EXISTS reports_resident_id_created_at_idx
    ON public.reports (resident_id, created_at DESC);

CREATE INDEX IF NOT EXISTS reports_active_created_at_idx
    ON public.reports (created_at DESC)
    WHERE deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS report_attachments_report_id_idx
    ON public.report_attachments (report_id);

CREATE INDEX IF NOT EXISTS report_status_history_report_id_idx
    ON public.report_status_history (report_id, created_at DESC);

CREATE INDEX IF NOT EXISTS report_messages_report_id_created_at_idx
    ON public.report_messages (report_id, created_at ASC);

CREATE INDEX IF NOT EXISTS report_messages_attachment_id_idx
    ON public.report_messages (attachment_id)
    WHERE attachment_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS external_referrals_report_id_idx
    ON public.external_referrals (report_id, referred_at DESC);

CREATE INDEX IF NOT EXISTS legacy_resident_reports_resident_id_idx
    ON public.legacy_resident_reports_archive (resident_id, created_at DESC);

CREATE INDEX IF NOT EXISTS account_sessions_user_id_idx
    ON public.account_sessions (user_id);

CREATE INDEX IF NOT EXISTS account_sessions_expires_at_idx
    ON public.account_sessions (expires_at);

CREATE TABLE IF NOT EXISTS public.resident_notification_reads (
    user_id BIGINT NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
    notification_type TEXT NOT NULL CHECK (notification_type IN ('status', 'message')),
    notification_id TEXT NOT NULL,
    read_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (user_id, notification_type, notification_id)
);
```

### `origin/hanah:migrations/001_dispatcher_review_flags.sql`

```sql
ALTER TABLE public.staff_accounts
    ADD COLUMN IF NOT EXISTS review_reason text,
    ADD COLUMN IF NOT EXISTS reviewed_by text,
    ADD COLUMN IF NOT EXISTS flagged_at timestamptz;
```

### `origin/hanah:migrations/002_dispatcher_account_activity.sql`

```sql
CREATE TABLE IF NOT EXISTS public.dispatcher_account_activity (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    dispatcher_id bigint NOT NULL REFERENCES public.staff_accounts(id) ON DELETE CASCADE,
    action text NOT NULL,
    admin_name text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS dispatcher_account_activity_history_idx
    ON public.dispatcher_account_activity (dispatcher_id, id DESC);
```

### `origin/hanah:migrations/003_dispatcher_presence.sql`

```sql
ALTER TABLE public.staff_sessions ADD COLUMN IF NOT EXISTS last_seen_at timestamptz;
```

### `origin/hanah:migrations/004_resident_review_flags.sql`

```sql
ALTER TABLE public.users
    ADD COLUMN IF NOT EXISTS admin_review_reason text,
    ADD COLUMN IF NOT EXISTS admin_review_by text,
    ADD COLUMN IF NOT EXISTS admin_flagged_at timestamptz;
```

### `origin/hanah:migrations/005_resident_account_activity.sql`

```sql
CREATE TABLE IF NOT EXISTS public.resident_account_activity (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    resident_id bigint NOT NULL,
    admin_name text NOT NULL,
    action text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now()
);
```

### `origin/hanah:migrations/006_admin_notification_preferences.sql`

```sql
ALTER TABLE public.staff_accounts
    ADD COLUMN IF NOT EXISTS notification_preferences jsonb NOT NULL DEFAULT '{}'::jsonb;
```

### `origin/mya:server/schema-dispatch-assignment.sql`

```sql
ALTER TABLE public.dispatches
ADD COLUMN IF NOT EXISTS assigned_dispatcher_id bigint
REFERENCES public.dispatchers(id);
```

### `origin/mya:server/schema-statuses.sql`

```sql
ALTER TABLE public.reports
DROP CONSTRAINT IF EXISTS reports_status_check;

ALTER TABLE public.reports
ADD CONSTRAINT reports_status_check

CHECK (
    status::text = ANY (
        ARRAY[

            -- Existing resident statuses

            'Received',
            'Under Review',
            'Pending',

            -- Dispatcher statuses

            'Submitted',
            'Reviewed',
            'Dispatched',
            'On-Site',
            'Resolved',
            'Escalated',
            'Out of Scope',
            'Closed'

        ]::text[]
    )
);

ALTER TABLE public.report_status_history
DROP CONSTRAINT IF EXISTS report_status_history_status_check;

ALTER TABLE public.report_status_history
ADD CONSTRAINT report_status_history_status_check

CHECK (
    status::text = ANY (
        ARRAY[

            -- Existing resident statuses

            'Received',
            'Under Review',
            'Pending',

            -- Dispatcher statuses

            'Submitted',
            'Reviewed',
            'Dispatched',
            'On-Site',
            'Resolved',
            'Escalated',
            'Out of Scope',
            'Closed'

        ]::text[]
    )
);
```

### `origin/mya:server/schema.sql`

```sql
ALTER TABLE reports
    ADD COLUMN IF NOT EXISTS urgency VARCHAR(20) NOT NULL DEFAULT 'Non-Urgent';

ALTER TABLE report_messages
    ADD COLUMN IF NOT EXISTS sender_name VARCHAR(120);

CREATE TABLE IF NOT EXISTS dispatchers (
    id            BIGSERIAL PRIMARY KEY,
    dispatch_id   VARCHAR(30) UNIQUE NOT NULL,
    password_hash TEXT NOT NULL,
    name          VARCHAR(120) NOT NULL,
    role          VARCHAR(120),
    shift         VARCHAR(60),
    contact       VARCHAR(30),
    on_duty       BOOLEAN NOT NULL DEFAULT FALSE,
    avatar        TEXT,
    created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE dispatchers
    ADD COLUMN IF NOT EXISTS settings JSONB;

CREATE TABLE IF NOT EXISTS dispatches (
    id               BIGSERIAL PRIMARY KEY,
    report_id        BIGINT NOT NULL REFERENCES reports(id),
    unit             VARCHAR(120) NOT NULL,
    unit_detail      VARCHAR(200),
    status           VARCHAR(20) NOT NULL DEFAULT 'Dispatched'
                     CHECK (status IN ('Dispatched','En Route','On-Site')),
    notes            TEXT,
    eta              VARCHAR(60),
    dispatched_by    BIGINT REFERENCES dispatchers(id),
    dispatched_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
    arrived_at       TIMESTAMPTZ,
    response_minutes INTEGER,
    outcome          VARCHAR(20) CHECK (outcome IN ('Resolved','Closed')),
    closed_at        TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS dispatcher_activity (
    id            BIGSERIAL PRIMARY KEY,
    dispatcher_id BIGINT REFERENCES dispatchers(id),
    action        TEXT NOT NULL,
    created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS dispatcher_message_reads (
    message_id    BIGINT PRIMARY KEY REFERENCES report_messages(id) ON DELETE CASCADE,
    dispatcher_id BIGINT REFERENCES dispatchers(id),
    read_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS dispatcher_handovers (
    id                 BIGSERIAL PRIMARY KEY,
    from_dispatcher    BIGINT NOT NULL REFERENCES dispatchers(id),
    to_dispatcher      BIGINT REFERENCES dispatchers(id),
    resolved           INTEGER NOT NULL DEFAULT 0,
    active_handed_over INTEGER NOT NULL DEFAULT 0,
    unassigned         INTEGER NOT NULL DEFAULT 0,
    created_at         TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS report_escalations (
    id           BIGSERIAL PRIMARY KEY,
    report_id    BIGINT NOT NULL REFERENCES reports(id),
    action       TEXT NOT NULL,
    hearing_at   TIMESTAMPTZ,
    notes        TEXT,
    escalated_by BIGINT REFERENCES dispatchers(id),
    created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS tanods (
    id      BIGSERIAL PRIMARY KEY,
    name    VARCHAR(120) NOT NULL,
    role    VARCHAR(120),
    phase   VARCHAR(60),
    shift   VARCHAR(60),
    status  VARCHAR(20) NOT NULL DEFAULT 'Off-Duty'
            CHECK (status IN ('Available','On-Patrol','Off-Duty')),
    avatar  TEXT
);

CREATE TABLE IF NOT EXISTS tanod_log (
    id         BIGSERIAL PRIMARY KEY,
    tanod_id   BIGINT NOT NULL REFERENCES tanods(id) ON DELETE CASCADE,
    title      TEXT NOT NULL,
    detail     TEXT,
    logged_by  BIGINT REFERENCES dispatchers(id),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE reports DROP CONSTRAINT IF EXISTS reports_status_check;

ALTER TABLE reports ADD CONSTRAINT reports_status_check
    CHECK (status::text = ANY (ARRAY[
        'Submitted', 'Reviewed', 'Dispatched', 'On-Site', 'Resolved',
        'Escalated', 'Out of Scope', 'Closed'
    ]::text[]));

ALTER TABLE report_status_history DROP CONSTRAINT IF EXISTS report_status_history_status_check;

ALTER TABLE report_status_history ADD CONSTRAINT report_status_history_status_check
    CHECK (status::text = ANY (ARRAY[
        'Submitted', 'Reviewed', 'Dispatched', 'On-Site', 'Resolved',
        'Escalated', 'Out of Scope', 'Closed'
    ]::text[]));
```

### Admin legacy communication DDL - `origin/hanah:server.js`

```sql
CREATE TABLE IF NOT EXISTS public.report_chat_messages (
            id BIGSERIAL PRIMARY KEY,
            report_id BIGINT NOT NULL REFERENCES public.reports(id) ON DELETE CASCADE,
            sender VARCHAR(20) NOT NULL CHECK (sender IN ('user', 'system')),
            message_text TEXT NOT NULL,
            attachments JSONB NOT NULL DEFAULT '[]'::jsonb,
            status VARCHAR(50),
            status_update_id TEXT UNIQUE,
            created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );

CREATE TABLE IF NOT EXISTS public.report_notifications (
            id BIGSERIAL PRIMARY KEY,
            report_id BIGINT NOT NULL REFERENCES public.reports(id) ON DELETE CASCADE,
            title VARCHAR(150) NOT NULL,
            message TEXT NOT NULL,
            status VARCHAR(50),
            is_read BOOLEAN NOT NULL DEFAULT FALSE,
            created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );

CREATE TABLE IF NOT EXISTS public.report_chat_state (
            report_id BIGINT PRIMARY KEY REFERENCES public.reports(id) ON DELETE CASCADE,
            is_hidden BOOLEAN NOT NULL DEFAULT FALSE
        );
```

| Area | Source | Operational relationship |
|---|---|---|
| Resident message receipts and deduplication | `db/resident-message-delivery.sql` | Receipt and message retry tables keep report messages stable across retries. Dispatcher acknowledgment compatibility may require a branch integration patch. |
| Visibility | `db/resident-conversation-visibility.sql` | Adds independent archive/removal flags and the resurfacing trigger; the SQL includes conditional legacy backfill. |
| External delivery | `db/resident-report-followup.sql, db/resident-push.sql` | Insert/update triggers populate outboxes; partial indexes support worker claims. Verify setup alongside enabled workers. |
| Provisioned staff storage | `origin/hanah:server.js, origin/mya:server/server.js` | Some queries depend on already provisioned admin identities, dispatcher assignment/status metadata, and tanod duty data. Where an authoritative CREATE TABLE is absent, referenced columns are evidence of use, not a complete catalog definition. |

## Appendix B. API handler field and status index

Source-derived complement to the route contracts above. Fields listed are names only. Request entries include explicit body/parameter/query access and simple destructuring; aliases such as body are recognized for common handlers. Response entries list explicit object keys where detectable. Status entries are literals in the route body, including alternate branches. Middleware, helper-owned schema, forwarded responses, and SQL-derived columns can add constraints or fields. A dash means consult the source and the main contract tables.

### `server.js`

| Handler and source line | Explicit inputs | Response keys / explicit statuses |
|---|---|---|
| `GET /api/health` - L860 | - | `success`, `message` |
| `GET /api/config` - L874 | - | `success`, `location` |
| `GET /api/db-health` - L890 | - | `success`, `message`, `databaseTime` / 500 |
| `POST /api/auth/check-account` - L927 | `body.mobileNumber` | `success`, `message` / 400, 500 |
| `POST /api/auth/send-otp` - L988 | `body.mobileNumber`, `body.firstName`, `body.lastName`, `body.birthday`, `body.barangay`, `body.phase`, `body.streetNumber` | `success`, `message` / 200, 400, 409, 429, 500, 502 |
| `POST /api/auth/verify-otp` - L1284 | `body.mobileNumber`, `body.otp`, `body.confirmOnly`, `body.registrationProof`, `body.passcode`, `body.emailEnrollmentToken`, `body.language` | `success`, `message`, `code`, `registrationProof` / 201, 400, 409, 429 |
| `POST /api/auth/register` - L1833 | - | `success`, `message` / 403 |
| `POST /api/auth/login` - L1851 | `body.mobileNumber`, `body.passcode` | `success`, `message`, `code`, `token`, `enrollmentToken`, `language`, `expiresAt` / 200, 400, 401, 403, 500 |
| `GET /api/auth/me` - L2053 | - | `success`, `authenticated`, `user` |
| `POST /api/auth/logout` - L2081 | - | `success`, `message` / 500 |
| `POST /api/reports` - L2126 | `body.name`, `body.contact`, `body.followup`, `body.reportType`, `body.category`, `body.categoryOther`, `body.description`, `body.blockNumber`, `body.lotNumber`, `body.barangay`, `body.requestId` | `success`, `message`, `report`, `code` / 201, 400, 500 |
| `GET /api/reports` - L2594 | `query.view` | `success`, `reports`, `message` / 500 |
| `GET /api/reports/:id` - L2785 | `params.id`, `query.view` | `success`, `message`, `report` / 400, 404, 500 |
| `GET /api/reports/:id/messages` - L2971 | `params.id` | `success`, `message`, `messages` / 400, 403, 404, 500 |
| `POST /api/reports/:id/messages/:receipt` - L3183 | `body.ids`, `params.id`, `params.receipt` | `success`, `message` / 204, 400, 503 |
| `POST /api/reports/:id/messages` - L3217 | `params.id`, `body.message`, `body.requestId` | `success`, `message`, `messages` / 201, 400, 404, 500 |
| `GET /api/reports/:id/attachments/:attachmentId` - L3567 | `params.id`, `params.attachmentId`, `query.view` | `success`, `message` / 400, 404, 500 |
| `PATCH /api/reports/:id/status` - L3713 | `params.id`, `body.status`, `body.notes` | `success`, `message`, `status` / 400, 404, 409, 500 |
| `POST /api/reports/:id/referrals` - L3764 | `params.id`, `body.organizationName`, `body.referralReference`, `body.notes` | `success`, `message`, `referral` / 201, 400, 404, 500 |
| `GET /api/dispatch/analytics` - L3904 | - | `success`, `barangay`, `reports`, `recentReports`, `externalReferrals`, `message` / 500 |

### `settings-routes.js`

| Handler and source line | Explicit inputs | Response keys / explicit statuses |
|---|---|---|
| `GET /api/settings` - L304 | - | `profile` |
| `PATCH /api/settings/personal` - L322 | `body.firstName`, `body.lastName`, `body.birthday`, `body.currentPasscode` | `profile` |
| `PATCH /api/settings/address` - L379 | `body.barangay`, `body.phase`, `body.blockNumber`, `body.lotNumber`, `body.streetNumber`, `body.currentPasscode` | `profile` |
| `PATCH /api/settings/passcode` - L449 | `body.newPasscode`, `body.confirmPasscode`, `body.currentPasscode` | - |
| `POST /api/settings/send-otp` - L653 | `body.kind`, `body.destination`, `body.currentPasscode` | `challengeId` |
| `POST /api/settings/verify-otp` - L822 | `body.kind`, `body.otp`, `body.challengeId` | `profile` |
| `PATCH /api/settings/preferences` - L984 | `body.language`, `body.reportStatus`, `body.messages`, `body.sms` | `profile` |
| `DELETE /api/settings/account` - L1033 | `body.confirm`, `body.currentPasscode` | - |
| `GET /api/notifications` - L1190 | - | `notifications` |
| `POST /api/notifications/read-all` - L1206 | `body.items` | `read` |
| `GET /api/resident/unread` - L1236 | - | - |
| `POST /api/notifications/:type/:notificationId/read` - L1261 | `params.type`, `params.notificationId` | - |

### `archive-routes.js`

| Handler and source line | Explicit inputs | Response keys / explicit statuses |
|---|---|---|
| `DELETE /api/reports/:id` - L128 | - | `success`, `message` / 403 |
| `GET /api/archive` - L237 | - | `success`, `reports` |
| `PATCH /api/archive/:id/restore` - L309 | - | `success`, `message` |
| `DELETE /api/archive/:id` - L369 | `body.confirm`, `query.kind` | `success`, `message` / 400 |

### `recovery-routes.js`

| Handler and source line | Explicit inputs | Response keys / explicit statuses |
|---|---|---|
| `POST /api/auth/recovery/send-otp` - L319 | `body.method`, `body.destination` | `success`, `message`, `challengeId` / 400, 500, 503 |
| `POST /api/auth/recovery/verify-otp` - L604 | `body.challengeId`, `body.otp` | `success`, `message`, `resetToken` / 400, 503 |
| `POST /api/auth/recovery/reset-passcode` - L791 | `body.resetToken`, `body.newPasscode` | `success`, `message` / 400, 401, 500 |

### `email-enrollment.js`

| Handler and source line | Explicit inputs | Response keys / explicit statuses |
|---|---|---|
| `POST /api/auth/email/send-otp` - L168 | `body.enrollmentToken`, `body.email`, `body.registration` | `success`, `message`, `enrollmentToken` / 400, 401, 429, 502, 503 |
| `POST /api/auth/email/verify-otp` - L416 | `body.enrollmentToken`, `body.otp` | `success`, `message` / 400, 401, 409, 500 |

### `resident-push.js`

| Handler and source line | Explicit inputs | Response keys / explicit statuses |
|---|---|---|
| `PUT /api/resident/push-device` - L4 | `body.token`, `body.previousToken` | `success` / 204, 400, 503 |

### `resident-profile-picture.js`

| Handler and source line | Explicit inputs | Response keys / explicit statuses |
|---|---|---|
| `GET /api/resident/profile-picture` - L46 | - | - / 204 |
| `PUT /api/resident/profile-picture` - L55 | - | `success`, `message`, `PNG` / 400 |
| `DELETE /api/resident/profile-picture` - L78 | - | - / 204 |

### `origin/hanah:server.js`

| Handler and source line | Explicit inputs | Response keys / explicit statuses |
|---|---|---|
| `POST /api/admin/login` - L55 | `body.adminId`, `body.password`, `body.rememberMe` | `message` / 204, 401, 429, 503 |
| `GET /api/admin/session` - L129 | - | `name`, `loginId`, `email`, `preferences` |
| `PATCH /api/admin/preferences` - L141 | - | `message` / 204, 400, 403, 503 |
| `GET /api/admin/activity` - L161 | - | `message` / 503 |
| `GET /api/admin/dispatchers/:id/activity` - L204 | `params.id` | `message` / 503 |
| `PATCH /api/admin/dispatchers/:id` - L221 | `params.id`, `body.operation`, `body.name`, `body.email`, `body.password`, `body.reason` | `message` / 400, 404, 503 |
| `PATCH /api/admin/residents/:id/access` - L319 | `params.id`, `body.operation` | `message` / 400, 409, 503 |
| `PATCH /api/admin/residents/:id/review` - L349 | `params.id`, `body.operation`, `body.reason` | `message` / 400, 404, 503 |
| `GET /api/admin/residents` - L382 | - | `message` / 503 |
| `GET /api/admin/requests`, `GET /api/admin/requests/:reference` - L405 | `params.reference` | `message`, `history` / 404, 503 |
| `GET /api/admin/dispatchers` - L450 | - | `message` / 503 |
| `POST /api/admin/dispatchers` - L491 | `body.name`, `body.email`, `body.password` | `message`, `status` / 201, 400, 409, 503 |
| `POST /api/admin/logout` - L541 | - | - / 204, 503 |
| `GET /api/health` - L744 | - | `success`, `message` |
| `GET /api/db-health` - L752 | - | `success`, `message`, `databaseTime` / 500 |
| `POST /api/auth/check-account` - L772 | `body.mobileNumber` | `success`, `message` / 400, 404, 500 |
| `POST /api/auth/send-otp` - L819 | `body.firstName`, `body.lastName`, `body.birthday`, `body.mobileNumber` | `success`, `message` / 200, 400, 409, 429, 500, 502 |
| `POST /api/auth/verify-otp` - L940 | `body.mobileNumber`, `body.otp`, `body.passcode` | `success`, `message` / 201, 400, 409, 429, 500 |
| `POST /api/auth/register` - L1114 | - | `success`, `message` / 403 |
| `POST /api/auth/login` - L1122 | `body.mobileNumber`, `body.passcode` | `success`, `message` / 200, 400, 401, 500 |
| `PATCH /api/account/profile` - L1214 | `body.mobileNumber`, `body.firstName`, `body.lastName`, `body.newMobileNumber` | `success`, `message`, `profile` / 400, 404, 409, 500 |
| `PATCH /api/account/passcode` - L1259 | `body.mobileNumber`, `body.currentPasscode`, `body.newPasscode` | `success`, `message` / 400, 401, 500 |
| `POST /api/reports` - L1295 | `body.name`, `body.contact`, `body.followup`, `body.reportType`, `body.category`, `body.categoryOther`, `body.description`, `body.address`, `body.barangay` | `success`, `message`, `report` / 201, 400, 500 |
| `GET /api/reports` - L1471 | - | `success`, `reports`, `message` / 500 |
| `GET /api/reports/:id/messages` - L1524 | `params.id` | `success`, `message`, `messages` / 400, 404, 500 |
| `POST /api/reports/:id/messages` - L1539 | `params.id`, `body.text` | `success`, `message` / 201, 400, 404, 500 |
| `DELETE /api/reports/:id/messages` - L1553 | `params.id` | `success`, `message` / 400, 404, 500 |
| `GET /api/notifications` - L1574 | - | `success`, `notifications`, `message` / 500 |
| `PATCH /api/notifications/:id/read` - L1585 | `params.id` | `success`, `message` / 400, 404, 500 |
| `GET /api/attachments/:id` - L1598 | `params.id` | - / 400, 404, 500 |
| `PATCH /api/reports/:id` - L1613 | `params.id`, `body.name`, `body.contact`, `body.followup`, `body.reportType`, `body.category`, `body.categoryOther`, `body.description`, `body.address`, `body.barangay` | `success`, `message` / 400, 404, 409, 500 |
| `DELETE /api/reports/:id` - L1682 | `params.id` | `success`, `message` / 400, 404, 500 |

### `origin/mya:server/server.js`

| Handler and source line | Explicit inputs | Response keys / explicit statuses |
|---|---|---|
| `GET /api/health` - L146 | - | `ok` |
| `POST /api/login` - L154 | `body.dispatchId`, `body.password` | `ok`, `error`, `token`, `name`, `dispatchId` / 400, 401, 429, 500 |
| `GET /api/complaints` - L342 | - | `ok`, `error` / 500 |
| `POST /api/complaints/:reference/review` - L393 | `params.reference` | `ok`, `error`, `changed` / 404, 409, 500 |
| `POST /api/dispatches` - L461 | `body.report_id`, `body.unit`, `body.unit_detail`, `body.eta`, `body.notes` | `ok`, `error`, `message`, `dispatch`, `reference`, `status` / 201, 400, 404, 409, 500 |
| `GET /api/dispatches` - L634 | - | `ok`, `error` / 500 |
| `PATCH /api/dispatches/:reference/status` - L684 | `params.reference`, `body.status` | `ok`, `error`, `status`, `eta`, `arrivedAt`, `responseMinutes` / 400, 404, 409, 500 |
| `POST /api/dispatches/:reference/resolve` - L788 | `params.reference` | `ok`, `error` / 404, 500 |
| `GET /api/archive` - L852 | - | `ok`, `error` / 500 |
| `GET /api/archive/:reference` - L918 | `params.reference` | `ok`, `error`, `reference`, `status`, `urgency`, `category`, `incident`, `reportType`, `description`, `resident`, `contact`, `location`, `phase`, `filedAt`, `dispatch` / 404, 500 |
| `POST /api/dispatches/:reference/close` - L1019 | `params.reference` | `ok`, `error` / 404, 500 |
| `POST /api/escalations` - L1088 | `body.report_id`, `body.action`, `body.hearing_at`, `body.notes` | `ok`, `error`, `status` / 201, 400, 404, 409, 500 |
| `GET /api/me` - L1181 | - | `ok`, `error`, `dispatchId`, `name`, `role`, `shift`, `contact`, `onDuty`, `avatar` / 404, 500 |
| `PATCH /api/me/duty` - L1213 | `body.onDuty` | `ok`, `error`, `onDuty` / 400, 500 |
| `GET /api/activity` - L1235 | - | `ok`, `error` / 500 |
| `POST /api/activity` - L1260 | - | `ok`, `error` / 201, 400, 500 |
| `GET /api/handover-officers` - L1286 | - | `ok`, `error` / 500 |
| `POST /api/handover` - L1306 | `body.toId`, `body.resolved`, `body.unassigned` | `error`, `ok`, `transferred` / 201, 400, 409, 500, 503 |
| `GET /api/threads` - L1371 | - | `ok`, `error` / 500 |
| `GET /api/threads/:reference/messages` - L1408 | `params.reference` | `ok`, `error` / 404, 500 |
| `POST /api/threads/:reference/messages` - L1476 | `params.reference` | `ok`, `error`, `id`, `sender`, `text`, `at` / 201, 400, 404, 500 |
| `POST /api/threads/:reference/read` - L1526 | `params.reference` | `ok`, `error` / 404, 500 |
| `GET /api/me/settings` - L1562 | - | `ok`, `error` / 500 |
| `PUT /api/me/settings` - L1577 | `body.slaMinutes` | `ok`, `error` / 500 |
| `GET /api/attachments/:id` - L1632 | `params.id` | `ok`, `error` / 400, 404, 415, 500 |
| `POST /api/threads/:reference/photo`, `POST /api/threads/:reference/attachment` - L1675 | `query.name`, `query.caption`, `params.reference` | `ok`, `error`, `id`, `sender`, `text`, `attachmentId`, `at` / 201, 400, 404, 500 |
| `GET /api/tanods` - L1773 | - | `ok`, `error` / 500 |
| `PATCH /api/tanods/:id/status` - L1797 | `params.id`, `body.status`, `body.sector`, `body.note` | `ok`, `error` / 400, 404, 500 |
| `GET /api/tanods/:id/log` - L1869 | `params.id` | `ok`, `error` / 400, 500 |
| `GET /api/analytics` - L1907 | - | `ok`, `error` / 500 |


## Appendix C. Provisioned schema dependencies and file discovery

The following tables have backend query contracts even where a complete definition was not found in the snapshots. Column names here are observed examples. Primary keys, column types and constraints outside reviewed DDL require a sanitized catalog export to confirm.

| Table | Source-backed contract |
|---|---|
| `public.staff_accounts` | Admin `server.js` and Dispatch `server/server.js` look up staff by `login_id`, `role` and `account_status`. Observed fields include `id`, `password_hash`, `full_name`, `recovery_email`, `notification_preferences` plus review fields supplied by Admin migrations. Dispatch can link a staff account to `dispatchers.dispatch_id`. |
| `public.staff_sessions` | Staff account linkage via `staff_account_id`; observed fields `token_hash`, `expires_at`, `revoked_at` and `last_seen_at`. Admin cookie is checked against hashed session state. Dispatch staff-account login can issue a signed JWT containing a staff session and recheck that session at the API middleware. Dispatch also has legacy dispatcher credential handling. |
| `public.tanods` | Dispatch lists `id,name,role,phase,shift,status,avatar` and updates `status`/`phase`. |
| `public.tanod_log` | Dispatch writes `tanod_id,title,detail,logged_by` and lists events ordered by `created_at,id`. |
| `public.dispatchers`, `public.dispatches` | DDL is shown in Appendix A. Admin also probes for assigned dispatcher support and changes query behavior when assignment metadata is absent. |
| `public.users` and `public.reports` | Staff reads account verification/review and report status, assignment, `deleted_at`, resident relation and location. Some compatibility fields have conditional schema detection. |

**High-value test files:** `test/resident-validation.test.js` (formats and description), `test/registration-mobile.test.js` (canonical SMS registration flow), `test/email-delivery.test.js` (Gmail/OTP paths), `test/sms-delivery.test.js` (provider mock and guards), `test/resident-changes.test.js` (push, age, follow-up and PDF), plus the browser and PostgreSQL files in `12. The re-run in this documentation session was the five focused Node files above. Earlier local browser and database results are identified separately to prevent mistaking them for a fresh end-to-end audit.

