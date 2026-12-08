const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const { once } = require("node:events");
const { test } = require("node:test");
const express = require("express");

const browserModule = process.env.SAGIP_PLAYWRIGHT_MODULE;
const browserBinary = process.env.SAGIP_BROWSER_BINARY;

test("resident registration and conversation on mobile and desktop browser", {
    skip: !browserModule || !browserBinary, timeout: 90_000
}, async t => {
    const { chromium } = require(browserModule);
    const app = express();
    const root = path.resolve(__dirname, "..");
    const report = {
        id: "42", reference: "CN-BROWSER-42", dispatcherName: "Maria Fixture",
        category: "Others", description: "Synthetic report", address: "Block 3 Lot 4",
        timestamp: "2026-12-01T01:00:00Z", lastMessageAt: "2026-12-01T07:35:00Z",
        lastMessage: "Synthetic incoming message", status: "Submitted", unreadCount: 1, media: [],
        history: [{ status: "Submitted", timestamp: "2026-12-01T01:00:00Z", notes: "Fixture status note." }]
    };
    const secondReport = { ...report, id: "43", dispatcherName: "Second dispatcher" };
    const messages = [{ id: "102", message: "  Status update: Reviewed\nDetails on line two.  ", senderRole: "dispatch",
        dispatcherName: report.dispatcherName, timestamp: report.lastMessageAt }];
    let sends = 0;
    let pictureWrites = 0;
    let pictureSaved = false;
    const profileImage = await require("sharp")({
        create: { width: 60, height: 40, channels: 3, background: "#354d94" }
    }).png().toBuffer();
    app.get("/api/auth/me", (_req, res) => res.json({
        success: true, user: { firstName: "Resident", lastName: "Fixture", mobileNumber: "09123456789", recoveryEmail: "fixture@example.invalid" }
    }));
    app.get("/api/resident/profile-picture", (_req, res) => {
        if (!pictureSaved) return res.sendStatus(204);
        return res.type("png").send(profileImage);
    });
    app.put("/api/resident/profile-picture", (_req, res) => {
        pictureWrites++;
        pictureSaved = pictureWrites > 1;
        res.status(pictureSaved ? 200 : 503).json({ success: pictureSaved });
    });
    app.delete("/api/resident/profile-picture", (_req, res) => {
        pictureSaved = false;
        res.sendStatus(204);
    });
    let archiveAttempts = 0;
    app.get("/api/settings", (_req, res) => {
        setTimeout(() => res.json({ success: true, profile: { language: "en" } }), 250);
    });
    app.get("/api/archive", (_req, res) => {
        archiveAttempts++;
        setTimeout(() => {
            if (archiveAttempts === 1) res.status(503).json({ success: false, message: "Archive temporarily unavailable." });
            else res.json({ success: true, reports: [] });
        }, 250);
    });
    app.get("/api/resident/unread", (_req, res) => res.json({ success: true }));
    app.get("/api/reports", (_req, res) => res.json({
        success: true, reports: [report, secondReport]
    }));
    app.get("/api/reports/42", (_req, res) => res.json({ success: true, report }));
    app.get("/api/reports/43", (_req, res) => res.json({ success: true, report: secondReport }));
    app.get("/api/reports/43/messages", (_req, res) => res.json({ success: true, messages: [] }));
    app.get("/api/config", (_req, res) => res.json({ success: true, location: { barangay: "Yakal" } }));
    app.get("/api/notifications", (_req, res) => res.json({ success: true, notifications: [] }));
    app.get("/api/reports/42/messages", (_req, res) => res.json({ success: true, messages }));
    app.post("/api/reports/42/messages/seen", (_req, res) => res.sendStatus(204));
    app.post("/api/reports/42/messages/delivered", (_req, res) => res.sendStatus(204));
    app.post("/api/reports/42/messages", (_req, res) => {
        sends++;
        res.json({ success: true });
    });
    app.use(async (req, res, next) => {
        const filename = path.basename(req.path);
        if (!/^[a-z-]+\.html$/.test(filename)) return next();
        const html = await fs.readFile(path.join(root, filename), "utf8");
        res.type("html").send(html.replace(/<head\b[^>]*>/, "$&<script>window.SAGIP_API_BASE_URL=location.origin;</script>"));
    });
    app.use(express.static(root, { index: false }));
    const server = app.listen(0, "127.0.0.1");
    t.after(() => new Promise(resolve => {
        server.close(resolve);
        server.closeAllConnections();
    }));
    await once(server, "listening");
    const origin = `http://127.0.0.1:${server.address().port}`;
    const browser = await chromium.launch({ executablePath: browserBinary, timeout: 15_000,
        args: ["--disable-background-networking", "--no-sandbox", "--disable-gpu"] });
    t.after(() => browser.close());

    for (const viewport of [{ width: 390, height: 844 }, { width: 1280, height: 900 }]) {
        const context = await browser.newContext({ viewport });
        await context.route("**/*", route => route.request().url().startsWith(origin + "/") ? route.continue() : route.abort());
        const page = await context.newPage();
        page.setDefaultTimeout(8_000);
        const errors = [];
        page.on("pageerror", error => errors.push(error.message));
        const launched = Date.now();
        await page.goto(origin + "/login.html");
        await page.locator("#get-started-page").waitFor({ state: "visible" });
        assert.ok(Date.now() - launched >= 2000);
        await page.locator("#register-button").click();
        assert.equal(await page.locator("#registration-terms-continue").isDisabled(), true);
        await page.locator("#registration-terms-agreement").check();
        await page.locator("#registration-terms-continue").click();
        assert.equal(await page.locator("#continue-button").count(), 0);
        await page.locator('.language-choice:has(input[value="tl"])').click();
        await page.locator("#first-name").fill("Resident");
        await page.locator("#last-name").fill("Fixture");
        await page.locator("#name-next").click();
        await page.locator("#birthday").fill("01/01/2020");
        await page.locator("#birthday-next").click();
        await page.locator("#app-alert-modal").waitFor({ state: "visible" });
        await page.waitForFunction(() => document.querySelector("#app-alert-title").textContent.includes("Edad"));
        await page.locator("#app-alert-ok").click();
        await page.locator("#birthday").fill("01/01/2000");
        await page.locator("#birthday-next").click();
        await page.locator("#resident-lot-number").waitFor({ state: "visible" });
        assert.equal(await page.locator("#resident-lot-number").getAttribute("inputmode"), "numeric");

        await page.evaluate(() => sessionStorage.setItem("sagip_session_token", "browser-fixture"));
        await page.goto(origin + "/create-complaint.html");
        await page.waitForFunction(() => document.querySelector("#contact").value === "09123456789");
        const contact = page.locator("#contact");
        assert.equal(await contact.evaluate(input => input.readOnly), true);
        assert.equal(await contact.evaluate(input => getComputedStyle(input).color), "rgb(0, 0, 0)");
        await contact.press("End");
        await contact.press("Backspace");
        await contact.press("1");
        await contact.press("Control+a");
        await page.keyboard.insertText("09987654321");
        assert.equal(await contact.inputValue(), "09123456789");
        for (const size of [viewport, { width: 834, height: 1194 }]) {
            await page.setViewportSize(size);
            const dimensions = await page.evaluate(() => {
                const field = document.getElementById("contact");
                const followup = document.getElementById("followup");
                const select = value => {
                    followup.value = value;
                    followup.dispatchEvent(new Event("change", { bubbles: true }));
                };
                const measure = () => {
                    const rect = field.getBoundingClientRect();
                    const styles = getComputedStyle(field);
                    return [rect.width, rect.height, styles.fontSize, styles.borderRadius];
                };
                select("SMS");
                const sms = measure();
                select("Email");
                const email = measure();
                const emailAddress = field.value;
                const emailEditable = !field.readOnly;
                select("SMS");
                return { sms, email, emailAddress, emailEditable, restored: field.value, smsReadOnly: field.readOnly };
            });
            assert.deepEqual(dimensions.email, dimensions.sms);
            assert.equal(dimensions.emailAddress, "fixture@example.invalid");
            assert.equal(dimensions.emailEditable, true);
            assert.equal(dimensions.restored, "09123456789");
            assert.equal(dimensions.smsReadOnly, true);
        }
        await page.setViewportSize(viewport);
        await page.locator("#incident-location").fill("Court entrance, Phase III, Barangay Yakal, Silang Cavite");
        await page.locator("#description").fill("Synthetic report");
        await page.locator("#next-complaint").click();
        await page.waitForURL("**/confirmation.html");
        assert.equal(await page.locator("#review-incident-location").textContent(), "Court entrance, Phase III, Barangay Yakal, Silang Cavite");

        await page.goto(origin + "/index.html");
        await page.locator("a.report-item").first().waitFor();
        if (viewport.width === 390) {
            const viewports = [
                [360, 800], [375, 812], [390, 844], [412, 915], [430, 932],
                [600, 960], [768, 1024], [800, 1280], [834, 1194], [1024, 1366],
                [1024, 768], [1280, 720], [1366, 768], [1440, 900], [1920, 1080]
            ];
            for (const [width, height] of viewports) {
                const desktop = width >= 1024 && width >= height;
                await page.setViewportSize({ width, height });
                const layout = await page.evaluate(() => {
                    const nav = document.querySelector(".home-bottom-nav");
                    const panel = document.querySelector(".desktop-conversation");
                    const box = nav.getBoundingClientRect();
                    return {
                        overflow: document.documentElement.scrollWidth > innerWidth,
                        panel: getComputedStyle(panel).display !== "none",
                        navigation: getComputedStyle(nav).flexDirection,
                        sidebar: box.x === 0 && box.y === 0 && box.height === innerHeight,
                        panelHeight: panel.getBoundingClientRect().height,
                        navHeight: box.height
                    };
                });
                assert.equal(layout.overflow, false, "Horizontal overflow at width " + width);
                assert.equal(layout.panel, desktop, "Desktop panel at " + width + "x" + height);
                if (desktop) {
                    assert.equal(layout.navigation, "column");
                    assert.equal(layout.sidebar, true, "Fixed left sidebar at width " + width);
                    assert.equal(layout.panelHeight, height);
                } else {
                    assert.equal(layout.navHeight, width >= 600 ? 84 : 76);
                }
                if (process.env.SAGIP_SCREENSHOT_DIR && [390, 834, 1366].includes(width)) {
                    await page.screenshot({ path: path.join(process.env.SAGIP_SCREENSHOT_DIR, `complaints-${width}.png`) });
                }
            }
            await page.setViewportSize(viewport);
        }
        const spacing = await page.locator("#reports-container").evaluate(list => {
            const [first, second] = [...list.querySelectorAll("a.report-item")];
            const avatar = first.querySelector(".conversation-avatar").getBoundingClientRect();
            const nextAvatar = second.querySelector(".conversation-avatar").getBoundingClientRect();
            const search = document.querySelector(".conversation-search").getBoundingClientRect();
            return {
                height: first.getBoundingClientRect().height,
                gap: second.getBoundingClientRect().top - first.getBoundingClientRect().bottom,
                avatar: avatar.height,
                avatarGap: nextAvatar.top - avatar.bottom,
                afterSearch: first.getBoundingClientRect().top - search.bottom
            };
        });
        assert.equal(spacing.gap, 0);
        assert.equal(spacing.avatar, 44);
        assert.equal(spacing.height, 62);
        assert.ok(spacing.avatarGap >= 18 && spacing.afterSearch >= 10);
        await page.locator("#search-input").fill("mArIa FiX");
        assert.equal(await page.locator("a.report-item").count(), 1);
        assert.match(await page.locator(".conversation-preview").textContent(), /Synthetic incoming message/);
        assert.equal(await page.locator(".conversation-meta time").evaluate(node => getComputedStyle(node).fontSize), "13px");
        await page.locator("a.report-item").click();
        const chat = viewport.width >= 1024 ? page.frameLocator("#desktop-conversation-frame") : page;
        await chat.locator('[data-message-id="102"]').waitFor();
        const incoming = chat.locator('[data-message-id="102"] .chat-bubble p');
        assert.equal(await incoming.textContent(), "Status update: Reviewed\nDetails on line two.");
        assert.equal(await incoming.locator("strong").textContent(), "Status update");
        if (process.env.SAGIP_SCREENSHOT_DIR && viewport.width >= 1024) {
            await page.screenshot({ path: path.join(process.env.SAGIP_SCREENSHOT_DIR, "desktop-conversation.png") });
        }
        await chat.locator("#message-input").fill("Preserved draft");
        const sendsBeforeQueue = sends;
        await chat.locator("#attachment-input").setInputFiles({
            name: "a-very-long-fixture-document-filename-to-check-truncation.txt", mimeType: "text/plain", buffer: Buffer.from("draft attachment")
        });
        await chat.locator(".selected-attachment-chip").waitFor();
        assert.equal(sends, sendsBeforeQueue);
        const metrics = await chat.locator(".selected-attachment-chip").evaluate(chip => {
            const name = chip.querySelector("span");
            const remove = getComputedStyle(chip.querySelector("button"));
            return {
                width: chip.offsetWidth, height: chip.offsetHeight,
                icon: chip.querySelector("svg").getBoundingClientRect().width,
                clipped: name.scrollWidth > name.clientWidth,
                border: remove.borderTopWidth, background: remove.backgroundColor,
                filenameColor: getComputedStyle(name).color, filenameWeight: getComputedStyle(name).fontWeight,
                iconColor: getComputedStyle(chip.querySelector("svg")).color, removeColor: remove.color
            };
        });
        assert.deepEqual(metrics, {
            width: 220, height: 60, icon: 26, clipped: true, border: "0px", background: "rgba(0, 0, 0, 0)",
            filenameColor: "rgb(0, 0, 0)", filenameWeight: "600", iconColor: "rgb(0, 0, 0)", removeColor: "rgb(0, 0, 0)"
        });
        if (process.env.SAGIP_SCREENSHOT_DIR && viewport.width === 390) {
            await page.screenshot({ path: path.join(process.env.SAGIP_SCREENSHOT_DIR, "pending-attachment.png") });
        }
        const preview = await chat.locator("#selected-attachments").boundingBox();
        const composer = await chat.locator("#message-input").boundingBox();
        assert.ok(preview.y + preview.height <= composer.y);
        await chat.locator(".remove-selected-attachment").click();
        assert.equal(await chat.locator("#message-input").inputValue(), "Preserved draft");
        await chat.locator("#open-report-media-info").click();
        await chat.locator("#media-search-input").fill("REVIEWED");
        await chat.locator(".conversation-search-result mark").waitFor();
        await chat.locator(".conversation-search-result").click();
        await chat.locator('[data-message-id="102"].search-message-highlight').waitFor();
        await chat.locator("#attachment-input").setInputFiles([
            { name: "fixture.png", mimeType: "image/png", buffer: profileImage },
            { name: "fixture.webm", mimeType: "video/webm", buffer: Buffer.from("fixture") }
        ]);
        await chat.locator(".selected-attachment-chip img").waitFor();
        await chat.locator(".selected-attachment-chip video").waitFor();
        assert.equal(sends, sendsBeforeQueue);
        await chat.locator("#send-message-button").click();
        await chat.locator(".selected-attachment-chip").first().waitFor({ state: "detached" });
        assert.equal(sends, sendsBeforeQueue + 1);
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
        if (viewport.width === 390) {
            await page.goto(origin + "/menu.html");
            const openPicture = () => page.locator("#profile-picture-edit").click();
            const selectPicture = () => page.locator("#profile-picture-file").setInputFiles({
                name: "resident.png", mimeType: "image/png", buffer: profileImage
            });
            await openPicture();
            await page.locator("#profile-picture-dialog").waitFor();
            await page.waitForFunction(() => {
                const sheet = document.querySelector("#profile-picture-dialog");
                const rect = sheet.getBoundingClientRect();
                return getComputedStyle(sheet).borderTopWidth === "0px" &&
                    rect.left === 0 && rect.right === innerWidth && Math.abs(rect.bottom - innerHeight) < 1;
            });
            assert.equal(await page.locator("[data-remove]").isHidden(), true);
            assert.equal(await page.evaluate(() => SagipApi.handleAndroidBack()), true);
            await page.locator("#profile-picture-dialog[open]").waitFor({ state: "detached" });
            await openPicture();
            await page.mouse.click(12, 60);
            await page.locator("#profile-picture-dialog[open]").waitFor({ state: "detached" });
            await openPicture();
            await page.locator("[data-view]").click();
            await page.locator(".picture-notice img").waitFor();
            await page.locator(".picture-notice button").click();
            await openPicture();
            await page.locator("#profile-picture-camera").evaluate(picker => {
                picker.click = () => { throw new DOMException("Denied", "NotAllowedError"); };
            });
            await page.locator("[data-camera]").click();
            assert.match(await page.locator("#picture-heading").textContent(), /permissions/);
            await page.locator(".picture-notice button").click();
            await openPicture();
            await page.locator("#profile-picture-camera").setInputFiles({
                name: "camera.png", mimeType: "image/png", buffer: profileImage
            });
            await page.locator(".picture-preview canvas").waitFor();
            await page.locator(".picture-preview [data-close]").click();
            await openPicture();
            await selectPicture();
            await page.locator(".picture-preview canvas").waitFor();
            await page.locator(".picture-preview [data-close]").click();
            assert.equal(pictureWrites, 0);
            await openPicture();
            await selectPicture();
            await page.locator(".picture-preview button[type=submit]").click();
            await page.locator(".picture-notice").waitFor();
            assert.equal(pictureSaved, false);
            await page.locator(".picture-notice button").click();
            await openPicture();
            await selectPicture();
            await page.locator(".picture-preview button[type=submit]").click();
            await page.locator(".picture-notice").waitFor();
            assert.equal(pictureSaved, true);
            await page.reload();
            await page.locator('img[data-resident-picture][src^="blob:"]').waitFor();
            await openPicture();
            await page.locator("[data-remove]").click();
            await page.locator(".picture-notice").waitFor();
            assert.equal(pictureSaved, false);
            await page.evaluate(() => SagipLanguage.set("en"));
            await page.goto(origin + "/settings.html");
            await page.locator(".sagip-loading[open]").waitFor();
            assert.equal(await page.locator(".heartbeat-loading-text").textContent(), "Loading settings...");
            await page.locator("#settings-list").waitFor();
            await page.goto(origin + "/archive.html");
            await page.locator(".sagip-loading[open]").waitFor();
            assert.equal(await page.locator(".heartbeat-loading-text").textContent(), "Loading archived reports...");
            assert.equal(await page.locator("#archive-empty").isHidden(), true);
            await page.locator("#archive-retry").click();
            await page.locator("#archive-empty").waitFor();
        } else {
            await chat.locator("#message-input").fill("Draft for the first conversation");
            await page.locator("#search-input").clear();
            await page.locator('a[data-conversation="43"]').click();
            await chat.locator("#conversation-reference").getByText("Second dispatcher").waitFor();
            await page.goBack();
            await chat.locator('[data-message-id="102"]').waitFor();
        const incoming = chat.locator('[data-message-id="102"] .chat-bubble p');
        assert.equal(await incoming.textContent(), "Status update: Reviewed\nDetails on line two.");
        assert.equal(await incoming.locator("strong").textContent(), "Status update");
            assert.equal(await chat.locator("#message-input").inputValue(), "Draft for the first conversation");
            assert.equal(await page.locator('a[data-conversation="42"]').getAttribute("aria-current"), "true");
            await page.goForward();
            await chat.locator("#conversation-reference").getByText("Second dispatcher").waitFor();
            await page.goto(origin + "/reports.html");
            await page.locator('[data-open-report-id="42"]').click();
            await page.locator(".receipt-timeline [aria-current=step]").waitFor();
            assert.equal(await page.locator(".report-detail-section:visible").count(), 5);
            assert.equal(await page.locator("#detail-download-receipt").evaluate(button =>
                button.offsetWidth === document.getElementById("detail-delete-report").offsetWidth), true);
            if (process.env.SAGIP_SCREENSHOT_DIR) {
                await page.screenshot({ path: path.join(process.env.SAGIP_SCREENSHOT_DIR, "report-receipt.png") });
            }
            const download = page.waitForEvent("download");
            await page.locator("#detail-download-receipt").click();
            assert.equal((await download).suggestedFilename(), "SagipLokal-Receipt-CN-BROWSER-42.pdf");
            await page.goto(origin + "/menu.html");
            await page.locator("#profile-picture-edit").click();
            const metrics = await page.locator("#profile-picture-dialog").evaluate(sheet => {
                const panel = document.querySelector(".menu-page").getBoundingClientRect();
                const rect = sheet.getBoundingClientRect();
                return { width: rect.width, offset: (rect.left + rect.right - panel.left - panel.right) / 2 };
            });
            assert.ok(metrics.width <= 480 && Math.abs(metrics.offset) < 2);
            await page.locator(".picture-sheet-cancel").click();
            await page.locator("#profile-picture-dialog[open]").waitFor({ state: "detached" });
        }
        assert.deepEqual(errors, []);
        await context.close();
    }
});

test("login, notification persistence and Android push links against an isolated browser fixture", {
    skip: !browserModule || !browserBinary, timeout: 45_000
}, async t => {
    const { chromium } = require(browserModule);
    const browser = await chromium.launch({
        executablePath: browserBinary,
        args: ["--disable-background-networking", "--no-sandbox", "--disable-gpu"]
    });
    t.after(() => browser.close());
    const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const origin = "http://sagip.test";
    const root = path.resolve(__dirname, "..");
    const report = { id: "42", reference: "CN-FIXTURE", category: "Others", status: "Reviewed",
        timestamp: "2026-12-04T01:00:00Z", statusHistory: [], media: [] };
    const notifications = [
        { ...report, reportId: report.id, type: "message", id: "message-1" },
        { ...report, reportId: report.id, type: "status", id: "1" }
    ];
    let readRequests = 0;
    let loginRequests = 0;
    let individualReads = 0;
    let legacyBulk = false;
    let completeLogin;
    let completeRead;
    let requestArrived;
    const nextRequest = () => new Promise(resolve => { requestArrived = resolve; });
    await context.addInitScript(() => {
        window.SAGIP_API_BASE_URL = location.origin;
        const listeners = {};
        window.Capacitor = {
            getPlatform: () => "android",
            Plugins: { PushNotifications: {
                addListener: (event, handler) => {
                    listeners[event] = handler;
                    return { then: resolve => resolve({ remove() {} }) };
                },
                checkPermissions: async () => ({ receive: "denied" })
            } }
        };
        window.tapPush = kind => listeners.pushNotificationActionPerformed({
            notification: { data: { reportId: "42", kind } }
        });
    });
    await context.route("**/*", async route => {
        const url = new URL(route.request().url());
        if (url.origin !== origin) return route.abort();
        const json = (body, status = 200) => route.fulfill({ status, json: body });
        if (url.pathname === "/api/slow-fixture") {
            await new Promise(resolve => setTimeout(resolve, 300));
            return json({ success: true });
        }
        if (url.pathname === "/api/failing-fixture") return route.abort("failed");
        if (url.pathname === "/api/auth/login") {
            loginRequests++;
            await new Promise(resolve => { completeLogin = resolve; requestArrived(); });
            return loginRequests === 1
                ? json({ message: "Invalid credentials." }, 401)
                : json({ success: true, token: "fixture-token", language: "en" });
        }
        if (url.pathname === "/api/auth/me") return json({ success: true });
        if (url.pathname === "/api/notifications/read-all") {
            readRequests++;
            if (legacyBulk) return json({ success: false }, 404);
            if (readRequests === 1) return json({ success: false }, 503);
            await new Promise(resolve => { completeRead = resolve; requestArrived(); });
            for (const item of notifications) item.isRead = true;
            return json({ success: true, read: notifications.map(({ id, type }) => ({ id, type })) });
        }
        if (url.pathname.endsWith("/read")) {
            individualReads++;
            const [, , , type, id] = url.pathname.split("/");
            const notification = notifications.find(item => item.type === type && item.id === id);
            if (!notification) return json({ success: false }, 404);
            notification.isRead = true;
            return json({ success: true });
        }
        if (url.pathname === "/api/notifications") return json({ success: true, notifications });
        if (url.pathname === "/api/resident/unread") return json({
            success: true, messages: true, notifications: notifications.some(item => !item.isRead)
        });
        if (url.pathname === "/api/reports") return json({ success: true, reports: [report] });
        if (url.pathname === "/api/reports/42") return json({ success: true, report });
        if (url.pathname.startsWith("/api/")) return json({ success: true, messages: [], profile: {} });
        if (!/^\/[a-z-]+\.(html|css|js)$/.test(url.pathname)) return route.abort();
        return route.fulfill({ path: path.join(root, url.pathname) });
    });
    const page = await context.newPage();
    page.setDefaultTimeout(5_000);
    await page.goto(origin + "/login.html?view=get-started");
    await page.locator("#get-started-page .login-button").click();
    await page.locator("#login-mobile-number").fill("09123456789");
    await page.locator("#login-passcode").fill("12345");
    const loader = page.locator(".sagip-loading[open]");
    const firstLogin = nextRequest();
    await page.locator("#login-submit").click();
    await loader.waitFor();
    const appearance = await loader.evaluate(node => ({
        text: node.innerText, animation: getComputedStyle(node.querySelector(".ecg-trace")).animationName,
        border: getComputedStyle(node).borderTopWidth,
        blur: getComputedStyle(node, "::backdrop").backdropFilter,
        waveform: node.querySelector(".ecg-trace").getAttribute("d")
    }));
    assert.deepEqual(appearance, {
        text: "Signing in...", animation: "ecg-scan", border: "0px", blur: "blur(3px)",
        waveform: "M3 25 H25 L34 16 L43 37 L54 5 L65 25 H107"
    });
    const bounds = await loader.boundingBox();
    assert.ok(Math.abs(bounds.x + bounds.width / 2 - 195) < 2);
    assert.ok(Math.abs(bounds.y + bounds.height / 2 - 422) < 2);
    if (process.env.SAGIP_SCREENSHOT_DIR) {
        await page.screenshot({ path: path.join(process.env.SAGIP_SCREENSHOT_DIR, "heartbeat-login.png") });
    }
    await firstLogin;
    assert.equal(loginRequests, 1);
    completeLogin();
    await page.locator("#app-alert-modal[open]").waitFor();
    await loader.waitFor({ state: "detached" });
    await page.locator("#app-alert-ok").click();
    assert.equal(await page.locator("#login-mobile-number").inputValue(), "09123456789");
    await page.evaluate(() => SagipLanguage.set("tl"));
    const login = nextRequest();
    await page.locator("#login-submit").click();
    await login;
    assert.equal(await loader.locator(".heartbeat-loading-text").textContent(), "Nagsa-sign in...");
    completeLogin();
    await page.waitForURL("**/index.html");
    const overlapping = await page.evaluate(async () => {
        let finishFirst, finishSecond;
        const first = new Promise(resolve => { finishFirst = resolve; });
        const second = new Promise(resolve => { finishSecond = resolve; });
        const loadingFirst = SagipApi.withLoading(() => first, "Saving changes...");
        const loadingSecond = SagipApi.withLoading(() => second, "Downloading attachment...");
        finishFirst();
        await loadingFirst;
        const during = document.querySelector(".sagip-loading[open] .heartbeat-loading-text")?.textContent;
        finishSecond();
        await loadingSecond;
        return { during, closed: !document.querySelector(".sagip-loading[open]") };
    });
    assert.deepEqual(overlapping, { during: "Downloading attachment...", closed: true });
    const problems = await page.evaluate(async () => {
        const check = async (url, options) => {
            try {
                await SagipApi.request(url, options);
                return "No error";
            } catch (error) {
                return error.message;
            }
        };
        const timeout = await check("/api/slow-fixture", { timeoutMs: 25, loading: true });
        const failed = await check("/api/failing-fixture", { loading: true });
        Object.defineProperty(navigator, "onLine", { configurable: true, value: false });
        const offline = await check("/api/auth/me", { loading: true });
        delete navigator.onLine;
        return { timeout, failed, offline, session: await SagipApi.getSession() };
    });
    assert.match(problems.timeout, /too long/);
    assert.match(problems.failed, /Unable to reach/);
    assert.match(problems.offline, /offline/);
    assert.equal(problems.session, "fixture-token");
    await loader.waitFor({ state: "detached" });
    const startup = Date.now();
    await page.goto(origin + "/login.html");
    assert.equal(await loader.count(), 0);
    await page.waitForURL("**/index.html");
    assert.ok(Date.now() - startup >= 2000);
    await page.goto(origin + "/notification.html");
    await page.locator(".notification-item.is-unread").waitFor();
    const badge = page.locator('.home-bottom-nav a[href="notification.html"].has-unread');
    await badge.waitFor();
    const mark = async () => {
        await page.locator("#notification-menu-toggle").click();
        await page.locator("#notification-read-all").click();
    };
    await mark();
    await page.locator("#notification-read-error").waitFor();
    await page.locator(".notification-item.is-unread").waitFor();
    const bulkRead = nextRequest();
    await mark();
    await loader.waitFor();
    await bulkRead;
    assert.equal(await page.locator("#notification-menu-toggle").isDisabled(), true);
    await page.locator("#notification-read-all").dispatchEvent("click");
    assert.equal(readRequests, 2);
    completeRead();
    await loader.waitFor({ state: "detached" });
    await badge.waitFor({ state: "detached" });
    await page.locator(".notification-item:not(.is-unread)").waitFor();
    await page.reload();
    await page.locator(".notification-item:not(.is-unread)").waitFor();
    await page.locator('[data-type="status"]').click();
    await page.locator(".notification-item:not(.is-unread)").waitFor();
    notifications.push({ ...report, reportId: report.id, type: "status", id: "2" });
    await page.evaluate(() => dispatchEvent(new Event("online")));
    await page.locator(".notification-item.is-unread").waitFor();
    await badge.waitFor();
    legacyBulk = true;
    await mark();
    await badge.waitFor({ state: "detached" });
    await page.locator(".notification-item.is-unread").waitFor({ state: "detached" });
    assert.equal(individualReads, 1);
    await page.evaluate(() => window.tapPush("status"));
    await page.waitForURL(url => url.pathname === "/reports.html");
    await page.locator("#report-details-content").waitFor();
    await page.evaluate(() => window.tapPush("message"));
    await page.waitForURL("**/chat.html?id=42");
});

test("confirmed logout clears Android and web sessions before the original startup screen", {
    skip: !browserModule || !browserBinary, timeout: 75_000
}, async t => {
    const { chromium } = require(browserModule);
    const browser = await chromium.launch({
        executablePath: browserBinary,
        args: ["--disable-background-networking", "--no-sandbox", "--disable-gpu"],
        ignoreDefaultArgs: ["--disable-back-forward-cache"]
    });
    t.after(() => browser.close());
    const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const origin = "http://sagip-logout.test";
    const root = path.resolve(__dirname, "..");
    let logoutRequests = 0;
    let revoked = false;
    let finishLogout;
    let reportLogout;
    const logoutReceived = new Promise(resolve => { reportLogout = resolve; });
    await context.addInitScript(() => {
        window.SAGIP_API_BASE_URL = location.origin;
        window.Capacitor = {
            getPlatform: () => "android",
            Plugins: { ResidentSession: {
                read: async () => ({ token: localStorage.getItem("fixture-native-token") }),
                clear: async () => localStorage.removeItem("fixture-native-token")
            } }
        };
    });
    await context.route("**/*", async route => {
        const url = new URL(route.request().url());
        if (url.origin !== origin) return route.abort();
        const json = (body, status = 200) => route.fulfill({ status, json: body });
        if (url.pathname === "/api/auth/logout") {
            assert.equal(route.request().headers().authorization, "Bearer logout-fixture");
            logoutRequests++;
            await new Promise(resolve => {
                finishLogout = resolve;
                reportLogout();
            });
            revoked = true;
            return json({ success: true });
        }
        if (url.pathname === "/api/auth/me") {
            return !revoked && route.request().headers().authorization === "Bearer logout-fixture"
                ? json({ success: true, user: { firstName: "Resident", lastName: "Fixture" } })
                : json({ success: false }, 401);
        }
        if (url.pathname === "/api/reports") return json({ success: true, reports: [] });
        if (url.pathname.startsWith("/api/")) return json({ success: true });
        const file = path.resolve(root, "." + url.pathname);
        if (!file.startsWith(root + path.sep)) return route.abort();
        return route.fulfill({ path: file }).catch(() => route.abort());
    });
    const page = await context.newPage();
    await page.goto(origin + "/login.html?view=get-started");
    await page.evaluate(() => {
        localStorage.setItem("fixture-native-token", "logout-fixture");
        sessionStorage.setItem("sagip_session_token", "logout-fixture");
        SagipLanguage.set("tl");
    });

    await page.goto(origin + "/login.html");
    await page.locator("#title-page").waitFor({ state: "visible" });
    await page.waitForURL("**/index.html");
    await page.waitForFunction(() => !document.documentElement.classList.contains("auth-check-pending"));
    await page.goto(origin + "/menu.html");
    await page.locator("#logout-button").click();
    await page.locator("#cancel-logout").click();
    assert.equal(logoutRequests, 0);
    assert.equal(await page.evaluate(() => SagipApi.getSession()), "logout-fixture");
    await page.locator("#logout-button").click();
    await page.locator("#confirm-logout").click();
    await logoutReceived;
    assert.equal(page.url(), origin + "/menu.html");
    assert.equal(await page.locator("#cancel-logout").isDisabled(), true);
    finishLogout();

    await page.waitForURL(origin + "/login.html");
    await page.locator("#title-page").waitFor({ state: "visible" });
    assert.equal(await page.locator("#get-started-page").isVisible(), false);
    assert.equal(await page.locator("#login-page").isVisible(), false);
    assert.deepEqual(await page.evaluate(async () => ({
        session: await SagipApi.getSession(),
        native: localStorage.getItem("fixture-native-token"),
        web: sessionStorage.getItem("sagip_session_token"),
        language: SagipLanguage.get(),
        backHandled: SagipApi.handleAndroidBack()
    })), { session: null, native: null, web: null, language: "tl", backHandled: true });
    await page.locator("#get-started-page").waitFor({ state: "visible" });
    assert.ok(await page.evaluate(() => performance.now()) >= 2000);
    assert.equal(logoutRequests, 1);

    await page.goBack();
    await page.waitForURL(origin + "/login.html");
    await page.locator("#get-started-page").waitFor({ state: "visible" });
    assert.equal(await page.evaluate(() => SagipApi.getSession()), null);
    const reopened = await context.newPage();
    await reopened.goto(origin + "/login.html");
    await reopened.locator("#title-page").waitFor({ state: "visible" });
    await reopened.locator("#get-started-page").waitFor({ state: "visible" });
    assert.ok(await reopened.evaluate(() => performance.now()) >= 2000);
});

test("Create a Complaint validates, retries submission and shows the saved reference", {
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
        await page.goto(origin + "/create-complaint.html");
        await page.waitForFunction(() => document.getElementById("contact").value === "09123456789");

        const nextComplaint = page.locator("#next-complaint");
        const modal = page.locator("#app-alert-modal");
        const assertPopup = async message => {
            await modal.waitFor();
            assert.match(await page.locator("#app-alert-message").textContent(), message);
            assert.match(page.url(), /create-complaint\.html$/);
            assert.equal(await page.locator(".complaint-field-error, #complaint-validation-summary, #complaint-form [aria-invalid]").count(), 0);
            await page.locator("#app-alert-ok").click();
            await modal.waitFor({ state: "hidden" });
        };
        const requiredMessage = /^Please complete all required fields before proceeding to the next step\.$/;
        const highlightedFields = () => page.locator(".complaint-required-empty").evaluateAll(
            fields => fields.map(field => field.id)
        );

        await nextComplaint.click();
        await assertPopup(requiredMessage);
        assert.deepEqual(await highlightedFields(), ["incident-location", "description"]);
        await page.waitForFunction(() =>
            getComputedStyle(document.getElementById("incident-location")).borderTopColor === "rgb(201, 21, 43)"
        );

        const location = page.locator("#incident-location");
        await location.fill("Court entrance, Phase III, Barangay Yakal, Silang Cavite");
        assert.deepEqual(await highlightedFields(), ["description"]);
        await page.waitForFunction(() =>
            getComputedStyle(document.getElementById("incident-location")).borderTopColor !== "rgb(201, 21, 43)"
        );
        await nextComplaint.click();
        await assertPopup(requiredMessage);
        assert.equal(await location.inputValue(), "Court entrance, Phase III, Barangay Yakal, Silang Cavite");
        await page.locator("#description").fill("Synthetic report");

        await page.locator("#category").evaluate(select => { select.selectedIndex = -1; });
        await nextComplaint.click();
        await assertPopup(requiredMessage);
        assert.deepEqual(await highlightedFields(), ["category-trigger"]);
        await page.locator("#category-trigger").click();
        await page.locator('#category-menu [data-value="Noise Complaint"]').click();
        assert.deepEqual(await highlightedFields(), []);
        await page.evaluate(() => {
            const select = document.getElementById("followup");
            select.value = "Email";
            select.dispatchEvent(new Event("change", { bubbles: true }));
        });
        assert.equal(await page.locator("#contact").getAttribute("type"), "email");
        assert.equal(await page.locator('#followup option[value="Notification"]').count(), 0);
        assert.equal(await page.locator("#description-count").textContent(), "16/500");
        await location.fill("Court entrance, Phase III, Barangay Yakal, Silang Cebu");
        await nextComplaint.click();
        await assertPopup(/outside Barangay Yakal/);
        await location.fill("Court entrance, Phase III, Barangay Yakal, Silang Cavite");
        await nextComplaint.click();
        await page.waitForURL("**/confirmation.html");
        assert.equal(await page.locator("#review-incident-location").textContent(), "Court entrance, Phase III, Barangay Yakal, Silang Cavite");
        assert.equal(await page.evaluate(() =>
            JSON.parse(sessionStorage.getItem("sagip_current_complaint")).followup
        ), "Email");
        assert.equal(await page.locator("#review-contact").textContent(), "fixture@example.invalid");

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
