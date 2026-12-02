const crypto = require("crypto");
const nodemailer = require("nodemailer");

module.exports = function registerRecoveryRoutes({
    app,
    pool,
    hashPasscode,
    smsDelivery,
    rateLimit
}) {

    // =========================================
    // RECOVERY CONFIGURATION
    // =========================================

    const EMAIL_OTP_EXPIRATION = 10 * 60 * 1000;
    const SMS_OTP_EXPIRATION = 60 * 1000;
    const RESET_TOKEN_EXPIRATION = 10 * 60 * 1000;
    const MAX_OTP_ATTEMPTS = 5;

    const recoveryChallenges = new Map();
    const recoveryResetTokens = new Map();

    // =========================================
    // GMAIL SMTP CONFIGURATION
    // =========================================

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


    // =========================================
    // GENERATE A RANDOM 6-DIGIT OTP
    // =========================================

    function generateRecoveryOtp() {

        return crypto
            .randomInt(0, 1000000)
            .toString()
            .padStart(6, "0");

    }


    // =========================================
    // HASH RECOVERY OTP
    // =========================================

    function hashRecoveryOtp(challengeId, otp) {

        return crypto
            .createHmac(
                "sha256",
                process.env.OTP_SECRET
            )
            .update(`recovery:${challengeId}:${otp}`)
            .digest("hex");

    }


    // =========================================
    // HASH RESET TOKEN
    // =========================================

    function hashResetToken(token) {

        return crypto
            .createHash("sha256")
            .update(token)
            .digest("hex");

    }


    // =========================================
    // REMOVE EXPIRED RECOVERY SESSIONS
    // =========================================

    function removeExpiredRecoverySessions() {

        const now = Date.now();

        for (const [id, challenge] of recoveryChallenges) {

            if (challenge.expiresAt <= now) {

                recoveryChallenges.delete(id);

            }

        }

        for (const [token, session] of recoveryResetTokens) {

            if (session.expiresAt <= now) {

                recoveryResetTokens.delete(token);

            }

        }

    }


    // =========================================
    // SEND ACTUAL EMAIL VERIFICATION CODE
    // =========================================

    async function sendRecoveryEmail(email, otp) {

        if (
            !process.env.EMAIL_USER ||
            !process.env.EMAIL_APP_PASSWORD
        ) {

            throw new Error(
                "Email service is not configured."
            );

        }

        const info = await transporter.sendMail({

            from: `"Sagip Lokal" <${process.env.EMAIL_USER}>`,

            to: email,

            subject: "Sagip Lokal Passcode Verification",

            text: `
SAGIP LOKAL

Passcode Recovery

Your verification code is: ${otp}

Enter this code to reset your passcode.

Do not share this code with anyone.

If you did not request a passcode reset,
please ignore this email.
            `,

            html: `
<!DOCTYPE html>
<html>
<head>
    <meta charset="UTF-8">
</head>

<body style="
    margin: 0;
    padding: 25px;
    background-color: #f3f3f3;
    font-family: Arial, sans-serif;
">

    <div style="
        max-width: 420px;
        margin: 0 auto;
        padding: 30px;
        background-color: #ffffff;
        border-radius: 15px;
        border: 1px solid #e5e5e5;
        text-align: center;
    ">

        <h1 style="
            margin-bottom: 8px;
            color: #c91e2b;
            font-size: 30px;
        ">
            SAGIP LOKAL
        </h1>

        <p style="
            margin-top: 0;
            color: #c91e2b;
            font-size: 12px;
        ">
            Make your complaints and reports easy.
        </p>

        <hr style="
            border: none;
            border-top: 1px solid #dddddd;
            margin: 25px 0;
        ">

        <h2 style="
            color: #222222;
            font-size: 22px;
        ">
            Passcode Recovery
        </h2>

        <p style="
            color: #777777;
            font-size: 14px;
            line-height: 1.6;
        ">
            Use the verification code below
            to reset your Sagip Lokal passcode.
        </p>

        <div style="
            margin: 30px 0;
            padding: 20px;
            background-color: #fff3f3;
            border-radius: 10px;
            color: #c91e2b;
            font-size: 32px;
            font-weight: bold;
            letter-spacing: 8px;
        ">
            ${otp}
        </div>

        <p style="
            color: #555555;
            font-size: 13px;
        ">
            Do not share this verification code
            with anyone.
        </p>

        <p style="
            color: #999999;
            font-size: 12px;
            line-height: 1.5;
        ">
            If you did not request a passcode reset,
            please ignore this email.
        </p>

        <hr style="
            border: none;
            border-top: 1px solid #dddddd;
            margin: 25px 0;
        ">

        <p style="
            color: #999999;
            font-size: 11px;
        ">
            This is an automated message from
            Sagip Lokal.
        </p>

    </div>

</body>
</html>
            `

        });

        if (!info.accepted || info.accepted.length === 0) {

            throw new Error(
                "Email provider did not accept the message."
            );

        }

    }


    // =========================================
    // RATE LIMITS
    // =========================================

    const recoveryRequestIpLimit = rateLimit({

        windowMs: 15 * 60 * 1000,
        max: 10,

        keyForRequest: req =>
            `recovery-request-ip:${req.ip}`,

        message:
            "Too many verification requests. Please try again later."

    });


    const recoveryDestinationLimit = rateLimit({

        windowMs: 60 * 60 * 1000,
        max: 3,

        keyForRequest: req => {

            const destination =
                typeof req.body?.destination === "string"
                    ? req.body.destination
                        .trim()
                        .toLowerCase()
                        .slice(0, 254)
                    : "invalid";

            return `recovery-destination:${destination}`;

        },

        message:
            "Too many requests. Please try again later."

    });


    const recoveryVerifyIpLimit = rateLimit({

        windowMs: 15 * 60 * 1000,
        max: 30,

        keyForRequest: req =>
            `recovery-verify-ip:${req.ip}`,

        message:
            "Too many verification attempts. Please try again later."

    });


    const recoveryResetIpLimit = rateLimit({

        windowMs: 15 * 60 * 1000,
        max: 10,

        keyForRequest: req =>
            `recovery-reset-ip:${req.ip}`,

        message:
            "Too many passcode reset requests. Please try again later."

    });


    // =========================================
    // SEND RECOVERY OTP
    // =========================================

    app.post(

        "/api/auth/recovery/send-otp",

        recoveryRequestIpLimit,

        recoveryDestinationLimit,

        async (req, res) => {

            res.set("Cache-Control", "no-store");

            removeExpiredRecoverySessions();

            const { method, destination } = req.body || {};

            if (
                !["sms", "email"].includes(method) ||
                typeof destination !== "string"
            ) {

                return res.status(400).json({

                    success: false,

                    message:
                        "Please select a valid verification method."

                });

            }

            const contact =
                destination.trim().toLowerCase();


            // Validate mobile number
            if (
                method === "sms" &&
                !/^09\d{9}$/.test(contact)
            ) {

                return res.status(400).json({

                    success: false,

                    message:
                        "Please enter a valid mobile number."

                });

            }


            // Validate email address
            if (
                method === "email" &&
                (
                    contact.length > 254 ||
                    !/^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/
                        .test(contact)
                )
            ) {

                return res.status(400).json({

                    success: false,

                    message:
                        "Please enter a valid email address."

                });

            }


            if (
                method === "email" &&
                (
                    !process.env.EMAIL_USER ||
                    !process.env.EMAIL_APP_PASSWORD
                )
            ) {

                return res.status(503).json({

                    success: false,

                    message:
                        "Email verification is temporarily unavailable."

                });

            }


            try {

                let result;

                // Find registered mobile number
                if (method === "sms") {

                    result = await pool.query(

                        `SELECT id, passcode_hash
                         FROM public.users
                         WHERE mobile_number = $1
                         AND is_mobile_verified = TRUE
                         AND account_status = 'active'
                         AND role = 'resident'
                         LIMIT 1`,

                        [contact]

                    );

                } else {

                    // Find registered verified email address
                    result = await pool.query(

                        `SELECT id, passcode_hash
                         FROM public.users
                         WHERE LOWER(recovery_email) = $1
                         AND is_recovery_email_verified = TRUE
                         AND is_mobile_verified = TRUE
                         AND account_status = 'active'
                         AND role = 'resident'
                         LIMIT 1`,

                        [contact]

                    );

                }


                const challengeId = crypto
                    .randomBytes(32)
                    .toString("hex");

                const user = result.rows[0];


                if (
                    user &&
                    recoveryChallenges.size < 5000
                ) {

                    const otp = generateRecoveryOtp();

                    const expiration =
                        method === "email"
                            ? EMAIL_OTP_EXPIRATION
                            : SMS_OTP_EXPIRATION;


                    // Invalidate the previous challenge
                    // for the same account and method.
                    for (
                        const [id, challenge]
                        of recoveryChallenges
                    ) {

                        if (
                            challenge.userId === user.id &&
                            challenge.method === method
                        ) {

                            recoveryChallenges.delete(id);

                        }

                    }


                    recoveryChallenges.set(

                        challengeId,

                        {

                            userId: user.id,

                            originalPasscodeHash:
                                user.passcode_hash,

                            method,

                            destination: contact,

                            otpHash: hashRecoveryOtp(
                                challengeId,
                                otp
                            ),

                            attempts: 0,

                            expiresAt:
                                Date.now() + expiration

                        }

                    );


                    // Deliver the code in the background.
                    // Do not return the OTP to the browser.
                    Promise.resolve()

                        .then(async () => {

                            if (method === "email") {

                                await sendRecoveryEmail(
                                    contact,
                                    otp
                                );

                            } else {

                                await smsDelivery.sendOtpSms(
                                    contact,
                                    otp
                                );

                            }

                            console.log(
                                "Recovery OTP accepted by delivery service."
                            );

                        })

                        .catch(error => {

                            recoveryChallenges.delete(
                                challengeId
                            );

                            console.error(
                                "Recovery delivery failed:",
                                error.code || "Delivery error"
                            );

                        });

                }


                // The same response is used for registered
                // and unregistered contact details.
                return res.json({

                    success: true,

                    challengeId,

                    message:
                        "If your account details match, a verification code will be sent."

                });

            } catch (error) {

                console.error(
                    "Recovery request failed:",
                    error.code || "Server error"
                );

                return res.status(500).json({

                    success: false,

                    message:
                        "Unable to request a verification code."

                });

            }

        }

    );


    // =========================================
    // VERIFY RECOVERY OTP
    // =========================================

    app.post(

        "/api/auth/recovery/verify-otp",

        recoveryVerifyIpLimit,

        (req, res) => {

            res.set("Cache-Control", "no-store");

            removeExpiredRecoverySessions();

            const {
                challengeId,
                otp
            } = req.body || {};


            if (
                typeof challengeId !== "string" ||
                !/^[a-f0-9]{64}$/.test(challengeId) ||
                typeof otp !== "string" ||
                !/^\d{6}$/.test(otp)
            ) {

                return res.status(400).json({

                    success: false,

                    message:
                        "Please enter a valid 6-digit verification code."

                });

            }


            const challenge =
                recoveryChallenges.get(challengeId);


            if (!challenge) {

                return res.status(400).json({

                    success: false,

                    message:
                        "Invalid or expired verification code. Please request a new one."

                });

            }


            if (
                challenge.attempts >= MAX_OTP_ATTEMPTS ||
                challenge.expiresAt <= Date.now()
            ) {

                recoveryChallenges.delete(challengeId);

                return res.status(400).json({

                    success: false,

                    message:
                        "Please request a new verification code."

                });

            }


            const expectedHash = Buffer.from(
                challenge.otpHash,
                "hex"
            );

            const submittedHash = Buffer.from(

                hashRecoveryOtp(challengeId, otp),

                "hex"

            );


            const isCorrect =
                expectedHash.length === submittedHash.length &&
                crypto.timingSafeEqual(
                    expectedHash,
                    submittedHash
                );


            if (!isCorrect) {

                challenge.attempts += 1;

                if (
                    challenge.attempts >= MAX_OTP_ATTEMPTS
                ) {

                    recoveryChallenges.delete(challengeId);

                }

                return res.status(400).json({

                    success: false,

                    message:
                        "Incorrect verification code. Please try again."

                });

            }


            if (recoveryResetTokens.size >= 5000) {

                return res.status(503).json({

                    success: false,

                    message:
                        "Verification is temporarily unavailable."

                });

            }


            // Generate a secure reset token
            const resetToken = crypto
                .randomBytes(32)
                .toString("hex");


            recoveryResetTokens.set(

                hashResetToken(resetToken),

                {

                    userId: challenge.userId,

                    originalPasscodeHash:
                        challenge.originalPasscodeHash,

                    method: challenge.method,

                    destination: challenge.destination,

                    expiresAt:
                        Date.now() + RESET_TOKEN_EXPIRATION

                }

            );


            // OTP can only be used once.
            recoveryChallenges.delete(challengeId);


            return res.json({

                success: true,

                resetToken,

                message:
                    "Identity verified successfully."

            });

        }

    );


    // =========================================
    // RESET RESIDENT PASSCODE
    // =========================================

    app.post(

        "/api/auth/recovery/reset-passcode",

        recoveryResetIpLimit,

        async (req, res) => {

            res.set("Cache-Control", "no-store");

            removeExpiredRecoverySessions();

            const {
                resetToken,
                newPasscode
            } = req.body || {};


            if (
                typeof resetToken !== "string" ||
                !/^[a-f0-9]{64}$/.test(resetToken) ||
                typeof newPasscode !== "string" ||
                !/^\d{5}$/.test(newPasscode)
            ) {

                return res.status(400).json({

                    success: false,

                    message:
                        "Please enter a valid 5-digit passcode."

                });

            }


            const tokenHash =
                hashResetToken(resetToken);

            const session =
                recoveryResetTokens.get(tokenHash);


            if (
                !session ||
                session.expiresAt <= Date.now()
            ) {

                return res.status(401).json({

                    success: false,

                    message:
                        "Your recovery session is invalid or has expired."

                });

            }


            // Consume the reset token before updating.
            recoveryResetTokens.delete(tokenHash);

            let client;

            try {

                const newPasscodeHash =
                    await hashPasscode(newPasscode);

                client = await pool.connect();

                await client.query("BEGIN");


                const result = await client.query(

                    `UPDATE public.users
                     SET passcode_hash = $1
                     WHERE id = $2
                     AND passcode_hash = $3
                     AND account_status = 'active'
                     AND is_mobile_verified = TRUE
                     AND role = 'resident'
                     AND (
                         ($4 = 'sms' AND mobile_number = $5)
                         OR
                         (
                             $4 = 'email'
                             AND LOWER(recovery_email) = $5
                             AND is_recovery_email_verified = TRUE
                         )
                     )
                     RETURNING id`,

                    [
                        newPasscodeHash,
                        session.userId,
                        session.originalPasscodeHash,
                        session.method,
                        session.destination
                    ]

                );


                if (result.rowCount === 0) {

                    await client.query("ROLLBACK");

                    return res.status(400).json({

                        success: false,

                        message:
                            "Your account has changed. Please restart recovery."

                    });

                }


                // Revoke previous login sessions.
                await client.query(

                    `DELETE FROM public.account_sessions
                     WHERE user_id = $1`,

                    [session.userId]

                );


                await client.query("COMMIT");


                // Clear remaining recovery sessions.
                for (
                    const [id, challenge]
                    of recoveryChallenges
                ) {

                    if (
                        challenge.userId === session.userId
                    ) {

                        recoveryChallenges.delete(id);

                    }

                }


                for (
                    const [token, resetSession]
                    of recoveryResetTokens
                ) {

                    if (
                        resetSession.userId === session.userId
                    ) {

                        recoveryResetTokens.delete(token);

                    }

                }


                return res.json({

                    success: true,

                    message:
                        "Your passcode has been updated successfully."

                });

            } catch (error) {

                if (client) {

                    await client.query("ROLLBACK")
                        .catch(() => {});

                }

                console.error(
                    "Passcode reset failed:",
                    error.code || "Server error"
                );

                return res.status(500).json({

                    success: false,

                    message:
                        "Unable to reset your passcode. Please restart recovery."

                });

            } finally {

                if (client) {

                    client.release();

                }

            }

        }

    );

};