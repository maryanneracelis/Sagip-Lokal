const assert = require("node:assert/strict");
const path = require("node:path");
const { test } = require("node:test");

const browserModule = process.env.SAGIP_PLAYWRIGHT_MODULE;
const browserBinary = process.env.SAGIP_BROWSER_BINARY;

test("multi-account session isolation and shortcut persistence", {
    skip: !browserModule || !browserBinary,
    timeout: 60000
}, async t => {
    const { chromium } = require(browserModule);

    const browser = await chromium.launch({
        executablePath: browserBinary,
        args: ["--no-sandbox"]
    });

    t.after(() => browser.close());

    const page = await browser.newPage({
        viewport: { width: 390, height: 844 }
    });

    page.setDefaultTimeout(8000);

    const origin = "https://sagip.test";

    const accountA = {
        id: "101",
        role: "resident",
        firstName: "Alice",
        lastName: "Resident",
        mobileNumber: "09123456789"
    };

    const accountB = {
        id: "102",
        role: "resident",
        firstName: "Ben",
        lastName: "Resident",
        mobileNumber: "09987654321"
    };

    const sessions = new Map([
        ["session-a", accountA]
    ]);

    let sessionCounter = 0;
    const revoked = [];

    await page.addInitScript(() => {
        window.SAGIP_API_BASE_URL = location.origin;

        window.Capacitor = {
            getPlatform: () => "android",
            Plugins: {
                ResidentSession: {
                    read: async () => ({
                        token: localStorage.getItem("fixture-native-session")
                    }),

                    store: async ({ token }) => {
                        if (window.failNativeStore) {
                            throw new Error("Mock native storage failure");
                        }

                        localStorage.setItem(
                            "fixture-native-session", token
                        );
                    },

                    clear: async () => {
                        localStorage.removeItem("fixture-native-session");
                    }
                }
            }
        };
    });

    await page.route("**/*", async route => {
        const url = new URL(route.request().url());

        if (url.origin !== origin) {
            return route.abort();
        }

        const token = (
            route.request().headers().authorization || ""
        ).replace(/^Bearer /, "");

        if (url.pathname === "/fixture.html") {
            return route.fulfill({
                contentType: "text/html",
                body: '<html><body><main>Test</main><script src="api.js"></script></body></html>'
            });
        }

        if (url.pathname === "/api/auth/me") {
            const user = sessions.get(token);

            return route.fulfill({
                status: user ? 200 : 401,
                json: user
                    ? { success: true, authenticated: true, user }
                    : { success: false }
            });
        }

        if (url.pathname === "/api/auth/logout") {
            revoked.push(token);
            sessions.delete(token);

            return route.fulfill({
                json: { success: true }
            });
        }

        if (!/^\/[a-z-]+\.(html|css|js)$/.test(url.pathname)) {
            return route.abort();
        }

        return route.fulfill({
            path: path.join(__dirname, "..", url.pathname)
        });
    });

    function issueSession(user) {
        const token = "candidate-" + (++sessionCounter);
        sessions.set(token, user);
        return token;
    }

    await page.goto(origin + "/fixture.html");

    await page.evaluate(async () => {
        await window.SagipApi.saveSession("session-a");
    });

    await t.test("main login does not automatically save Account A", async () => {
        const accounts = await page.evaluate(
            () => window.SagipApi.getSavedAccounts()
        );

        assert.deepEqual(accounts, []);
    });

    await t.test("candidate identity mismatch preserves Account A", async () => {
        const token = issueSession(accountB);

        const result = await page.evaluate(async token => {
            const api = window.SagipApi;

            try {
                await api.candidateAccount(token, { id: "101" });
                return { rejected: false };
            } catch {
                await api.discardCandidate(token);

                return {
                    rejected: true,
                    active: await api.getSession()
                };
            }
        }, token);

        assert.equal(result.rejected, true);
        assert.equal(result.active, "session-a");
        assert.ok(revoked.includes(token));
    });

    await t.test("native storage failure rolls back saved shortcut", async () => {
        const token = issueSession(accountB);

        const result = await page.evaluate(async token => {
            const api = window.SagipApi;

            window.failNativeStore = true;

            try {
                await api.activateCandidate(token, "session-a", {
                    saveAccount: true
                });

                return { rejected: false };
            } catch {
                return {
                    rejected: true,
                    active: await api.getSession(),
                    accounts: api.getSavedAccounts()
                };
            } finally {
                window.failNativeStore = false;
            }
        }, token);

        assert.equal(result.rejected, true);
        assert.equal(result.active, "session-a");
        assert.deepEqual(result.accounts, []);
        assert.ok(revoked.includes(token));
    });

    await t.test("successful account switch saves B and clears A drafts", async () => {
        const token = issueSession(accountB);

        const result = await page.evaluate(async token => {
            const api = window.SagipApi;

            sessionStorage.setItem(
                "sagip_current_complaint", "Private A complaint"
            );

            sessionStorage.setItem(
                "fixture-chat-draft", "Private A message"
            );

            localStorage.setItem(
                "fixture-device-preference", "preserve"
            );

            await api.activateCandidate(token, "session-a", {
                saveAccount: true
            });

            return {
                active: await api.getSession(),
                accounts: api.getSavedAccounts(),
                complaint: sessionStorage.getItem(
                    "sagip_current_complaint"
                ),
                draft: sessionStorage.getItem(
                    "fixture-chat-draft"
                ),
                preference: localStorage.getItem(
                    "fixture-device-preference"
                )
            };
        }, token);

        assert.equal(result.active, token);
        assert.equal(result.accounts.length, 1);
        assert.equal(result.accounts[0].id, "102");
        assert.equal(result.complaint, null);
        assert.equal(result.draft, null);
        assert.equal(result.preference, "preserve");
        assert.ok(revoked.includes("session-a"));
    });

    await t.test("saved account survives page reload", async () => {
        await page.reload();

        const accounts = await page.evaluate(
            () => window.SagipApi.getSavedAccounts()
        );

        assert.equal(accounts.length, 1);
        assert.equal(accounts[0].id, "102");
    });

    await t.test("removing shortcut preserves independent credential storage", async () => {
        const result = await page.evaluate(() => {
            const api = window.SagipApi;

            localStorage.setItem(
                "fixture-fingerprint-b", "credential-b"
            );

            api.removeSavedAccount("102");

            return {
                accounts: api.getSavedAccounts(),
                credential: localStorage.getItem(
                    "fixture-fingerprint-b"
                )
            };
        });

        assert.deepEqual(result.accounts, []);
        assert.equal(result.credential, "credential-b");
    });

    await t.test("fingerprint-style activation does not restore removed shortcut", async () => {
        const token = issueSession(accountB);

        const result = await page.evaluate(async token => {
            const api = window.SagipApi;
            const previous = await api.getSession();

            await api.activateCandidate(token, previous, {
                saveAccount: false
            });

            return {
                active: await api.getSession(),
                accounts: api.getSavedAccounts()
            };
        }, token);

        assert.equal(result.active, token);
        assert.deepEqual(result.accounts, []);
    });

    await t.test("explicitly adding B again restores shortcut", async () => {
        const token = issueSession(accountB);

        const accounts = await page.evaluate(async token => {
            const api = window.SagipApi;

            await api.activateCandidate(
                token,
                await api.getSession(),
                { saveAccount: true }
            );

            return api.getSavedAccounts();
        }, token);

        assert.equal(accounts.length, 1);
        assert.equal(accounts[0].id, "102");
    });
});
