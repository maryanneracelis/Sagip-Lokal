const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const { once } = require("node:events");
const fs = require("node:fs");
const path = require("node:path");
const { test } = require("node:test");

const url = process.env.SAGIP_FINGERPRINT_FIXTURE_URL;
test("fingerprint setup binds a key to passcode authentication and issues revocable sessions", { skip: !url }, async t => {
    const target = new URL(url);
    assert.equal(target.hostname, "127.0.0.1");
    assert.match(target.pathname, /^\/sagip_fingerprint_test_[a-f0-9]{8}$/);
    t.mock.method(require("dotenv"), "config", () => ({}));
    Object.assign(process.env, {
        DATABASE_URL: url, NODE_ENV: "test", SMS_MODE: "mock",
        OTP_SECRET: "resident-fingerprint-fixture-secret", RESIDENT_FINGERPRINT_DEBUG: "1"
    });
    const { app, pool } = require("../server");
    t.after(() => pool.end());
    for (const name of ["schema.sql", "resident-auth-compatibility.sql", "resident-dispatch-compatibility.sql",
        "resident-fingerprint.sql"]) {
        await pool.query(fs.readFileSync(path.join(__dirname, "..", "db", name), "utf8"));
    }
    const salt = crypto.randomBytes(16);
    const passcode = "012345";
    const hash = salt.toString("hex") + ":" + crypto.scryptSync(passcode, salt, 64).toString("hex");
    const mobileNumber = "09123456789";
    await pool.query(`INSERT INTO public.users
        (first_name, last_name, birthday, mobile_number, is_mobile_verified, passcode_hash, recovery_email)
        VALUES ('Resident','Fixture','1990-01-01',$1,TRUE,$2,'fixture@example.invalid')`, [mobileNumber, hash]);
    const server = app.listen(0, "127.0.0.1");
    t.after(() => new Promise(resolve => server.close(resolve)));
    await once(server, "listening");
    const request = (route, body, token) => fetch(`http://127.0.0.1:${server.address().port}/api/auth/${route}`, {
        method: body === undefined ? "GET" : "POST",
        headers: { "Content-Type": "application/json", ...(token && { Authorization: `Bearer ${token}` }) },
        body: body === undefined ? undefined : JSON.stringify(body)
    });
    const { privateKey, publicKey } = crypto.generateKeyPairSync("ec", { namedCurve: "prime256v1" });
    const sign = value => crypto.sign("sha256", Buffer.from(value), privateKey).toString("base64");
    const encodedKey = publicKey.export({ format: "der", type: "spki" }).toString("base64");
    const passcodeLogin = async () => {
        const response = await request("login", { mobileNumber, passcode });
        assert.equal(response.status, 200);
        return response.json();
    };
    const login = await passcodeLogin();
    const enrollment = { proof: login.fingerprintSetup, publicKey: encodedKey, signature: sign(login.fingerprintSetup) };
    assert.equal((await request("fingerprint/enroll", enrollment)).status, 401);
    assert.equal((await request("fingerprint/enroll", { ...enrollment, signature: sign("wrong") }, login.token)).status, 403);
   
    // Software-generated keys must not pass hardware attestation.
    const enrolled = await request("fingerprint/enroll", enrollment, login.token);
    assert.equal(enrolled.status, 403);

    const rejectedCredentials = await pool.query(
        "SELECT COUNT(*)::int AS count FROM public.resident_fingerprint_credentials"
    );
    assert.equal(rejectedCredentials.rows[0].count, 0);

    // Seed a credential in the isolated test database to test
    // challenge signing, replay protection and credential revocation.
    const credentialId = crypto.randomUUID();

    await pool.query(`
        INSERT INTO public.resident_fingerprint_credentials
            (id, resident_id, public_key, enrollment_session_hash)
        SELECT $1, id, $2, $3
        FROM public.users
        WHERE mobile_number = $4
    `, [
        credentialId,
        encodedKey,
        crypto.randomBytes(32).toString("hex"),
        mobileNumber
    ]);

    assert.equal(
        (await request("fingerprint/enroll", enrollment, login.token)).status,
        403
    );

    assert.equal((await request("logout", {}, login.token)).status, 200);
    const { challenge } = await (await request("fingerprint/challenge", { credentialId })).json();
    const proof = { credentialId, challenge, signature: sign(challenge) };
    assert.equal((await request("fingerprint/login", { credentialId, challenge, success: true })).status, 401);
    const attempts = await Promise.all([request("fingerprint/login", proof), request("fingerprint/login", proof)]);
    assert.deepEqual(attempts.map(response => response.status).sort(), [200, 401]);
    const signedIn = await attempts.find(response => response.ok).json();
    assert.equal((await request("me", undefined, signedIn.token)).status, 200);
    assert.equal((await request("fingerprint/enroll", enrollment, signedIn.token)).status, 403);

    const revokedChallenge = await (await request("fingerprint/challenge", { credentialId })).json();
    await pool.query("UPDATE public.users SET account_status = 'deactivated' WHERE mobile_number = $1", [mobileNumber]);
    assert.equal((await request("fingerprint/login", {
        credentialId, challenge: revokedChallenge.challenge, signature: sign(revokedChallenge.challenge)
    })).status, 401);
    await pool.query("UPDATE public.users SET account_status = 'active' WHERE mobile_number = $1", [mobileNumber]);
    assert.equal((await request("fingerprint/challenge", { credentialId })).status, 401);
    process.env.RESIDENT_FINGERPRINT_DEBUG = "0";
    assert.equal((await request("fingerprint/challenge", { credentialId })).status, 404);
    assert.equal((await passcodeLogin()).fingerprintSetup, undefined);
});
