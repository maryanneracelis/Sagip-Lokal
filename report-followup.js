const normalizeMobile = require("./registration-mobile");

const filipinoStatus = {
    Received: "Natanggap",
    "Under Review": "Sinusuri",
    Pending: "Nakabinbin",
    Submitted: "Naisumite",
    Reviewed: "Nasuri",
    Dispatched: "Naipadala",
    "On-Site": "Nasa Lugar",
    Resolved: "Nalutas",
    Escalated: "Iniakyat",
    "Out of Scope": "Labas sa Saklaw",
    Closed: "Isinara"
};

function reportNotice(event) {
    const filipino = event.language === "tl";
    const status = filipino ? filipinoStatus[event.status] || event.status : event.status;
    const label = filipino ? "Katayuan" : "Status";
    const subject = `SAGIP LOKAL — ${event.reference}`;
    const detail = event.status === "Submitted"
        ? (filipino ? "Naisumite ang iyong ulat at naghihintay ng pagsusuri." : "Your report was submitted and is awaiting review.")
        : (filipino ? "Buksan ang app para sa mga detalye." : "Open the app for details.");
    const category = event.categoryOther || event.category || (filipino ? "Ulat" : "Report");
    const summary = `${category} (${event.reference})`;
    return {
        subject,
        text: `SAGIP LOKAL: ${summary}. ${label}: ${status}. ${detail}`,
        emailText: filipino
            ? `Kumusta,

${summary}
${label}: ${status}

${detail}

Barangay Yakal Dispatch`
            : `Dear Resident,

Report Category: ${category}
Reference Number: ${event.reference}
Status: ${status}

${detail}

Barangay Yakal Dispatch`
    };
}

async function deliverReportFollowup(event, { sendSms, sendEmail }) {
    if (event.accountStatus !== "active" || event.notifyReportStatus === false) return "skipped";
    const { subject, text, emailText } = reportNotice(event);
    if (event.followup === "SMS") {
        const mobile = event.mobileVerified && normalizeMobile(event.mobile);
        if (!mobile) return "skipped";
        await sendSms(mobile, text);
    } else if (event.followup === "Email") {
        if (!event.emailVerified || !event.email) return "skipped";
        await sendEmail({ to: event.email, subject, text: emailText });
    } else {
        return "skipped";
    }
    return "accepted";
}

function startReportFollowupWorker(pool, delivery) {
    let busy = false;
    const tick = async () => {
        if (busy) return;
        busy = true;
        try {
            await pool.query(`
                UPDATE public.report_followup_events SET state = 'uncertain'
                WHERE state = 'sending' AND started_at < now() - interval '10 minutes'
            `);
            const { rows } = await pool.query(`
                WITH job AS (
                    SELECT id FROM public.report_followup_events
                    WHERE state = 'pending' AND available_at <= now()
                    ORDER BY available_at, id FOR UPDATE SKIP LOCKED LIMIT 10
                ), claimed AS (
                    UPDATE public.report_followup_events e
                    SET state = 'sending', started_at = now(), attempts = attempts + 1
                    FROM job WHERE e.id = job.id
                    RETURNING e.*
                )
                SELECT e.*, r.reference, r.category, r.category_other AS "categoryOther", u.account_status AS "accountStatus",
                       u.settings_language AS language, u.notify_report_status AS "notifyReportStatus",
                       u.mobile_number AS mobile,
                       u.is_mobile_verified AS "mobileVerified", u.recovery_email AS email,
                       u.is_recovery_email_verified AS "emailVerified"
                FROM claimed e JOIN public.reports r ON r.id = e.report_id
                LEFT JOIN public.users u ON u.id = e.resident_id AND u.id = r.resident_id
            `);
            for (const event of rows) {
                let state;
                try {
                    state = await deliverReportFollowup(event, delivery);
                } catch (error) {
                    const status = error.response?.status;
                    if ((status === 429 || error.retryable) && event.attempts < 3) state = "pending";
                    else if ([400, 401, 403, 422, 429].includes(status)) state = "failed";
                    else state = "uncertain";
                    console.error("Report follow-up delivery failed.", { eventId: event.id, state, status: Number.isInteger(status) ? status : undefined });
                }
                await pool.query(`
                    UPDATE public.report_followup_events SET state = $2, available_at = now() + interval '1 minute' * attempts
                    WHERE id = $1 AND state = 'sending'
                `, [event.id, state]);
            }
        } catch (error) {
            console.error("Report follow-up worker failed:", error.code || "database error");
        } finally {
            busy = false;
        }
    };
    const timer = setInterval(tick, 15_000);
    timer.unref();
    void tick();
}

module.exports = { deliverReportFollowup, startReportFollowupWorker };
