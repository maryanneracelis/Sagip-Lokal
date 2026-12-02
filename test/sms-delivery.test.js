const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const path = require("node:path");
const test = require("node:test");
const { createSmsDelivery } = require("../sms-delivery");

test("mock mode captures OTP for one local consumption and never calls the provider", async () => {
    let providerCalls = 0;
    const sms = createSmsDelivery({
        mode: "mock",
        nodeEnv: "test",
        captureMockOtp: true,
        sendProvider: async () => { providerCalls += 1; }
    });

    const result = await sms.sendOtpSms("09123456789", "54321");
    assert.deepEqual(result, { accepted: true, provider: "mock" });
    assert.equal(providerCalls, 0);
    assert.equal(sms.consumeMockOtp("09123456789"), "54321");
    assert.equal(sms.consumeMockOtp("09123456789"), null);
});

test("mock OTP captures are independent by mobile and consumed only once", async () => {
    const sms = createSmsDelivery({ mode: "mock", nodeEnv: "development", captureMockOtp: true });
    await sms.sendOtpSms("09111111111", "10001");
    await sms.sendOtpSms("09222222222", "20002");

    assert.equal(sms.consumeMockOtp("09111111111"), "10001");
    assert.equal(sms.consumeMockOtp("09111111111"), null);
    assert.equal(sms.consumeMockOtp("09222222222"), "20002");
});

test("mock mode does not retain an OTP unless the local capture helper is explicitly enabled", async () => {
    const sms = createSmsDelivery({ mode: "mock", nodeEnv: "development" });
    await sms.sendOtpSms("09123456789", "54321");
    assert.throws(() => sms.consumeMockOtp("09123456789"), /unavailable/i);
});

test("mock mode fails closed without explicit development or test environment", () => {
    assert.throws(() => createSmsDelivery({ mode: "mock", nodeEnv: undefined }), /only available/i);
    assert.throws(() => createSmsDelivery({ mode: "mock", nodeEnv: "production" }), /only available/i);
});

test("local mock runner refuses production mode before loading the server", () => {
    const runner = path.join(__dirname, "..", "scripts", "mock-otp-server.js");
    const result = spawnSync(process.execPath, [runner], {
        encoding: "utf8",
        env: { ...process.env, NODE_ENV: "production", SMS_MODE: "mock" }
    });

    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /requires explicit NODE_ENV/i);
    assert.doesNotMatch(result.stdout + result.stderr, /\b\d{5}\b/);
});

test("local mock runner refuses to start when its isolated database is not explicitly configured", () => {
    const runner = path.join(__dirname, "..", "scripts", "mock-otp-server.js");
    const env = { ...process.env, NODE_ENV: "test", SMS_MODE: "mock" };
    delete env.SAGIP_TEST_DATABASE_URL;
    delete env.SAGIP_TEST_DATABASE_HOST;
    delete env.SAGIP_TEST_DATABASE_NAME;
    delete env.SAGIP_TEST_OTP_SECRET;
    const result = spawnSync(process.execPath, [runner], { encoding: "utf8", env });

    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /dedicated SAGIP_TEST_DATABASE_URL/i);
    assert.doesNotMatch(result.stdout + result.stderr, /postgres(?:ql)?:\/\/[^\s]+/i);
});

test("local mock runner refuses a test URL that points at the configured application database", () => {
    const runner = path.join(__dirname, "..", "scripts", "mock-otp-server.js");
    const url = "postgresql://tester:secret@db.example.test:5432/sagip_test";
    const result = spawnSync(process.execPath, [runner], {
        encoding: "utf8",
        env: {
            ...process.env,
            NODE_ENV: "test",
            SMS_MODE: "mock",
            SAGIP_TEST_DATABASE_URL: url,
            SAGIP_TEST_DATABASE_HOST: "db.example.test",
            SAGIP_TEST_DATABASE_NAME: "sagip_test",
            SAGIP_TEST_OTP_SECRET: "x".repeat(32),
            DATABASE_URL: "postgresql://app:other@db.example.test:5432/sagip_test?sslmode=require"
        }
    });

    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /configured application database/i);
    assert.doesNotMatch(result.stdout + result.stderr, /secret|postgres(?:ql)?:\/\/[^\s]+/i);
});

test("live mode passes through to a mocked provider and exposes no captured OTP", async () => {
    const calls = [];
    const providerResult = { accepted: true, provider: "test-double" };
    const sms = createSmsDelivery({
        mode: "live",
        nodeEnv: "test",
        sendProvider: async (...args) => {
            calls.push(args);
            return providerResult;
        }
    });

    assert.equal(await sms.sendOtpSms("09123456789", "12345"), providerResult);
    assert.deepEqual(calls, [["09123456789", "12345"]]);
    assert.throws(() => sms.consumeMockOtp("09123456789"), /unavailable/i);
});

test("live provider errors propagate without enabling mock behavior", async () => {
    const sms = createSmsDelivery({
        mode: "live",
        nodeEnv: "test",
        sendProvider: async () => { throw new Error("provider test failure"); }
    });

    await assert.rejects(sms.sendOtpSms("09123456789", "12345"), /provider test failure/);
});
