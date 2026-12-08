const assert = require("node:assert/strict");
const path = require("node:path");
const { test } = require("node:test");

const browserModule = process.env.SAGIP_PLAYWRIGHT_MODULE;
const browserBinary = process.env.SAGIP_BROWSER_BINARY;

test("Complaint submission supports secure UUID fallback, retries and the saved reference", {
    skip: !browserModule || !browserBinary, timeout: 60_000
}, async t => {
    const { chromium } = require(browserModule);
    const browser = await chromium.launch({
        executablePath: browserBinary,
        args: ["--disable-background-networking", "--no-sandbox", "--disable-gpu"]
    });
    t.after(() => browser.close());
    for (const viewport of [{ width: 390, height: 844 }, { width: 1280, height: 900 }]) {
        const mobile = viewport.width < 600;
        const origin = mobile ? "http://sagip.test" : "https://sagip.test";
        const context = await browser.newContext({ viewport, isMobile: mobile, hasTouch: mobile });
        const savedReference = "2026-12-03-04";
        const requests = [];
        let releaseFailure;
        const pendingFailure = new Promise(resolve => { releaseFailure = resolve; });
        await context.addInitScript(() => {
            window.SAGIP_API_BASE_URL = location.origin;
            sessionStorage.setItem("sagip_session_token", "browser-fixture");
        });
        await context.route("**/*", async route => {
            const url = new URL(route.request().url());
            if (url.origin !== origin) return route.abort();
            if (url.pathname === "/api/auth/me") {
                return route.fulfill({ json: {
                    success: true,
                    user: { firstName: "Resident", lastName: "Fixture",
                        mobileNumber: "09123456789", recoveryEmail: "fixture@example.invalid" }
                } });
            }
            if (url.pathname === "/api/config") return route.fulfill({ json: {} });
            if (url.pathname === "/api/reports") {
                assert.equal(route.request().method(), "POST");
                assert.equal(route.request().headers().authorization, "Bearer browser-fixture");
                const body = route.request().postData();
                requests.push(body.match(/name="requestId"\r\n\r\n([^\r\n]+)/)?.[1]);
                assert.match(body, /name="description"\r\n\r\nSynthetic report/);
                if (requests.length === 1) {
                    await pendingFailure;
                    return route.fulfill({ status: 503, json: { success: false, message: "Fixture submission failed." } });
                }
                return route.fulfill({ status: 201, json: {
                    success: true, report: { id: "42", reference: savedReference }
                } });
            }
            if (!/^\/[a-z-]+\.(html|css|js)$/.test(url.pathname)) return route.abort();
            return route.fulfill({ path: path.join(__dirname, "..", url.pathname) });
        });
        const page = await context.newPage();
        page.setDefaultTimeout(8000);
        await context.addInitScript(() => {
            if (location.pathname !== "/confirmation.html" || sessionStorage.getItem("draft-initialized")) return;
            sessionStorage.setItem("draft-initialized", "1");
            sessionStorage.setItem("sagip_current_complaint", JSON.stringify({
                name: "Resident Fixture", contact: "09123456789", followup: "SMS",
                category: "Noise Complaint", description: "Synthetic report",
                blockNumber: "03", lotNumber: "04", barangay: "Phase III, Barangay Yakal, Silang Cavite"
            }));
        });
        await page.goto(origin + "/confirmation.html");
        const modal = page.locator("#app-alert-modal");
        assert.equal(await page.evaluate(() => typeof crypto.randomUUID), mobile ? "undefined" : "function");
        const draftBeforeSubmit = await page.evaluate(() => JSON.parse(sessionStorage.getItem("sagip_current_complaint")));
        const submit = page.locator("#submit-complaint");
        let requestId;
        try {
            await Promise.all([page.waitForRequest(origin + "/api/reports"), submit.click()]);
            assert.equal(await submit.isDisabled(), true);
            requestId = await page.evaluate(() => JSON.parse(sessionStorage.getItem("sagip_current_complaint")).requestId);
            assert.match(requestId, /^\d{4}-[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
            await submit.dispatchEvent("click");
        } finally {
            releaseFailure();
        }
        await modal.waitFor();
        assert.equal(await page.locator("#app-alert-message").textContent(), "Fixture submission failed.");
        assert.deepEqual(requests, [requestId]);
        assert.deepEqual(await page.evaluate(() => JSON.parse(sessionStorage.getItem("sagip_current_complaint"))),
            { ...draftBeforeSubmit, requestId });
        await page.locator("#app-alert-ok").click();
        await page.reload();
        await submit.click();
        await page.locator("#complaint-success-overlay").waitFor();
        assert.deepEqual(requests, [requestId, requestId]);
        assert.equal(await page.locator("#complaint-success-reference").textContent(), savedReference);
        assert.equal(await page.evaluate(() => sessionStorage.getItem("sagip_submitted_reference")), savedReference);
        assert.equal(await page.evaluate(() => sessionStorage.getItem("sagip_current_complaint")), null);

        await context.close();
    }
});
