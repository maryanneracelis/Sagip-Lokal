# SAGIP LOKAL resident implementation and rollout

The changes are local to `mary`. The inspected remote tips were Hanah `71880aae607f` and Mya `3287c99cd7c0`. Neon inspection read schema metadata only. The local integration uses synthetic accounts and reports in a separate PostgreSQL database.

## Requirements checklist

| Section | Result and basis |
| --- | --- |
| 1. Birthdate | Shared Manila calendar validation now computes the 18th-birthday cutoff. The old browser checked date validity only, and the backend checked its shape. Unit tests cover invalid dates, exactly 18, and the Manila date boundary. The OTP integration rejects direct underage requests. |
| 2. Address | Registration and structured address editing use numeric block and lot fields. The API stores `Block 02 Lot 12` in the shared `street_number` text field and leaves legacy addresses intact. Mock account creation asserts the stored value. |
| 3. Others | Added at the bottom of the complaint selector and to the API allowlist. Neon has no category check constraint. Local PostgreSQL accepted the value. |
| 4. Latest message | The API already returned `lastMessageAt`, but Complaints displayed and sorted by report creation time. The conversation view now uses message activity with a report-date fallback. It continues to poll and retains the 13px CSS rule. |
| 5. Attachment preview | File and camera pickers previously called the send handler directly. Both now queue previews above the composer. Image and video previews, file names, removal, drafts, and retry behavior are implemented. |
| 6. Search in conversation | Search results now highlight case-insensitive matches and link to actual message IDs. The resident endpoint currently returns the full visible thread, so older matches are already rendered. A future paginated implementation would need a search endpoint and targeted message retrieval. |
| 7. Attachment downloads | Media gain a download action and files use the same save path. Local PostgreSQL verifies original bytes, filename, and cross-account rejection. The Mya version already authenticates attachment requests and offers document downloads. Its media download links are included in the teammate patch when applied. |
| 8. Dispatcher-name search | The existing search omitted the backend dispatcher name. Full, partial, and case-insensitive matching now uses that value and the existing fallback. |
| 9. Language | Preserved the shared dictionary, local preference, and account synchronization, including when the account session is restored from Android storage. Added labels for new features and guarded actual chat text, dispatcher names, and filenames from translation. Exhaustive bilingual coverage of every page and UI state remains unverified. |
| 10. Information alignment | The information screen was outside the element that owned the header alignment variables. Both headers now inherit the same variables. Viewport and safe-area alignment still need native visual verification. |
| 11. Status history heading | Section 4 uses the receipt's existing numbered heading markup. |
| 12. Receipt save | Browser jsPDF used a WebView-incompatible download path on Android. Android now exports the generated PDF bytes through the system document picker. Browser jsPDF save remains available. Device save and cancellation must be validated before rollout. |
| 13. Independent deletion | Separate archive and removal state, a visibility cutoff, and dispatcher-message resurfacing are in the migration. Local PostgreSQL verified independent report and chat visibility, permanent resident-only hiding, unread state, and restore. |
| 14. Email follow-up | Complaint submission validates a verified recovery address. The worker uses the existing Gmail module. Mock tests verify the route to a verified destination and the Filipino template. |
| 15. SMS follow-up | The old SMS helper had no active caller on submission or dispatcher status changes. A database trigger queues actual changes independently of the resident app. The worker uses the same HTTP transport as OTP with separate ordinary status text. Local PostgreSQL verifies unchanged status creates no duplicate event. Mock tests cover all eight statuses. The production sender ID's approval and carrier coverage remain unverified. |
| 16. Receipt states | Message sending and failure use request outcomes. Delivery and read acknowledgments use separate persisted data. The resident acknowledges visible messages as seen. Idempotent resident retries were verified locally. Dispatcher-side delivery awaits the Mya patch and integrated verification. |
| 17. Persistent login | Android stores the session encrypted with Keystore AES-GCM. Server expiration and revocation still apply. Native restart behavior requires device verification. Browser session storage retains its existing lifetime. |
| 18. Launch and logout | Capacitor starts at the loading route; successful session validation leads to Complaints. A missing or invalid session goes to Get Started. Logout revokes the session and clears session-scoped cache. Full startup and resume behavior still needs native verification. |
| 19. Create New Account | Both login routes go to existing Get Started. Direct `view=register` also routes there. |
| 20. Registration language | The language screen uses the registration panel and requires selecting one of the two options. The existing Settings language control remains available. |
| 21. Mission/Vision/Objective | Removed automatic startup and registration routing to the overview. Existing About information is retained. |
| 22. Terms | A shared bilingual terms document opens before language selection. The backend requires the current version and timestamps acceptance on account creation. The added policy wording needs owner review before publishing. |
| 23. Registration order | The resident verifies mobile OTP before passcode and recovery email. Successful mobile verification exchanges the five-digit OTP for a one-time registration proof and does not create the account. The account is created only after passcode and verified email are supplied. |
| 24. OTP and restrictions | Kept canonical numbers, OTP cooldown, expiry and attempt checks. Hanah review flags are separate from deactivation, and the backend checks account status and session validity. The existing restriction notice is used after valid credentials. |
| 25. Design | Reused registration panels, notice styling, receipt numbers and conversation components. Browser and native visual QA is not exhaustive. |
| 26. Database | Actual Neon metadata was checked read-only. Additive migrations were exercised on local PostgreSQL. No production migration ran. |
| 27. Integration | Follow-up and resurfacing are triggered by the existing dispatcher database writes. A separate Mya patch addresses delivery acknowledgment. No admin code change was required for the reviewed contracts. End-to-end teammate deployment remains unverified. |
| 28. Existing features | Existing automated OTP, recovery and email tests were exercised. A full manual regression of every resident feature is still outstanding. |
| 29. Testing | See the test commands and fixture boundaries below. Run browser and Android tests before a production rollout. |
| 30. Build | The web copy includes the new scripts, and the Android source uses locally registered Capacitor plugins. No npm dependency is added. Render's API URL remains configured. |
| 31. Boundaries | No live delivery, production writes, Git push, teammate branch changes, or Render deploy. |
| 32. Completion report | This checklist and the rollout notes record what was implemented and where additional verification is necessary. |

## Verification results

- The final Node run passed 19 tests with the local PostgreSQL fixture enabled. The browser suite was skipped in that run. A separate configured Edge run timed out, so the browser visual checks remain open.
- Local PostgreSQL ran all four migrations and passed the archive, receipt, idempotency, attachment ownership, and follow-up event checks. The two-step OTP integration used mocked delivery and created the account only on final verification.
- The PDF generator produced a populated PDF using the existing filename. The Android fixture APK compiled with JDK 21 and saved a valid synthetic PDF to Downloads through the real document picker. Logged-out startup and the encrypted session plugin store/read/clear round trip passed on the emulator. Full authenticated restart, native cancellation, and every media type remain unverified.
- The Mya patch passed JavaScript syntax checks and `git apply --check` against the inspected source. It has not been applied to the teammate branch.

## File inventory

- Resident UI and styles changed in `api.js`, `app.js`, `app.css`, `archive.html`, `auth.js`, `chat.html`, `create-complaint.html`, `login.css`, `login.html`, `menu.html`, `reports.html`, `settings-language.js`, `settings.html`, `settings.js`, and `switch-login.html`.
- Backend changes are in `archive-routes.js`, `server.js`, and `settings-routes.js`. New shared or backend modules are `registration-birthday.js`, `registration-terms.js`, `report-followup.js`, and `save-document.js`. The earlier uncommitted `registration-mobile.js` remains in use.
- Build changes are in `capacitor.config.json`, `scripts/copy-web.cjs`, `android/app/build.gradle`, and `MainActivity.java`. The native classes added are `ResidentSessionPlugin.java` and `SaveDocumentPlugin.java`.
- Added `dispatcher-message-delivery-mya.patch`, the four migrations below, and the resident browser, PostgreSQL, and behavior test files. Updated the existing in-progress mobile OTP regression file.

## Migration and rollout order

1. Run these files in order on an isolated PostgreSQL or Neon test branch. The application baseline is `db/schema.sql`, followed by the existing resident dispatcher compatibility and notification migrations on a fresh local database. Existing production Neon already has those baseline structures.
   - `db/resident-terms-acceptance.sql`
   - `db/resident-conversation-visibility.sql`
   - `db/resident-message-delivery.sql`
   - `db/resident-report-followup.sql`
2. Review the Terms wording and the conversation visibility backfill. Legacy archive records were shared by both views, so migration preserves their visibility in both views until residents act. Permanently hidden historical messages remain behind the cutoff. Existing users' terms fields stay null. Historical status events are not backfilled into follow-up delivery.
3. On Mya, apply `git apply --check dispatcher-message-delivery-mya.patch` and then `git apply dispatcher-message-delivery-mya.patch` from the branch root after the delivery migration is available. Confirm the dispatcher database role can write message acknowledgments and run the shared triggers.
4. After production approval, use a direct database connection and `psql -X -v ON_ERROR_STOP=1 -f <migration-file>` for each migration in order. Use the environment or saved client credentials to select the authorized database without exposing the connection string.
5. After an explicit push and deploy request, deploy the approved `mary` commit to the existing Render service. The backend build and start commands are `npm ci` and `npm start`. Keep provider credentials in Render. Enable `REPORT_FOLLOWUP_ENABLED=1` only after verifying the migrations and transactional delivery configuration. Existing UniSMS and Gmail variables are still used. `UNISMS_REPORT_SENDER_ID` can select a separately approved report SMS sender.
6. Release the APK and backend together. The backend now requires terms and structured address values for new registration. Older installed versions must update to register new accounts. Existing residents can still sign in.

Rollback by disabling `REPORT_FOLLOWUP_ENABLED` and redeploying the prior resident backend and APK. Retain the additive columns and acknowledgment tables so rollback preserves new data. The queue and resurfacing triggers can be disabled only after checking the intended rollback behavior. Do not replay uncertain provider outcomes without checking the delivery provider first.

## Build and verification commands

```powershell
npm.cmd ci
npm.cmd test
npm.cmd run build:web
npx.cmd cap sync android
Push-Location android
.\gradlew.bat :app:assembleDebug
Pop-Location
```

Set `SAGIP_RESIDENT_FIXTURE_URL` to the dedicated loopback `sagip_resident_test` database to enable the HTTP/PostgreSQL regression. Set `SAGIP_PLAYWRIGHT_MODULE` and `SAGIP_BROWSER_BINARY` to run the local desktop/mobile browser fixture. The browser fixture blocks all non-local requests. The optional `-PresidentFixtureInstall` Gradle argument builds a separate application ID for emulator testing without replacing the installed app.
