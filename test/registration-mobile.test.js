const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const { once } = require("node:events");
const { test } = require("node:test");
const { Pool } = require("pg");
const { version: termsVersion } = require("../registration-terms");

const accepted = ["09123456789", "639123456789", "+639123456789", "9123456789", "  +639123456789  "];
const rejected = ["0912345678", "09x123456789", "+63639123456789", "+6309123456789", "09123 456789", 9123456789];

test("browser registration accepts only complete Philippine mobile formats", () => {
    const window = {};
    vm.runInNewContext(fs.readFileSync(require.resolve("../registration-mobile"), "utf8"), { window });

    for (const value of accepted) assert.equal(window.normalizeRegistrationMobile(value), "09123456789");
    for (const value of rejected) assert.equal(window.normalizeRegistrationMobile(value), null);
});

test("complaint contact requires exactly 11 local digits, including the leading zero", () => {
    const { isLocal } = require("../registration-mobile");
    for (const number of ["09123456789", "09987654321"]) assert.equal(isLocal(number), true);
    for (const number of ["0912345678", "091234567890", "08123456789", "09abcdefgh9", "", 9123456789, "+639123456789"]) {
        assert.equal(isLocal(number), false);
    }
});

test("registration OTP requests, resend and verification share one canonical number", async t => {
    t.mock.method(require("dotenv"), "config", () => ({}));
    const databaseUrl = "postgresql://127.0.0.1/registration_test";
    Object.assign(process.env, {
        NODE_ENV: "test",
        SMS_MODE: "mock",
        SAGIP_MOCK_OTP_CONSOLE: "1",
        DATABASE_URL: databaseUrl,
        SAGIP_TEST_DATABASE_URL: databaseUrl,
        OTP_SECRET: "fixture-only-registration-test-secret"
    });

    t.mock.method(require("axios"), "post", async () => assert.fail("Unexpected live SMS delivery"));
    const emailDelivery = require("../email-delivery");
    let emailOtp;
    t.mock.method(emailDelivery, "isConfigured", () => true);
    t.mock.method(emailDelivery, "sendEmail", async ({ text }) => {
        emailOtp = text.match(/\b\d{6}\b/)[0];
    });

    const canonical = "09123456789";
    let pending;
    const registered = new Set(["09123456780"]);
    t.mock.method(Pool.prototype, "query", async (sql, params) => {
        const [mobile] = params;
        assert.match(mobile, /^09\d{9}$/);
        if (sql.includes("FROM users")) return { rows: registered.has(mobile) ? [{ id: 1 }] : [] };
        if (sql.includes("SELECT last_sent_at")) return { rows: pending ? [pending] : [] };
        assert.match(sql, /INSERT INTO registration_otps/);
        assert.equal(mobile, canonical);
        const [, first_name, last_name, birthday, barangay, phase, street_number, otp_hash] = params;
        pending = {
            first_name, last_name, birthday, barangay, phase, street_number, otp_hash,
            attempts: 0, is_valid: true, last_sent_at: new Date()
        };
        return { rows: [] };
    });
    t.mock.method(Pool.prototype, "connect", async () => ({
        release() {},
        async query(sql, params) {
            if (["BEGIN", "COMMIT", "ROLLBACK"].includes(sql)) return { rows: [] };
            if (sql.includes("INSERT INTO public.users")) {
                assert.equal(params[3], canonical);
                assert.equal(params[8], "Block 02 Lot 12");
                assert.equal(params[10], termsVersion);
                assert.match(sql, /terms_accepted_at/);
                registered.add(params[3]);
                return { rows: [{ id: 2 }] };
            }
            assert.equal(params[0], canonical);
            if (sql.includes("FOR UPDATE")) return { rows: pending ? [pending] : [] };
            if (sql.includes("SET attempts")) {
                pending.attempts += 1;
                return { rows: [pending] };
            }
            if (sql.includes("SET otp_hash")) {
                pending.otp_hash = params[1];
                pending.attempts = 0;
                return { rows: [] };
            }
            assert.match(sql, /DELETE FROM public.registration_otps/);
            pending = undefined;
            return { rows: [] };
        }
    }));

    const { app, consumeMockOtp } = require("../server");
    const { LOCATION_SETTINGS } = require("../config");
    const server = app.listen(0, "127.0.0.1");
    t.after(() => new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve())));
    await once(server, "listening");

    async function post(route, body, expectedStatus) {
        const response = await fetch(`http://127.0.0.1:${server.address().port}/api/auth/${route}`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(body)
        });
        const result = await response.json();
        assert.equal(response.status, expectedStatus, result.message);
        return result;
    }

    const details = {
        firstName: "Test", lastName: "Resident", birthday: "2000-01-01",
        barangay: "Barangay " + LOCATION_SETTINGS.barangay, phase: LOCATION_SETTINGS.phase, streetNumber: "Block 02 Lot 12", termsVersion
    };
    const send = (mobileNumber, status) => post("send-otp", { ...details, mobileNumber }, status);

    await send("0912345678", 400);
    await send("09x123456789", 400);
    const underage = await post("send-otp", { ...details, mobileNumber: "09123456781", birthday: "2020-01-01" }, 400);
    assert.equal(underage.code, "AGE_REQUIREMENT");
    await post("send-otp", { ...details, mobileNumber: "09123456782", streetNumber: "Block X Lot 12" }, 400);
    await send("+639123456780", 400);
    await send("09123456780", 409);
    await send("09123456789", 200);
    assert.match(consumeMockOtp(canonical), /^\d{5}$/);
    const earlyResend = await send("09123456789", 429);
    assert.match(earlyResend.message, /Please wait/);
    pending.last_sent_at = new Date(Date.now() - 61_000);
    await send("09123456789", 200);
    const otp = consumeMockOtp(canonical);
    assert.match(otp, /^\d{5}$/);
    const limited = await send("09123456789", 429);
    assert.match(limited.message, /Too many verification requests for this number/);

    const { enrollmentToken } = await post("email/send-otp", {
        registration: true, email: "resident@example.invalid"
    }, 200);
    await post("email/verify-otp", { enrollmentToken, otp: emailOtp }, 200);
    const verify = (mobileNumber, code, status) => post("verify-otp", {
        mobileNumber, otp: code, passcode: "012345", emailEnrollmentToken: enrollmentToken, termsVersion
    }, status);

    const incorrect = await verify(canonical, otp === "00000" ? "00001" : "00000", 400);
    assert.match(incorrect.message, /Attempts remaining: 4/);
    const confirmation = await post("verify-otp", {
        mobileNumber: canonical, otp, confirmOnly: true, termsVersion
    }, 200);
    assert.match(confirmation.registrationProof, /^[A-Za-z0-9_-]{43}$/);
    assert.equal(registered.has(canonical), false);
    await post("verify-otp", {
        mobileNumber: canonical, registrationProof: confirmation.registrationProof,
        passcode: "012345", emailEnrollmentToken: enrollmentToken, termsVersion
    }, 201);
    assert.equal(pending, undefined);
    assert.equal(registered.has(canonical), true);
});
