
require("dotenv").config();

const express = require("express");
const cors = require("cors");
const { Pool } = require("pg");
const axios = require("axios");
const crypto = require("crypto");

const app = express();
const PORT = 3000;

// Configure CORS once, before all API routes.
app.use(cors({
    origin: "http://127.0.0.1:5500",
    methods: ["GET", "POST", "OPTIONS"],
    allowedHeaders: ["Content-Type"]
}));

// Read JSON request bodies.
app.use(express.json({ strict: false }));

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

// Connect to the Sagip Lokal PostgreSQL database.
const pool = new Pool({
    host: process.env.DB_HOST,
    port: Number(process.env.DB_PORT || 5432),
    database: process.env.DB_NAME,
    user: process.env.DB_USER,
    password: process.env.DB_PASSWORD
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

// Check whether a mobile number belongs to an active, verified account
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

        if (result.rows.length === 0) {
            return res.status(404).json({
                success: false,
                message: "No active, verified account was found for that number."
            });
        }

        return res.json({
            success: true,
            message: "Account found. Please verify your identity to continue."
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
app.post("/api/auth/send-otp", async (req, res) => {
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
app.post("/api/auth/verify-otp", async (req, res) => {
    const { mobileNumber, otp, passcode } = req.body;

    // Validate the submitted mobile number and OTP.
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

    // Validate the five-digit passcode.
    if (
        typeof passcode !== "string" ||
        !/^\d{5}$/.test(passcode)
    ) {
        return res.status(400).json({
            success: false,
            message: "Passcode must be exactly 5 digits."
        });
    }

    try {
        // Find the pending registration.
        const result = await pool.query(
            `SELECT first_name, last_name, birthday, otp_hash,
                    expires_at, attempts
             FROM registration_otps
             WHERE mobile_number = $1`,
            [mobileNumber]
        );

        if (result.rows.length === 0) {
            return res.status(400).json({
                success: false,
                message: "No pending verification was found. Please request a new code."
            });
        }

        const pending = result.rows[0];

        // Enforce the attempt limit.
        if (pending.attempts >= 5) {
            await pool.query(
                "DELETE FROM registration_otps WHERE mobile_number = $1",
                [mobileNumber]
            );

            return res.status(429).json({
                success: false,
                message: "Too many attempts. Please request a new code."
            });
        }

        // Reject expired codes.
        if (new Date(pending.expires_at).getTime() <= Date.now()) {
            await pool.query(
                "DELETE FROM registration_otps WHERE mobile_number = $1",
                [mobileNumber]
            );

            return res.status(400).json({
                success: false,
                message: "Your code has expired. Please request a new one."
            });
        }

        // Compare OTP hashes without a normal string comparison.
        const expectedHash = Buffer.from(pending.otp_hash, "hex");
        const submittedHash = Buffer.from(
            hashOtp(mobileNumber, otp),
            "hex"
        );

        if (
            expectedHash.length !== submittedHash.length ||
            !crypto.timingSafeEqual(expectedHash, submittedHash)
        ) {
            const updated = await pool.query(
                `UPDATE registration_otps
                 SET attempts = attempts + 1
                 WHERE mobile_number = $1
                   AND attempts < 5
                 RETURNING attempts`,
                [mobileNumber]
            );

            const attemptsLeft = Math.max(
                0,
                5 - (updated.rows[0]?.attempts ?? 5)
            );

            return res.status(400).json({
                success: false,
                message: `Incorrect code. Attempts remaining: ${attemptsLeft}.`
            });
        }

        // Create the user only after successful verification.
        const passcodeHash = await hashPasscode(passcode);
        const client = await pool.connect();

        try {
            await client.query("BEGIN");

            // Lock and recheck the pending code to reduce race conditions.
            const locked = await client.query(
                `SELECT mobile_number
                 FROM registration_otps
                 WHERE mobile_number = $1
                   AND otp_hash = $2
                   AND expires_at > NOW()
                   AND attempts < 5
                 FOR UPDATE`,
                [mobileNumber, pending.otp_hash]
            );

            if (locked.rows.length === 0) {
                await client.query("ROLLBACK");

                return res.status(400).json({
                    success: false,
                    message: "The code is no longer valid. Please request a new one."
                });
            }

            // TODO: Hash the passcode securely and save it in passcode_hash
            // before enabling registration in the frontend.
            await client.query(
                `INSERT INTO users
                    (first_name, last_name, birthday, mobile_number,
                    is_mobile_verified, passcode_hash)
                VALUES ($1, $2, $3, $4, TRUE, $5)`,
                [
                    pending.first_name,
                    pending.last_name,
                    pending.birthday,
                    mobileNumber,
                    passcodeHash
                ]
            );

            await client.query(
                "DELETE FROM registration_otps WHERE mobile_number = $1",
                [mobileNumber]
            );

            await client.query("COMMIT");

            return res.status(201).json({
                success: true,
                message: "Mobile number verified and account created."
            });
        } catch (error) {
            await client.query("ROLLBACK");

            if (error.code === "23505") {
                return res.status(409).json({
                    success: false,
                    message: "An account already exists for this mobile number."
                });
            }

            throw error;
        } finally {
            client.release();
        }
    } catch (error) {
        console.error("OTP verification error:", error.message);

        return res.status(500).json({
            success: false,
            message: "Verification failed due to a server error. Please try again."
        });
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
app.post("/api/auth/login", async (req, res) => {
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
             FROM users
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

        const storedHash = result.rows[0].passcode_hash;

        if (typeof storedHash !== "string") {
            return res.status(401).json({
                success: false,
                message: "Invalid mobile number or passcode."
            });
        }

        const [saltHex, hashHex] = storedHash.split(":");

        if (
            !saltHex ||
            !hashHex ||
            !/^[a-f0-9]{32}$/i.test(saltHex) ||
            !/^[a-f0-9]{128}$/i.test(hashHex)
        ) {
            throw new Error("Stored passcode hash has an invalid format.");
        }

        const salt = Buffer.from(saltHex, "hex");
        const expectedHash = Buffer.from(hashHex, "hex");

        crypto.scrypt(passcode, salt, 64, (error, derivedKey) => {
            if (error) {
                console.error("Passcode verification failed:", error.message);

                return res.status(500).json({
                    success: false,
                    message: "Unable to sign in right now. Please try again."
                });
            }

            if (
                expectedHash.length !== derivedKey.length ||
                !crypto.timingSafeEqual(expectedHash, derivedKey)
            ) {
                return res.status(401).json({
                    success: false,
                    message: "Invalid mobile number or passcode."
                });
            }

            return res.status(200).json({
                success: true,
                message: "Login successful."
            });
        });
    } catch (error) {
        console.error("Login error:", error.message);

        return res.status(500).json({
            success: false,
            message: "Unable to sign in right now. Please try again."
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

// Start the server.
app.listen(PORT, () => {
    console.log(`Sagip Lokal backend running at http://localhost:${PORT}`);
});

// Close the database connection pool when needed.
process.on("SIGINT", async () => {
    await pool.end();
    process.exit(0);
});
