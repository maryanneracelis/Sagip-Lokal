const readline = require("readline");
const dotenv = require("dotenv");
const fs = require("fs");
const path = require("path");
const { Pool } = require("pg");

const allowedEnvironments = new Set(["development", "test"]);
if (!allowedEnvironments.has(process.env.NODE_ENV) || process.env.SMS_MODE !== "mock") {
    throw new Error("This runner requires explicit NODE_ENV=development or test and SMS_MODE=mock.");
}

if (!process.env.SAGIP_TEST_DATABASE_URL || !process.env.SAGIP_TEST_OTP_SECRET || process.env.SAGIP_TEST_OTP_SECRET.length < 32) {
    throw new Error("Set a dedicated SAGIP_TEST_DATABASE_URL and a test-only SAGIP_TEST_OTP_SECRET.");
}

let testDatabase;
try {
    testDatabase = new URL(process.env.SAGIP_TEST_DATABASE_URL);
} catch {
    throw new Error("SAGIP_TEST_DATABASE_URL must be a valid PostgreSQL connection URL.");
}
if (!new Set(["postgres:", "postgresql:"]).has(testDatabase.protocol)) {
    throw new Error("SAGIP_TEST_DATABASE_URL must use PostgreSQL.");
}

const testHost = testDatabase.hostname.toLowerCase();
const testName = decodeURIComponent(testDatabase.pathname.replace(/^\//, ""));
if (
    !process.env.SAGIP_TEST_DATABASE_HOST ||
    process.env.SAGIP_TEST_DATABASE_HOST.toLowerCase() !== testHost ||
    !process.env.SAGIP_TEST_DATABASE_NAME ||
    process.env.SAGIP_TEST_DATABASE_NAME !== testName
) {
    throw new Error("The test database URL does not match its explicitly supplied expected host and database name.");
}
if (!testName || testName.length > 63 || /^(postgres|template0|template1)$/i.test(testName)) {
    throw new Error("SAGIP_TEST_DATABASE_NAME must identify a dedicated test database.");
}

const envFile = path.resolve(__dirname, "..", ".env");
if (fs.existsSync(envFile)) {
    const fileEnv = dotenv.parse(fs.readFileSync(envFile));
    const configuredDatabaseUrl = process.env.DATABASE_URL || fileEnv.DATABASE_URL;
    if (configuredDatabaseUrl && sameDatabaseEndpoint(configuredDatabaseUrl, process.env.SAGIP_TEST_DATABASE_URL)) {
        throw new Error("The mock runner refuses to use the configured application database. Supply a separate test database URL.");
    }
    const configuredHost = process.env.DB_HOST || fileEnv.DB_HOST;
    const configuredName = process.env.DB_NAME || fileEnv.DB_NAME;
    if (configuredHost && configuredName &&
        configuredHost.toLowerCase() === testHost && configuredName === testName) {
        throw new Error("The mock runner refuses to use the configured local application database.");
    }
}

// Require an explicitly named isolated database and verify its actual identity
// over a read-only connection before loading the application or opening HTTP.
const preflightPool = new Pool({
    connectionString: process.env.SAGIP_TEST_DATABASE_URL,
    ...(testHost.endsWith(".neon.tech") ? { ssl: { rejectUnauthorized: true } } : {}),
    options: "-c default_transaction_read_only=on",
    connectionTimeoutMillis: 5000
});
preflightPool.query("SELECT current_database() AS database_name, inet_server_addr()::text AS server_address")
    .then(async result => {
        const identity = result.rows[0];
        if (!identity || identity.database_name !== process.env.SAGIP_TEST_DATABASE_NAME) {
            throw new Error("Connected database identity did not match the explicitly supplied test database.");
        }
        if (identity.server_address && !isLoopbackAddress(identity.server_address) && !testHost.endsWith(".neon.tech")) {
            throw new Error("The test database server address could not be confirmed as local.");
        }
        await preflightPool.end();
        startMockServer();
    })
    .catch(async error => {
        await preflightPool.end().catch(() => {});
        // Do not print connection details, which can contain credentials.
        process.stderr.write(`Mock OTP runner refused to start: ${error.message}\n`);
        process.exitCode = 1;
    });

function isLoopbackAddress(address) {
    return address === "127.0.0.1" || address === "::1" || address.startsWith("127.");
}

function sameDatabaseEndpoint(first, second) {
    try {
        const a = new URL(first);
        const b = new URL(second);
        const port = value => value.port || "5432";
        return a.protocol.toLowerCase() === b.protocol.toLowerCase() &&
            a.hostname.toLowerCase() === b.hostname.toLowerCase() &&
            port(a) === port(b) &&
            decodeURIComponent(a.pathname.replace(/^\//, "")) === decodeURIComponent(b.pathname.replace(/^\//, ""));
    } catch {
        return false;
    }
}

// The normal .env DATABASE_URL is never used by this runner.
process.env.DATABASE_URL = process.env.SAGIP_TEST_DATABASE_URL;
process.env.OTP_SECRET = process.env.SAGIP_TEST_OTP_SECRET;
process.env.SAGIP_MOCK_OTP_CONSOLE = "1";

function startMockServer() {
    const { app, pool, consumeMockOtp } = require("../server");
    if (typeof consumeMockOtp !== "function") {
        throw new Error("Mock OTP retrieval was not enabled by the server safety checks.");
    }

    const port = Number(process.env.PORT || 4000);
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
        throw new Error("PORT must be a valid TCP port.");
    }

    const server = app.listen(port, "127.0.0.1", () => {
        process.stdout.write(`Development mock server listening on 127.0.0.1:${port}.\n`);
        process.stdout.write("Type: otp <11-digit-mobile> to consume a captured OTP, or exit.\n");
    });

    const input = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    input.on("line", line => {
        const command = line.trim();
        if (command === "exit") {
            input.close();
            return;
        }

        const match = command.match(/^otp\s+(09\d{9})$/);
        if (!match) {
            process.stdout.write("Use: otp <11-digit-mobile>, or exit.\n");
            return;
        }

        const otp = consumeMockOtp(match[1]);
        process.stdout.write(otp ? `One-time mock OTP: ${otp}\n` : "No unexpired mock OTP is available for that mobile.\n");
    });

    let shuttingDown = false;
    async function shutdown() {
        if (shuttingDown) return;
        shuttingDown = true;
        input.close();
        await new Promise(resolve => server.close(resolve));
        await pool.end();
    }

    input.on("close", () => { void shutdown(); });
    process.on("SIGINT", () => { void shutdown().finally(() => process.exit(0)); });
}
