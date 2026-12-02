const crypto = require("crypto");
const nodemailer = require("nodemailer");

module.exports = function registerEmailEnrollment({
    app,
    pool,
    rateLimit
}) {

    const sessions = new Map();

    const SESSION_DURATION = 30 * 60 * 1000;
    const OTP_DURATION = 10 * 60 * 1000;
    const MAX_ATTEMPTS = 5;

    const transporter = nodemailer.createTransport({
        service: "gmail",

        auth: {
            user: process.env.EMAIL_USER,
            pass: process.env.EMAIL_APP_PASSWORD
        },

        connectionTimeout: 10000,
        greetingTimeout: 10000,
        socketTimeout: 20000
    });


    // HASH ENROLLMENT TOKEN

    function hashToken(token) {

        return crypto
            .createHash("sha256")
            .update(token)
            .digest("hex");

    }


    // HASH EMAIL OTP

    function hashOtp(token, email, otp) {

        return crypto
            .createHmac(
                "sha256",
                process.env.OTP_SECRET
            )
            .update(`email-enrollment:${token}:${email}:${otp}`)
            .digest("hex");

    }


    // REMOVE EXPIRED SESSIONS

    function cleanupSessions() {

        for (const [key, session] of sessions) {

            if (session.expiresAt <= Date.now()) {
                sessions.delete(key);
            }

        }

    }


    // CREATE ENROLLMENT SESSION AFTER SMS VERIFICATION

    function issueEmailEnrollmentToken(
        userId,
        passcodeHash
    ) {

        cleanupSessions();

        if (sessions.size >= 5000) {
            return null;
        }

        const token = crypto
            .randomBytes(32)
            .toString("hex");

        sessions.set(hashToken(token), {
            userId,
            passcodeHash,
            verified: false,
            email: "",
            otpHash: "",
            otpExpiresAt: 0,
            attempts: 0,
            sendCount: 0,
            lastSentAt: 0,
            busy: false,
            expiresAt: Date.now() + SESSION_DURATION
        });

        return token;

    }


    // VALIDATE SESSION

    function getSession(token) {

        cleanupSessions();

        if (
            typeof token !== "string" ||
            !/^[a-f0-9]{64}$/.test(token)
        ) {
            return null;
        }

        return sessions.get(hashToken(token)) || null;

    }


    // RATE LIMITS

    const sendLimit = rateLimit({

        windowMs: 15 * 60 * 1000,

        max: 10,

        keyForRequest: req =>
            `email-enrollment-send:${req.ip}`,

        message:
            "Too many requests. Please try again later."

    });


    const emailLimit = rateLimit({

        windowMs: 60 * 60 * 1000,

        max: 5,

        keyForRequest: req =>
            `email-enrollment-address:${
                typeof req.body?.email === "string"
                    ? req.body.email.trim().toLowerCase().slice(0, 254)
                    : "invalid"
            }`,

        message:
            "Too many email requests. Please try again later."

    });


    const verifyLimit = rateLimit({

        windowMs: 15 * 60 * 1000,

        max: 30,

        keyForRequest: req =>
            `email-enrollment-verify:${req.ip}`,

        message:
            "Too many verification attempts."

    });


    // =========================================
    // SEND EMAIL OTP
    // =========================================

    app.post(

        "/api/auth/email/send-otp",

        sendLimit,

        emailLimit,

        async (req, res) => {

            res.set("Cache-Control", "no-store");

        let {
            enrollmentToken,
            email,
            registration
        } = req.body || {};

        if (registration === true && !enrollmentToken) {

            enrollmentToken =
                issueEmailEnrollmentToken(null, null);

        }

            const session = getSession(
                enrollmentToken
            );

            if (!session) {

                return res.status(401).json({

                    success: false,

                    message:
                        "Your email setup session has expired."

                });

            }


            if (
                typeof email !== "string" ||
                email.length > 254 ||
                !/^[^\s@,;<>:"\\]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/
                    .test(email.trim())
            ) {

                return res.status(400).json({

                    success: false,

                    message:
                        "Please enter a valid email address."

                });

            }


            if (
                !process.env.EMAIL_USER ||
                !process.env.EMAIL_APP_PASSWORD
            ) {

                return res.status(503).json({

                    success: false,

                    message:
                        "Email verification is not configured."

                });

            }


            if (
                session.busy ||
                session.verified ||
                session.sendCount >= 5 ||
                Date.now() - session.lastSentAt < 30000
            ) {

                return res.status(429).json({

                    success: false,

                    message:
                        "Please wait before requesting another code."

                });

            }


            session.busy = true;

            session.lastSentAt = Date.now();

            session.sendCount += 1;

            // Invalidate any previously issued code.
            session.otpHash = "";
            session.otpExpiresAt = 0;


            const emailAddress =
                email.trim().toLowerCase();


            const otp = crypto
                .randomInt(0, 1000000)
                .toString()
                .padStart(6, "0");


            try {

                const info = await transporter.sendMail({

                    from:
                        `"Sagip Lokal" <${process.env.EMAIL_USER}>`,

                    to: emailAddress,

                    subject:
                        "Sagip Lokal Email Verification",

                    text: `
Your Sagip Lokal email verification code is:

${otp}

Do not share this code with anyone.
                    `,

                    html: `
<div style="
    max-width: 420px;
    margin: 20px auto;
    padding: 30px;
    border: 1px solid #ddd;
    border-radius: 15px;
    text-align: center;
    font-family: Arial, sans-serif;
">

    <h1 style="color: #c91e2b;">
        SAGIP LOKAL
    </h1>

    <h2 style="color: #222;">
        Email Verification
    </h2>

    <p style="color: #777;">
        Enter the verification code below
        to verify your email address.
    </p>

    <div style="
        padding: 20px;
        margin: 25px 0;
        background: #fff3f3;
        border-radius: 10px;
        color: #c91e2b;
        font-size: 32px;
        font-weight: bold;
        letter-spacing: 8px;
    ">
        ${otp}
    </div>

    <p style="color: #777; font-size: 13px;">
        Do not share this verification code with anyone.
    </p>

    <p style="color: #999; font-size: 12px;">
        If you did not request this code,
        please ignore this email.
    </p>

</div>
                    `

                });


                if (!info.accepted?.length) {

                    throw new Error(
                        "Email was not accepted."
                    );

                }


                session.email = emailAddress;

                session.otpHash = hashOtp(
                    enrollmentToken,
                    emailAddress,
                    otp
                );

                session.otpExpiresAt =
                    Date.now() + OTP_DURATION;

                session.attempts = 0;


                console.log(
                    "Registration email OTP accepted by mail service."
                );


                return res.json({

                    success: true,

                    enrollmentToken,

                    message:
                        "Verification code sent. Check your inbox."

                });


            } catch (error) {

                console.error(
                    "Email delivery failed:",
                    error.code || "Mail service error"
                );

                return res.status(502).json({

                    success: false,

                    message:
                        "Unable to send verification email. Please try again."

                });

            } finally {

                session.busy = false;

            }

        }

    );


    // =========================================
    // VERIFY EMAIL AND SAVE TO DATABASE
    // =========================================

    app.post(

        "/api/auth/email/verify-otp",

        verifyLimit,

        async (req, res) => {

            res.set("Cache-Control", "no-store");

            const {
                enrollmentToken,
                otp
            } = req.body || {};


            const session = getSession(
                enrollmentToken
            );


            if (!session) {

                return res.status(401).json({

                    success: false,

                    message:
                        "Your email setup session has expired."

                });

            }


            if (
                session.busy ||
                !session.otpHash ||
                session.otpExpiresAt <= Date.now()
            ) {

                return res.status(400).json({

                    success: false,

                    message:
                        "Please request a new verification code."

                });

            }


            if (
                typeof otp !== "string" ||
                !/^\d{6}$/.test(otp)
            ) {

                return res.status(400).json({

                    success: false,

                    message:
                        "Enter a valid 6-digit verification code."

                });

            }


            const submittedHash = hashOtp(

                enrollmentToken,

                session.email,

                otp

            );


            const isCorrect = crypto.timingSafeEqual(

                Buffer.from(session.otpHash, "hex"),

                Buffer.from(submittedHash, "hex")

            );


            if (!isCorrect) {

                session.attempts += 1;

                if (session.attempts >= MAX_ATTEMPTS) {

                    session.otpHash = "";

                    return res.status(400).json({

                        success: false,

                        message:
                            "Too many incorrect attempts. Request another code."

                    });

                }

                return res.status(400).json({

                    success: false,

                    message:
                        "Incorrect verification code."

                });

            }


            session.busy = true;

            // Prevent the same OTP from being reused.
            session.otpHash = "";


            try {

                if (session.userId === null) {

                    session.verified = true;

                    session.expiresAt =
                        Date.now() + SESSION_DURATION;

                    return res.json({

                        success: true,

                        message:
                            "Email verified successfully."

                    });

                }

                const result = await pool.query(

                    `UPDATE public.users
                     SET recovery_email = $1,
                         is_recovery_email_verified = TRUE
                     WHERE id = $2
                     AND passcode_hash = $3
                     AND is_mobile_verified = TRUE
                     AND account_status = 'active'
                     AND role = 'resident'
                     AND recovery_email IS NULL
                     RETURNING id`,

                    [
                        session.email,
                        session.userId,
                        session.passcodeHash
                    ]

                );


                if (result.rowCount !== 1) {

                    sessions.delete(
                        hashToken(enrollmentToken)
                    );

                    return res.status(400).json({

                        success: false,

                        message:
                            "Unable to associate this email with your account."

                    });

                }


                sessions.delete(
                    hashToken(enrollmentToken)
                );


                return res.json({

                    success: true,

                    message:
                        "Your email address has been verified successfully."

                });


            } catch (error) {

                if (error.code === "23505") {

                    return res.status(409).json({

                        success: false,

                        message:
                            "This email address cannot be used."

                    });

                }

                console.error(
                    "Email verification failed:",
                    error.code || "Database error"
                );

                return res.status(500).json({

                    success: false,

                    message:
                        "Unable to verify your email. Please request another code."

                });

            } finally {

                session.busy = false;

            }

        }

    );


// =========================================
// GET VERIFIED REGISTRATION EMAIL
// =========================================

function getVerifiedRegistrationEmail(token) {

    const session = getSession(token);

    if (
        !session ||
        session.userId !== null ||
        !session.verified ||
        session.busy
    ) {

        return null;

    }

    return session.email;

}


// =========================================
// REMOVE USED EMAIL SESSION
// =========================================

function consumeRegistrationEmail(token) {

    if (getVerifiedRegistrationEmail(token)) {

        sessions.delete(hashToken(token));

    }

}


return {

    issueEmailEnrollmentToken,

    getVerifiedRegistrationEmail,

    consumeRegistrationEmail

};

};