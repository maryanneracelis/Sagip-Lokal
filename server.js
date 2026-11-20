
require("dotenv").config();

const express = require("express");
const cors = require("cors");
const { Pool } = require("pg");
const axios = require("axios");
const crypto = require("crypto");
const multer = require("multer");

const app = express();
const PORT = 4000;

// Configure CORS once, before all API routes.
app.use(cors({
    origin: [
        "http://localhost:5500",
        "http://localhost:5501",
        "http://127.0.0.1:5500",
        "http://127.0.0.1:5501"
    ],
    methods: ["GET", "POST", "DELETE", "OPTIONS"],
    allowedHeaders: ["Content-Type", "Authorization"]
}));

// Read JSON request bodies.
app.use(express.json({ strict: false, limit: "64kb" }));

if (!process.env.UNISMS_API_KEY) {
    throw new Error("UNISMS_API_KEY is missing. Check your .env file.");
}

if (!process.env.OTP_SECRET || process.env.OTP_SECRET.length < 32) {
    throw new Error("OTP_SECRET is missing or too short. Check your .env file.");
}

// Generate a cryptographically secure five-digit OTP.
function generateOtp() {
    return crypto.randomInt(10000, 100000).toString();
}

// Hash an OTP before storing it in PostgreSQL.
function hashOtp(mobileNumber, otp) {
    return crypto
        .createHmac("sha256", process.env.OTP_SECRET)
        .update(`${mobileNumber}:${otp}`)
        .digest("hex");
}

function hashPasscode(passcode) {
    return new Promise((resolve, reject) => {
        const salt = crypto.randomBytes(16);

        crypto.scrypt(passcode, salt, 64, (error, derivedKey) => {
            if (error) {
                return reject(error);
            }

            resolve(
                `${salt.toString("hex")}:${derivedKey.toString("hex")}`
            );
        });
    });
}

function verifyPasscode(passcode, encodedHash) {
    return new Promise((resolve, reject) => {
        const [saltHex, hashHex] = String(encodedHash || "").split(":");

        if (
            !saltHex ||
            !hashHex ||
            !/^[a-f0-9]{32}$/i.test(saltHex) ||
            !/^[a-f0-9]{128}$/i.test(hashHex)
        ) {
            return reject(new Error("Stored passcode hash has an invalid format."));
        }

        const expectedHash = Buffer.from(hashHex, "hex");
        crypto.scrypt(passcode, Buffer.from(saltHex, "hex"), 64, (error, derivedKey) => {
            if (error) return reject(error);

            resolve(
                expectedHash.length === derivedKey.length &&
                crypto.timingSafeEqual(expectedHash, derivedKey)
            );
        });
    });
}

const rateLimitBuckets = new Map();

function rateLimit({ windowMs, max, keyForRequest, message }) {
    return (req, res, next) => {
        const now = Date.now();
        const key = keyForRequest(req);
        let bucket = rateLimitBuckets.get(key);

        if (!bucket || bucket.resetAt <= now) {
            bucket = { count: 0, resetAt: now + windowMs };
            rateLimitBuckets.set(key, bucket);
        }

        bucket.count += 1;

        if (rateLimitBuckets.size > 5000) {
            for (const [bucketKey, value] of rateLimitBuckets) {
                if (value.resetAt <= now) rateLimitBuckets.delete(bucketKey);
            }
            while (rateLimitBuckets.size > 4000) {
                rateLimitBuckets.delete(rateLimitBuckets.keys().next().value);
            }
        }

        if (bucket.count > max) {
            res.set("Retry-After", String(Math.max(1, Math.ceil((bucket.resetAt - now) / 1000))));
            return res.status(429).json({ success: false, message });
        }

        return next();
    };
}

const otpRequestIpRateLimit = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 10,
    keyForRequest: req => `otp:ip:${req.ip}`,
    message: "Too many verification requests. Please try again later."
});

const otpRequestMobileRateLimit = rateLimit({
    windowMs: 60 * 60 * 1000,
    max: 3,
    keyForRequest: req => `otp:mobile:${/^09\d{9}$/.test(req.body?.mobileNumber || "") ? req.body.mobileNumber : "invalid"}`,
    message: "Too many verification requests for this number. Please try again later."
});

const otpVerifyIpRateLimit = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 30,
    keyForRequest: req => `otp-verify:ip:${req.ip}`,
    message: "Too many code verification attempts. Please try again later."
});

const otpVerifyMobileRateLimit = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 10,
    keyForRequest: req => `otp-verify:mobile:${/^09\d{9}$/.test(req.body?.mobileNumber || "") ? req.body.mobileNumber : "invalid"}`,
    message: "Too many code verification attempts for this number. Please try again later."
});

const loginIpRateLimit = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 30,
    keyForRequest: req => `login:ip:${req.ip}`,
    message: "Too many sign-in attempts. Please try again later."
});

const loginMobileRateLimit = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 8,
    keyForRequest: req => `login:mobile:${/^09\d{9}$/.test(req.body?.mobileNumber || "") ? req.body.mobileNumber : "invalid"}`,
    message: "Too many sign-in attempts for this number. Please try again later."
});

const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;

function createSessionToken() {
    return crypto.randomBytes(32).toString("base64url");
}

function hashSessionToken(token) {
    return crypto.createHash("sha256").update(token).digest("hex");
}

async function requireAuth(req, res, next) {
    const authorization = req.get("authorization") || "";
    const match = authorization.match(/^Bearer ([A-Za-z0-9_-]{43})$/);

    if (!match) {
        return res.status(401).json({ success: false, message: "Authentication required." });
    }

    try {
        const result = await pool.query(
            `SELECT u.id, u.role
             FROM public.account_sessions s
             JOIN public.users u ON u.id = s.user_id
             WHERE s.token_hash = $1
               AND s.expires_at > NOW()
               AND u.is_mobile_verified = TRUE
               AND u.account_status = 'active'
             LIMIT 1`,
            [hashSessionToken(match[1])]
        );

        if (result.rows.length === 0) {
            return res.status(401).json({ success: false, message: "Authentication required." });
        }

        req.auth = { userId: result.rows[0].id, role: result.rows[0].role };
        return next();
    } catch (error) {
        console.error("Session verification failed:", error.code || "database error");
        return res.status(503).json({ success: false, message: "Authentication is temporarily unavailable." });
    }
}

function requireAdministrator(req, res, next) {
    if (req.auth?.role !== "admin") {
        return res.status(403).json({ success: false, message: "Administrator access required." });
    }

    return next();
}

function validateReportId(req, res, next) {
    const reportId = Number(req.params.id);

    if (!Number.isInteger(reportId) || reportId <= 0) {
        return res.status(400).json({ success: false, message: "Invalid report ID." });
    }

    req.reportId = reportId;
    return next();
}

async function sendOtpSms(mobileNumber, otp) {
    const response = await axios.post(
        "https://unismsapi.com/api/sms",
        {
            recipient: `+63${mobileNumber.slice(1)}`,
            content: `Your Sagip Lokal verification code is ${otp}. It expires in 60 seconds. Do not share this code.`,
            sender_id: process.env.UNISMS_SENDER_ID
        },
        {
            auth: {
                username: process.env.UNISMS_API_KEY,
                password: ""
            },
            timeout: 10000
        }
    );

    return response.data;
}

// Connect to PostgreSQL. Neon supplies a connection URL and requires TLS;
// retain the individual DB_* settings for existing deployments.
const databaseUrl = process.env.DATABASE_URL;
const databaseHost = databaseUrl
    ? new URL(databaseUrl).hostname
    : (process.env.DB_HOST || "");
const isNeon = databaseHost.endsWith(".neon.tech");
let verifiedNeonUrl = databaseUrl;

if (databaseUrl && isNeon) {
    const parsedNeonUrl = new URL(databaseUrl);
    parsedNeonUrl.searchParams.set("sslmode", "verify-full");
    verifiedNeonUrl = parsedNeonUrl.toString();
}

const pool = new Pool(databaseUrl
    ? {
        connectionString: verifiedNeonUrl,
        ...(isNeon ? { ssl: { rejectUnauthorized: true } } : {})
    }
    : {
        host: process.env.DB_HOST,
        port: Number(process.env.DB_PORT || 5432),
        database: process.env.DB_NAME,
        user: process.env.DB_USER,
        password: process.env.DB_PASSWORD,
        ...(isNeon ? { ssl: { rejectUnauthorized: true } } : {})
    });

// Configure report attachment uploads.
const upload = multer({
    storage: multer.memoryStorage(),
    limits: {
        fileSize: 10 * 1024 * 1024,
        files: 5
    }
});

// Check that the backend is running.
app.get("/api/health", (req, res) => {
    res.json({
        success: true,
        message: "Sagip Lokal backend is running!"
    });
});

// Check that PostgreSQL is reachable.
app.get("/api/db-health", async (req, res) => {
    try {
        const result = await pool.query("SELECT NOW() AS current_time");

        res.json({
            success: true,
            message: "PostgreSQL connection successful!",
            databaseTime: result.rows[0].current_time
        });
    } catch (error) {
        console.error("Database connection failed:", error.message);

        res.status(500).json({
            success: false,
            message: "Could not connect to the database. Check the server configuration."
        });
    }
});

// Check whether a mobile number belongs to an active, verified account.
app.post("/api/auth/check-account", async (req, res) => {
    const { mobileNumber } = req.body;

    if (!mobileNumber || !/^09\d{9}$/.test(mobileNumber)) {
        return res.status(400).json({
            success: false,
            message: "Please enter a valid 11-digit mobile number."
        });
    }

    try {
        const result = await pool.query(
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
            message: "If an eligible account exists, you can continue with verification."
        });
    } catch (error) {
        console.error("Account check failed:", error.message);

        return res.status(500).json({
            success: false,
            message: "Unable to check the account right now."
        });
    }
});

/*
  Request a registration OTP.
  Note: SMS delivery uses real provider credits, so don't test with
  a real phone number until the route's safeguards have been reviewed.
*/
app.post("/api/auth/send-otp", otpRequestIpRateLimit, otpRequestMobileRateLimit, async (req, res) => {
    const { firstName, lastName, birthday, mobileNumber } = req.body;

    if (
        typeof firstName !== "string" ||
        !firstName.trim() ||
        typeof lastName !== "string" ||
        !lastName.trim() ||
        typeof birthday !== "string" ||
        !/^\d{4}-\d{2}-\d{2}$/.test(birthday) ||
        typeof mobileNumber !== "string" ||
        !/^09\d{9}$/.test(mobileNumber)
    ) {
        return res.status(400).json({
            success: false,
            message: "Please provide valid registration details."
        });
    }

    const parsedBirthday = new Date(`${birthday}T00:00:00Z`);

    if (
        Number.isNaN(parsedBirthday.getTime()) ||
        parsedBirthday.toISOString().slice(0, 10) !== birthday ||
        birthday > new Date().toISOString().slice(0, 10)
    ) {
        return res.status(400).json({
            success: false,
            message: "Please provide a valid birthday."
        });
    }

    try {
        const existingUser = await pool.query(
            "SELECT id FROM users WHERE mobile_number = $1",
            [mobileNumber]
        );

        if (existingUser.rows.length > 0) {
            return res.status(409).json({
                success: false,
                message: "An account already exists for this mobile number."
            });
        }

        // Check the existing cooldown before replacing a pending code.
        const existingOtp = await pool.query(
            `SELECT last_sent_at
             FROM registration_otps
             WHERE mobile_number = $1`,
            [mobileNumber]
        );

        if (existingOtp.rows.length > 0) {
            const lastSentAt = new Date(existingOtp.rows[0].last_sent_at);
            const secondsSinceLastSend =
                (Date.now() - lastSentAt.getTime()) / 1000;

            if (secondsSinceLastSend < 60) {
                return res.status(429).json({
                    success: false,
                    message: "Please wait before requesting another code."
                });
            }
        }

        const otp = generateOtp();
        const otpHash = hashOtp(mobileNumber, otp);

        // Save the pending registration before sending the SMS.
        await pool.query(
            `INSERT INTO registration_otps
                (mobile_number, first_name, last_name, birthday,
                 otp_hash, expires_at, attempts, last_sent_at)
             VALUES (
                 $1, $2, $3, $4, $5,
                 NOW() + INTERVAL '60 seconds', 0, NOW()
             )
             ON CONFLICT (mobile_number) DO UPDATE SET
                 first_name = EXCLUDED.first_name,
                 last_name = EXCLUDED.last_name,
                 birthday = EXCLUDED.birthday,
                 otp_hash = EXCLUDED.otp_hash,
                 expires_at = EXCLUDED.expires_at,
                 attempts = 0,
                 last_sent_at = NOW()`,
            [
                mobileNumber,
                firstName.trim(),
                lastName.trim(),
                birthday,
                otpHash
            ]
        );

        try {
            await sendOtpSms(mobileNumber, otp);
        } catch (smsError) {
            console.error("SMS delivery failed:", smsError.message);

            return res.status(502).json({
                success: false,
                message: "The verification SMS could not be sent. Please try again later."
            });
        }

        return res.status(200).json({
            success: true,
            message: "Verification code sent. It expires in 60 seconds."
        });
    } catch (error) {
        console.error("Send OTP error:", error.message);

        return res.status(500).json({
            success: false,
            message: "Could not request a verification code. Please try again."
        });
    }
});

// Verify the OTP and create the account only after successful verification.
app.post("/api/auth/verify-otp", otpVerifyIpRateLimit, otpVerifyMobileRateLimit, async (req, res) => {
    const { mobileNumber, otp, passcode } = req.body;

    if (
        typeof mobileNumber !== "string" ||
        !/^09\d{9}$/.test(mobileNumber) ||
        typeof otp !== "string" ||
        !/^\d{5}$/.test(otp)
    ) {
        return res.status(400).json({
            success: false,
            message: "Enter a valid mobile number and 5-digit verification code."
        });
    }

    if (
        typeof passcode !== "string" ||
        !/^\d{5}$/.test(passcode)
    ) {
        return res.status(400).json({
            success: false,
            message: "Passcode must be exactly 5 digits."
        });
    }

    const client = await pool.connect();

    try {
        await client.query("BEGIN");
        const result = await client.query(
            `SELECT first_name, last_name, birthday, otp_hash,
                    expires_at, attempts, expires_at > NOW() AS is_valid
             FROM public.registration_otps
             WHERE mobile_number = $1
             FOR UPDATE`,
            [mobileNumber]
        );

        if (result.rows.length === 0) {
            await client.query("ROLLBACK");
            return res.status(400).json({ success: false, message: "No pending verification was found. Please request a new code." });
        }

        const pending = result.rows[0];
        if (pending.attempts >= 5) {
            await client.query("DELETE FROM public.registration_otps WHERE mobile_number = $1", [mobileNumber]);
            await client.query("COMMIT");
            return res.status(429).json({ success: false, message: "Too many attempts. Please request a new code." });
        }

        if (!pending.is_valid) {
            await client.query("DELETE FROM public.registration_otps WHERE mobile_number = $1", [mobileNumber]);
            await client.query("COMMIT");
            return res.status(400).json({ success: false, message: "Your code has expired. Please request a new one." });
        }

        const expectedHash = Buffer.from(pending.otp_hash, "hex");
        const submittedHash = Buffer.from(hashOtp(mobileNumber, otp), "hex");
        const otpMatches = expectedHash.length === submittedHash.length &&
            crypto.timingSafeEqual(expectedHash, submittedHash);

        if (!otpMatches) {
            const updated = await client.query(
                `UPDATE public.registration_otps
                 SET attempts = attempts + 1
                 WHERE mobile_number = $1
                 RETURNING attempts`,
                [mobileNumber]
            );
            await client.query("COMMIT");
            const attemptsLeft = Math.max(0, 5 - updated.rows[0].attempts);
            return res.status(400).json({ success: false, message: `Incorrect code. Attempts remaining: ${attemptsLeft}.` });
        }

        const passcodeHash = await hashPasscode(passcode);
        await client.query(
            `INSERT INTO public.users
                (first_name, last_name, birthday, mobile_number,
                 is_mobile_verified, passcode_hash, role)
             VALUES ($1, $2, $3, $4, TRUE, $5, 'resident')`,
            [pending.first_name, pending.last_name, pending.birthday, mobileNumber, passcodeHash]
        );
        await client.query("DELETE FROM public.registration_otps WHERE mobile_number = $1", [mobileNumber]);
        await client.query("COMMIT");

        return res.status(201).json({ success: true, message: "Mobile number verified and account created." });
    } catch (error) {
        await client.query("ROLLBACK");
        if (error.code === "23505") {
            return res.status(409).json({ success: false, message: "An account already exists for this mobile number." });
        }
        console.error("OTP verification error:", error.code || "database error");
        return res.status(500).json({ success: false, message: "Verification failed due to a server error. Please try again." });
    } finally {
        client.release();
    }
});

// Register a user in PostgreSQL.
app.post("/api/auth/register", (req, res) => {
    return res.status(403).json({
        success: false,
        message: "Please verify your mobile number before registering."
    });
});

// Verify a user's mobile number and five-digit passcode.
app.post("/api/auth/login", loginIpRateLimit, loginMobileRateLimit, async (req, res) => {
    const { mobileNumber, passcode } = req.body;

    if (
        typeof mobileNumber !== "string" ||
        !/^09\d{9}$/.test(mobileNumber) ||
        typeof passcode !== "string" ||
        !/^\d{5}$/.test(passcode)
    ) {
        return res.status(400).json({
            success: false,
            message: "Enter a valid mobile number and five-digit passcode."
        });
    }

    try {
        const result = await pool.query(
            `SELECT id, passcode_hash
             FROM public.users
             WHERE mobile_number = $1
               AND is_mobile_verified = TRUE
               AND account_status = 'active'
             LIMIT 1`,
            [mobileNumber]
        );

        if (result.rows.length === 0) {
            return res.status(401).json({
                success: false,
                message: "Invalid mobile number or passcode."
            });
        }

        const isValidPasscode = await verifyPasscode(passcode, result.rows[0].passcode_hash);
        if (!isValidPasscode) {
            return res.status(401).json({ success: false, message: "Invalid mobile number or passcode." });
        }

        const token = createSessionToken();
        const expiresAt = new Date(Date.now() + SESSION_TTL_MS);
        await pool.query(
            `DELETE FROM public.account_sessions
             WHERE user_id = $1 AND expires_at <= NOW()`,
            [result.rows[0].id]
        );
        await pool.query(
            `INSERT INTO public.account_sessions (token_hash, user_id, expires_at)
             VALUES ($1, $2, $3)`,
            [hashSessionToken(token), result.rows[0].id, expiresAt]
        );

        res.set("Cache-Control", "no-store");
        return res.status(200).json({
            success: true,
            message: "Login successful.",
            token,
            expiresAt: expiresAt.toISOString()
        });
    } catch (error) {
        console.error("Login error:", error.code || "authentication error");

        return res.status(500).json({
            success: false,
            message: "Unable to sign in right now. Please try again."
        });
    }
});

app.get("/api/auth/me", requireAuth, (req, res) => {
    return res.json({ success: true, authenticated: true });
});

app.post("/api/auth/logout", requireAuth, async (req, res) => {
    try {
        const token = req.get("authorization").slice("Bearer ".length);
        await pool.query(
            "DELETE FROM public.account_sessions WHERE token_hash = $1",
            [hashSessionToken(token)]
        );
        return res.json({ success: true, message: "Signed out." });
    } catch (error) {
        console.error("Logout error:", error.code || "database error");
        return res.status(500).json({ success: false, message: "Unable to sign out right now." });
    }
});

// Create a report and save its attachments in PostgreSQL.
app.post("/api/reports", upload.array("attachments", 5), async (req, res) => {
    const {
        name,
        contact,
        followup,
        reportType,
        category,
        categoryOther,
        description,
        address,
        barangay
    } = req.body;

    if (
        typeof reportType !== "string" || !reportType.trim() ||
        typeof category !== "string" || !category.trim() ||
        typeof description !== "string" || !description.trim()
    ) {
        return res.status(400).json({
            success: false,
            message: "Please complete the required report fields."
        });
    }

    const optionalFields = [
        ["name", name, 150],
        ["contact", contact, 30],
        ["followup", followup, 30],
        ["categoryOther", categoryOther, 150],
        ["address", address, 10000],
        ["barangay", barangay, 150]
    ];

    for (const [field, value, maxLength] of optionalFields) {
        if (
            value !== undefined &&
            (typeof value !== "string" || value.length > maxLength)
        ) {
            return res.status(400).json({
                success: false,
                message: `The ${field} field is invalid or too long.`
            });
        }
    }

    if (
        reportType.length > 50 ||
        category.length > 100 ||
        description.length > 20000
    ) {
        return res.status(400).json({
            success: false,
            message: "One or more report fields are too long."
        });
    }

    const files = req.files || [];

    const allowedMimeTypes = new Set([
        "image/jpeg", "image/png", "image/gif", "image/webp",
        "video/mp4", "video/webm", "video/quicktime",
        "application/pdf",
        "application/msword",
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        "application/vnd.ms-excel",
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "application/vnd.ms-powerpoint",
        "application/vnd.openxmlformats-officedocument.presentationml.presentation",
        "text/plain", "text/csv",
        "application/zip", "application/x-zip-compressed"
    ]);

    for (const file of files) {
        if (!allowedMimeTypes.has(file.mimetype)) {
            return res.status(400).json({
                success: false,
                message: `The file type of "${file.originalname}" is not supported.`
            });
        }
    }

    const client = await pool.connect();

    try {
        await client.query("BEGIN");

        const year = new Date().getFullYear();
        const reference =
            `CN-${year}-${crypto.randomBytes(5).toString("hex").toUpperCase()}`;

        const reportResult = await client.query(
            `INSERT INTO public.reports (
                reference, name, contact, followup,
                report_type, category, category_other,
                description, address, barangay
            )
            VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
            RETURNING id, reference, status, created_at`,
            [
                reference,
                name?.trim() || null,
                contact?.trim() || null,
                followup?.trim() || null,
                reportType.trim(),
                category.trim(),
                categoryOther?.trim() || null,
                description.trim(),
                address?.trim() || null,
                barangay?.trim() || null
            ]
        );

        const report = reportResult.rows[0];

        for (const file of files) {
            await client.query(
                `INSERT INTO public.report_attachments (
                    report_id, original_name, mime_type,
                    file_size, file_data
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

        await client.query("COMMIT");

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
        await client.query("ROLLBACK");
        console.error("Report submission failed:", error.message);

        return res.status(500).json({
            success: false,
            message: "The report could not be saved. Please try again."
        });
    } finally {
        client.release();
    }
});

// Retrieve all reports and their attachment details from PostgreSQL.
app.get("/api/reports", async (req, res) => {
    try {
        const result = await pool.query(`
            SELECT
                r.id,
                r.reference,
                r.name,
                r.contact,
                r.followup,
                r.report_type AS "reportType",
                r.category,
                r.category_other AS "categoryOther",
                r.description,
                r.address,
                r.barangay,
                r.status,
                r.created_at AS timestamp,
                COALESCE(
                    json_agg(
                        json_build_object(
                            'id', a.id,
                            'name', a.original_name,
                            'type', a.mime_type,
                            'size', a.file_size
                        )
                    ) FILTER (WHERE a.id IS NOT NULL),
                    '[]'
                ) AS media
            FROM public.reports r
            LEFT JOIN public.report_attachments a
                ON a.report_id = r.id
            GROUP BY r.id
            ORDER BY r.created_at DESC
        `);

        return res.json({
            success: true,
            reports: result.rows
        });
    } catch (error) {
        console.error("Get reports error:", error.message);

        return res.status(500).json({
            success: false,
            message: "Unable to retrieve reports."
        });
    }
});

// Delete a report from PostgreSQL.
// Its attachment records are also deleted through ON DELETE CASCADE.
app.delete("/api/reports/:id", validateReportId, requireAuth, requireAdministrator, async (req, res) => {
    try {
        const result = await pool.query(
            `DELETE FROM public.reports
             WHERE id = $1
             RETURNING id`,
            [req.reportId]
        );

        if (result.rowCount === 0) {
            return res.status(404).json({
                success: false,
                message: "Report not found."
            });
        }

        return res.json({
            success: true,
            message: "Report deleted successfully."
        });
    } catch (error) {
        console.error("Delete report error:", error.message);

        return res.status(500).json({
            success: false,
            message: "Unable to delete report."
        });
    }
});

// Handle malformed JSON request bodies.
app.use((err, req, res, next) => {
    if (
        err instanceof SyntaxError &&
        err.status === 400 &&
        "body" in err
    ) {
        return res.status(400).json({
            success: false,
            message: "Invalid JSON format. Please check your request body."
        });
    }

    next(err);
});

// Start the server when run directly. Export the app and pool for integration checks.
if (require.main === module) {
    app.listen(PORT, () => {
        console.log(`Sagip Lokal backend running at http://localhost:${PORT}`);
    });

    process.on("SIGINT", async () => {
        await pool.end();
        process.exit(0);
    });
}

module.exports = { app, pool };
