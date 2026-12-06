const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs/promises");
const path = require("node:path");
const { once } = require("node:events");
const { test } = require("node:test");
const { version: termsVersion } = require("../registration-terms");

const fixtureUrl = process.env.SAGIP_REGISTRATION_FIXTURE_URL;

test("registration rolls back with missing terms columns and succeeds after migration", { skip: !fixtureUrl }, async t => {
    const url = new URL(fixtureUrl);
    assert.equal(url.hostname, "127.0.0.1");
    assert.match(url.pathname, /^\/sagip_registration_test_[a-f0-9]{8}$/);
    t.mock.method(require("dotenv"), "config", () => ({}));
    t.mock.method(require("axios"), "post", async () => assert.fail("Unexpected live SMS"));
    const emailDelivery = require("../email-delivery");
    let emailOtp;
    t.mock.method(emailDelivery, "isConfigured", () => true);
    t.mock.method(emailDelivery, "sendEmail", async ({ text }) => {
        emailOtp = text.match(/\b[0-9]{6}\b/)[0];
    });
    Object.assign(process.env, {
        DATABASE_URL: fixtureUrl,
        SAGIP_TEST_DATABASE_URL: fixtureUrl,
        SAGIP_MOCK_OTP_CONSOLE: "1",
        NODE_ENV: "test",
        SMS_MODE: "mock",
        OTP_SECRET: "local-registration-fixture-secret"
    });

    const { app, pool, consumeMockOtp } = require("../server");
    const { LOCATION_SETTINGS } = require("../config");
    t.after(() => pool.end());
    const migrate = async name => pool.query(await fs.readFile(path.join(__dirname, "../db", name), "utf8"));
    for (const migration of ["schema.sql", "resident-auth-compatibility.sql", "resident-dispatch-compatibility.sql"]) {
        await migrate(migration);
    }
    const server = app.listen(0, "127.0.0.1");
    t.after(() => new Promise(resolve => server.close(resolve)));
    await once(server, "listening");
    async function post(endpoint, body) {
        const response = await fetch(`http://127.0.0.1:${server.address().port}/api/auth/${endpoint}`, {
            method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body)
        });
        return { status: response.status, body: await response.json() };
    }

    const mobileNumber = "09234567890";
    const email = "registration@example.invalid";
    const passcode = "023456";
    const details = {
        firstName: "Resident", lastName: "Fixture", birthday: "1990-01-01",
        barangay: "Barangay " + LOCATION_SETTINGS.barangay, phase: LOCATION_SETTINGS.phase,
        streetNumber: "Block 03 Lot 4", mobileNumber, termsVersion
    };
    const emailRequest = await post("email/send-otp", { registration: true, email });
    assert.equal(emailRequest.status, 200);
    const emailEnrollmentToken = emailRequest.body.enrollmentToken;
    assert.equal((await post("email/verify-otp", { enrollmentToken: emailEnrollmentToken, otp: emailOtp })).status, 200);
    assert.equal((await post("send-otp", details)).status, 200);
    const proofRequest = await post("verify-otp", {
        mobileNumber, otp: consumeMockOtp(mobileNumber), confirmOnly: true, termsVersion
    });
    assert.equal(proofRequest.status, 200);
    const completion = {
        mobileNumber, passcode, registrationProof: proofRequest.body.registrationProof,
        emailEnrollmentToken, termsVersion, language: "tl"
    };

    const failed = await post("verify-otp", completion);
    assert.equal(failed.status, 503);
    assert.equal(failed.body.code, "REGISTRATION_UNAVAILABLE");
    assert.equal(await pool.query("SELECT id FROM public.users WHERE mobile_number = $1", [mobileNumber]).then(r => r.rowCount), 0);
    assert.equal(await pool.query("SELECT 1 FROM public.registration_otps WHERE mobile_number = $1", [mobileNumber]).then(r => r.rowCount), 1);

    await migrate("resident-terms-acceptance.sql");
    await migrate("resident-terms-acceptance.sql");
    const retries = await Promise.all([post("verify-otp", completion), post("verify-otp", completion)]);
    assert.deepEqual(retries.map(result => result.status).sort((a, b) => a - b), [201, 400]);
    const { rows: [resident] } = await pool.query(`
        SELECT passcode_hash, street_number, terms_version, terms_accepted_at, settings_language, recovery_email
        FROM public.users WHERE mobile_number = $1
    `, [mobileNumber]);
    assert.deepEqual([resident.street_number, resident.terms_version, resident.settings_language, resident.recovery_email],
        [details.streetNumber, termsVersion, "tl", email]);
    assert.ok(resident.terms_accepted_at instanceof Date);
    const [salt, hash] = resident.passcode_hash.split(":");
    assert.equal(hash, crypto.scryptSync(passcode, Buffer.from(salt, "hex"), 64).toString("hex"));
    assert.equal((await post("login", { mobileNumber, passcode })).status, 200);
});
