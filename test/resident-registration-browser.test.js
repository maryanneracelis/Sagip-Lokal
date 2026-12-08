const assert = require("node:assert/strict");
const path = require("node:path");
const { test } = require("node:test");
const { version: termsVersion } = require("../registration-terms");

const browserModule = process.env.SAGIP_PLAYWRIGHT_MODULE;
const browserBinary = process.env.SAGIP_BROWSER_BINARY;
const browserOptions = { skip: !browserModule || !browserBinary, timeout: 120_000 };
const origin = "http://sagip.test";
const email = "resident@example.invalid";
const mobileNumber = "09123456789";

async function openFixture(t, handleApi) {
    const { chromium } = require(browserModule);
    const browser = await chromium.launch({
        executablePath: browserBinary,
        args: ["--disable-background-networking", "--no-sandbox", "--disable-gpu"]
    });
    t.after(() => browser.close());
    const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
    await context.addInitScript(() => { window.SAGIP_API_BASE_URL = location.origin; });
    const requests = [];
    await context.route("**/*", async route => {
        const url = new URL(route.request().url());
        if (url.origin !== origin) return route.abort();
        if (url.pathname === "/index.html") return route.fulfill({ contentType: "text/html", body: "<title>Signed in</title>" });
        if (url.pathname.startsWith("/api/")) {
            const request = route.request();
            const body = request.postDataJSON();
            requests.push([url.pathname, body]);
            const [status, json] = await handleApi(url.pathname, body);
            return route.fulfill({ status, json });
        }
        if (!/^\/[a-z-]+\.(html|css|js)$/.test(url.pathname)) return route.abort();
        return route.fulfill({ path: path.join(__dirname, "..", url.pathname) });
    });
    const page = await context.newPage();
    page.setDefaultTimeout(8_000);
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    await page.goto(origin + "/login.html?view=get-started");
    return { page, requests, errors };
}

async function enterCode(page, selector, code) {
    const fields = page.locator(selector);
    await fields.first().waitFor();
    assert.equal(await fields.count(), code.length);
    await fields.first().evaluate((input, otp) => {
        const clipboardData = new DataTransfer();
        clipboardData.setData("text/plain", otp);
        input.dispatchEvent(new ClipboardEvent("paste", { clipboardData, bubbles: true, cancelable: true }));
    }, code);
}

async function dismissAlert(page, text) {
    const alert = page.locator("#app-alert-modal");
    await alert.waitFor();
    assert.match(await alert.innerText(), text);
    await page.locator("#app-alert-ok").click();
}

test("registration preserves both proofs until matching passcodes and recovers from expiry", browserOptions, async t => {
    let emailSends = 0;
    let emailResends = 0;
    let mobileSends = 0;
    let mobileVerifications = 0;
    let completionRequests = 0;
    let accountsCreated = 0;
    let verifiedEmailToken;
    let mobileProof;
    const ok = (extra = {}) => [200, { success: true, ...extra }];
    const fail = (status, message, extra = {}) => [status, { success: false, message, ...extra }];
    const { page, errors } = await openFixture(t, async (endpoint, body) => {
        if (endpoint === "/api/auth/email/send-otp") {
            assert.equal(body.email, email);
            assert.equal(body.registration, true);
            if (body.enrollmentToken) {
                emailResends++;
                return ok({ enrollmentToken: body.enrollmentToken });
            }
            return ok({ enrollmentToken: `email-proof-${++emailSends}` });
        }
        if (endpoint === "/api/auth/email/verify-otp") {
            if (body.otp === "111111") return fail(400, "Incorrect verification code.");
            if (body.otp === "222222") return fail(400, "Please request a new verification code.");
            if (body.enrollmentToken === "email-proof-1") return fail(401, "Your email setup session has expired.");
            assert.equal(body.otp, "123456");
            verifiedEmailToken = body.enrollmentToken;
            return ok();
        }
        if (endpoint === "/api/auth/send-otp") {
            assert.ok(verifiedEmailToken);
            assert.deepEqual(body, {
                firstName: "Resident", lastName: "Fixture", birthday: "2000-01-01",
                barangay: "Yakal", phase: "Phase III",
                streetNumber: "Block 03 Lot 17", termsVersion, mobileNumber
            });
            mobileSends++;
            return ok();
        }
        if (endpoint === "/api/auth/verify-otp" && body.confirmOnly) {
            if (body.otp === "11111") return fail(400, "Incorrect code. Attempts remaining: 4.");
            if (body.otp === "22222") return fail(400, "Your code has expired. Please request a new one.");
            assert.equal(body.otp, "12345");
            assert.equal(body.passcode, undefined);
            mobileProof = String(++mobileVerifications).repeat(43);
            return ok({ registrationProof: mobileProof });
        }
        if (endpoint === "/api/auth/verify-otp") {
            assert.deepEqual(body, {
                mobileNumber, registrationProof: mobileProof, passcode: "056789",
                emailEnrollmentToken: verifiedEmailToken, termsVersion, language: "en"
            });
            completionRequests++;
            if (completionRequests === 1) {
                return fail(400, "Please verify your recovery email again.", { code: "EMAIL_VERIFICATION_REQUIRED" });
            }
            if (completionRequests === 2) return fail(400, "Your code has expired. Please request a new one.");
            if (completionRequests === 3) {
                return fail(503, "Unable to create your account. Please try again.", { code: "REGISTRATION_UNAVAILABLE" });
            }
            await new Promise(resolve => setTimeout(resolve, 100));
            accountsCreated++;
            return ok();
        }
        assert.fail(`Unexpected API request ${endpoint}`);
    });

    const click = selector => page.locator(selector).click();
    const fill = (selector, value) => page.locator(selector).fill(value);
    const back = section => click(`#${section}-page .back-arrow`);
    const agree = async () => {
        await page.locator("#registration-terms-agreement").check();
        await click("#registration-terms-continue");
    };
    await click("#register-button");
    assert.equal(await page.locator("#registration-terms-continue").isDisabled(), true);
    await click('#registration-terms button[value="cancel"]');
    await page.locator("#registration-terms").waitFor({ state: "hidden" });
    await click("#register-button");
    for (const viewport of [{ width: 360, height: 780 }, { width: 834, height: 1194 }, { width: 1366, height: 900 }]) {
        await page.setViewportSize(viewport);
        const bounds = await page.locator("#registration-terms").evaluate(dialog => {
            const measure = () => {
                const rect = dialog.getBoundingClientRect();
                const logo = dialog.querySelector(".info-logo").getBoundingClientRect();
                const title = document.getElementById("registration-terms-title").getBoundingClientRect();
                return { width: rect.width, height: rect.height, gap: title.top - logo.bottom,
                    x: rect.x, y: rect.y, within: rect.bottom <= innerHeight && rect.right <= innerWidth,
                    logoHeight: logo.height, logoTop: logo.top - rect.top };
            };
            const previousCss = document.createElement("style");
            previousCss.textContent = `
                #registration-terms[open] {display:block;width:calc(100% - 48px);max-width:320px;min-height:0;max-height:calc(100dvh - 32px)}
                #registration-terms-content {max-height:42dvh;margin-block:12px}
                #registration-terms h2 {position:relative;top:11px;margin-top:0}
            `;
            dialog.style.animation = "none";
            const current = measure();
            document.head.append(previousCss);
            const previous = measure();
            previousCss.remove();
            const content = document.getElementById("registration-terms-content");
            content.scrollTop = content.scrollHeight;
            return { current, previous, scrolled: content.scrollTop > 0 || content.scrollHeight <= content.clientHeight,
                width: innerWidth, height: innerHeight };
        });
        assert.ok(bounds.current.width > bounds.previous.width);
        assert.ok(bounds.current.height > bounds.previous.height, JSON.stringify(bounds));
        assert.ok(bounds.current.gap > bounds.previous.gap);
        if (process.env.SAGIP_REPORT_LAYOUT) t.diagnostic(JSON.stringify({ viewport, ...bounds }));
        assert.equal(bounds.current.logoHeight, bounds.previous.logoHeight);
        assert.ok(Math.abs(bounds.current.logoTop - bounds.previous.logoTop) < 1);
        assert.ok(bounds.current.within && bounds.scrolled);
        assert.ok(Math.abs(bounds.current.x - (bounds.width - bounds.current.width) / 2) < 1);
        assert.ok(Math.abs(bounds.current.y - (bounds.height - bounds.current.height) / 2) < 1);
    }
    await page.setViewportSize({ width: 390, height: 844 });
    await agree();
    await back("language");
    await page.locator("#get-started-page").waitFor({ state: "visible" });
    assert.equal(await page.locator("#registration-terms").isVisible(), false);
    await click("#register-button");
    assert.equal(await page.locator("#registration-terms-agreement").isChecked(), false);
    assert.equal(await page.locator("#registration-terms-continue").isDisabled(), true);
    await agree();
    await click('.language-choice:has(input[value="en"])');
    await fill("#first-name", "Resident");
    await fill("#last-name", "Fixture");
    await click("#name-next");
    await fill("#birthday", "01/01/2000");
    await click("#birthday-next");
    await page.locator("#resident-block-number").waitFor();

    for (const viewport of [{ width: 360, height: 780 }, { width: 834, height: 1194 }, { width: 1366, height: 900 }]) {
        await page.setViewportSize(viewport);
        const layout = await page.evaluate(() => {
            const rect = selector => document.querySelector(selector).getBoundingClientRect();
            const block = rect("#resident-block-number");
            const lot = rect("#resident-lot-number");
            const blockLabel = rect('label[for="resident-block-number"]');
            const lotLabel = rect('label[for="resident-lot-number"]');
            const homeLabel = rect("#home-address-label");
            const inputStyle = selector => {
                const { height, borderTopWidth, borderTopLeftRadius, fontSize } = getComputedStyle(document.querySelector(selector));
                return { height, borderTopWidth, borderTopLeftRadius, fontSize };
            };
            return {
                size: Math.abs(block.width - lot.width) < 1 && block.height === lot.height && block.height >= 45,
                placement: block.right < lot.left && block.top === lot.top,
                labels: homeLabel.bottom < blockLabel.top && blockLabel.bottom < block.top && lotLabel.bottom < lot.top,
                style: inputStyle("#resident-block-number"),
                reference: inputStyle("#resident-lot-number")
            };
        });
        assert.deepEqual([layout.size, layout.placement, layout.labels], [true, true, true], `Field size, placement, and labels at ${viewport.width}px`);
        assert.deepEqual(layout.style, layout.reference);
        assert.equal(layout.style.fontSize, "15px");
    }
    await page.setViewportSize({ width: 390, height: 844 });
    await fill("#resident-block-number", "invalid");
    await fill("#resident-lot-number", "17");
    await click("#barangay-next");
    await dismissAlert(page, /valid block number/);
    await fill("#resident-block-number", "03");
    await click("#barangay-next");
    await fill("#register-email-address", email);
    await back("register-email");
    assert.equal(await page.locator("#resident-block-number").inputValue(), "03");
    assert.equal(await page.locator("#resident-lot-number").inputValue(), "17");
    await click("#barangay-next");
    assert.equal(await page.locator("#register-email-address").inputValue(), email);

    const sendEmail = async (selector = "#register-email-send") => {
        await click(selector);
        await dismissAlert(page, /Code Sent/);
    };
    const verifyEmail = async (code = "123456") => {
        await enterCode(page, "#register-email-otp-boxes input", code);
        await click("#register-email-verify");
    };
    await sendEmail();
    await back("register-email");
    await click("#register-email-send");
    assert.equal(emailSends, 1);
    await verifyEmail("111111");
    await dismissAlert(page, /Incorrect verification code/);
    await verifyEmail("222222");
    await dismissAlert(page, /request a new verification code/);
    await sendEmail("#register-email-resend");
    assert.equal(emailResends, 1);
    await verifyEmail();
    await dismissAlert(page, /session has expired/);
    assert.equal(await page.locator("#register-email-address").inputValue(), email);
    await sendEmail();
    await verifyEmail();
    await fill("#mobile-number", mobileNumber);
    await back("register-mobile");
    assert.equal(await page.locator("#register-email-description").innerText(), email);
    await click("#register-email-verify");
    assert.equal(await page.locator("#mobile-number").inputValue(), mobileNumber);
    await page.clock.install();
    await click("#mobile-next");
    await back("register-otp");
    await click("#mobile-next");
    assert.equal(mobileSends, 1);

    const verifyMobile = async code => {
        await enterCode(page, "#otp-boxes input", code);
        await click("#verify-otp");
    };
    await verifyMobile("11111");
    await dismissAlert(page, /Incorrect code/);
    await page.clock.runFor(61_000);
    await verifyMobile("22222");
    await dismissAlert(page, /Your code has expired/);
    await click("#resend-otp");
    await page.locator("#otp-message").filter({ hasText: "A new verification code was sent" }).waitFor();
    await verifyMobile("12345");
    await back("create-passcode");
    await click("#verify-otp");
    assert.equal(mobileVerifications, 1);
    assert.equal(completionRequests, 0);

    const createBoxes = "#create-passcode-input input";
    const confirmBoxes = "#confirm-passcode-input input";
    const readBoxes = selector => page.locator(selector).evaluateAll(boxes => boxes.map(box => box.value).join(""));
    const confirmPasscode = async () => {
        await enterCode(page, createBoxes, "056789");
        await click("#create-passcode-next");
        await enterCode(page, confirmBoxes, "056789");
    };
    await click("#create-passcode-next");
    await dismissAlert(page, /exactly 6 digits/);
    const first = page.locator(createBoxes).nth(0);
    const second = page.locator(createBoxes).nth(1);
    assert.equal(await first.getAttribute("type"), "password");
    await first.press("x");
    assert.equal(await first.inputValue(), "");
    await first.press("0");
    assert.equal(await second.evaluate(box => document.activeElement === box), true);
    await second.press("Backspace");
    assert.equal(await first.evaluate(box => document.activeElement === box), true);
    await click("#toggle-create-passcode");
    assert.equal(await page.locator(createBoxes + '[type="text"]').count(), 6);
    await click("#toggle-create-passcode");
    assert.equal(await page.locator(createBoxes + '[type="password"]').count(), 6);
    for (const viewport of [{ width: 320, height: 640 }, { width: 834, height: 1194 }, { width: 1366, height: 900 }]) {
        await page.setViewportSize(viewport);
        const layout = await page.locator("#create-passcode-input").evaluate(group => {
            const boxes = [...group.querySelectorAll("input")].map(box => box.getBoundingClientRect());
            const eye = document.getElementById("toggle-create-passcode").getBoundingClientRect();
            return boxes.every(box => box.width >= 20 && box.top === boxes[0].top && box.right <= eye.left)
                && eye.right <= innerWidth;
        });
        assert.equal(layout, true, String(viewport.width));
    }
    await page.setViewportSize({ width: 390, height: 844 });
    await confirmPasscode();
    await enterCode(page, confirmBoxes, "056780");
    await click("#confirm-passcode-next");
    await dismissAlert(page, /do not match/i);
    assert.equal(completionRequests, 0);
    await enterCode(page, confirmBoxes, "056789");
    await back("confirm-passcode");
    await click("#create-passcode-next");
    assert.equal(await readBoxes(confirmBoxes), "056789");
    await click("#confirm-passcode-next");
    await dismissAlert(page, /verify your recovery email again/i);
    await sendEmail();
    await verifyEmail();
    await click("#mobile-next");
    await click("#verify-otp");
    assert.equal(mobileSends, 2);
    assert.equal(mobileVerifications, 1);
    await confirmPasscode();
    await click("#confirm-passcode-next");
    await page.locator("#mobile-number").waitFor();
    await dismissAlert(page, /expired/i);
    await click("#mobile-next");
    await verifyMobile("12345");
    await confirmPasscode();
    await click("#confirm-passcode-next");
    await page.locator("#app-alert-modal").waitFor();
    assert.match(await page.locator("#app-alert-title").innerText(), /Server Unavailable/);
    assert.equal(await page.locator("dialog.sagip-loading[open]").count(), 0);
    await dismissAlert(page, /unable to create your account/i);
    assert.equal(await readBoxes(confirmBoxes), "056789");
    await page.locator("#confirm-passcode-next").evaluate(button => {
        button.click();
        button.click();
    });
    await page.locator("#confirmation-overlay").waitFor();
    assert.equal(accountsCreated, 1);
    assert.equal(completionRequests, 4);
    assert.equal(mobileSends, 3);
    assert.equal(emailSends, 3);
    await click("#confirmation-login");
    await page.locator("#login-page").waitFor();
    assert.deepEqual(errors, []);
});

test("forgot passcode, email recovery, login and existing-account enrollment", browserOptions, async t => {
    const token = "fixture-session";
    const enrollmentToken = "existing-account-enrollment";
    const { page, requests, errors } = await openFixture(t, async endpoint => {
        const responses = {
            "/api/auth/recovery/send-otp": { challengeId: "recovery-challenge" },
            "/api/auth/recovery/verify-otp": { resetToken: "recovery-reset" },
            "/api/auth/recovery/reset-passcode": {},
            "/api/auth/login": { token, enrollmentToken, language: "en" },
            "/api/auth/email/send-otp": { enrollmentToken },
            "/api/auth/email/verify-otp": {}
        };
        assert.ok(responses[endpoint], `Unexpected API request ${endpoint}`);
        return [200, { success: true, ...responses[endpoint] }];
    });
    const click = selector => page.locator(selector).click();
    const fill = (selector, value) => page.locator(selector).fill(value);

    await click("#get-started-page .login-button");
    await click("#forgot-passcode");
    await click("#switch-verification-method");
    await fill("#reset-email-address", email);
    await click("#send-recovery-otp");
    await enterCode(page, "#recovery-otp-page .recovery-otp-digit", "123456");
    await click("#verify-recovery-otp");
    await fill("#reset-new-passcode", "056789");
    await fill("#reset-confirm-passcode", "056789");
    await click("#submit-reset-passcode");
    await dismissAlert(page, /Passcode Updated/);

    await fill("#login-mobile-number", mobileNumber);
    await fill("#login-passcode", "056789");
    await click("#login-submit");
    await fill("#register-email-address", email);
    assert.equal(await page.locator("#register-email-back").isVisible(), false);
    await click("#register-email-send");
    await dismissAlert(page, /Code Sent/);
    await enterCode(page, "#register-email-otp-boxes input", "123456");
    await click("#register-email-verify");
    await page.waitForURL("**/index.html");
    assert.equal(await page.evaluate(() => sessionStorage.getItem("sagip_session_token")), token);
    assert.deepEqual(requests.slice(0, 6), [
        ["/api/auth/recovery/send-otp", { method: "email", destination: email }],
        ["/api/auth/recovery/verify-otp", { challengeId: "recovery-challenge", otp: "123456" }],
        ["/api/auth/recovery/reset-passcode", { resetToken: "recovery-reset", newPasscode: "056789" }],
        ["/api/auth/login", { mobileNumber, passcode: "056789" }],
        ["/api/auth/email/send-otp", { email, enrollmentToken, registration: false }],
        ["/api/auth/email/verify-otp", { enrollmentToken, otp: "123456" }]
    ]);
    assert.deepEqual(errors, []);
});
