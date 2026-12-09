const assert = require("node:assert/strict");
const path = require("node:path");
const { test } = require("node:test");

const browserModule = process.env.SAGIP_PLAYWRIGHT_MODULE;
const browserBinary = process.env.SAGIP_BROWSER_BINARY;

test("Complaint submission supports secure UUID fallback, retries and the saved reference", {
    skip: !browserModule || !browserBinary, timeout: 90_000
}, async t => {
    const { chromium } = require(browserModule);
    const browser = await chromium.launch({
        executablePath: browserBinary,
        args: ["--disable-background-networking", "--no-sandbox", "--disable-gpu"]
    });
    t.after(() => browser.close());
    for (const viewport of [{ width: 390, height: 844 }, { width: 1280, height: 900 }]) {
        const mobile = viewport.width < 600;
        const enteredName = mobile ? "" : "Alternate Resident";
        const origin = mobile ? "http://sagip.test" : "https://sagip.test";
        const context = await browser.newContext({ viewport, isMobile: mobile, hasTouch: mobile });
        const savedReference = "2026-12-03-04";
        const requests = [];
        const incident = "Court entrance, Phase III, Barangay Yakal, Silang Cavite";
        const landmark = mobile ? "" : "Near the basketball court.";
        const description = "Synthetic report. " + "Full detail. ".repeat(30) + "Final line.";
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
                assert.ok(body.includes(`name="name"\r\n\r\n${enteredName}\r\n`));
                assert.match(body, /name="reportType"\r\n\r\nComplaint/);
                assert.ok(body.includes(`name="incidentLocation"\r\n\r\n${incident}\r\n`));
                assert.ok(body.includes(`name="nearestLandmark"\r\n\r\n${landmark}\r\n`));
                assert.match(body, /name="categoryOther"\r\n\r\nEvent obstruction/);
                assert.ok(body.includes('filename="fixture.txt"') === !mobile);
                assert.ok(body.includes(`name="contact"\r\n\r\n${mobile ? "09123456789" : "fixture@example.invalid"}\r\n`));
                assert.doesNotMatch(body, /name="(?:blockNumber|lotNumber|barangay)"/);
                if (requests.length === 1) {
                    await pendingFailure;
                    return route.fulfill({ status: 503, json: { success: false, message: "Fixture submission failed." } });
                }
                return route.fulfill({ status: 201, json: {
                    success: true, report: { id: "42", reference: savedReference }
                } });
            }
            if (url.pathname === "/api/reports/42") return route.fulfill({ json: {
                success: true, report: {
                    id: "42", reference: savedReference, name: enteredName || "Resident Fixture",
                    category: "Others", categoryOther: "Event obstruction", incidentLocation: incident,
                    nearestLandmark: landmark, description, timestamp: "2026-12-01T01:00:00Z",
                    media: [
                        ...(!mobile ? [{ id: "10", name: "fixture.txt", type: "text/plain", submittedEvidence: true }] : []),
                        { id: "11", name: "chat.txt", type: "text/plain", submittedEvidence: false }
                    ]
                }
            } });
            if (url.pathname === "/api/reports/42/messages") return route.fulfill({ json: {
                success: true, messages: [{ id: "20", senderRole: "resident", message: "Ordinary chat",
                    attachmentId: "11", attachmentName: "chat.txt", attachmentType: "text/plain",
                    timestamp: "2026-12-01T01:01:00Z" }]
            } });
            if (url.pathname === "/api/reports/42/attachments/10") {
                assert.equal(route.request().headers().authorization, "Bearer browser-fixture");
                return route.fulfill({ contentType: "text/plain", body: "Supporting evidence" });
            }
            if (!/^\/[a-z-]+\.(html|css|js)$/.test(url.pathname)) return route.abort();
            return route.fulfill({ path: path.join(__dirname, "..", url.pathname) });
        });
        const page = await context.newPage();
        page.setDefaultTimeout(8000);
        await page.goto(origin + "/create-complaint.html");
        await page.waitForFunction(() => document.getElementById("sms-contact").textContent === "09123456789");
        const name = page.locator("#fullname");
        const contact = page.locator("#contact");
        assert.equal(await name.inputValue(), "Resident Fixture");
        assert.equal(await name.isEditable(), true);
        assert.equal(await name.evaluate(input => input.required), false);
        assert.equal(await page.getByText("Report Type", { exact: true }).count(), 0);
        for (const selector of ["#incident-location-hint", ".complaint-upload-description", ".complaint-upload-limit"]) {
            assert.equal(await page.locator(selector).evaluate(el => getComputedStyle(el).fontSize), "14px");
        }
        async function assertReadOnlyContact(value) {
            assert.equal(await contact.inputValue(), value);
            assert.equal(await contact.isEditable(), false);
            assert.equal(await contact.getAttribute("inputmode"), "none");
            assert.equal(await contact.evaluate(input => getComputedStyle(input).backgroundColor), "rgb(243, 243, 243)");
        }
        const sms = page.locator("#sms-contact");
        assert.equal(await contact.isHidden(), true);
        assert.equal(await sms.locator("a, input, [tabindex]").count(), 0);
        assert.equal(await page.locator('meta[name="format-detection"]').getAttribute("content"), "telephone=no");
        if (mobile) {
            const bounds = await sms.boundingBox();
            await page.touchscreen.tap(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2);
            assert.equal(await page.evaluate(() => document.activeElement.matches("input, a, textarea")), false);
            assert.equal(new URL(page.url()).pathname, "/create-complaint.html");
        }
        await name.fill(enteredName);
        assert.equal(await page.locator("#block-number, #lot-number, #incident-barangay").count(), 0);
        const details = page.locator("#other-category");
        assert.equal(await details.isHidden(), true);
        await page.locator("#followup-trigger").click();
        await page.locator('#followup-menu [data-value="Email"]').click();
        await assertReadOnlyContact("fixture@example.invalid");
        if (mobile) {
            await page.locator("#followup-trigger").click();
            await page.locator('#followup-menu [data-value="SMS"]').click();
        }
        await page.locator("#category-trigger").click();
        await page.locator('#category-menu [data-value="Others"]').click();
        assert.equal(await details.isVisible(), true);
        const next = page.locator("#next-complaint");
        await next.click();
        await page.locator("#app-alert-modal").waitFor();
        assert.match(await page.locator("#app-alert-message").textContent(), /complete all required fields/);
        await page.locator("#app-alert-ok").click();
        assert.deepEqual(await page.locator(".complaint-required-empty").evaluateAll(
            fields => fields.map(field => field.id)
        ), ["other-category", "incident-location", "description"]);
        await details.fill("Event obstruction");
        await page.locator("#description").fill(description);
        await page.locator("#incident-location").fill("Court entrance, Phase III, Barangay Yakal, Silang Cebu");
        await next.click();
        await page.locator("#app-alert-modal").waitFor();
        assert.match(await page.locator("#app-alert-message").textContent(), /outside Barangay Yakal/);
        await page.locator("#app-alert-ok").click();
        await page.locator("#incident-location").fill(incident);
        await page.locator("#nearest-landmark").fill(landmark);
        if (!mobile) {
            await page.locator("#media-files").setInputFiles({
                name: "fixture.txt", mimeType: "text/plain", buffer: Buffer.from("Supporting evidence")
            });
            await page.locator("#media-file-list li").waitFor();
        }
        await next.click();
        await page.waitForURL("**/confirmation.html");
        assert.equal(await page.getByText("Report Type", { exact: true }).count(), 0);
        assert.equal(await page.locator("#review-name").textContent(), enteredName || "Resident Fixture");
        assert.equal(await page.locator("#review-incident-location").textContent(), incident);
        assert.equal(await page.locator("#review-landmark").textContent(), landmark || "None");
        assert.equal(await page.locator("#review-other").textContent(), "Event obstruction");
        assert.match(await page.locator("#review-media").textContent(), mobile ? /None/ : /fixture\.txt/);
        await page.locator("#back-complaint").click();
        await page.waitForURL("**/create-complaint.html");
        await page.waitForFunction(({ mobile }) => mobile
            ? document.getElementById("sms-contact").textContent === "09123456789"
            : document.getElementById("contact").value === "fixture@example.invalid", { mobile });
        assert.equal(await name.inputValue(), enteredName);
        assert.equal(await details.inputValue(), "Event obstruction");
        assert.equal(await page.locator("#incident-location").inputValue(), incident);
        assert.equal(await page.locator("#nearest-landmark").inputValue(), landmark);
        assert.equal(await page.locator("#media-file-list li").count(), mobile ? 0 : 1);
        await next.click();
        await page.waitForURL("**/confirmation.html");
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

        await page.goto(origin + "/chat.html?id=42");
        const summary = page.locator(".report-summary-bubble");
        await summary.waitFor();
        assert.equal(await summary.count(), 1);
        for (const value of [savedReference, enteredName || "Resident Fixture", "Others", "Event obstruction", incident, description]) {
            assert.equal(await summary.getByText(value, { exact: true }).count(), 1);
        }
        assert.equal(await summary.getByText("Nearest Landmark", { exact: true }).count(), mobile ? 0 : 1);
        assert.equal(await summary.getByText("Supporting Evidence", { exact: true }).count(), mobile ? 0 : 1);
        assert.equal(await summary.locator('[data-attachment-id="11"]').count(), 0);
        assert.equal(await page.getByText("Ordinary chat", { exact: true }).count(), 1);
        if (!mobile) {
            await Promise.all([
                page.waitForRequest(request => new URL(request.url()).pathname === "/api/reports/42/attachments/10"),
                summary.getByRole("button", { name: "fixture.txt" }).click()
            ]);
        }
        await page.reload();
        await summary.waitFor();
        assert.equal(await summary.count(), 1);
        await context.close();
    }
});
