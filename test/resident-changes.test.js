const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const { createHash } = require("node:crypto");
const { test } = require("node:test");
const { jsPDF } = require("jspdf");
const { latestEligibleBirthday, validateBirthday } = require("../registration-birthday");
const { deliverReportFollowup } = require("../report-followup");
const { createPushWorker, pushPayload } = require("../resident-push");

test("Android push payload is bound to the session and omits private report details", () => {
    const event = { id: 16, report_id: 42, token: "fixture", kind: "message",
        session_hash: "fixture-session-hash", message: "private message" };
    const message = pushPayload(event);
    assert.equal(message.data.reportId, "42");
    assert.equal(message.data.kind, "message");
    assert.equal(message.data.title, "New message from Dispatch");
    assert.equal(message.data.eventId, "16");
    assert.equal(message.android.priority, "high");
    assert.match(message.data.sessionBinding, /^[a-f0-9]{64}$/);
    assert.notEqual(message.data.sessionBinding, pushPayload({ ...event, session_hash: "different" }).data.sessionBinding);
    assert.doesNotMatch(JSON.stringify(message), /private message|fixture-session-hash/);
    const update = pushPayload({ ...event, kind: "status", category: "Others", status: "Reviewed", language: "tl" });
    assert.match(update.data.body, /katayuan/);
    assert.doesNotMatch(update.data.body, /Others|Reviewed/);
});

test("push worker rechecks device ownership, deactivates invalid tokens and avoids duplicate sends", async () => {
    const active = { id: 1, report_id: 42, token: "active", kind: "message", session_hash: "first" };
    const revoked = { ...active, id: 2, token: "revoked" };
    const invalid = { ...active, id: 3, token: "invalid" };
    const transient = { ...active, id: 4, token: "transient" };
    const jobs = [{ ...active, lease: "fixture-lease", sent_device_hashes: [] }];
    let queued = [...jobs];
    const finished = new Map();
    let timedOut = false;
    let revokedRemoved = false;
    const removed = [];
    const sent = [];
    const tick = createPushWorker({
        async query(sql, params) {
            if (sql.includes("SKIP LOCKED")) {
                const rows = queued;
                queued = [];
                return { rows };
            }
            if (sql.includes("SELECT u.settings_language")) {
                return { rows: [active, ...(revokedRemoved ? [] : [revoked]), ...(removed.length ? [] : [invalid]), transient] };
            }
            if (sql.includes("array_append")) {
                jobs.find(job => job.id === params[0]).sent_device_hashes.push(params[1]);
                return {};
            }
            if (sql.includes("SET completed_at")) return finished.set(params[0], !params[1]);
            if (sql.includes("DELETE")) return removed.push(params);
            return { rowCount: Number(params[0] !== "revoked") };
        }
    }, async payload => {
        sent.push(payload.token);
        if (payload.token === "transient" && !timedOut) {
            timedOut = true;
            throw Object.assign(new Error("Mock temporary outage"), { code: "messaging/server-unavailable" });
        }
        if (payload.token === "invalid") {
            throw Object.assign(new Error("invalid fixture token"), {
                code: "messaging/registration-token-not-registered"
            });
        }
    });
    await Promise.all([tick(), tick()]);
    assert.equal(finished.get(active.id), false);
    assert.deepEqual(jobs[0].sent_device_hashes, [createHash("sha256").update("active").digest("hex")]);
    queued = [...jobs];
    revokedRemoved = true;
    await tick();
    assert.equal(finished.get(active.id), true);
    assert.deepEqual(sent, ["active", "invalid", "transient", "transient"]);
    assert.deepEqual(removed, [["invalid", "first"]]);
});

test("birthdate cutoff uses complete calendar dates and midnight in Manila", () => {
    const now = new Date("2026-12-03T16:05:00Z");
    assert.equal(latestEligibleBirthday(now), "2008-12-04");
    assert.equal(validateBirthday("2008-12-04", now), "eligible");
    assert.equal(validateBirthday("2008-12-03", now), "eligible");
    assert.equal(validateBirthday("2008-12-05", now), "underage");
    for (const date of ["2008-02-30", "2008-13-01", "2008-12", "2026-12-05", "2009-02-29"]) {
        assert.equal(validateBirthday(date, now), "invalid");
    }
    assert.equal(latestEligibleBirthday(new Date("2024-02-29T04:00:00Z")), "2006-02-28");
});

test("report follow-ups use one verified destination and localized status without OTPs", async t => {
    const event = {
        reference: "CN-FIXTURE", accountStatus: "active", notifyReportStatus: true,
        notifySms: true, mobileVerified: true, mobile: "+639123456789",
        emailVerified: true, email: "resident@example.invalid"
    };
    const sendSms = t.mock.fn(async (mobile, text) => {
        assert.equal(mobile, "09123456789");
        assert.match(text, /CN-FIXTURE/);
        assert.doesNotMatch(text, /OTP|verification code/);
    });
    const sendEmail = t.mock.fn(async ({ to, subject, text }) => {
        assert.equal(to, event.email);
        assert.match(subject, /CN-FIXTURE/);
        assert.match(text, /Katayuan: Nasuri/);
    });
    const delivery = { sendSms, sendEmail };

    for (const status of ["Submitted", "Received", "Under Review", "Pending", "Reviewed", "Dispatched", "On-Site", "Resolved", "Escalated", "Out of Scope", "Closed"]) {
        assert.equal(await deliverReportFollowup({ ...event, followup: "SMS", status }, delivery), "accepted");
        assert.ok(sendSms.mock.calls.at(-1).arguments[1].includes(status));
    }
    assert.equal(await deliverReportFollowup({ ...event, followup: "Email", status: "Reviewed", language: "tl" }, delivery), "accepted");
    assert.equal(await deliverReportFollowup({ ...event, followup: "SMS", status: "Submitted", notifySms: false }, delivery), "accepted");
    assert.equal(await deliverReportFollowup({ ...event, followup: "Email", emailVerified: false }, delivery), "skipped");
    assert.equal(sendSms.mock.callCount(), 12);
    assert.equal(sendEmail.mock.callCount(), 1);
    await assert.rejects(deliverReportFollowup({ ...event, followup: "SMS", status: "Closed" }, {
        ...delivery, sendSms: async () => { throw new Error("Mock delivery failure"); }
    }), /Mock delivery failure/);
});

test("receipt generator exports a populated PDF with the existing filename", async () => {
    const html = fs.readFileSync(require.resolve("../reports.html"), "utf8");
    const receipt = html.match(/async function downloadReceipt\(report\) \{[\s\S]*?\n {8}\}/)?.[0];
    assert.ok(receipt);
    let file;
    const context = {
        window: { jspdf: { jsPDF }, SagipLanguage: { translate: text => text } },
        translatedReceiptValues: new Set(),
        formatDate: () => "1 December 2026",
        getReceiptSections: () => [{ title: "Report Details", fields: [["Reference", "CN-FIXTURE"]] }],
        SagipDocuments: {
            async save(blob, filename, browserSave) {
                file = { bytes: Buffer.from(await blob.arrayBuffer()), filename };
                assert.equal(typeof browserSave, "function");
                return false;
            }
        }
    };
    const generate = vm.runInNewContext("(" + receipt + ")", context);
    await generate({ reference: "CN-FIXTURE", history: [
        { status: "Submitted", timestamp: "2026-12-01T00:00:00Z", notes: "Confirmed fixture status note" }
    ] });
    assert.equal(file.filename, "SagipLokal-Receipt-CN-FIXTURE.pdf");
    const body = file.bytes.toString("latin1");
    assert.match(body, /^%PDF-/);
    assert.match(body, /Report Submission Receipt/);
    assert.match(body, /CN-FIXTURE/);
    assert.match(body, /Confirmed fixture status note/);
    assert.match(body, /%%EOF\s*$/);
});
