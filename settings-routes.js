"use strict";

const crypto = require("node:crypto");
const validation = require("./resident-validation");
const { sendEmail, isConfigured } = require("./email-delivery");

module.exports = function registerSettingsRoutes({
    app,
    pool,
    requireAuth,
    requireResident,
    rateLimit,
    hashPasscode,
    verifyPasscode,
    smsDelivery,
    LOCATION_SETTINGS,
    latestReportMessage,
    sendUpdateSms
}) {

    const base = "/api/settings";
    const auth = [requireAuth, requireResident];

    const noStore = (req, res, next) => {
        res.set("Cache-Control", "no-store");
        next();
    };

    const protect = (max, windowMs = 15 * 60 * 1000) =>
        rateLimit({
            max,
            windowMs,
            keyForRequest: req =>
                `settings:${req.auth.userId}:${req.path}`,
            message: "Too many attempts. Please try again later."
        });


    // =========================================
    // ERROR HANDLING
    // =========================================

    class SettingsError extends Error {
        constructor(status, message) {
            super(message);
            this.status = status;
        }
    }

    const fail = (status, message) => {
        throw new SettingsError(status, message);
    };

    function invalid(code) {
        const error = new SettingsError(400, validation.errors[code][1]);
        error.code = code;
        throw error;
    }

    const route = handler => async (req, res) => {
        try {
            await handler(req, res);

        } catch (error) {

            if (error instanceof SettingsError) {
                return res.status(error.status).json({
                    success: false,
                    code: error.code,
                    message: error.message
                });
            }

            if (error.code === "23505") {
                return res.status(409).json({
                    success: false,
                    message: "That contact is already registered."
                });
            }

            if (
                error.code === "23503" ||
                error.code === "23502"
            ) {
                return res.status(409).json({
                    success: false,
                    message:
                        "The account is linked to records that must be preserved. No account data was deleted."
                });
            }

            console.error(
                "Settings error:",
                error.code || error.name
            );

            return res.status(500).json({
                success: false,
                message:
                    "Unable to complete the request. Please try again."
            });
        }
    };

    const ok = (res, data = {}) =>
        res.json({
            success: true,
            ...data
        });

    const id = req => req.auth.userId;


    // =========================================
    // RETRIEVE ACCOUNT INFORMATION
    // =========================================

    const select = `
        first_name AS "firstName",
        last_name AS "lastName",
        to_char(birthday, 'YYYY-MM-DD') AS birthday,
        barangay,
        phase,
        street_number AS "streetNumber",
        mobile_number AS "mobileNumber",
        recovery_email AS "recoveryEmail",
        is_recovery_email_verified AS "emailVerified",
        settings_language AS language,
        notify_report_status AS "reportStatus",
        notify_messages AS messages,
        notify_sms AS sms
    `;

    async function profile(db, userId) {

        const { rows } = await db.query(`
            SELECT ${select}

            FROM public.users

            WHERE id = $1
                AND role = 'resident'
                AND account_status = 'active'
        `, [userId]);

        if (!rows[0]) {
            fail(401, "Authentication required.");
        }

        return rows[0];
    }


    // =========================================
    // DATABASE TRANSACTION
    // =========================================

    async function transaction(fn) {

        const client = await pool.connect();

        try {

            await client.query("BEGIN");

            const result = await fn(client);

            await client.query("COMMIT");

            return result;

        } catch (error) {

            await client.query("ROLLBACK");

            throw error;

        } finally {

            client.release();

        }
    }


    // =========================================
    // CURRENT PASSCODE VERIFICATION
    // =========================================

    async function credentials(
        db,
        userId,
        passcode,
        lock = false
    ) {

        if (
            typeof passcode !== "string" ||
            !/^[0-9]{5,6}$/.test(passcode)
        ) {
            fail(400, "Enter your current passcode.");
        }

        const { rows } = await db.query(`
            SELECT
                passcode_hash,
                mobile_number,
                recovery_email

            FROM public.users

            WHERE id = $1
                AND account_status = 'active'
                AND role = 'resident'

            ${lock ? "FOR UPDATE" : ""}
        `, [userId]);

        const user = rows[0];

        if (
            !user ||
            !await verifyPasscode(
                passcode,
                user.passcode_hash
            )
        ) {
            fail(403, "The current passcode you entered is incorrect.");
        }

        return user;
    }


    // =========================================
    // VALIDATION HELPERS
    // =========================================

    function field(value, max, label) {

        if (
            typeof value !== "string" ||
            !value.trim() ||
            value.trim().length > max
        ) {
            fail(400, `Please provide a valid ${label}.`);
        }

        return value.trim();
    }

    function validBirthday(value) {

        if (
            typeof value !== "string" ||
            !/^\d{4}-\d{2}-\d{2}$/.test(value)
        ) {
            return false;
        }

        const date = new Date(value + "T00:00:00Z");

        return (
            Number.isFinite(date.getTime()) &&
            date.toISOString().slice(0, 10) === value &&
            value >= "1900-01-01" &&
            value <= new Date().toISOString().slice(0, 10)
        );
    }


    // =========================================
    // SESSION SECURITY
    // =========================================

    function currentTokenHash(req) {

        return crypto
            .createHash("sha256")
            .update(
                req.get("authorization").slice(7)
            )
            .digest("hex");
    }

    async function revokeOtherSessions(db, req) {

        await db.query(`
            DELETE FROM public.account_sessions

            WHERE user_id = $1
                AND token_hash <> $2
        `, [
            id(req),
            currentTokenHash(req)
        ]);
    }


    // =========================================
    // GET SETTINGS
    // =========================================

    app.get(
        base,
        ...auth,
        noStore,
        route(async (req, res) => {

            ok(res, {
                profile: await profile(pool, id(req))
            });

        })
    );


    // =========================================
    // UPDATE PERSONAL INFORMATION
    // =========================================

    app.patch(
        base + "/personal",
        ...auth,
        noStore,
        protect(15),
        route(async (req, res) => {

            const body = req.body || {};

            if (!validation.isName(body.firstName) || !validation.isName(body.lastName)) invalid("INVALID_NAME");
            const first = body.firstName.trim();
            const last = body.lastName.trim();

            if (!validBirthday(body.birthday)) {
                fail(400, "Please provide a valid birthday.");
            }

            const updated = await transaction(async db => {

                await credentials(
                    db,
                    id(req),
                    body.currentPasscode,
                    true
                );

                await db.query(`
                    UPDATE public.users

                    SET first_name = $1,
                        last_name = $2,
                        birthday = $3

                    WHERE id = $4
                `, [
                    first,
                    last,
                    body.birthday,
                    id(req)
                ]);

                return profile(db, id(req));

            });

            ok(res, {
                profile: updated
            });

        })
    );


    // =========================================
    // UPDATE REGISTERED ADDRESS
    // =========================================

    app.patch(
        base + "/address",
        ...auth,
        noStore,
        protect(15),
        route(async (req, res) => {

            const body = req.body || {};

            if (
                body.barangay !== LOCATION_SETTINGS.barangay ||
                body.phase !== "Phase III"
            ) {
                fail(
                    400,
                    "Registration is limited to Phase III, Barangay Yakal."
                );
            }

            let street;
            if (body.blockNumber !== undefined || body.lotNumber !== undefined) {
                if (!validation.isAddressNumber(body.blockNumber)) invalid("INVALID_BLOCK");
                if (!validation.isAddressNumber(body.lotNumber)) invalid("INVALID_LOT");
                street = `Block ${body.blockNumber} Lot ${body.lotNumber}`;
            } else {
                street = field(body.streetNumber, 150, "street address");
                if (validation.hasEmoji(street)) invalid("INVALID_CHARACTERS");
                if (/^Block\b.*\bLot\b/i.test(street) && !validation.parseHome(street)) invalid("INVALID_ADDRESS");
            }

            const updated = await transaction(async db => {

                await credentials(
                    db,
                    id(req),
                    body.currentPasscode,
                    true
                );

                await db.query(`
                    UPDATE public.users

                    SET barangay = $1,
                        phase = $2,
                        street_number = $3

                    WHERE id = $4
                `, [
                    LOCATION_SETTINGS.barangay,
                    body.phase,
                    street,
                    id(req)
                ]);

                return profile(db, id(req));

            });

            ok(res, {
                profile: updated
            });

        })
    );


    // =========================================
    // CHANGE PASSCODE
    // =========================================

    app.patch(
        base + "/passcode",
        ...auth,
        noStore,
        protect(8),
        route(async (req, res) => {

            const body = req.body || {};

            if (
                typeof body.newPasscode !== "string" ||
                !/^[0-9]{6}$/.test(body.newPasscode)
            ) {
                fail(400, "Enter a new 6-digit passcode.");
            }

            if (
                body.newPasscode !== body.confirmPasscode
            ) {
                fail(400, "Passcodes do not match.");
            }

            if (
                body.newPasscode === body.currentPasscode
            ) {
                fail(400, "Choose a different passcode.");
            }

            await transaction(async db => {

                await credentials(
                    db,
                    id(req),
                    body.currentPasscode,
                    true
                );

                const hash = await hashPasscode(
                    body.newPasscode
                );

                await db.query(`
                    UPDATE public.users

                    SET passcode_hash = $1

                    WHERE id = $2
                `, [
                    hash,
                    id(req)
                ]);

                await revokeOtherSessions(db, req);

            });

            ok(res);

        })
    );


    // =========================================
    // OTP SECURITY
    // =========================================

    const pending = new Map();

    const digest = (challenge, otp) =>
        crypto
            .createHmac(
                "sha256",
                process.env.OTP_SECRET
            )
            .update(challenge + ":" + otp)
            .digest();

    const now = () => Date.now();

    const prune = () => {

        for (const [key, value] of pending) {

            if (
                value.expiresAt <= now() &&
                !value.busy
            ) {
                pending.delete(key);
            }

        }

    };


    // =========================================
    // VALIDATE NEW MOBILE NUMBER OR EMAIL
    // =========================================

    function destination(kind, value) {

        if (kind === "mobile") {

            if (!validation.isMobile(value)) invalid("INVALID_MOBILE");

            return value;

        }

        if (kind === "email") {

            if (
                typeof value !== "string" ||
                value.length > 254 ||
                !validation.isEmail(value.trim())
            ) {
                fail(400, "Enter a valid email address.");
            }

            return value.trim().toLowerCase();

        }

        fail(400, "Invalid verification method.");
    }


    // Prevent duplicate registered contacts

    async function available(
        db,
        kind,
        contact,
        userId
    ) {

        const column = kind === "mobile"
            ? "mobile_number"
            : "lower(recovery_email)";

        const result = await db.query(`
            SELECT id

            FROM public.users

            WHERE ${column} = $1
                AND id <> $2

            LIMIT 1
        `, [
            contact,
            userId
        ]);

        if (result.rowCount) {

            fail(
                409,
                "That contact is already registered."
            );

        }

    }


    // =========================================
    // EMAIL OTP DELIVERY
    // =========================================

    async function sendSettingsEmail(email, otp) {

        if (!isConfigured()) {
            fail(
                503,
                "Email delivery is not configured."
            );
        }

        await sendEmail({

            to: email,

            subject:
                "SAGIP LOKAL - Verify your new recovery email",

            text:
                `Your verification code is ${otp}. ` +
                "It is valid for 10 minutes. " +
                "Do not share this code. " +
                "Ignore this email if you did not request it."

        });

    }


    // =========================================
    // SEND VERIFICATION CODE
    // =========================================

    const requestLimit = protect(5);
    const verifyLimit = protect(20);

    app.post(
        base + "/send-otp",
        ...auth,
        noStore,
        requestLimit,
        route(async (req, res) => {

            const body = req.body || {};

            const kind = body.kind;

            const contact = destination(
                kind,
                body.destination
            );

            const user = await credentials(
                pool,
                id(req),
                body.currentPasscode
            );

            const originalContact =
                kind === "mobile"
                    ? user.mobile_number
                    : user.recovery_email?.toLowerCase();

            if (originalContact === contact) {
                fail(400, "Enter a different contact.");
            }

            await available(
                pool,
                kind,
                contact,
                id(req)
            );

            prune();

            const key = String(id(req)) + ":" + kind;

            const oldChallenge = pending.get(key);

            if (
                oldChallenge &&
                (
                    oldChallenge.busy ||
                    oldChallenge.sentAt + 30000 > now()
                )
            ) {
                fail(
                    429,
                    "Please wait before requesting another code."
                );
            }

            if (
                !oldChallenge &&
                pending.size >= 5000
            ) {
                fail(
                    503,
                    "Verification is temporarily unavailable."
                );
            }

            const challengeId = crypto
                .randomBytes(24)
                .toString("hex");

            const otp = crypto
                .randomInt(100000, 1000000)
                .toString();

            const challenge = {

                challengeId,

                kind,

                contact,

                userId: id(req),

                session: currentTokenHash(req),

                originalHash: user.passcode_hash,

                originalContact:
                    kind === "mobile"
                        ? user.mobile_number
                        : user.recovery_email,

                hash: digest(challengeId, otp),

                attempts: 0,

                sentAt: now(),

                expiresAt: now() + 600000,

                busy: true

            };

            pending.set(key, challenge);

            try {

                if (kind === "mobile") {

                    // Uses your existing UniSMS delivery adapter.
                    // That adapter controls live or mock mode.

                    await smsDelivery.sendOtpSms(
                        contact,
                        otp
                    );

                } else {

                    await sendSettingsEmail(contact, otp);

                }

                challenge.expiresAt =
                    now() +
                    (
                        kind === "mobile"
                            ? 60000
                            : 600000
                    );

                challenge.sentAt = now();
                challenge.busy = false;

            } catch (error) {

                if (pending.get(key) === challenge) {
                    pending.delete(key);
                }

                console.error(
                    "Settings OTP delivery:",
                    error.code || error.name
                );

                fail(
                    503,
                    "The code could not be delivered. Please try again."
                );

            }

            // Never expose the verification code in the response.

            ok(res, {
                challengeId
            });

        })
    );


    // =========================================
    // VERIFY OTP AND UPDATE CONTACT
    // =========================================

    app.post(
        base + "/verify-otp",
        ...auth,
        noStore,
        verifyLimit,
        route(async (req, res) => {

            const body = req.body || {};

            if (
                !["mobile", "email"].includes(body.kind) ||
                typeof body.otp !== "string" ||
                !/^\d{6}$/.test(body.otp)
            ) {
                fail(
                    400,
                    "Enter the 6-digit verification code."
                );
            }

            prune();

            const key =
                String(id(req)) + ":" + body.kind;

            const challenge = pending.get(key);

            if (
                !challenge ||
                challenge.challengeId !== body.challengeId ||
                challenge.session !== currentTokenHash(req) ||
                challenge.expiresAt <= now() ||
                challenge.busy
            ) {
                fail(400, "Request a new verification code.");
            }

            if (++challenge.attempts > 5) {

                pending.delete(key);

                fail(
                    429,
                    "Too many incorrect codes. Request a new code."
                );

            }

            const submittedHash = digest(
                challenge.challengeId,
                body.otp
            );

            if (
                !crypto.timingSafeEqual(
                    challenge.hash,
                    submittedHash
                )
            ) {

                if (challenge.attempts === 5) {
                    pending.delete(key);
                }

                fail(400, "Incorrect verification code.");

            }

            challenge.busy = true;

            try {

                const updated =
                    await transaction(async db => {

                        const { rows } =
                            await db.query(`

                                SELECT
                                    passcode_hash,
                                    mobile_number,
                                    recovery_email

                                FROM public.users

                                WHERE id = $1
                                    AND role = 'resident'
                                    AND account_status = 'active'

                                FOR UPDATE

                            `, [id(req)]);

                        const user = rows[0];

                        if (
                            !user ||
                            user.passcode_hash !==
                                challenge.originalHash ||
                            (
                                challenge.kind === "mobile"
                                    ? user.mobile_number
                                    : user.recovery_email
                            ) !== challenge.originalContact
                        ) {
                            fail(
                                409,
                                "Your account changed. Request a new verification code."
                            );
                        }

                        await available(
                            db,
                            challenge.kind,
                            challenge.contact,
                            id(req)
                        );

                        const sql =
                            challenge.kind === "mobile"
                                ? `
                                    UPDATE public.users
                                    SET mobile_number = $1,
                                        is_mobile_verified = true
                                    WHERE id = $2
                                  `
                                : `
                                    UPDATE public.users
                                    SET recovery_email = $1,
                                        is_recovery_email_verified = true
                                    WHERE id = $2
                                  `;

                        await db.query(sql, [
                            challenge.contact,
                            id(req)
                        ]);

                        await revokeOtherSessions(db, req);

                        return profile(db, id(req));

                    });

                ok(res, {
                    profile: updated
                });

            } finally {

                pending.delete(key);

            }

        })
    );


    // =========================================
    // NOTIFICATION AND LANGUAGE PREFERENCES
    // =========================================

    app.patch(
        base + "/preferences",
        ...auth,
        noStore,
        protect(120, 60000),
        route(async (req, res) => {

            const body = req.body || {};

            if (
                !["en", "tl"].includes(body.language) ||
                ["reportStatus", "messages", "sms"].some(
                    key => typeof body[key] !== "boolean"
                )
            ) {
                fail(400, "Invalid preferences.");
            }

            await pool.query(`

                UPDATE public.users

                SET settings_language = $1,
                    notify_report_status = $2,
                    notify_messages = $3,
                    notify_sms = $4

                WHERE id = $5

            `, [
                body.language,
                body.reportStatus,
                body.messages,
                body.sms,
                id(req)
            ]);

            ok(res, {
                profile: await profile(pool, id(req))
            });

        })
    );


    // =========================================
    // DELETE ACCOUNT
    // =========================================

    app.delete(
        base + "/account",
        ...auth,
        noStore,
        protect(5),
        route(async (req, res) => {

            const body = req.body || {};

            if (body.confirm !== true) {
                fail(
                    400,
                    "Confirm account deletion first."
                );
            }

            await transaction(async db => {

                await credentials(
                    db,
                    id(req),
                    body.currentPasscode,
                    true
                );

                // Prevent unexpected cascading deletion
                // of existing complaint records.

                const unsafe = await db.query(`

                    SELECT conname

                    FROM pg_constraint

                    WHERE contype = 'f'

                        AND confrelid =
                            'public.users'::regclass

                        AND confdeltype = 'c'

                        AND conrelid NOT IN (
                            'public.account_sessions'::regclass,
                            'public.report_message_reads'::regclass
                        )

                `);

                if (unsafe.rowCount) {

                    fail(
                        409,
                        "Account deletion requires a database administrator to review related records."
                    );

                }

                await db.query(`

                    DELETE FROM public.report_message_reads

                    WHERE user_id = $1

                `, [id(req)]);

                await db.query(`

                    DELETE FROM public.account_sessions

                    WHERE user_id = $1

                `, [id(req)]);

                const removed = await db.query(`

                    DELETE FROM public.users

                    WHERE id = $1
                        AND role = 'resident'

                `, [id(req)]);

                if (removed.rowCount !== 1) {

                    fail(
                        409,
                        "The account could not be deleted."
                    );

                }

            });

            // Remove remaining verification challenges.

            for (const [key, challenge] of pending) {

                if (
                    String(challenge.userId) ===
                    String(id(req))
                ) {
                    pending.delete(key);
                }

            }

            ok(res);

        })
    );


    // =========================================
    // RESIDENT NOTIFICATIONS
    // =========================================

    const residentReports = `
        SELECT r.id, r.reference, r.category, r.status, u.notify_report_status, u.notify_messages,
            r.resident_archived_at, r.resident_removed_at, r.resident_conversation_archived_at,
            r.resident_conversation_removed_at, r.resident_messages_hidden_through
        FROM public.reports r
        JOIN public.users u ON u.id = r.resident_id
        WHERE r.resident_id = $1 AND r.barangay = $2
            AND r.deleted_at IS NULL
    `;

    const notificationEvents = `
        SELECT h.id::text AS id, h.status, h.notes, h.created_at AS timestamp,
            r.id AS "reportId", r.reference, 'status' AS type
        FROM resident_reports r
        JOIN public.report_status_history h ON h.report_id = r.id
        WHERE r.notify_report_status AND r.resident_archived_at IS NULL AND r.resident_removed_at IS NULL

        UNION ALL

        SELECT 'message-' || m.id::text, 'New message',
            'You have a new message from Dispatch.', m.created_at,
            r.id, r.reference, 'message'
        FROM resident_reports r
        JOIN public.report_messages m ON m.report_id = r.id
        WHERE r.notify_messages AND m.sender_role = 'dispatch'
            AND r.resident_conversation_archived_at IS NULL AND r.resident_conversation_removed_at IS NULL
            AND (r.resident_messages_hidden_through IS NULL OR m.created_at > r.resident_messages_hidden_through)
    `;

    const notificationReads = `
        LEFT JOIN public.resident_notification_reads nr
            ON nr.user_id = $1 AND nr.notification_type = n.type
            AND nr.notification_id = n.id
    `;

    const notificationScope = `
        WITH resident_reports AS (${residentReports}),
            notifications AS (${notificationEvents})
    `;
    const residentScope = req => [id(req), LOCATION_SETTINGS.barangay];

    app.get("/api/notifications", ...auth, noStore, route(async (req, res) => {
        const { rows } = await pool.query(`
            ${notificationScope}
            SELECT n.*, r.category, nr.user_id IS NOT NULL AS "isRead", r.status AS "reportStatus",
                lm.message AS "lastMessage", lm."senderRole" AS "lastMessageSenderRole",
                lm."attachmentType" AS "lastAttachmentType", lm."attachmentName" AS "lastAttachmentName"
            FROM notifications n
            JOIN resident_reports r ON r.id = n."reportId"
            ${notificationReads}
            LEFT JOIN LATERAL (${latestReportMessage()}) lm ON n.type = 'message' AND nr.user_id IS NOT NULL
            ORDER BY n.timestamp DESC, n.type, n.id
        `, residentScope(req));

        ok(res, { notifications: rows });
    }));

    app.post("/api/notifications/read-all", ...auth, noStore, route(async (req, res) => {
        const { items } = req.body || {};
        if (items !== undefined && (!Array.isArray(items) || items.length > 10000 || items.some(item =>
            !item || !["message", "status"].includes(item.type) ||
            typeof item.id !== "string" || !/^(?:message-)?\d{1,20}$/.test(item.id)))) {
            throw new SettingsError(400, "Invalid notification selection.");
        }
        const { rows: read } = await pool.query(`
            ${notificationScope},
            eligible AS (
                SELECT n.type, n.id FROM notifications n
                WHERE (
                    $3::jsonb IS NULL OR EXISTS (
                        SELECT 1 FROM jsonb_to_recordset($3::jsonb) AS requested(type text, id text)
                        WHERE requested.type = n.type AND requested.id = n.id
                    )
                )
            ),
            marked AS (
                INSERT INTO public.resident_notification_reads (user_id, notification_type, notification_id)
                SELECT $1, n.type, n.id FROM eligible n
                ${notificationReads}
                WHERE nr.user_id IS NULL
                ON CONFLICT (user_id, notification_type, notification_id) DO NOTHING
            )
            SELECT type, id FROM eligible
        `, [...residentScope(req), items === undefined ? null : JSON.stringify(items)]);
        ok(res, { read });
    }));

    app.get("/api/resident/unread", ...auth, noStore, route(async (req, res) => {
        const { rows: [status] } = await pool.query(`
            ${notificationScope}
            SELECT EXISTS (
                SELECT 1
                FROM resident_reports r
                JOIN public.report_messages m ON m.report_id = r.id
                WHERE r.notify_messages AND m.sender_role = 'dispatch'
                    AND r.resident_conversation_archived_at IS NULL AND r.resident_conversation_removed_at IS NULL
                    AND (r.resident_messages_hidden_through IS NULL OR m.created_at > r.resident_messages_hidden_through)
                    AND NOT EXISTS (
                        SELECT 1 FROM public.report_message_reads mr
                        WHERE mr.user_id = $1 AND mr.message_id = m.id
                    )
            ) AS messages,
            EXISTS (
                SELECT 1 FROM notifications n
                ${notificationReads}
                WHERE nr.user_id IS NULL
            ) AS notifications
        `, residentScope(req));

        ok(res, status);
    }));

    app.post("/api/notifications/:type/:notificationId/read", ...auth, noStore,
        route(async (req, res) => {
            const { type, notificationId } = req.params;
            if (!["status", "message"].includes(type) ||
                !/^(?:message-)?[0-9]{1,20}$/.test(notificationId)) {
                throw new SettingsError(404, "Notification not found.");
            }

            const { rows: [result] } = await pool.query(`
                ${notificationScope},
                eligible AS (SELECT id, type FROM notifications WHERE type = $3 AND id = $4),
                marked AS (
                    INSERT INTO public.resident_notification_reads
                        (user_id, notification_type, notification_id)
                    SELECT $1, type, id FROM eligible
                    ON CONFLICT (user_id, notification_type, notification_id) DO NOTHING
                )
                SELECT EXISTS (SELECT 1 FROM eligible) AS found
            `, [...residentScope(req), type, notificationId]);

            if (!result.found) throw new SettingsError(404, "Notification not found.");
            ok(res);
        })
    );

    // =========================================
    // OPTIONAL SMS REPORT UPDATES
    // =========================================

    async function notifyResident(reportId, type) {

        if (typeof sendUpdateSms !== "function") {
            return;
        }

        try {

            const { rows } = await pool.query(`

                SELECT
                    u.mobile_number,
                    u.settings_language AS language

                FROM public.reports r

                JOIN public.users u
                    ON u.id = r.resident_id

                WHERE r.id=$1
                    AND r.deleted_at IS NULL
                    AND r.resident_archived_at IS NULL
                    AND r.resident_removed_at IS NULL
                    AND u.account_status='active'
                    AND u.is_mobile_verified = true
                    AND u.notify_sms = true

            `, [reportId]);

            if (!rows[0]) {
                return;
            }

            const filipino =
                rows[0].language === "tl";

            await sendUpdateSms(

                rows[0].mobile_number,

                filipino

                    ? "SAGIP LOKAL: May bagong update sa iyong reklamo. Buksan ang app."

                    : "SAGIP LOKAL: You have a new complaint update. Open the app for details."

            );

        } catch (error) {

            console.error(
                "Report SMS delivery:",
                error.code || error.name
            );

        }

    }

    return {
        notifyResident
    };

};
