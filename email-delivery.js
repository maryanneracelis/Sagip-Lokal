const { google } = require("googleapis");
const nodemailer = require("nodemailer");

function isConfigured() {
    return ["EMAIL_USER", "GMAIL_CLIENT_ID", "GMAIL_CLIENT_SECRET", "GMAIL_REFRESH_TOKEN"]
        .every(name => Boolean(process.env[name]?.trim()));
}

async function sendEmail({ to, subject, text, html }) {

    if (!isConfigured()) {
        throw new Error("Gmail API is not configured.");
    }

    try {

        const oauth2Client = new google.auth.OAuth2(
            process.env.GMAIL_CLIENT_ID,
            process.env.GMAIL_CLIENT_SECRET
        );

        oauth2Client.setCredentials({
            refresh_token: process.env.GMAIL_REFRESH_TOKEN
        });

        const gmail = google.gmail({
            version: "v1",
            auth: oauth2Client
        });

        // Generate the email without using SMTP.
        const transporter = nodemailer.createTransport({
            streamTransport: true,
            buffer: true,
            newline: "windows"
        });

        const email = await transporter.sendMail({
            from: `"Sagip Lokal" <${process.env.EMAIL_USER}>`,
            to,
            subject,
            text,
            html
        });

        // Convert the email into Gmail API format.
        const raw = email.message.toString("base64url");

        // Send through HTTPS.
        const result = await gmail.users.messages.send({
            userId: "me",
            requestBody: {
                raw
            }
        }, { timeout: 20000, retry: false });

        if (typeof result.data?.id !== "string" || !result.data.id.trim()) {
            throw new Error("Email was not accepted.");
        }

        return {
            id: result.data.id
        };

    } catch {

        const safeError = new Error("Gmail email delivery failed.");

        safeError.code = "GMAIL_DELIVERY_FAILED";

        throw safeError;

    }

}

module.exports = {
    sendEmail,
    isConfigured
};