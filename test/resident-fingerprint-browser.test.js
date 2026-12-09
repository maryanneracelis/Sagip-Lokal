const assert = require("node:assert/strict");
const path = require("node:path");
const { test } = require("node:test");

const browserModule = process.env.SAGIP_PLAYWRIGHT_MODULE;
const browserBinary = process.env.SAGIP_BROWSER_BINARY;
test("fingerprint opt-in and sign-in preserve the passcode fallback", {
    skip: !browserModule || !browserBinary, timeout: 60_000
}, async t => {
    const { chromium } = require(browserModule);
    const browser = await chromium.launch({ executablePath: browserBinary, args: ["--no-sandbox"] });
    t.after(() => browser.close());
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
    page.setDefaultTimeout(8000);
    await page.addInitScript(() => {
        window.SAGIP_API_BASE_URL = location.origin;
        window.fingerprintState = { availability: "ready" };
        window.Capacitor = {
            getPlatform: () => "android",
            Plugins: { ResidentFingerprint: {
                status: async () => ({ ...window.fingerprintState, credentialId: localStorage.getItem("fixtureCredential"),
                    mobileNumber: localStorage.getItem("fixtureMobile") }),
                create: async () => ({ publicKey: "mock-public-key", signature: "mock-enrollment-signature" }),
                completeSetup: async ({ credentialId, mobileNumber }) => {
                    localStorage.setItem("fixtureCredential", credentialId);
                    localStorage.setItem("fixtureMobile", mobileNumber);
                },
                sign: async () => {
                    const code = window.fingerprintState.error;
                    if (code) throw Object.assign(new Error("Native fixture failure"), { code });
                    return { signature: "mock-login-signature" };
                },
                forget: async () => localStorage.removeItem("fixtureCredential")
            } }
        };
    });
    const origin = "https://sagip.test";
    let enrollments = 0;
    let fingerprintLogins = 0;
    await page.route("**/*", async route => {
        const url = new URL(route.request().url());
        if (url.origin !== origin) return route.abort();
        if (url.pathname === "/index.html") return route.fulfill({ contentType: "text/html", body: "<h1>Signed in</h1>" });
        if (url.pathname === "/api/auth/login") return route.fulfill({ json: {
            success: true, token: "passcode-session", language: "en", fingerprintSetup: "a".repeat(64)
        } });
        if (url.pathname === "/api/auth/me") {
            const authorization =
                route.request().headers().authorization;

            if (![
                "Bearer passcode-session",
                "Bearer fingerprint-session"
            ].includes(authorization)) {
                return route.fulfill({
                    status: 401,
                    json: { success: false }
                });
            }

            return route.fulfill({
                json: {
                    success: true,
                    authenticated: true,
                    user: {
                        id: "101",
                        role: "resident",
                        firstName: "Test",
                        lastName: "Resident",
                        mobileNumber: "09123456789",
                        recoveryEmail: "resident@example.com",
                        barangay: "Yakal"
                    }
                }
            });
        }

        if (url.pathname === "/api/auth/logout") {
            return route.fulfill({
                json: { success: true }
            });
        }

        if (url.pathname === "/api/auth/fingerprint/enroll") {
            enrollments++;
            assert.equal(route.request().headers().authorization, "Bearer passcode-session");
            assert.equal(route.request().postDataJSON().signature, "mock-enrollment-signature");
            return route.fulfill({ json: { success: true, credentialId: "fixture-key" } });
        }
        if (url.pathname === "/api/auth/fingerprint/challenge") {
            return route.fulfill({ json: { success: true, challenge: "b".repeat(64) } });
        }
        if (url.pathname === "/api/auth/fingerprint/login") {
            fingerprintLogins++;
            assert.equal(route.request().postDataJSON().signature, "mock-login-signature");
            return route.fulfill({ json: { success: true, token: "fingerprint-session", language: "en" } });
        }
        if (!/^\/[a-z-]+\.(html|css|js)$/.test(url.pathname)) return route.abort();
        return route.fulfill({ path: path.join(__dirname, "..", url.pathname) });
    });
    const loginScreen = async () => {
        await page.goto(origin + "/login.html?view=get-started");
        await page.getByRole("button", { name: "I already have an account" }).click();
    };
    async function passcode() {
        await page.locator("#login-mobile-number").fill("09123456789");
        await page.locator("#login-passcode").fill("012345");
        await page.locator("#login-submit").click();
    }
    const button = page.locator("#login-fingerprint");
    const alert = page.locator("#app-alert-modal");
    await loginScreen();
    for (const [availability, expected] of [["unsupported", /unavailable/], ["not-enrolled", /No fingerprint is enrolled/]]) {
        await page.evaluate(value => { window.fingerprintState.availability = value; }, availability);
        await button.click();
        await alert.waitFor();
        assert.match(await alert.textContent(), expected);
        await page.locator("#app-alert-ok").click();
    }
    await page.evaluate(() => { window.fingerprintState.availability = "ready"; });
    await passcode();
    await page.getByRole("button", { name: "Not now" }).click();
    await page.waitForURL("**/index.html");
    assert.equal(enrollments, 0);
    await loginScreen();
    await passcode();
    await page.getByRole("button", { name: "Enable", exact: true }).click();
    await page.waitForURL("**/index.html");
    assert.equal(enrollments, 1);
    await loginScreen();
    await page.evaluate(() => { window.fingerprintState.error = "FINGERPRINT_CANCELED"; });
    await button.click();
    await page.waitForFunction(() => !document.getElementById("login-fingerprint").disabled);
    assert.equal(fingerprintLogins, 0);
    assert.equal(await alert.isVisible(), false);
    await page.evaluate(() => { window.fingerprintState.error = "FINGERPRINT_FAILED"; });
    await button.click();
    await alert.waitFor();
    assert.match(await alert.textContent(), /could not be completed/);
    await page.locator("#app-alert-ok").click();
    await page.evaluate(() => { delete window.fingerprintState.error; });
    await button.click();
    await page.waitForURL("**/index.html");
    assert.equal(fingerprintLogins, 1);
});
