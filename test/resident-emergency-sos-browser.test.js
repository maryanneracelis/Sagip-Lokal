const assert = require("node:assert/strict");
const path = require("node:path");
const { test } = require("node:test");

const browserModule = process.env.SAGIP_PLAYWRIGHT_MODULE;
const browserBinary = process.env.SAGIP_BROWSER_BINARY;
const options = { skip: !browserModule || !browserBinary, timeout: 90_000 };
const origin = "https://sagip.test";

async function fixture(t, { native, viewport, reducedMotion }) {
    const { chromium } = require(browserModule);
    const browser = await chromium.launch({
        executablePath: browserBinary,
        args: ["--disable-background-networking", "--no-sandbox", "--disable-gpu"]
    });
    t.after(() => browser.close());
    const page = await browser.newPage({ viewport, reducedMotion, isMobile: native, hasTouch: native });
    await page.addInitScript(native => {
        window.SAGIP_API_BASE_URL = location.origin;
        window.dialedNumbers = [];
        if (native) {
            window.Capacitor = {
                getPlatform: () => "android",
                isNativePlatform: () => true,
                Plugins: { EmergencyDialer: { open: async ({ number }) => window.dialedNumbers.push(number) } }
            };
        }
        // Suppress all external dialer navigation even if the native mock is bypassed.
        document.addEventListener("click", event => {
            const link = event.target.closest('a[href^="tel:"]');
            if (!link || event.defaultPrevented) return;
            event.preventDefault();
            window.dialedNumbers.push(link.getAttribute("href"));
        });
    }, native);
    await page.route("**/*", async route => {
        const url = new URL(route.request().url());
        if (url.origin !== origin) return route.abort();
        if (url.pathname.startsWith("/api/")) {
            const replies = {
                "/api/auth/email/send-otp": { enrollmentToken: "email-proof" },
                "/api/auth/email/verify-otp": {},
                "/api/auth/send-otp": {},
                "/api/auth/verify-otp": { registrationProof: "x".repeat(43) }
            };
            assert.ok(Object.hasOwn(replies, url.pathname), url.pathname);
            return route.fulfill({ json: { success: true, ...replies[url.pathname] } });
        }
        if (!/^\/[a-z-]+\.(html|css|js)$/.test(url.pathname)) return route.abort();
        return route.fulfill({ path: path.join(__dirname, "..", url.pathname) });
    });
    page.setDefaultTimeout(8000);
    await page.goto(origin + "/login.html?view=get-started");
    return page;
}

async function enterCode(page, selector, value) {
    const first = page.locator(selector).first();
    await first.waitFor();
    await first.evaluate((input, digits) => {
        const data = new DataTransfer();
        data.setData("text/plain", digits);
        input.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
    }, value);
}

test("Emergency SOS preserves every registration step and hands off to the Android dialer mock", options, async t => {
    const page = await fixture(t, { native: true, viewport: { width: 390, height: 844 } });
    const sheet = page.getByRole("dialog", { name: "Emergency Assistance" });
    const visibleTrigger = page.getByRole("button", { name: "Emergency SOS" });
    const click = selector => page.locator(selector).click();
    const fill = (selector, value) => page.locator(selector).fill(value);
    async function openOn(screen) {
        const trigger = page.locator(screen).getByRole("button", { name: "Emergency SOS" });
        await trigger.waitFor();
        assert.equal(await visibleTrigger.count(), 1, screen);
        assert.equal(await trigger.evaluate(element => {
            const box = element.getBoundingClientRect();
            const container = element.closest(".screen, dialog");
            return [...container.querySelectorAll("input, select, textarea")].every(field => {
                const rect = field.getBoundingClientRect();
                return rect.width === 0 || rect.height === 0 || rect.right <= box.left ||
                    rect.left >= box.right || rect.bottom <= box.top || rect.top >= box.bottom;
            });
        }), true, screen);
        await trigger.click();
        await sheet.waitFor();
        return trigger;
    }
    async function cancelOn(screen) {
        const trigger = await openOn(screen);
        await sheet.getByRole("button", { name: "Cancel", exact: true }).click();
        await sheet.waitFor({ state: "hidden" });
        assert.equal(await trigger.evaluate(element => element === document.activeElement), true);
    }

    const welcome = page.locator("#get-started-page");
    const sosBounds = await welcome.locator(".sos-trigger").boundingBox();
    const welcomeBounds = await welcome.boundingBox();
    assert.ok(Math.abs(sosBounds.y - welcomeBounds.y - 14) <= 1);
    assert.ok(Math.abs(welcomeBounds.x + welcomeBounds.width - sosBounds.x - sosBounds.width - 16) <= 1);
    assert.deepEqual(await welcome.locator(".sos-trigger").evaluate(el => [
        getComputedStyle(el).animationName,
        getComputedStyle(el, "::before").animationName,
        getComputedStyle(el, "::after").animationName,
        getComputedStyle(el, "::after").animationDelay
    ]), ["none", "sos-ring", "sos-ring", "1.2s"]);
    await openOn("#get-started-page");
    assert.deepEqual(await sheet.locator(".sos-card h3").allTextContents(), ["Critical Emergency", "Barangay Assistance"]);
    assert.equal(await sheet.getByText("Barangay number unavailable").isVisible(), false);
    assert.equal(await sheet.getByText("No account required").isVisible(), true);
    await sheet.getByRole("link", { name: "Call 911" }).click();
    await sheet.getByRole("link", { name: "Call Barangay Dispatch" }).click();
    assert.deepEqual(await page.evaluate(() => window.dialedNumbers), ["911", "09929323977"]);
    await sheet.getByRole("button", { name: "Close emergency assistance" }).click();

    await click("#register-button");
    await page.locator("#registration-terms-agreement").check();
    await cancelOn("#registration-terms");
    assert.equal(await page.locator("#registration-terms-agreement").isChecked(), true);
    await click("#registration-terms-continue");
    await cancelOn("#language-page");
    await click('.language-choice:has(input[value="en"])');

    await fill("#first-name", "Resident");
    await fill("#last-name", "Fixture");
    await cancelOn("#register-name-page");
    assert.equal(await page.locator("#first-name").inputValue(), "Resident");
    await click("#name-next");
    await fill("#birthday", "01/01/2000");
    await cancelOn("#register-birthday-page");
    assert.equal(await page.locator("#birthday").inputValue(), "01/01/2000");
    await click("#birthday-next");
    await fill("#resident-block-number", "03");
    await fill("#resident-lot-number", "17");
    await cancelOn("#register-barangay-page");
    assert.equal(await page.locator("#resident-lot-number").inputValue(), "17");
    await click("#barangay-next");
    await fill("#register-email-address", "resident@example.invalid");
    await cancelOn("#register-email-page");
    assert.equal(await page.locator("#register-email-address").inputValue(), "resident@example.invalid");
    await click("#register-email-send");
    await click("#app-alert-ok");
    await enterCode(page, "#register-email-otp-boxes input", "123456");
    await cancelOn("#register-email-page");
    await click("#register-email-verify");
    await fill("#mobile-number", "09123456789");
    await openOn("#register-mobile-page");
    await sheet.getByRole("link", { name: "Call 911" }).click();
    assert.equal(await page.evaluate(() => window.SagipApi.handleAndroidBack()), true);
    await sheet.waitFor({ state: "hidden" });
    assert.equal(await page.locator("#mobile-number").inputValue(), "09123456789");
    await click("#mobile-next");
    await enterCode(page, "#otp-boxes input", "12345");
    await cancelOn("#register-otp-page");
    await click("#verify-otp");
    await enterCode(page, "#create-passcode-input input", "056789");
    await cancelOn("#create-passcode-page");
    await click("#create-passcode-next");
    await enterCode(page, "#confirm-passcode-input input", "056789");
    await cancelOn("#confirm-passcode-page");
    assert.deepEqual(await page.locator("#confirm-passcode-input input").evaluateAll(
        fields => fields.map(input => input.value).join("")
    ), "056789");
});

test("Emergency SOS respects reduced motion and uses browser dialer links for configured hotlines", options, async t => {
    const page = await fixture(t, {
        viewport: { width: 1280, height: 900 }, reducedMotion: "reduce"
    });
    const trigger = page.getByRole("button", { name: "Emergency SOS" });
    assert.deepEqual(await trigger.evaluate(el => [
        getComputedStyle(el, "::before").animationName,
        getComputedStyle(el, "::after").animationName
    ]), ["none", "none"]);
    await trigger.click();
    const sheet = page.getByRole("dialog", { name: "Emergency Assistance" });
    assert.equal(await sheet.evaluate(el => getComputedStyle(el).animationName), "none");
    assert.equal(await sheet.getByText("Barangay number unavailable").isVisible(), false);
    await sheet.getByRole("link", { name: "Call 911" }).click();
    await sheet.getByRole("link", { name: "Call Barangay Dispatch" }).click();
    assert.deepEqual(await page.evaluate(() => window.dialedNumbers), ["tel:911", "tel:09929323977"]);
    await page.keyboard.press("Escape");
    await sheet.waitFor({ state: "hidden" });
    await trigger.click();
    const handle = await sheet.locator(".sos-handle").boundingBox();
    await page.mouse.move(handle.x + handle.width / 2, handle.y + 6);
    await page.mouse.down();
    await page.mouse.move(handle.x + handle.width / 2, handle.y + 65, { steps: 4 });
    await page.mouse.up();
    await sheet.waitFor({ state: "hidden" });
    await trigger.click();
    await page.mouse.click(10, 10);
    await sheet.waitFor({ state: "hidden" });
});

test("mobile authentication screens fill both viewport edges", options, async t => {
    const page = await fixture(t, { viewport: { width: 480, height: 850 } });
    for (const width of [360, 480, 599]) {
        await page.setViewportSize({ width, height: 850 });
        const widths = await page.locator(".app > .screen").evaluateAll(screens => {
            const hidden = screens.map(screen => screen.classList.contains("hidden"));
            const measured = screens.map(active => {
                screens.forEach(screen => screen.classList.toggle("hidden", screen !== active));
                const rect = active.getBoundingClientRect();
                const card = active.querySelector(".login-card");
                return { id: active.id, left: rect.left, right: rect.right,
                    cardWidth: card?.getBoundingClientRect().width ?? innerWidth,
                    scrollWidth: document.documentElement.scrollWidth };
            });
            screens.forEach((screen, index) => screen.classList.toggle("hidden", hidden[index]));
            return measured;
        });
        assert.ok(widths.length > 10);
        for (const result of widths) {
            assert.deepEqual([result.left, result.right, result.cardWidth, result.scrollWidth], [0, width, width, width],
                JSON.stringify(result));
        }
    }
});
