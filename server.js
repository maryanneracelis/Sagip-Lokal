require("dotenv").config();

const express = require("express");
const cors = require("cors");
const { Pool } = require("pg");
const axios = require("axios");
const crypto = require("crypto");
const multer = require("multer");
const path = require("path");

const { LOCATION_SETTINGS } = require("./config");
const { createSmsDelivery } = require("./sms-delivery");
const validation = require("./resident-validation");

function invalidInput(res, code) {
    const [title, message] = validation.errors[code];
    return res.status(400).json({ success: false, code, title, message });
}
const { validateBirthday } = require("./registration-birthday");
const { version: registrationTermsVersion } = require("./registration-terms");
const { startReportFollowupWorker } = require("./report-followup");
const { registerPushDeviceRoutes, startResidentPush } = require("./resident-push");
const { registerResidentPictureRoutes } = require("./resident-profile-picture");
const { registerResidentFingerprint, fingerprintEnabled, fingerprintSetupProof } = require("./resident-fingerprint");
const { sendEmail } = require("./email-delivery");
const registrationAgeMessage = "You must be at least 18 years old to create a SAGIP LOKAL account.";

function requireRegistrationTerms(req, res, next) {
    if (req.body?.termsVersion === registrationTermsVersion) return next();
    return res.status(400).json({
        success: false,
        code: "TERMS_REQUIRED",
        message: "Please accept the current Terms and Conditions before registering."
    });
}

const REPORT_STATUSES = new Set([
    "Submitted", "Reviewed", "Dispatched", "On-Site", "Resolved",
    "Escalated", "Out of Scope", "Closed"
]);

// Resident and dispatcher accounts belong to different directories.
function dispatcherAvatarSql(hasPhotos) {
    const legacy = "NULLIF(to_jsonb(d)->>'avatar', '')";

    if (!hasPhotos) return legacy;

    return `CASE
        WHEN EXISTS (
            SELECT 1 FROM public.staff_accounts sa
            WHERE sa.login_id = d.dispatch_id
              AND sa.role = 'dispatcher'
        ) THEN (
            SELECT 'data:' || p.content_type || ';base64,' ||
                regexp_replace(encode(p.photo, 'base64'), '[[:space:]]', '', 'g')
            FROM public.dispatcher_profile_photos p
            JOIN public.staff_accounts sa ON sa.id = p.staff_account_id
            WHERE sa.login_id = d.dispatch_id
              AND sa.role = 'dispatcher'
              AND p.content_type IN ('image/jpeg', 'image/png', 'image/webp')
              AND octet_length(p.photo) BETWEEN 1 AND 1048576
            ORDER BY sa.id
            LIMIT 1
        )
        ELSE ${legacy}
    END`;
}

function messageDispatcherSql(hasDirectory, hasPhotos = false) {
    return `COALESCE(
        ${hasDirectory ? `(
            SELECT jsonb_build_object('id', 'dispatcher:' || d.id, 'name', d.name, 'avatar', ${dispatcherAvatarSql(hasPhotos)})
            FROM public.dispatchers d
            WHERE d.id::text = to_jsonb(m)->>'dispatcher_account_id'
        ),` : ""}
        CASE WHEN sender.id IS NOT NULL THEN jsonb_build_object(
            'id', 'user:' || sender.id, 'name', NULLIF(BTRIM(CONCAT_WS(' ', sender.first_name, sender.last_name)), '')
        ) END
        ${hasDirectory ? `, CASE WHEN m.sender_id IS NULL AND to_jsonb(m)->>'dispatcher_account_id' IS NULL
            AND NULLIF(LOWER(BTRIM(m.sender_name)), '') <> 'dispatcher' THEN (
                SELECT jsonb_build_object('id', 'dispatcher:' || min(d.id), 'name', min(d.name),
                    'avatar', min(${dispatcherAvatarSql(hasPhotos)}))
                FROM public.dispatchers d
                WHERE LOWER(BTRIM(d.name)) = LOWER(BTRIM(m.sender_name))
                HAVING count(*) = 1
            ) END` : ""}
    )`;
}

function reportDispatcherSql({ directory, assignment, photos: hasPhotos }, residentOnly) {
    return `COALESCE((
        SELECT candidate.profile FROM (
            SELECT ${messageDispatcherSql(directory, hasPhotos)} AS profile, m.created_at, m.id
            FROM public.report_messages m
            LEFT JOIN public.users sender ON sender.id = m.sender_id AND sender.role = 'dispatch'
            WHERE m.report_id = r.id AND m.sender_role = 'dispatch'
                ${residentOnly ? "AND (r.resident_messages_hidden_through IS NULL OR m.created_at > r.resident_messages_hidden_through)" : ""}
        ) candidate
        WHERE candidate.profile IS NOT NULL
        ORDER BY candidate.created_at DESC, candidate.id DESC
        LIMIT 1
    )${assignment ? `, (
        SELECT jsonb_build_object('id', 'dispatcher:' || d.id, 'name', d.name, 'avatar', ${dispatcherAvatarSql(hasPhotos)})
        FROM public.dispatches a JOIN public.dispatchers d ON d.id = a.assigned_dispatcher_id
        WHERE a.report_id = r.id AND a.closed_at IS NULL
        ORDER BY a.id DESC LIMIT 1
    )` : ", NULL"}${directory && residentOnly ? `, (
        SELECT jsonb_build_object(
            'id', 'dispatcher:' || d.id,
            'name', d.name,
            'avatar', ${dispatcherAvatarSql(hasPhotos)}
        )
        FROM public.dispatchers d
        WHERE to_jsonb(d)->>'on_duty' = 'true'
          AND r.status IN ('Submitted', 'Received', 'Reviewed',
                           'Pending', 'Under Review', 'Dispatched', 'On-Site')
        ORDER BY d.id ASC
        LIMIT 1
    )` : ", NULL"})`;
}

let dispatcherDirectory;

function getDispatcherDirectory() {
    dispatcherDirectory ??= pool.query(`
        SELECT to_regclass('public.dispatchers') IS NOT NULL AS directory,
            (to_regclass('public.dispatcher_profile_photos') IS NOT NULL
             AND to_regclass('public.staff_accounts') IS NOT NULL) AS photos,
            (SELECT count(*) = 3 FROM information_schema.columns
             WHERE table_schema = 'public' AND table_name = 'dispatches'
               AND column_name IN ('report_id', 'assigned_dispatcher_id', 'closed_at'))
            AND to_regclass('public.dispatchers') IS NOT NULL AS assignment
    `).then(result => result.rows[0]).catch(error => {
        dispatcherDirectory = undefined;
        throw error;
    });
    return dispatcherDirectory;
}

function includeDispatcher({ dispatcherProfile, ...row }) {
    return {
        ...row,
        dispatcherId: dispatcherProfile?.id ?? null,
        dispatcherName: dispatcherProfile?.name ?? null,
        dispatcherAvatar: dispatcherProfile?.avatar ?? null
    };
}

const latestReportMessage = (residentOnly = true) => `
    SELECT
        m.id,
        m.message,
        m.sender_role AS "senderRole",
        m.created_at AS timestamp,
        a.mime_type AS "attachmentType",
        a.original_name AS "attachmentName"
    FROM public.report_messages m
    LEFT JOIN public.report_attachments a
        ON a.id = m.attachment_id AND a.report_id = m.report_id
    WHERE m.report_id = r.id
        ${residentOnly ? `AND m.sender_role IN ('resident', 'dispatch')
            AND (r.resident_messages_hidden_through IS NULL OR m.created_at > r.resident_messages_hidden_through)` : ""}
    ORDER BY m.created_at DESC, m.id DESC
    LIMIT 1
`;

// Dispatcher accounts and resident accounts intentionally use separate read tables.
const messageSeen = (id, role) => `
    CASE WHEN ${role} = 'resident' THEN
        EXISTS (
            SELECT 1 FROM public.dispatcher_message_reads dmr WHERE dmr.message_id = ${id}
        ) OR EXISTS (
            SELECT 1 FROM public.report_message_reads mr
            JOIN public.users reader ON reader.id = mr.user_id
            WHERE mr.message_id = ${id} AND reader.role = 'dispatch'
        )
    ELSE
        EXISTS (
            SELECT 1 FROM public.report_message_reads mr
            WHERE mr.message_id = ${id} AND mr.user_id = r.resident_id
        )
    END
`;

const registerRecoveryRoutes = require("./recovery-routes");
const registerEmailEnrollment = require("./email-enrollment");

const app = express();
const PORT = process.env.PORT || 4000;


// =========================================
// CORS CONFIGURATION
// =========================================

app.use(cors({
    origin: [
        "http://localhost",
        "https://localhost",
        "http://localhost:5500",
        "http://localhost:5501",
        "http://127.0.0.1:5500",
        "http://127.0.0.1:5501",
        "http://192.168.254.102:5500",
        "http://192.168.254.102:5501",
        ...(process.env.CORS_ORIGINS || "").split(",").map(origin => origin.trim()).filter(Boolean)
    ],
    methods: [
        "GET",
        "POST",
        "PUT",
        "PATCH",
        "DELETE",
        "OPTIONS"
    ],
    allowedHeaders: [
        "Content-Type",
        "Authorization"
    ]
}));

app.use(express.json({
    strict: false,
    limit: "64kb"
}));


// =========================================
// DEBUG API REQUESTS
// =========================================

app.use((req, res, next) => {

    console.log(`[API] ${req.method} ${req.path}`);

    res.on("finish", () => {
        console.log(`[STATUS] ${res.statusCode}`);
    });

    next();

});


// =========================================
// SMS DELIVERY CONFIGURATION
// =========================================

const smsMode =
    (process.env.SMS_MODE || "live").toLowerCase();

const localMockOtpCaptureRequested =
    process.env.SAGIP_MOCK_OTP_CONSOLE === "1" &&
    Boolean(process.env.SAGIP_TEST_DATABASE_URL) &&
    process.env.DATABASE_URL ===
        process.env.SAGIP_TEST_DATABASE_URL;

async function sendUniSms(mobileNumber, content, senderId = process.env.UNISMS_SENDER_ID) {
    const response = await axios.post("https://unismsapi.com/api/sms", {
        recipient: `+63${mobileNumber.slice(1)}`,
        content,
        sender_id: senderId
    }, {
        auth: { username: process.env.UNISMS_API_KEY, password: "" },
        timeout: 10000
    });
    const message = response.data?.message;
    if (response.status !== 201 || !message?.reference_id ||
        !["pending", "retrying", "sent"].includes(message.status)) {
        const error = new Error("UniSMS did not confirm acceptance.");
        error.code = "UNISMS_ACCEPTANCE_UNCONFIRMED";
        throw error;
    }
    return message.reference_id;
}

const smsDelivery = createSmsDelivery({

    mode: smsMode,

    nodeEnv: process.env.NODE_ENV,

    captureMockOtp: localMockOtpCaptureRequested,

    sendProvider: (mobileNumber, otp) => sendUniSms(
        mobileNumber,
        `Your Sagip Lokal verification code is ${otp}. It expires in 60 seconds. Do not share this code.`
    )

});

if (
    smsMode !== "mock" &&
    !process.env.UNISMS_API_KEY
) {
    throw new Error(
        "UNISMS_API_KEY is missing. Check your .env file."
    );
}

if (
    !process.env.OTP_SECRET ||
    process.env.OTP_SECRET.length < 32
) {
    throw new Error(
        "OTP_SECRET is missing or too short. Check your .env file."
    );
}


// =========================================
// OTP SECURITY
// =========================================

function generateOtp() {

    return crypto
        .randomInt(10000, 100000)
        .toString();

}

function hashOtp(mobileNumber, otp) {

    return crypto
        .createHmac("sha256", process.env.OTP_SECRET)
        .update(`${mobileNumber}:${otp}`)
        .digest("hex");

}


// =========================================
// PASSCODE SECURITY
// =========================================

function hashPasscode(passcode) {

    return new Promise((resolve, reject) => {

        const salt = crypto.randomBytes(16);

        crypto.scrypt(
            passcode,
            salt,
            64,
            (error, derivedKey) => {

                if (error) {
                    return reject(error);
                }

                resolve(
                    `${salt.toString("hex")}:${derivedKey.toString("hex")}`
                );

            }
        );

    });

}

function verifyPasscode(passcode, encodedHash) {

    return new Promise((resolve, reject) => {

        const [saltHex, hashHex] =
            String(encodedHash || "").split(":");

        if (
            !saltHex ||
            !hashHex ||
            !/^[a-f0-9]{32}$/i.test(saltHex) ||
            !/^[a-f0-9]{128}$/i.test(hashHex)
        ) {

            return reject(
                new Error(
                    "Stored passcode hash has an invalid format."
                )
            );

        }

        const expectedHash =
            Buffer.from(hashHex, "hex");

        crypto.scrypt(
            passcode,
            Buffer.from(saltHex, "hex"),
            64,

            (error, derivedKey) => {

                if (error) {
                    return reject(error);
                }

                resolve(
                    expectedHash.length === derivedKey.length &&
                    crypto.timingSafeEqual(
                        expectedHash,
                        derivedKey
                    )
                );

            }

        );

    });

}


// =========================================
// RATE LIMITING
// =========================================

const rateLimitBuckets = new Map();

function rateLimit({
    windowMs,
    max,
    keyForRequest,
    message
}) {

    return (req, res, next) => {

        const now = Date.now();

        const key = keyForRequest(req);

        let bucket = rateLimitBuckets.get(key);

        if (!bucket || bucket.resetAt <= now) {

            bucket = {
                count: 0,
                resetAt: now + windowMs
            };

            rateLimitBuckets.set(key, bucket);

        }

        bucket.count += 1;

        if (rateLimitBuckets.size > 5000) {

            for (
                const [bucketKey, value]
                of rateLimitBuckets
            ) {

                if (value.resetAt <= now) {
                    rateLimitBuckets.delete(bucketKey);
                }

            }

            while (rateLimitBuckets.size > 4000) {

                rateLimitBuckets.delete(
                    rateLimitBuckets.keys().next().value
                );

            }

        }

        if (bucket.count > max) {

            res.set(
                "Retry-After",
                String(
                    Math.max(
                        1,
                        Math.ceil(
                            (bucket.resetAt - now) / 1000
                        )
                    )
                )
            );

            return res.status(429).json({
                success: false,
                message
            });

        }

        return next();

    };

}


// =========================================
// OTP REQUEST LIMITS
// =========================================

const otpRequestIpRateLimit = rateLimit({

    windowMs: 15 * 60 * 1000,
    max: 10,

    keyForRequest: req =>
        `otp:ip:${req.ip}`,

    message:
        "Too many verification requests. Please try again later."

});

const otpRequestMobileRateLimit = rateLimit({

    windowMs: 60 * 60 * 1000,
    max: 3,

    keyForRequest: req =>
        `otp:mobile:${req.body?.mobileNumber && validation.isMobile(req.body.mobileNumber) ? req.body.mobileNumber : "invalid"}`,

    message:
        "Too many verification requests for this number. Please try again later."

});


// =========================================
// OTP VERIFICATION LIMITS
// =========================================

const otpVerifyIpRateLimit = rateLimit({

    windowMs: 15 * 60 * 1000,
    max: 30,

    keyForRequest: req =>
        `otp-verify:ip:${req.ip}`,

    message:
        "Too many code verification attempts. Please try again later."

});

const otpVerifyMobileRateLimit = rateLimit({

    windowMs: 15 * 60 * 1000,
    max: 10,

    keyForRequest: req =>
        `otp-verify:mobile:${req.body?.mobileNumber && validation.isMobile(req.body.mobileNumber) ? req.body.mobileNumber : "invalid"}`,

    message:
        "Too many code verification attempts for this number. Please try again later."

});


// =========================================
// LOGIN RATE LIMITS
// =========================================

const loginIpRateLimit = rateLimit({

    windowMs: 15 * 60 * 1000,
    max: 30,

    keyForRequest: req =>
        `login:ip:${req.ip}`,

    message:
        "Too many sign-in attempts. Please try again later."

});

const loginMobileRateLimit = rateLimit({

    windowMs: 15 * 60 * 1000,
    max: 8,

    keyForRequest: req =>
        `login:mobile:${
            /^09\d{9}$/.test(req.body?.mobileNumber || "")
                ? req.body.mobileNumber
                : "invalid"
        }`,

    message:
        "Too many sign-in attempts for this number. Please try again later."

});

const reportMessageRateLimit = rateLimit({

    windowMs: 5 * 60 * 1000,
    max: 20,

    keyForRequest: req =>
        `report-message:user:${req.auth?.userId || "unknown"}`,

    message:
        "Too many messages. Please wait before sending another."

});


// =========================================
// ACCOUNT SESSION SECURITY
// =========================================

const SESSION_TTL_MS =
    7 * 24 * 60 * 60 * 1000;

function createSessionToken() {

    return crypto
        .randomBytes(32)
        .toString("base64url");

}

function hashSessionToken(token) {

    return crypto
        .createHash("sha256")
        .update(token)
        .digest("hex");

}


// =========================================
// AUTHENTICATION MIDDLEWARE
// =========================================

async function requireAuth(req, res, next) {

    const authorization =
        req.get("authorization") || "";

    const match =
        authorization.match(/^Bearer ([A-Za-z0-9_-]{43})$/);

    if (!match) {

        return res.status(401).json({
            success: false,
            message: "Authentication required."
        });

    }

    try {

        const result = await pool.query(

            `SELECT
                u.id,
                u.role,
                u.first_name,
                u.last_name,
                u.mobile_number,
                CASE WHEN u.is_recovery_email_verified THEN u.recovery_email END AS verified_recovery_email,
                u.barangay
             FROM public.account_sessions s
             JOIN public.users u
                ON u.id = s.user_id
             WHERE s.token_hash = $1
                AND s.expires_at > NOW()
                AND u.is_mobile_verified = TRUE
                AND u.account_status = 'active'
             LIMIT 1`,

            [hashSessionToken(match[1])]

        );

        if (result.rows.length === 0) {

            return res.status(401).json({
                success: false,
                message: "Authentication required."
            });

        }

        req.auth = {
            userId: result.rows[0].id,
            role: result.rows[0].role,
            firstName: result.rows[0].first_name,
            lastName: result.rows[0].last_name,
            mobileNumber: result.rows[0].mobile_number,
            recoveryEmail: result.rows[0].verified_recovery_email,
            barangay: result.rows[0].barangay
        };

        return next();

    } catch (error) {

        console.error(
            "Session verification failed:",
            error.code || "database error"
        );

        return res.status(503).json({
            success: false,
            message:
                "Authentication is temporarily unavailable."
        });

    }

}


// =========================================
// ROLE AUTHORIZATION
// =========================================

function requireAdministrator(req, res, next) {

    if (
        !new Set([
            "system_admin",
            "admin"
        ]).has(req.auth?.role)
    ) {

        return res.status(403).json({
            success: false,
            message: "Administrator access required."
        });

    }

    return next();

}

function requireResident(req, res, next) {

    if (req.auth?.role !== "resident") {

        return res.status(403).json({
            success: false,
            message: "Resident access required."
        });

    }

    return next();

}

function requireDispatchOrAdministrator(req, res, next) {

    if (
        !new Set([
            "dispatch",
            "system_admin",
            "admin"
        ]).has(req.auth?.role)
    ) {

        return res.status(403).json({
            success: false,
            message: "Dispatch access required."
        });

    }

    return next();

}


// =========================================
// REPORT ID VALIDATION
// =========================================

function validateReportId(req, res, next) {

    const reportId = Number(req.params.id);

    if (
        !Number.isInteger(reportId) ||
        reportId <= 0
    ) {

        return res.status(400).json({
            success: false,
            message: "Invalid report ID."
        });

    }

    req.reportId = reportId;

    return next();

}


// =========================================
// POSTGRESQL / NEON DATABASE CONNECTION
// =========================================

const databaseUrl = process.env.DATABASE_URL;

const databaseHost = databaseUrl
    ? new URL(databaseUrl).hostname
    : (process.env.DB_HOST || "");

const isNeon =
    databaseHost.endsWith(".neon.tech");

let verifiedNeonUrl = databaseUrl;

if (databaseUrl && isNeon) {

    const parsedNeonUrl = new URL(databaseUrl);

    parsedNeonUrl.searchParams.set(
        "sslmode",
        "verify-full"
    );

    verifiedNeonUrl = parsedNeonUrl.toString();

}

const pool = new Pool(

    databaseUrl

        ? {
            connectionString: verifiedNeonUrl,

            ...(isNeon
                ? {
                    ssl: {
                        rejectUnauthorized: true
                    }
                }
                : {}
            )
        }

        : {
            host: process.env.DB_HOST,

            port: Number(
                process.env.DB_PORT || 5432
            ),

            database: process.env.DB_NAME,

            user: process.env.DB_USER,

            password: process.env.DB_PASSWORD,

            ...(isNeon
                ? {
                    ssl: {
                        rejectUnauthorized: true
                    }
                }
                : {}
            )
        }

);


// =========================================
// FILE UPLOAD CONFIGURATION
// =========================================

const upload = multer({

    storage: multer.memoryStorage(),

    limits: {
        fileSize: 10 * 1024 * 1024,
        files: 5
    }

});


// =========================================
// SERVER HEALTH CHECK
// =========================================

app.get("/api/health", (req, res) => {

    res.json({
        success: true,
        message: "Sagip Lokal backend is running!"
    });

});


// =========================================
// LOCATION CONFIGURATION
// =========================================

app.get("/api/config", (req, res) => {

    res.set("Cache-Control", "no-store");

    return res.json({
        success: true,
        location: LOCATION_SETTINGS
    });

});


// =========================================
// DATABASE HEALTH CHECK
// =========================================

app.get("/api/db-health", async (req, res) => {

    try {

        const result = await pool.query(
            "SELECT NOW() AS current_time"
        );

        res.json({
            success: true,
            message: "PostgreSQL connection successful!",
            databaseTime: result.rows[0].current_time
        });

    } catch (error) {

        console.error(
            "Database connection failed:",
            error.message
        );

        res.status(500).json({
            success: false,

            message:
                "Could not connect to the database. Check the server configuration."
        });

    }

});


// =========================================
// CHECK EXISTING ACCOUNT
// =========================================

app.post("/api/auth/check-account", async (req, res) => {

    const { mobileNumber } = req.body;

    if (
        !mobileNumber ||
        !/^09\d{9}$/.test(mobileNumber)
    ) {

        return res.status(400).json({
            success: false,
            message:
                "Please enter a valid 11-digit mobile number."
        });

    }

    try {

        await pool.query(

            `SELECT id
             FROM users
             WHERE mobile_number = $1
                AND is_mobile_verified = TRUE
                AND account_status = 'active'
             LIMIT 1`,

            [mobileNumber]

        );

        return res.json({
            success: true,

            message:
                "If an eligible account exists, you can continue with verification."
        });

    } catch (error) {

        console.error(
            "Account check failed:",
            error.message
        );

        return res.status(500).json({
            success: false,

            message:
                "Unable to check the account right now."
        });

    }

});

// =========================================
// SEND REGISTRATION SMS OTP
// =========================================

app.post(

    "/api/auth/send-otp",

    otpRequestIpRateLimit,

    otpRequestMobileRateLimit,
    requireRegistrationTerms,

    async (req, res) => {

        const {
            firstName,
            lastName,
            birthday,
            barangay,
            phase,
            streetNumber
        } = req.body || {};

        const mobileNumber = req.body?.mobileNumber;

        if (!validation.isMobile(mobileNumber)) return invalidInput(res, "INVALID_MOBILE");

        // =========================================
        // VALIDATE REGISTRATION INFORMATION
        // =========================================

        if (!validation.isName(firstName) || !validation.isName(lastName)) return invalidInput(res, "INVALID_NAME");
        if (!validation.registrationBarangay(barangay, LOCATION_SETTINGS) || phase !== LOCATION_SETTINGS.phase) {
            return invalidInput(res, "OUT_OF_SCOPE");
        }
        if (!validation.parseHome(streetNumber)) return invalidInput(res, "INVALID_ADDRESS");

        // =========================================
        // VALIDATE BIRTHDAY
        // =========================================

        const parsedBirthday =
            new Date(`${birthday}T00:00:00Z`);

        if (
            Number.isNaN(parsedBirthday.getTime()) ||

            parsedBirthday.toISOString().slice(0, 10) !==
                birthday ||

            birthday >
                new Date().toISOString().slice(0, 10)
        ) {

            return res.status(400).json({

                success: false,

                message:
                    "Please provide a valid birthday."

            });

        }


        const birthdayStatus = validateBirthday(birthday);
        if (birthdayStatus !== "eligible") {
            return res.status(400).json({
                success: false,
                ...(birthdayStatus === "underage" ? { code: "AGE_REQUIREMENT" } : {}),
                message: birthdayStatus === "underage" ? registrationAgeMessage : "Please enter a valid birthdate."
            });
        }

        try {

            // =========================================
            // CHECK EXISTING MOBILE NUMBER
            // =========================================

            const existingUser = await pool.query(

                `SELECT id
                 FROM users
                 WHERE mobile_number = $1`,

                [mobileNumber]

            );

            if (existingUser.rows.length > 0) {

                return res.status(409).json({

                    success: false,

                    message:
                        "An account already exists for this mobile number."

                });

            }


            // =========================================
            // CHECK SMS OTP COOLDOWN
            // =========================================

            const existingOtp = await pool.query(

                `SELECT last_sent_at
                 FROM registration_otps
                 WHERE mobile_number = $1`,

                [mobileNumber]

            );

            if (existingOtp.rows.length > 0) {

                const lastSentAt = new Date(
                    existingOtp.rows[0].last_sent_at
                );

                const secondsSinceLastSend =
                    (Date.now() - lastSentAt.getTime()) / 1000;

                if (secondsSinceLastSend < 60) {

                    return res.status(429).json({

                        success: false,

                        message:
                            "Please wait before requesting another code."

                    });

                }

            }


            // =========================================
            // GENERATE SMS OTP
            // =========================================

            const otp = generateOtp();

            const otpHash = hashOtp(
                mobileNumber,
                otp
            );


            // =========================================
            // SAVE PENDING REGISTRATION INFORMATION
            // =========================================

            await pool.query(

                `INSERT INTO registration_otps
                    (
                        mobile_number,
                        first_name,
                        last_name,
                        birthday,
                        barangay,
                        phase,
                        street_number,
                        otp_hash,
                        expires_at,
                        attempts,
                        last_sent_at
                    )

                 VALUES (
                    $1,
                    $2,
                    $3,
                    $4,
                    $5,
                    $6,
                    $7,
                    $8,
                    NOW() + INTERVAL '60 seconds',
                    0,
                    NOW()
                 )

                 ON CONFLICT (mobile_number)

                 DO UPDATE SET

                    first_name = EXCLUDED.first_name,

                    last_name = EXCLUDED.last_name,

                    birthday = EXCLUDED.birthday,

                    barangay = EXCLUDED.barangay,

                    phase = EXCLUDED.phase,

                    street_number = EXCLUDED.street_number,

                    otp_hash = EXCLUDED.otp_hash,

                    expires_at = EXCLUDED.expires_at,

                    attempts = 0,

                    last_sent_at = NOW()`,

                [
                    mobileNumber,
                    firstName.trim(),
                    lastName.trim(),
                    birthday,
                    LOCATION_SETTINGS.barangay,
                    phase.trim(),
                    streetNumber.trim(),
                    otpHash
                ]

            );


            // =========================================
            // SEND SMS VERIFICATION CODE
            // =========================================

            try {

                await smsDelivery.sendOtpSms(
                    mobileNumber,
                    otp
                );

            } catch (smsError) {

                console.error(

                    "SMS delivery failed:",
                    { status: smsError.response?.status, code: smsError.code }

                );

                return res.status(502).json({

                    success: false,

                    message:
                        "The verification SMS could not be sent. Please try again later."

                });

            }


            return res.status(200).json({

                success: true,

                message:
                    "Verification code sent. It expires in 60 seconds."

            });


        } catch (error) {

            console.error(

                "Send OTP error:",
                error.code || "unknown"

            );

            return res.status(500).json({

                success: false,

                message:
                    "Could not request a verification code. Please try again."

            });

        }

    }

);

// =========================================
// VERIFY REGISTRATION SMS OTP
// =========================================

app.post(

    "/api/auth/verify-otp",

    otpVerifyIpRateLimit,

    otpVerifyMobileRateLimit,
    requireRegistrationTerms,

    async (req, res) => {

        const {
            otp,
            confirmOnly,
            registrationProof,
            passcode,
            emailEnrollmentToken,
            language = "en"
        } = req.body || {};

        const mobileNumber = req.body?.mobileNumber;
        if (!validation.isMobile(mobileNumber)) return invalidInput(res, "INVALID_MOBILE");
        const confirmation = confirmOnly === true;
        const completing = !confirmation && typeof registrationProof === "string" &&
            /^[A-Za-z0-9_-]{43}$/.test(registrationProof);
        if (language !== "en" && language !== "tl") {
            return res.status(400).json({
                success: false,
                message: "Select a supported language."
            });
        }


        // =========================================
        // VALIDATE MOBILE NUMBER AND OTP
        // =========================================

        if (
            !mobileNumber ||

            (!completing && (typeof otp !== "string" || !/^\d{5}$/.test(otp)))
        ) {

            return res.status(400).json({

                success: false,

                message:
                    "Enter a valid mobile number and 5-digit verification code."

            });

        }


        // =========================================
        // VALIDATE PASSCODE
        // =========================================

        if (
            !confirmation && (typeof passcode !== "string" || !/^[0-9]{6}$/.test(passcode))
        ) {

            return res.status(400).json({

                success: false,

                message:
                    "Passcode must be exactly 6 digits."

            });

        }


        // =========================================
        // VALIDATE VERIFIED RECOVERY EMAIL
        // =========================================

        const recoveryEmail =
            !confirmation && getVerifiedRegistrationEmail(
                emailEnrollmentToken
            );

        if (!confirmation && !recoveryEmail) {

            return res.status(400).json({

                success: false,

                code: "EMAIL_VERIFICATION_REQUIRED",

                message:
                    "Please verify your recovery email again."

            });

        }


        let client;
        let operation = "connect";
        try {
            client = await pool.connect();
            await client.query("BEGIN");
            operation = "verify-mobile-proof";


            // =========================================
            // RETRIEVE PENDING REGISTRATION DETAILS
            // =========================================

            const result = await client.query(

                `SELECT

                    first_name,
                    last_name,
                    birthday::text AS birthday,
                    barangay,
                    phase,
                    street_number,
                    otp_hash,
                    expires_at,
                    attempts,

                    expires_at > NOW() AS is_valid

                 FROM public.registration_otps

                 WHERE mobile_number = $1

                 FOR UPDATE`,

                [mobileNumber]

            );


            if (result.rows.length === 0) {

                await client.query("ROLLBACK");

                return res.status(400).json({

                    success: false,
                    code: completing ? "REGISTRATION_PROOF_REQUIRED" : undefined,

                    message:
                        "No pending verification was found. Please request a new code."

                });

            }


            const pending = result.rows[0];

            const birthdayStatus = validateBirthday(pending.birthday);
            if (birthdayStatus !== "eligible") {
                await client.query("ROLLBACK");
                return res.status(400).json({
                    success: false,
                    ...(birthdayStatus === "underage" ? { code: "AGE_REQUIREMENT" } : {}),
                    message: birthdayStatus === "underage" ? registrationAgeMessage : "Please enter a valid birthdate."
                });
            }

            // =========================================
            // VALIDATE REGISTRATION BARANGAY
            // =========================================

            if (
                typeof pending.barangay !== "string" ||

                pending.barangay.toLocaleLowerCase("en-PH") !==

                    LOCATION_SETTINGS.barangay.toLocaleLowerCase("en-PH")
            ) {

                await client.query("ROLLBACK");

                return res.status(400).json({

                    success: false,

                    message:
                        `Registration is limited to Barangay ${LOCATION_SETTINGS.barangay}. ` +
                        `Please request a new code with the correct barangay.`

                });

            }


            // =========================================
            // VALIDATE COMPLETE LOCATION
            // =========================================

            if (
                typeof pending.phase !== "string" ||
                !pending.phase.trim() ||
                pending.phase.trim().length > 100 ||

                typeof pending.street_number !== "string" ||
                !pending.street_number.trim() ||
                pending.street_number.trim().length > 150
            ) {

                await client.query("ROLLBACK");

                return res.status(400).json({

                    success: false,

                    message:
                        "Please go back and request a new SMS code with your complete location."

                });

            }


            // =========================================
            // CHECK MAXIMUM OTP ATTEMPTS
            // =========================================

            if (pending.attempts >= 5) {

                await client.query(

                    `DELETE FROM public.registration_otps

                     WHERE mobile_number = $1`,

                    [mobileNumber]

                );

                await client.query("COMMIT");

                return res.status(429).json({

                    success: false,
                    code: completing ? "REGISTRATION_PROOF_REQUIRED" : undefined,

                    message:
                        "Too many attempts. Please request a new code."

                });

            }


            // =========================================
            // CHECK SMS OTP EXPIRATION
            // =========================================

            if (!pending.is_valid) {

                await client.query(

                    `DELETE FROM public.registration_otps

                     WHERE mobile_number = $1`,

                    [mobileNumber]

                );

                await client.query("COMMIT");

                return res.status(400).json({

                    success: false,
                    code: completing ? "REGISTRATION_PROOF_REQUIRED" : undefined,

                    message:
                        "Your code has expired. Please request a new one."

                });

            }


            // =========================================
            // COMPARE OTP HASHES
            // =========================================

            const expectedHash = Buffer.from(

                pending.otp_hash,

                "hex"

            );


            const submittedHash = Buffer.from(

                hashOtp(mobileNumber, completing ? registrationProof + "." + registrationTermsVersion : otp),

                "hex"

            );


            const otpMatches =

                expectedHash.length === submittedHash.length &&

                crypto.timingSafeEqual(

                    expectedHash,

                    submittedHash

                );


            // =========================================
            // INCORRECT OTP
            // =========================================

            if (!otpMatches) {

                const updated = await client.query(

                    `UPDATE public.registration_otps

                     SET attempts = attempts + 1

                     WHERE mobile_number = $1

                     RETURNING attempts`,

                    [mobileNumber]

                );


                await client.query("COMMIT");


                const attemptsLeft = Math.max(

                    0,

                    5 - updated.rows[0].attempts

                );


                return res.status(400).json({

                    success: false,
                    code: completing ? "REGISTRATION_PROOF_REQUIRED" : undefined,

                    message:
                        `Incorrect code. Attempts remaining: ${attemptsLeft}.`

                });

            }

            if (confirmation) {
                const proof = crypto.randomBytes(32).toString("base64url");
                await client.query(`
                    UPDATE public.registration_otps
                    SET otp_hash = $2, expires_at = NOW() + interval '15 minutes', attempts = 0
                    WHERE mobile_number = $1
                `, [mobileNumber, hashOtp(mobileNumber, proof + "." + registrationTermsVersion)]);
                await client.query("COMMIT");
                res.set("Cache-Control", "no-store");
                return res.json({ success: true, registrationProof: proof });
            }


            // =========================================
            // HASH RESIDENT PASSCODE
            // =========================================

            operation = "hash-passcode";
            const passcodeHash = await hashPasscode(passcode);


            // =========================================
            // CREATE COMPLETE RESIDENT ACCOUNT
            // =========================================

            operation = "insert-resident";
            await client.query(

                `INSERT INTO public.users

                    (
                        first_name,
                        last_name,
                        birthday,
                        mobile_number,
                        barangay,
                        is_mobile_verified,
                        passcode_hash,
                        role,
                        recovery_email,
                        is_recovery_email_verified,
                        phase,
                        street_number,
                        settings_language,
                        terms_version,
                        terms_accepted_at
                    )

                 VALUES (

                    $1,
                    $2,
                    $3,
                    $4,
                    $5,
                    TRUE,
                    $6,
                    'resident',
                    $7,
                    TRUE,
                    $8,
                    $9,
                    $10,
                    $11,
                    NOW()

                 )

                 RETURNING id`,

                [

                    pending.first_name,

                    pending.last_name,

                    pending.birthday,

                    mobileNumber,

                    LOCATION_SETTINGS.barangay,

                    passcodeHash,

                    recoveryEmail,

                    pending.phase,

                    pending.street_number,
                    language,
                    registrationTermsVersion

                ]

            );


            // =========================================
            // REMOVE USED REGISTRATION OTP
            // =========================================

            operation = "consume-mobile-proof";
            await client.query(

                `DELETE FROM public.registration_otps

                 WHERE mobile_number = $1`,

                [mobileNumber]

            );


            await client.query("COMMIT");


            // =========================================
            // COMPLETE REGISTRATION
            // =========================================

            consumeRegistrationEmail(
                emailEnrollmentToken
            );


            res.set("Cache-Control", "no-store");


            return res.status(201).json({

                success: true,

                message:
                    "Mobile number verified and account created."

            });


        } catch (error) {

            await client?.query("ROLLBACK").catch(() => {});

            // Duplicate mobile number or recovery email

            if (error.code === "23505") {

                return res.status(409).json({

                    success: false,

                    message:
                        "An account already exists for this mobile number or recovery email."

                });

            }


            const sqlState = /^[A-Z0-9]{5}$/.test(error.code || "") ? error.code : undefined;
            const unavailable = operation === "connect" || sqlState === "42703" ||
                sqlState?.startsWith("08") || sqlState === "57P01";
            console.error("Registration request failed.", { operation, sqlState });
            return res.status(unavailable ? 503 : 500).json({
                success: false,
                code: unavailable ? "REGISTRATION_UNAVAILABLE" :
                    confirmation ? "OTP_VERIFICATION_FAILED" : "ACCOUNT_CREATION_FAILED",
                message: confirmation ? "Unable to verify your code. Please try again." :
                    "Unable to create your account. Please try again."
            });

        } finally {

            client?.release();

        }

    }

);

// =========================================
// REGISTRATION SECURITY ROUTE
// =========================================

app.post("/api/auth/register", (req, res) => {

    return res.status(403).json({

        success: false,

        message:
            "Please verify your mobile number before registering."

    });

});


// =========================================
// RESIDENT LOGIN
// =========================================

app.post(

    "/api/auth/login",

    loginIpRateLimit,

    loginMobileRateLimit,

    async (req, res) => {

        const {
            mobileNumber,
            passcode
        } = req.body;

        if (
            typeof mobileNumber !== "string" ||
            !/^09\d{9}$/.test(mobileNumber) ||

            typeof passcode !== "string" ||
            !/^[0-9]{5,6}$/.test(passcode)
        ) {

            return res.status(400).json({
                success: false,

                message:
                    "Enter a valid mobile number and passcode."
            });

        }

        try {

            const result = await pool.query(

                `SELECT
                    id,
                    passcode_hash,
                    settings_language AS language,
                    role,
                    recovery_email

                 FROM public.users

                 WHERE mobile_number = $1
                    AND is_mobile_verified = TRUE
                    AND (account_status = 'active'
                         OR (role = 'resident' AND account_status = 'deactivated'))

                 LIMIT 1`,

                [mobileNumber]

            );

            if (result.rows.length === 0) {

                return res.status(401).json({
                    success: false,

                    message:
                        "Invalid mobile number or passcode."
                });

            }

            const user = result.rows[0];

            const isValidPasscode =
                await verifyPasscode(
                    passcode,
                    user.passcode_hash
                );

            if (!isValidPasscode) {

                return res.status(401).json({
                    success: false,

                    message:
                        "Invalid mobile number or passcode."
                });

            }


            // Create login session

            const token = createSessionToken();

            const expiresAt = new Date(
                Date.now() + SESSION_TTL_MS
            );

            await pool.query(

                `DELETE FROM public.account_sessions
                 WHERE user_id = $1
                    AND expires_at <= NOW()`,

                [user.id]

            );

            // Lock the account row so admin access changes and session creation serialize.
            const { rows: [account] } = await pool.query(
                `WITH account AS (
                    SELECT id, role, account_status
                    FROM public.users
                    WHERE id = $2 AND is_mobile_verified = TRUE AND passcode_hash = $4
                    FOR UPDATE
                ), created AS (
                    INSERT INTO public.account_sessions (token_hash, user_id, expires_at)
                    SELECT $1, id, $3 FROM account WHERE account_status = 'active'
                    RETURNING user_id
                )
                SELECT account.role, account.account_status, created.user_id IS NOT NULL AS session_created
                FROM account LEFT JOIN created ON created.user_id = account.id`,
                [hashSessionToken(token), user.id, expiresAt, user.passcode_hash]
            );

            if (account?.role === "resident" && account.account_status === "deactivated") {
                res.set("Cache-Control", "no-store");
                return res.status(403).json({
                    success: false,
                    code: "ACCOUNT_RESTRICTED",
                    message: "Your account has been restricted by the barangay administrator. Please contact the Barangay Yakal office for assistance."
                });
            }

            if (!account?.session_created) {
                return res.status(401).json({
                    success: false,
                    message: "Invalid mobile number or passcode."
                });
            }


            // =========================================
            // EMAIL ENROLLMENT FOR EXISTING RESIDENTS
            // =========================================

            const enrollmentToken =
                user.role === "resident" &&
                user.recovery_email === null

                    ? issueEmailEnrollmentToken(
                        user.id,
                        user.passcode_hash
                    )

                    : null;


            // Successful login

            res.set("Cache-Control", "no-store");

            return res.status(200).json({

                success: true,

                message: "Login successful.",

                token,

                enrollmentToken,
                ...(fingerprintEnabled() && user.role === "resident" && !enrollmentToken
                    ? { fingerprintSetup: fingerprintSetupProof(token) } : {}),
                language: user.language,

                expiresAt: expiresAt.toISOString()

            });

        } catch (error) {

            console.error(
                "Login error:",
                error.code || "authentication error"
            );

            return res.status(500).json({
                success: false,

                message:
                    "Unable to sign in right now. Please try again."
            });

        }

    }

);


// =========================================
// CHECK AUTHENTICATED USER
// =========================================

registerPushDeviceRoutes(app, pool, requireAuth, requireResident);
registerResidentPictureRoutes(app, pool, requireAuth, requireResident);
registerResidentFingerprint(app, { pool, requireAuth, requireResident, rateLimit, hashSessionToken,
    createSessionToken, sessionTtl: SESSION_TTL_MS });


app.get("/api/auth/me", requireAuth, (req, res) => {

    res.set("Cache-Control", "no-store");

    return res.json({

        success: true,

        authenticated: true,

        user: {
            id: String(req.auth.userId),
            firstName: req.auth.firstName,
            lastName: req.auth.lastName,
            mobileNumber: req.auth.mobileNumber,
            recoveryEmail: req.auth.recoveryEmail,
            barangay: req.auth.barangay,
            role: req.auth.role
        }

    });

});


// =========================================
// LOGOUT
// =========================================

app.post("/api/auth/logout", requireAuth, async (req, res) => {

    try {

        const token = req
            .get("authorization")
            .slice("Bearer ".length);

        await pool.query(

            `DELETE FROM public.account_sessions
             WHERE token_hash = $1`,

            [hashSessionToken(token)]

        );

        return res.json({
            success: true,
            message: "Signed out."
        });

    } catch (error) {

        console.error(
            "Logout error:",
            error.code || "database error"
        );

        return res.status(500).json({
            success: false,

            message:
                "Unable to sign out right now."
        });

    }

});


// =========================================
// SUBMIT GENERAL COMPLAINT REPORT
// =========================================

app.post(

    "/api/reports",

    requireAuth,
    requireResident,
    upload.array("attachments", 5),

    async (req, res) => {

        const {
            name,
            contact,
            followup,
            reportType,
            category,
            categoryOther,
            description,
            blockNumber,
            lotNumber,
            barangay,
            incidentLocation,
            nearestLandmark,
            requestId
        } = req.body;

        if (requestId !== undefined && (typeof requestId !== "string" ||
            !/^\d{4}-[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(requestId))) {
            return res.status(400).json({ success: false, message: "Invalid complaint request." });
        }

        // =========================================
        // VALIDATE GENERAL REPORT TYPE
        // =========================================

        if (reportType !== "Complaint") {

            return res.status(400).json({
                success: false,
                message: "Invalid report type. Please submit a general complaint."
            });

        }


        // =========================================
        // ALLOWED COMPLAINT CATEGORIES
        // =========================================

        const allowedComplaintCategories = new Set([
            "Noise Complaint",
            "Waste Management",
            "Road and Infrastructure",
            "Water and Drainage",
            "Public Safety",
            "Environmental Concern",
            "Others"
        ]);


        // =========================================
        // VALIDATE REPORT CATEGORY
        // =========================================

        if (
            typeof category !== "string" ||
            !allowedComplaintCategories.has(category.trim())
        ) {

            return res.status(400).json({
                success: false,
                message: "Please select a valid report category."
            });

        }


        // =========================================
        // VALIDATE DESCRIPTION
        // =========================================

        const descriptionError = validation.descriptionError(description);
        if (descriptionError) return invalidInput(res, descriptionError);
        const complainantName = name === undefined || (typeof name === "string" && !name.trim())
            ? [req.auth.firstName, req.auth.lastName].join(" ").trim()
            : name;
        if (!validation.isName(complainantName)) return invalidInput(res, "INVALID_NAME");
        const usesIncidentLocation = incidentLocation !== undefined || nearestLandmark !== undefined;
        if (usesIncidentLocation) {
            const locationError = validation.incidentLocationError(incidentLocation, LOCATION_SETTINGS);
            if (locationError) return invalidInput(res, locationError);
            const landmarkError = validation.landmarkError(nearestLandmark);
            if (landmarkError) return invalidInput(res, landmarkError);
        } else {
            if (!validation.isAddressNumber(blockNumber)) return invalidInput(res, "INVALID_BLOCK");
            if (!validation.isAddressNumber(lotNumber)) return invalidInput(res, "INVALID_LOT");
            if (!validation.isIncidentLocation(barangay, LOCATION_SETTINGS)) return invalidInput(res, "OUT_OF_SCOPE");
        }
        const details = usesIncidentLocation && category.trim() !== "Others" ? undefined : categoryOther;
        if (validation.hasEmoji(details)) return invalidInput(res, "INVALID_CHARACTERS");
        if (details !== undefined && (typeof details !== "string" || details.length > 150)) {
            return res.status(400).json({ success: false, message: "Additional complaint details must be 150 characters or fewer." });
        }
        if (usesIncidentLocation && category.trim() === "Others" && !details?.trim()) {
            return invalidInput(res, "REQUIRED_COMPLAINT_DETAILS");
        }
        if (!["SMS", "Email"].includes(followup)) return invalidInput(res, "INVALID_FOLLOWUP");
        if (followup === "SMS" && !validation.isMobile(contact)) return invalidInput(res, "INVALID_MOBILE");
        if (followup === "Email" && !req.auth.recoveryEmail) return invalidInput(res, "UNVERIFIED_EMAIL");
        if (followup === "Email" && !validation.isEmail(contact)) return invalidInput(res, "INVALID_EMAIL");

        const location = usesIncidentLocation ? incidentLocation.trim() : null;
        const landmark = usesIncidentLocation ? nearestLandmark?.trim() || null : null;
        // Staff clients already read the report's address and barangay columns.
        const address = location
            ? (landmark ? `${location} — Nearest landmark: ${landmark}` : location)
            : `Block ${blockNumber} Lot ${lotNumber}`;

        // =========================================
        // EXISTING ATTACHMENTS SUPPORT
        // =========================================

        const files = req.files || [];


        const allowedMimeTypes = new Set([

            "image/jpeg",
            "image/png",
            "image/gif",
            "image/webp",

            "video/mp4",
            "video/webm",
            "video/quicktime",

            "application/pdf",
            "application/msword",

            "application/vnd.openxmlformats-officedocument.wordprocessingml.document",

            "application/vnd.ms-excel",

            "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",

            "application/vnd.ms-powerpoint",

            "application/vnd.openxmlformats-officedocument.presentationml.presentation",

            "text/plain",
            "text/csv",

            "application/zip",
            "application/x-zip-compressed"

        ]);


        for (const file of files) {

            if (!allowedMimeTypes.has(file.mimetype)) {

                return res.status(400).json({

                    success: false,

                    message:
                        `The file type of "${file.originalname}" is not supported.`

                });

            }

        }


        // =========================================
        // CONNECT TO NEON POSTGRESQL
        // =========================================

        const client = await pool.connect();


        try {

            await client.query("BEGIN");

            if (requestId) {
                // Honor retries of reports submitted before references and request keys were stored separately.
                const legacyHash = crypto.createHash("sha256").update(`${req.auth.userId}:${requestId}`)
                    .digest("hex").slice(0, 10).toUpperCase();
                const legacyReference = `CN-${requestId.slice(0, 4)}-${legacyHash}`;
                await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", [legacyReference]);
                const { rows: [previous] } = await client.query(`
                    SELECT id, reference, status, created_at FROM public.reports
                    WHERE resident_id = $1 AND (submission_request_id = $2 OR reference = $3)
                    ORDER BY (submission_request_id IS NOT NULL) DESC LIMIT 1
                `, [req.auth.userId, requestId, legacyReference]);
                if (previous) {
                    const { rows: attachments } = await client.query(`
                        SELECT original_name AS name, mime_type AS type, file_size AS size
                        FROM public.report_attachments WHERE report_id = $1 ORDER BY id
                    `, [previous.id]);
                    await client.query("COMMIT");
                    return res.status(201).json({
                        success: true, message: "Report submitted successfully.",
                        report: { ...previous, attachments }
                    });
                }
            }

            // =========================================
            // GENERATE COMPLAINT REFERENCE
            // =========================================

            const { rows: [resident] } = await client.query(
                `SELECT mobile_number, is_mobile_verified, recovery_email, is_recovery_email_verified,
                        street_number, to_char(transaction_timestamp() AT TIME ZONE 'Asia/Manila', 'YYYY-MM') AS reference_month
                 FROM public.users WHERE id = $1 AND account_status = 'active' FOR SHARE`,
                [req.auth.userId]
            );
            const verifiedContact = followup === "Email"
                ? resident?.is_recovery_email_verified && resident.recovery_email
                : resident?.is_mobile_verified && resident.mobile_number;
            if (!verifiedContact || (followup === "Email" ? contact.toLowerCase() !== verifiedContact.toLowerCase() : contact !== verifiedContact)) {
                await client.query("ROLLBACK");
                return invalidInput(res, !verifiedContact && followup === "Email" ? "UNVERIFIED_EMAIL" : "CONTACT_MISMATCH");
            }

            const registeredHome = validation.parseRegisteredHome(resident.street_number);
            if (!registeredHome) {
                await client.query("ROLLBACK");
                return res.status(400).json({
                    success: false, code: "REGISTERED_ADDRESS_REQUIRED",
                    message: "Your registered home address must include a valid block and lot number. Contact support to update it before submitting a complaint."
                });
            }

            const [, residentBlock, residentLot] = registeredHome;
            const prefix = `${resident.reference_month}-${residentBlock.padStart(2, "0")}-${residentLot.padStart(2, "0")}`;
            let reference;
            // The counter row serializes allocations for this month and address and survives report deletion.
            while (true) {
                const { rows: [{ last_number: number }] } = await client.query(`
                    INSERT INTO public.report_reference_counters (reference_prefix, last_number)
                    VALUES ($1, 1)
                    ON CONFLICT (reference_prefix)
                    DO UPDATE SET last_number = report_reference_counters.last_number + 1
                    RETURNING last_number
                `, [prefix]);
                reference = number === 1 ? prefix : `${prefix}-${String(number).padStart(2, "0")}`;
                const existing = await client.query("SELECT 1 FROM public.reports WHERE reference = $1", [reference]);
                if (!existing.rowCount) break;
            }

            // =========================================
            // SAVE GENERAL COMPLAINT
            // =========================================

            const reportResult = await client.query(

                `INSERT INTO public.reports

                    (
                        reference,
                        resident_id,
                        name,
                        contact,
                        followup,
                        report_type,
                        category,
                        category_other,
                        description,
                        address,
                        barangay,
                        block_number,
                        lot_number,
                        contact_email,
                        status,
                        submission_request_id,
                        incident_location,
                        nearest_landmark
                    )

                 VALUES (

                    $1,
                    $2,
                    $3,
                    $4,
                    $5,
                    'Complaint',
                    $6,
                    $7,
                    $8,
                    $9,
                    $10,
                    $11,
                    $12,
                    $13,
                    'Submitted',
                    $14,
                    $15,
                    $16

                 )

                 RETURNING

                    id,
                    reference,
                    status,
                    created_at`,

                [

                    reference,

                    req.auth.userId,

                    complainantName.trim(),

                    followup === "SMS" ? verifiedContact : null,

                    followup,

                    category.trim(),

                    details?.trim() || null,

                    description.trim(),

                    address,

                    LOCATION_SETTINGS.barangay,

                    usesIncidentLocation ? null : blockNumber,

                    usesIncidentLocation ? null : lotNumber,

                    followup === "Email" ? verifiedContact : null,

                    requestId || null,
                    location,
                    landmark

                ]

            );


            const report = reportResult.rows[0];


            // =========================================
            // SAVE INITIAL REPORT STATUS
            // =========================================

            await client.query(

                `INSERT INTO public.report_status_history

                    (
                        report_id,
                        status,
                        changed_by
                    )

                 VALUES ($1, 'Submitted', $2)`,

                [
                    report.id,
                    req.auth.userId
                ]

            );


            // =========================================
            // SAVE EXISTING ATTACHMENTS IF AVAILABLE
            // =========================================

            for (const file of files) {

                await client.query(

                    `INSERT INTO public.report_attachments

                        (
                            report_id,
                            original_name,
                            mime_type,
                            file_size,
                            file_data
                        )

                     VALUES ($1, $2, $3, $4, $5)`,

                    [

                        report.id,

                        file.originalname,

                        file.mimetype,

                        file.size,

                        file.buffer

                    ]

                );

            }


            // =========================================
            // COMPLETE DATABASE TRANSACTION
            // =========================================

            await client.query("COMMIT");


            // =========================================
            // RETURN SUCCESSFUL SUBMISSION
            // =========================================

            return res.status(201).json({

                success: true,

                message: "Report submitted successfully.",

                report: {

                    ...report,

                    attachments: files.map(file => ({

                        name: file.originalname,

                        type: file.mimetype,

                        size: file.size

                    }))

                }

            });


        } catch (error) {


            // =========================================
            // HANDLE FAILED SUBMISSION
            // =========================================

            await client.query("ROLLBACK");


            console.error(

                "Report submission failed:",

                error.message

            );


            return res.status(500).json({

                success: false,

                message:
                    "The report could not be saved. Please try again."

            });


        } finally {

            client.release();

        }

    }

);

// =========================================
// GET ALL REPORTS
// =========================================

app.get("/api/reports", requireAuth, async (req, res) => {

    try {

        const isResident =
            req.auth.role === "resident";
        const conversation = req.query.view === "conversation";
        const visibility = conversation
            ? "r.resident_conversation_archived_at IS NULL AND r.resident_conversation_removed_at IS NULL"
            : "r.resident_archived_at IS NULL AND r.resident_removed_at IS NULL";

        const scope = isResident

            ? `WHERE r.resident_id = $1
                AND r.barangay = $2
                AND r.deleted_at IS NULL
                AND ${visibility}`

            : `WHERE r.barangay = $1
                AND r.deleted_at IS NULL`;

        const userIdParam = isResident ? 3 : 2;

        const residentParam = isResident ? 4 : 3;

        const values = isResident

            ? [
                req.auth.userId,
                LOCATION_SETTINGS.barangay,
                req.auth.userId,
                true
            ]

            : [
                LOCATION_SETTINGS.barangay,
                req.auth.userId,
                false
            ];

        const dispatcherDirectory = await getDispatcherDirectory();
        const result = await pool.query(`

            SELECT

                r.id,
                r.reference,
                r.name,
                r.contact,
                r.contact_email AS "contactEmail",
                r.followup,
                r.report_type AS "reportType",
                r.category,
                r.category_other AS "categoryOther",
                r.description,
                r.address,
                r.block_number AS "blockNumber",
                r.lot_number AS "lotNumber",
                to_jsonb(r)->>'incident_location' AS "incidentLocation",
                to_jsonb(r)->>'nearest_landmark' AS "nearestLandmark",
                r.barangay,
                r.status,
                r.created_at AS timestamp,
                ${reportDispatcherSql(dispatcherDirectory, isResident)} AS "dispatcherProfile",

                COALESCE(
                    json_agg(
                        json_build_object(
                            'id', a.id,
                            'name', a.original_name,
                            'type', a.mime_type,
                            'size', a.file_size
                        )
                     ORDER BY a.id) FILTER (WHERE a.id IS NOT NULL),
                    '[]'
                ) AS media,

                (
                    SELECT COUNT(*)::int
                    FROM public.report_messages m
                    WHERE m.report_id = r.id
                    ${isResident ? "AND (r.resident_messages_hidden_through IS NULL OR m.created_at > r.resident_messages_hidden_through)" : ""}

                    AND (
                        CASE WHEN $${residentParam}::boolean
                            THEN m.sender_role = 'dispatch'
                            ELSE m.sender_role = 'resident'
                        END
                    )

                    AND NOT EXISTS (
                        SELECT 1
                        FROM public.report_message_reads mr
                        WHERE mr.message_id = m.id
                            AND mr.user_id = $${userIdParam}
                    )

                ) AS "unreadCount",

                lm.message AS "lastMessage",
                lm."attachmentType" AS "lastAttachmentType",
                lm."attachmentName" AS "lastAttachmentName",

                lm."senderRole" AS "lastMessageSenderRole",

                lm.timestamp AS "lastMessageAt",

                CASE

                    WHEN lm.id IS NULL
                        THEN 'no_messages'

                    WHEN (
                        (lm."senderRole" = 'resident')
                        = $${residentParam}::boolean
                    ) THEN 'my_reply'

                    WHEN EXISTS (
                        SELECT 1
                        FROM public.report_message_reads mr
                        WHERE mr.message_id = lm.id
                            AND mr.user_id = $${userIdParam}
                    ) THEN 'seen'

                    ELSE 'unread'

                END AS "lastMessageStatus",

                CASE

                    WHEN lm.id IS NULL THEN FALSE

                    WHEN (
                        (lm."senderRole" = 'resident')
                        = $${residentParam}::boolean
                    )

                    THEN ${messageSeen("lm.id", 'lm."senderRole"')}

                    ELSE FALSE

                END AS "lastMessageSeen"

            FROM public.reports r

            LEFT JOIN public.report_attachments a
                ON a.report_id = r.id

            LEFT JOIN LATERAL (${latestReportMessage(isResident)}) lm ON TRUE

            ${scope}

            GROUP BY
                r.id,
                lm.id,
                lm.message,
                lm."senderRole",
                lm.timestamp,
                lm."attachmentType",
                lm."attachmentName"

            ORDER BY ${conversation ? "COALESCE(lm.timestamp, r.created_at)" : "r.created_at"} DESC, r.id DESC

        `, values);

        res.set("Cache-Control", "no-store");

        return res.json({
            success: true,
            reports: result.rows.map(includeDispatcher)
        });

    } catch (error) {

        console.error(
            "Get reports error:",
            error.code || "database error"
        );

        return res.status(500).json({
            success: false,
            message: "Unable to retrieve reports."
        });

    }

});


// =========================================
// GET REPORT DETAILS
// =========================================

app.get("/api/reports/:id", requireAuth, async (req, res) => {

    const reportId = Number(req.params.id);

    if (
        !Number.isInteger(reportId) ||
        reportId <= 0
    ) {

        return res.status(400).json({
            success: false,
            message: "Invalid report ID."
        });

    }

    try {

        const isResident =
            req.auth.role === "resident";
        const conversation = req.query.view === "conversation";
        const visibility = conversation
            ? "r.resident_conversation_archived_at IS NULL AND r.resident_conversation_removed_at IS NULL"
            : "r.resident_archived_at IS NULL AND r.resident_removed_at IS NULL";

        const ownerScope = isResident

            ? `AND r.resident_id = $3
            AND ${visibility}`

            : "";

        const values = isResident

            ? [
                reportId,
                LOCATION_SETTINGS.barangay,
                req.auth.userId
            ]

            : [
                reportId,
                LOCATION_SETTINGS.barangay
            ];

        const dispatcherDirectory = await getDispatcherDirectory();
        const result = await pool.query(`

            SELECT

                r.id,
                r.reference,
                r.name,
                r.contact,
                r.contact_email AS "contactEmail",
                r.followup,
                r.report_type AS "reportType",
                r.category,
                r.category_other AS "categoryOther",
                r.description,
                r.address,
                r.block_number AS "blockNumber",
                r.lot_number AS "lotNumber",
                to_jsonb(r)->>'incident_location' AS "incidentLocation",
                to_jsonb(r)->>'nearest_landmark' AS "nearestLandmark",
                r.barangay,
                r.status,
                r.created_at AS timestamp,
                ${reportDispatcherSql(dispatcherDirectory, isResident)} AS "dispatcherProfile",

                COALESCE(
                    json_agg(
                        json_build_object(
                            'id', a.id,
                            'name', a.original_name,
                            'type', a.mime_type,
                            'size', a.file_size,
                            'submittedEvidence', NOT EXISTS (
                                SELECT 1 FROM public.report_messages attachment_message
                                WHERE attachment_message.attachment_id = a.id
                            )
                        )
                     ORDER BY a.id) FILTER (WHERE a.id IS NOT NULL),
                    '[]'
                ) AS media

            FROM public.reports r

            LEFT JOIN public.report_attachments a
                ON a.report_id = r.id
                ${isResident && conversation ? "AND (r.resident_messages_hidden_through IS NULL OR a.created_at > r.resident_messages_hidden_through)" : ""}
                ${isResident && !conversation ? "AND NOT EXISTS (SELECT 1 FROM public.report_messages m WHERE m.attachment_id = a.id)" : ""}

            WHERE r.id = $1
                AND r.barangay = $2
                AND r.deleted_at IS NULL

            ${ownerScope}

            GROUP BY r.id

            LIMIT 1

        `, values);

        if (result.rows.length === 0) {

            return res.status(404).json({
                success: false,
                message: "Report not found."
            });

        }

        const history = await pool.query(

            `SELECT
                status,
                notes,
                created_at AS timestamp

             FROM public.report_status_history

             WHERE report_id = $1

             ORDER BY created_at ASC`,

            [reportId]

        );

        const referrals = isResident

            ? []

            : (
                await pool.query(

                    `SELECT

                        organization_name AS "organizationName",

                        referral_reference AS "referralReference",

                        notes,

                        referred_at AS "referredAt"

                     FROM public.external_referrals

                     WHERE report_id = $1

                     ORDER BY referred_at DESC`,

                    [reportId]

                )
            ).rows;

        return res.json({

            success: true,

            report: {
                ...includeDispatcher(result.rows[0]),
                history: history.rows,
                referrals
            }

        });

    } catch (error) {

        console.error(
            "Get report details error:",
            error.code || "database error"
        );

        return res.status(500).json({
            success: false,
            message: "Unable to retrieve report."
        });

    }

});


// =========================================
// GET REPORT MESSAGES
// =========================================

app.get(

    "/api/reports/:id/messages",

    requireAuth,

    async (req, res) => {

        const reportId = Number(req.params.id);

        if (
            !Number.isInteger(reportId) ||
            reportId <= 0
        ) {

            return res.status(400).json({
                success: false,
                message: "Invalid report ID."
            });

        }

        const allowedRoles = new Set([
            "dispatch",
            "system_admin",
            "admin"
        ]);

        const isResident =
            req.auth.role === "resident";

        if (
            !isResident &&
            !allowedRoles.has(req.auth.role)
        ) {

            return res.status(403).json({
                success: false,

                message:
                    "You cannot view this conversation."
            });

        }

        const values = isResident

            ? [
                reportId,
                LOCATION_SETTINGS.barangay,
                req.auth.userId
            ]

            : [
                reportId,
                LOCATION_SETTINGS.barangay
            ];

        let client;
        let transactionOpen = false;
        try {
            const { directory, photos: hasPhotos } = await getDispatcherDirectory();
            client = await pool.connect();
            await client.query("BEGIN");
            transactionOpen = true;

            const residentOnly = isResident

                ? `AND r.resident_id = $3
                AND r.resident_conversation_archived_at IS NULL
                AND r.resident_conversation_removed_at IS NULL`

                : "";

            const exists = await client.query(`

                SELECT r.id

                FROM public.reports r

                WHERE r.id = $1
                    AND r.barangay = $2
                    AND r.deleted_at IS NULL

                ${residentOnly}

                LIMIT 1

            `, values);

            if (!exists.rowCount) {

                await client.query("ROLLBACK");
                transactionOpen = false;

                return res.status(404).json({
                    success: false,
                    message: "Report not found."
                });

            }

            if (!isResident) await client.query(`

                INSERT INTO public.report_message_reads
                    (
                        message_id,
                        user_id
                    )

                SELECT m.id, $2

                FROM public.report_messages m

                WHERE m.report_id = $1

                AND (
                    CASE WHEN $3::boolean
                        THEN m.sender_role = 'dispatch'
                        ELSE m.sender_role = 'resident'
                    END
                )

                ON CONFLICT (message_id, user_id)
                DO NOTHING

            `, [
                reportId,
                req.auth.userId,
                isResident
            ]);

            const result = await client.query(`

                SELECT

                    m.id,

                    m.sender_role AS "senderRole",

                    CASE WHEN m.sender_role = 'dispatch' THEN ${messageDispatcherSql(directory, hasPhotos)} END AS "dispatcherProfile",

                    m.message,

                    m.attachment_id AS "attachmentId",

                    a.original_name AS "attachmentName",

                    a.mime_type AS "attachmentType",

                    m.created_at AS timestamp,

                    ${messageSeen("m.id", "m.sender_role")} AS "isRead",
                    EXISTS (SELECT 1 FROM public.report_message_deliveries d WHERE d.message_id = m.id) AS "isDelivered"

                FROM public.report_messages m

                JOIN public.reports r
                    ON r.id = m.report_id

                LEFT JOIN public.users sender
                    ON sender.id = m.sender_id AND sender.role = 'dispatch'

                LEFT JOIN public.report_attachments a
                    ON a.id = m.attachment_id
                    AND a.report_id = m.report_id

                WHERE r.id = $1
                    AND r.barangay = $2
                    AND r.deleted_at IS NULL

                ${residentOnly}
                ${isResident ? `AND m.sender_role IN ('resident', 'dispatch')
                    AND (r.resident_messages_hidden_through IS NULL OR m.created_at > r.resident_messages_hidden_through)` : ""}

                ORDER BY m.created_at ASC, m.id ASC

            `, values);

            await client.query("COMMIT");

            return res.json({
                success: true,
                messages: result.rows.map(includeDispatcher)
            });

        } catch (error) {

            if (transactionOpen) await client.query("ROLLBACK").catch(() => {});

            console.error(
                "Get report messages error:",
                error.code || "database error"
            );

            return res.status(500).json({
                success: false,

                message:
                    "Unable to load this conversation."
            });

        } finally {

            client?.release();

        }

    }

);

app.post("/api/reports/:id/messages/:receipt", requireAuth, requireResident, async (req, res) => {
    const { id, receipt } = req.params;
    const ids = req.body?.ids;
    if (!["delivered", "seen"].includes(receipt) ||
        !/^\d{1,18}$/.test(id) || !Array.isArray(ids) || ids.length > 100 ||
        ids.some(value => typeof value !== "string" || !/^\d{1,18}$/.test(value))) {
        return res.status(400).json({ success: false, message: "Invalid message selection." });
    }

    try {
        const insert = receipt === "seen"
            ? "INSERT INTO public.report_message_reads (message_id, user_id) SELECT m.id, r.resident_id"
            : "INSERT INTO public.report_message_deliveries (message_id) SELECT m.id";
        await pool.query(`
            ${insert}
            FROM public.report_messages m JOIN public.reports r ON r.id = m.report_id
            WHERE r.id = $1 AND r.resident_id = $2 AND r.barangay = $3 AND r.deleted_at IS NULL
                AND r.resident_conversation_archived_at IS NULL AND r.resident_conversation_removed_at IS NULL
                AND (r.resident_messages_hidden_through IS NULL OR m.created_at > r.resident_messages_hidden_through)
                AND m.sender_role = 'dispatch' AND m.id = ANY($4::bigint[])
            ON CONFLICT DO NOTHING
        `, [id, req.auth.userId, LOCATION_SETTINGS.barangay, ids]);
        return res.status(204).end();
    } catch (error) {
        console.error("Acknowledge messages:", error.code || "database error");
        return res.status(503).json({ success: false, message: "Unable to update message acknowledgments." });
    }
});


// =========================================
// SEND REPORT MESSAGE
// =========================================

app.post(

    "/api/reports/:id/messages",

    requireAuth,
    requireResident,

    reportMessageRateLimit,

    upload.array("attachments", 5),

    async (req, res) => {

        const reportId = Number(req.params.id);
        const body = req.body || {};
        const senderFields = ["sender_role", "sender_name", "sender_id", "senderRole", "senderName", "senderId"];
        if (senderFields.some(field => Object.hasOwn(body, field))) {
            return res.status(400).json({
                success: false,
                message: "Sender identity is set by your session."
            });
        }

        const message = typeof body.message === "string" ? body.message.trim() : "";
        const requestId = body.requestId;

        const files = req.files || [];

        if (
            !Number.isInteger(reportId) ||
            reportId <= 0 ||
            (requestId !== undefined && (typeof requestId !== "string" ||
                !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(requestId))) ||
            (!message && files.length === 0) ||
            message.length > 2000
        ) {

            return res.status(400).json({
                success: false,

                message:
                    "Enter a message or attach a file. Messages must be 2,000 characters or fewer."
            });

        }

        const allowedMimeTypes = new Set([
            "image/jpeg",
            "image/png",
            "image/gif",
            "image/webp",
            "video/mp4",
            "video/webm",
            "video/quicktime",
            "application/pdf",
            "application/msword",
            "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
            "application/vnd.ms-excel",
            "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
            "application/vnd.ms-powerpoint",
            "application/vnd.openxmlformats-officedocument.presentationml.presentation",
            "text/plain",
            "text/csv",
            "application/zip",
            "application/x-zip-compressed"
        ]);

        for (const file of files) {

            if (
                !allowedMimeTypes.has(file.mimetype) ||
                file.size > 10 * 1024 * 1024
            ) {

                return res.status(400).json({
                    success: false,

                    message:
                        "One or more attachments have an unsupported file type or exceed the 10 MB limit."
                });

            }

        }

        const client = await pool.connect();

        let transactionOpen = false;

        try {

            await client.query("BEGIN");

            transactionOpen = true;

            const report = await client.query(`

                SELECT id

                FROM public.reports

                WHERE id = $1
                    AND barangay = $2
                    AND deleted_at IS NULL

                    AND resident_id = $3
                    AND resident_conversation_archived_at IS NULL
                    AND resident_conversation_removed_at IS NULL

                FOR UPDATE

            `, [reportId, LOCATION_SETTINGS.barangay, req.auth.userId]);

            if (!report.rowCount) {

                await client.query("ROLLBACK");

                transactionOpen = false;

                return res.status(404).json({
                    success: false,
                    message: "Report not found."
                });

            }

            if (requestId) {
                const { rows: [prior] } = await client.query(
                    "SELECT messages FROM public.resident_message_submissions WHERE report_id = $1 AND request_id = $2",
                    [reportId, requestId]
                );
                if (prior) {
                    await client.query("COMMIT");
                    transactionOpen = false;
                    return res.status(201).json({ success: true, messages: prior.messages });
                }
            }

            const savedMessages = [];

            if (files.length === 0) {

                const result = await client.query(`

                    INSERT INTO public.report_messages
                        (
                            report_id,
                            sender_id,
                            sender_role,
                            message
                        )

                    VALUES ($1, $2, $3, $4)

                    RETURNING

                        id,

                        sender_role AS "senderRole",

                        message,

                        NULL::bigint AS "attachmentId",

                        NULL::text AS "attachmentName",

                        NULL::text AS "attachmentType",

                        created_at AS timestamp

                `, [
                    reportId,
                    req.auth.userId,
                    req.auth.role,
                    message
                ]);

                savedMessages.push(result.rows[0]);

            } else {

                for (
                    let index = 0;
                    index < files.length;
                    index += 1
                ) {

                    const file = files[index];

                    const filename =
                        path.basename(
                            file.originalname || "attachment"
                        )
                        .replace(/[\0\r\n"\\/]/g, "_")
                        .slice(0, 255) || "attachment";

                    const attachment = await client.query(`

                        INSERT INTO public.report_attachments
                            (
                                report_id,
                                original_name,
                                mime_type,
                                file_size,
                                file_data
                            )

                        VALUES ($1, $2, $3, $4, $5)

                        RETURNING

                            id,

                            original_name AS "attachmentName",

                            mime_type AS "attachmentType"

                    `, [
                        reportId,
                        filename,
                        file.mimetype,
                        file.size,
                        file.buffer
                    ]);

                    const savedFile =
                        attachment.rows[0];

                    const caption =
                        index === 0 && message

                            ? message

                            : `Attachment: ${filename}`;

                    const result = await client.query(`

                        INSERT INTO public.report_messages
                            (
                                report_id,
                                sender_id,
                                sender_role,
                                message,
                                attachment_id
                            )

                        VALUES ($1, $2, $3, $4, $5)

                        RETURNING

                            id,

                            sender_role AS "senderRole",

                            message,

                            attachment_id AS "attachmentId",

                            created_at AS timestamp

                    `, [
                        reportId,
                        req.auth.userId,
                        req.auth.role,
                        caption,
                        savedFile.id
                    ]);

                    savedMessages.push({

                        ...result.rows[0],

                        attachmentName: savedFile.attachmentName,
                        attachmentType: savedFile.attachmentType

                    });

                }

            }

            if (requestId) {
                await client.query(
                    "INSERT INTO public.resident_message_submissions (report_id, request_id, messages) VALUES ($1, $2, $3)",
                    [reportId, requestId, JSON.stringify(savedMessages)]
                );
            }
            await client.query("COMMIT");

            transactionOpen = false;

            return res.status(201).json({
                success: true,
                messages: savedMessages
            });

        } catch (error) {

            if (transactionOpen) {
                await client.query("ROLLBACK");
            }

            console.error(
                "Send report message error:",
                error.code || "database error"
            );

            return res.status(500).json({
                success: false,

                message:
                    "Unable to send your message."
            });

        } finally {

            client.release();

        }

    }

);


// =========================================
// SETTINGS AND RESIDENT NOTIFICATIONS
// =========================================

const registerSettingsRoutes = require("./settings-routes");

registerSettingsRoutes({

    app,
    pool,
    requireAuth,
    requireResident,
    rateLimit,
    hashPasscode,
    verifyPasscode,
    smsDelivery,
    LOCATION_SETTINGS,
    latestReportMessage
});


// =========================================
// GET REPORT ATTACHMENT
// =========================================

app.get(

    "/api/reports/:id/attachments/:attachmentId",

    requireAuth,

    async (req, res) => {

        const reportId = Number(req.params.id);

        const attachmentId =
            Number(req.params.attachmentId);

        if (
            !Number.isInteger(reportId) ||
            reportId <= 0 ||

            !Number.isInteger(attachmentId) ||
            attachmentId <= 0
        ) {

            return res.status(400).json({
                success: false,

                message:
                    "Invalid attachment request."
            });

        }

        try {

            const ownerScope =
                req.auth.role === "resident"

                    ? `AND r.resident_id = $4
                    AND (
                        ($5::boolean AND r.resident_conversation_archived_at IS NULL
                            AND r.resident_conversation_removed_at IS NULL
                            AND (r.resident_messages_hidden_through IS NULL OR a.created_at > r.resident_messages_hidden_through))
                        OR (NOT $5::boolean AND r.resident_archived_at IS NULL AND r.resident_removed_at IS NULL
                            AND NOT EXISTS (SELECT 1 FROM public.report_messages m WHERE m.attachment_id = a.id))
                    )`

                    : "";

            const values =
                req.auth.role === "resident"

                    ? [
                        attachmentId,
                        reportId,
                        LOCATION_SETTINGS.barangay,
                        req.auth.userId,
                        req.query.view === "conversation"
                    ]

                    : [
                        attachmentId,
                        reportId,
                        LOCATION_SETTINGS.barangay
                    ];

            const result = await pool.query(`

                SELECT

                    a.original_name,

                    a.mime_type,

                    a.file_data

                FROM public.report_attachments a

                JOIN public.reports r
                    ON r.id = a.report_id

                WHERE a.id = $1
                    AND r.id = $2
                    AND r.barangay = $3
                    AND r.deleted_at IS NULL

                ${ownerScope}

                LIMIT 1

            `, values);

            if (result.rows.length === 0) {

                return res.status(404).json({
                    success: false,
                    message: "Attachment not found."
                });

            }

            const file = result.rows[0];

            const safeFilename =
                path.basename(file.original_name)
                    .replace(/[\r\n"\\]/g, "_");

            res.set(
                "Content-Type",
                file.mime_type
            );

            res.set(
                "Content-Disposition",
                `inline; filename="${safeFilename}"`
            );

            res.set(
                "X-Content-Type-Options",
                "nosniff"
            );

            return res.send(file.file_data);

        } catch (error) {

            console.error(
                "Get report attachment error:",
                error.code || "database error"
            );

            return res.status(500).json({
                success: false,

                message:
                    "Unable to retrieve attachment."
            });

        }

    }

);


// =========================================
// CHECK REPORT STATUS (dispatcher actions own status changes)
// =========================================

app.patch(
    "/api/reports/:id/status",
    requireAuth,
    requireDispatchOrAdministrator,
    async (req, res) => {
        const reportId = Number(req.params.id);
        const { status, notes } = req.body || {};

        if (!Number.isInteger(reportId) || reportId <= 0 || !REPORT_STATUSES.has(status)) {
            return res.status(400).json({
                success: false,
                message: "Invalid report ID or status."
            });
        }

        if (notes !== undefined && (typeof notes !== "string" || notes.length > 2000)) {
            return res.status(400).json({
                success: false,
                message: "Status notes are invalid or too long."
            });
        }

        try {
            const { rows } = await pool.query(
                `SELECT status FROM public.reports
                 WHERE id = $1 AND barangay = $2 AND deleted_at IS NULL`,
                [reportId, LOCATION_SETTINGS.barangay]
            );

            if (!rows.length) {
                return res.status(404).json({ success: false, message: "Report not found." });
            }

            if (status === rows[0].status) return res.json({ success: true, status });

            return res.status(409).json({
                success: false,
                message: "Use the dispatcher dashboard to change this report status."
            });
        } catch (error) {
            console.error("Check report status error:", error.code || "database error");
            return res.status(500).json({ success: false, message: "Unable to check report status." });
        }
    }
);


// =========================================
// CREATE EXTERNAL REFERRAL
// =========================================

app.post(

    "/api/reports/:id/referrals",

    requireAuth,

    requireDispatchOrAdministrator,

    async (req, res) => {

        const reportId = Number(req.params.id);

        const {
            organizationName,
            referralReference,
            notes
        } = req.body;

        if (
            !Number.isInteger(reportId) ||
            reportId <= 0 ||

            typeof organizationName !== "string" ||
            !organizationName.trim() ||
            organizationName.trim().length > 200 ||

            (
                referralReference !== undefined &&
                (
                    typeof referralReference !== "string" ||
                    referralReference.length > 100
                )
            ) ||

            (
                notes !== undefined &&
                (
                    typeof notes !== "string" ||
                    notes.length > 2000
                )
            )
        ) {

            return res.status(400).json({
                success: false,

                message:
                    "Provide a valid external referral."
            });

        }

        try {

            const result = await pool.query(

                `INSERT INTO public.external_referrals
                    (
                        report_id,
                        organization_name,
                        referral_reference,
                        notes,
                        referred_by
                    )

                 SELECT
                    id,
                    $3,
                    $4,
                    $5,
                    $6

                 FROM public.reports

                 WHERE id = $1
                    AND barangay = $2
                    AND deleted_at IS NULL

                 RETURNING

                    id,

                    organization_name AS "organizationName",

                    referral_reference AS "referralReference",

                    notes,

                    referred_at AS "referredAt"`,

                [
                    reportId,
                    LOCATION_SETTINGS.barangay,
                    organizationName.trim(),
                    referralReference?.trim() || null,
                    notes?.trim() || null,
                    req.auth.userId
                ]

            );

            if (result.rows.length === 0) {

                return res.status(404).json({
                    success: false,
                    message: "Report not found."
                });

            }

            return res.status(201).json({
                success: true,
                referral: result.rows[0]
            });

        } catch (error) {

            console.error(
                "Create external referral error:",
                error.code || "database error"
            );

            return res.status(500).json({
                success: false,

                message:
                    "Unable to record referral."
            });

        }

    }

);


// =========================================
// DISPATCH ANALYTICS
// =========================================

app.get(

    "/api/dispatch/analytics",

    requireAuth,

    requireDispatchOrAdministrator,

    async (req, res) => {

        try {

            const [
                totals,
                recent,
                referrals
            ] = await Promise.all([

                pool.query(

                    `SELECT

                        COUNT(*)::int AS total,

                        COUNT(*) FILTER (
                            WHERE status = 'Received'
                        )::int AS received,

                        COUNT(*) FILTER (
                            WHERE status = 'Under Review'
                        )::int AS under_review,

                        COUNT(*) FILTER (
                            WHERE status = 'Pending'
                        )::int AS pending

                     FROM public.reports

                     WHERE barangay = $1
                        AND deleted_at IS NULL`,

                    [LOCATION_SETTINGS.barangay]

                ),

                pool.query(

                    `SELECT

                        DATE(created_at) AS date,

                        COUNT(*)::int AS reports

                     FROM public.reports

                     WHERE barangay = $1
                        AND deleted_at IS NULL
                        AND created_at >= NOW() - INTERVAL '30 days'

                     GROUP BY DATE(created_at)

                     ORDER BY date ASC`,

                    [LOCATION_SETTINGS.barangay]

                ),

                pool.query(

                    `SELECT COUNT(*)::int AS total

                     FROM public.external_referrals x

                     JOIN public.reports r
                        ON r.id = x.report_id

                     WHERE r.barangay = $1
                        AND r.deleted_at IS NULL`,

                    [LOCATION_SETTINGS.barangay]

                )

            ]);

            return res.json({

                success: true,

                barangay: LOCATION_SETTINGS.barangay,

                reports: totals.rows[0],

                recentReports: recent.rows,

                externalReferrals:
                    referrals.rows[0].total

            });

        } catch (error) {

            console.error(
                "Dispatch analytics error:",
                error.code || "database error"
            );

            return res.status(500).json({
                success: false,

                message:
                    "Unable to load dispatch analytics."
            });

        }

    }

);

// =========================================
// RESIDENT ARCHIVE ROUTES
// =========================================

require("./archive-routes")({

    app,
    pool,
    requireAuth,
    requireResident,
    LOCATION_SETTINGS

});


// =========================================
// ACCOUNT RECOVERY ROUTES
// SMS AND EMAIL OTP
// =========================================

registerRecoveryRoutes({

    app,

    pool,

    hashPasscode,

    smsDelivery,

    rateLimit

});


// =========================================
// EMAIL ENROLLMENT ROUTES
// REGISTRATION AND EXISTING RESIDENTS
// =========================================

const {

    issueEmailEnrollmentToken,

    getVerifiedRegistrationEmail,

    consumeRegistrationEmail

} = registerEmailEnrollment({

    app,

    pool,

    rateLimit

});


// =========================================
// HANDLE INVALID JSON REQUESTS
// =========================================

app.use((err, req, res, next) => {

    if (
        err instanceof SyntaxError &&
        err.status === 400 &&
        "body" in err
    ) {

        return res.status(400).json({

            success: false,

            message:
                "Invalid JSON format. Please check your request body."

        });

    }

    next(err);

});


// =========================================
// START BACKEND SERVER
// =========================================

if (require.main === module) {
    if (process.env.NODE_ENV === "production" && process.env.RESIDENT_PUSH_ENABLED === "1") {
        try {
            const { initializeApp, applicationDefault } = require("firebase-admin/app");
            const { getMessaging } = require("firebase-admin/messaging");
            const firebase = initializeApp({ credential: applicationDefault(), projectId: process.env.FIREBASE_PROJECT_ID });
            startResidentPush(pool, message => getMessaging(firebase).send(message));
        } catch {
            console.error("Resident push could not start. Check Firebase credentials and project configuration.");
        }
    }

    if (process.env.NODE_ENV === "production" && smsMode === "live" && process.env.REPORT_FOLLOWUP_ENABLED === "1") {
        startReportFollowupWorker(pool, {
            sendSms: (mobile, text) => sendUniSms(mobile, text, process.env.UNISMS_REPORT_SENDER_ID || undefined),
            sendEmail
        });
    }

    app.listen(PORT, "0.0.0.0", () => {

        console.log(
            `Sagip Lokal backend running at http://localhost:${PORT}`
        );

    });

    process.on("SIGINT", async () => {

        await pool.end();

        process.exit(0);

    });

}


// =========================================
// EXPORT SERVER FOR INTEGRATION TESTS
// =========================================

module.exports = smsDelivery.captureEnabled

    ? {
        app,
        pool,
        consumeMockOtp: smsDelivery.consumeMockOtp
    }

    : {
        app,
        pool
    };
