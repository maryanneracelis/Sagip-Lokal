const { google } = require("googleapis");
const nodemailer = require("nodemailer");

// =========================================
// CHECK GMAIL API CONFIGURATION
// =========================================

function isConfigured() {
    return [
        "EMAIL_USER",
        "GMAIL_CLIENT_ID",
        "GMAIL_CLIENT_SECRET",
        "GMAIL_REFRESH_TOKEN"
    ].every(name => Boolean(process.env[name]?.trim()));
}


// =========================================
// GMAIL API EMAIL DELIVERY
// =========================================

async function sendEmail({ to, subject, text, html }) {

    if (!isConfigured()) {

        const missingVariables = [
            "EMAIL_USER",
            "GMAIL_CLIENT_ID",
            "GMAIL_CLIENT_SECRET",
            "GMAIL_REFRESH_TOKEN"
        ].filter(name => !process.env[name]?.trim());

        console.error(
            "[GMAIL] Missing environment variables:",
            missingVariables
        );

        throw new Error("Gmail API is not configured.");

    }

    let stage = "OAuth configuration";

    try {

        const oauth2Client = new google.auth.OAuth2(
            process.env.GMAIL_CLIENT_ID.trim(),
            process.env.GMAIL_CLIENT_SECRET.trim()
        );

        oauth2Client.setCredentials({
            refresh_token:
                process.env.GMAIL_REFRESH_TOKEN.trim()
        });

        const gmail = google.gmail({
            version: "v1",
            auth: oauth2Client
        });


        // =========================================
        // GENERATE EMAIL WITHOUT SMTP
        // =========================================

        stage = "Email generation";

        const transporter = nodemailer.createTransport({
            streamTransport: true,
            buffer: true,
            newline: "windows"
        });

        const email = await transporter.sendMail({
            from: `"Sagip Lokal" <${process.env.EMAIL_USER.trim()}>`,
            to,
            subject,
            text,
            html
        });


        // =========================================
        // CONVERT EMAIL INTO GMAIL API FORMAT
        // =========================================

        const raw = email.message.toString("base64url");


        // =========================================
        // SEND EMAIL THROUGH HTTPS
        // =========================================

        stage = "Gmail API request";

        const result = await gmail.users.messages.send(
            {
                userId: "me",
                requestBody: {
                    raw
                }
            },
            {
                timeout: 20000,
                retry: false
            }
        );


        // =========================================
        // CHECK EMAIL RESPONSE
        // =========================================

        stage = "Gmail API response";

        if (
            typeof result.data?.id !== "string" ||
            !result.data.id.trim()
        ) {
            throw new Error("Email was not accepted.");
        }

        console.log(
            "[GMAIL] Email accepted successfully by Gmail API."
        );

        return {
            id: result.data.id
        };

    } catch (error) {

        // =========================================
        // SAFE GMAIL API ERROR DIAGNOSTICS
        // =========================================

        const googleError = error.response?.data?.error;

        const reason =
            typeof googleError === "string"
                ? googleError
                : googleError?.errors?.[0]?.reason ||
                  googleError?.status ||
                  null;

        // Only allow recognized error identifiers.
        const knownReasons = [
            "invalid_grant",
            "invalid_client",
            "invalid_scope",
            "invalid_request",
            "unauthorized_client",
            "access_denied",
            "insufficientPermissions",
            "accessNotConfigured",
            "authError",
            "forbidden",
            "rateLimitExceeded",
            "userRateLimitExceeded",
            "dailyLimitExceeded",
            "SERVICE_DISABLED",
            "PERMISSION_DENIED",
            "UNAUTHENTICATED",
            "INVALID_ARGUMENT",
            "RESOURCE_EXHAUSTED"
        ];

        const knownCodes = [
            "ETIMEDOUT",
            "ECONNRESET",
            "ECONNREFUSED",
            "ENOTFOUND",
            "EAI_AGAIN",
            "ABORT_ERR"
        ];

        console.error("[GMAIL] Delivery diagnostic:", {
            stage,
            status: Number.isInteger(error.response?.status)
                ? error.response.status
                : Number.isInteger(error.code)
                    ? error.code
                    : null,

            code: knownCodes.includes(error.code)
                ? error.code
                : null,

            reason: knownReasons.includes(reason)
                ? reason
                : "Unknown or unlisted error"
        });


        // =========================================
        // RETURN SAFE ERROR TO EXISTING OTP ROUTES
        // =========================================

        const safeError = new Error(
            "Gmail email delivery failed."
        );

        safeError.code = "GMAIL_DELIVERY_FAILED";
        const status = error.response?.status;
        if (Number.isInteger(status)) safeError.response = { status };
        safeError.retryable = status === 429 || ["rateLimitExceeded", "userRateLimitExceeded"].includes(reason) ||
            (stage === "OAuth configuration" && (status >= 500 || knownCodes.includes(error.code)));

        throw safeError;

    }

}


// =========================================
// EXPORT EMAIL DELIVERY FUNCTIONS
// =========================================

module.exports = {
    sendEmail,
    isConfigured
};