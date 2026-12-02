"use strict";

const assert = require("node:assert/strict");
const { test } = require("node:test");
const express = require("express");
const { google } = require("googleapis");
const { isConfigured, sendEmail } = require("../email-delivery");
const registerEmailEnrollment = require("../email-enrollment");
const registerRecoveryRoutes = require("../recovery-routes");
const registerSettingsRoutes = require("../settings-routes");

const credentials = {
    EMAIL_USER: "sender@example.invalid",
    GMAIL_CLIENT_ID: "fixture-client-id",
    GMAIL_CLIENT_SECRET: "fixture-client-secret",
    GMAIL_REFRESH_TOKEN: "fixture-refresh-token",
    OTP_SECRET: "fixture-only-email-test-secret"
};
const destination = "resident@example.invalid";

function mockGmail(t, send) {
    for (const [key, value] of Object.entries(credentials)) {
        const previous = process.env[key];
        process.env[key] = value;
        t.after(() => {
            if (previous === undefined) delete process.env[key];
            else process.env[key] = previous;
        });
    }
    return t.mock.method(google, "gmail", ({ version, auth }) => {
        assert.equal(version, "v1");
        assert.equal(auth.credentials.refresh_token, credentials.GMAIL_REFRESH_TOKEN);
        return { users: { messages: { send } } };
    });
}

test("Gmail delivers buffered MIME and uses the API response ID", async t => {
    const gmail = mockGmail(t, async ({ userId, requestBody }) => {
        assert.equal(userId, "me");
        assert.match(requestBody.raw, /^[A-Za-z0-9_-]+$/);
        const message = Buffer.from(requestBody.raw, "base64url").toString();
        assert.match(message, /From: Sagip Lokal <sender@example\.invalid>\r\n/);
        assert.match(message, /To: resident@example\.invalid\r\n/);
        assert.match(message, /Subject: Verification\r\n/);
        assert.match(message, /Content-Type: text\/plain/);
        assert.match(message, /Content-Type: text\/html/);
        assert.match(message, /verification fixture/);
        return { data: { id: "gmail-fixture-id" } };
    });
    assert.equal(isConfigured(), true);
    assert.deepEqual(await sendEmail({
        to: destination, subject: "Verification",
        text: "verification fixture", html: "<p>verification fixture</p>"
    }), { id: "gmail-fixture-id" });
    assert.equal(gmail.mock.callCount(), 1);
});

test("missing Gmail configuration stops delivery before contacting the API", async t => {
    const gmail = mockGmail(t, async () => assert.fail("Unexpected API call"));
    process.env.GMAIL_REFRESH_TOKEN = " ";
    assert.equal(isConfigured(), false);
    await assert.rejects(sendEmail({ to: destination }), /Gmail API is not configured/);
    assert.equal(gmail.mock.callCount(), 0);
});

test("missing Gmail IDs and provider errors produce the same sanitized failure", async t => {
    let providerError = false;
    mockGmail(t, async () => {
        if (providerError) throw new Error("private provider response");
        return { data: {}, accepted: [destination] };
    });
    const email = { to: destination, subject: "Verification", text: "Fixture" };
    for (const simulateProviderError of [false, true]) {
        providerError = simulateProviderError;
        await assert.rejects(sendEmail(email), {
            code: "GMAIL_DELIVERY_FAILED", message: "Gmail email delivery failed."
        });
    }
});

test("enrollment, recovery and Settings send and verify OTPs through the shared module", { timeout: 5000 }, async t => {
    const sent = [];
    let acceptEmail = true;
    let signalRecoverySend;
    const recoverySent = new Promise(resolve => { signalRecoverySend = resolve; });
    mockGmail(t, async ({ requestBody: { raw } }) => {
        const mime = Buffer.from(raw, "base64url").toString();
        sent.push(mime);
        if (mime.includes("Subject: Sagip Lokal Passcode Verification")) signalRecoverySend();
        return { data: acceptEmail ? { id: "gmail-fixture-id" } : {} };
    });

    const app = express();
    app.use(express.json());
    const passthrough = (_req, _res, next) => next();
    const rateLimit = () => passthrough;
    const smsDelivery = { sendOtpSms: () => assert.fail("Unexpected SMS send") };
    const user = { id: 1, passcode_hash: "test-hash", recovery_email: destination };
    const pool = {
        async connect() { return this; },
        release() {},
        async query(sql, values) {
            const query = sql.replace(/\s+/g, " ").trim();
            if (/^SELECT (id, )?passcode_hash/.test(query)) return { rows: [user] };
            if (query.includes("id <>")) return { rowCount: 0 };
            if (query.includes('"recoveryEmail"')) return { rows: [{ recoveryEmail: user.recovery_email }] };
            if (query.startsWith("UPDATE public.users SET recovery_email =")) {
                user.recovery_email = values[0];
                return {};
            }
            if (/^(BEGIN|COMMIT|ROLLBACK|DELETE FROM public.account_sessions)/.test(query)) return {};
            throw new Error("Unexpected query in email delivery test");
        }
    };
    registerEmailEnrollment({ app, pool, rateLimit });
    registerRecoveryRoutes({ app, pool, rateLimit, smsDelivery });
    registerSettingsRoutes({
        app, pool, rateLimit, smsDelivery,
        requireAuth: (req, _res, next) => { req.auth = { userId: user.id }; next(); },
        requireResident: passthrough,
        verifyPasscode: async passcode => passcode === "12345"
    });
    const server = app.listen(0, "127.0.0.1");
    t.after(() => server.close());
    await new Promise((resolve, reject) => server.once("listening", resolve).once("error", reject));

    async function post(path, payload) {
        const response = await fetch("http://127.0.0.1:" + server.address().port + path, {
            method: "POST",
            headers: { "Content-Type": "application/json", Authorization: "Bearer fixture-session" },
            body: JSON.stringify(payload)
        });
        return { status: response.status, ...(await response.json()) };
    }

    const enrollment = await post("/api/auth/email/send-otp", { registration: true, email: destination });
    assert.equal(enrollment.status, 200);
    assert.match(sent[0], /Subject: Sagip Lokal Email Verification/);
    const enrollOtp = sent[0].match(/verification code is:\r\n\r\n(\d{6})/i)[1];
    const verified = await post("/api/auth/email/verify-otp", {
        enrollmentToken: enrollment.enrollmentToken, otp: enrollOtp
    });
    assert.equal(verified.status, 200);

    const recovery = await post("/api/auth/recovery/send-otp", { method: "email", destination });
    assert.equal(recovery.status, 200);
    await recoverySent;
    assert.match(sent[1], /Subject: Sagip Lokal Passcode Verification/);
    const recoveryOtp = sent[1].match(/verification code is: (\d{6})/i)[1];
    const recovered = await post("/api/auth/recovery/verify-otp", {
        challengeId: recovery.challengeId, otp: recoveryOtp
    });
    assert.equal(recovered.status, 200);
    assert.equal(typeof recovered.resetToken, "string");

    const newEmail = "updated@example.invalid";
    const settings = { kind: "email", destination: newEmail, currentPasscode: "12345" };
    acceptEmail = false;
    assert.equal((await post("/api/settings/send-otp", settings)).status, 503);
    acceptEmail = true;
    const change = await post("/api/settings/send-otp", settings);
    assert.equal(change.status, 200);
    assert.match(sent[3], /Verify your new recovery email/);
    const settingsOtp = sent[3].match(/verification code is (\d{6})/i)[1];
    const changed = await post("/api/settings/verify-otp", {
        kind: "email", challengeId: change.challengeId, otp: settingsOtp
    });
    assert.equal(changed.status, 200);
    assert.equal(changed.profile.recoveryEmail, newEmail);
});
