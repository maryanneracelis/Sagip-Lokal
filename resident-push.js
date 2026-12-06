const { createHash } = require("node:crypto");

function registerPushDeviceRoutes(app, pool, requireAuth, requireResident) {
    app.put("/api/resident/push-device", requireAuth, requireResident, async (req, res) => {
        const { token, previousToken } = req.body || {};
        const validToken = value => typeof value === "string" && /^[A-Za-z0-9_:-]{20,4096}$/.test(value);
        if (!validToken(token) || (previousToken != null && !validToken(previousToken))) {
            return res.status(400).json({ success: false });
        }
        const sessionHash = createHash("sha256").update(req.get("authorization").slice(7)).digest("hex");
        try {
            await pool.query(`
                WITH removed AS (
                    DELETE FROM public.resident_push_devices WHERE token = $3 AND token <> $1 AND session_hash = $2
                )
                INSERT INTO public.resident_push_devices (token, session_hash)
                SELECT $1, token_hash FROM public.account_sessions WHERE token_hash = $2
                ON CONFLICT (token) DO UPDATE SET session_hash = EXCLUDED.session_hash
            `, [token, sessionHash, previousToken || null]);
            return res.sendStatus(204);
        } catch {
            return res.status(503).json({ success: false });
        }
    });
}

function pushPayload(event) {
    const tagalog = event.language === "tl";
    const message = event.kind === "message";
    const title = message
        ? (tagalog ? "Bagong mensahe mula sa Dispatch" : "New message from Dispatch")
        : (tagalog ? "Na-update ang katayuan ng ulat" : "Report status updated");
    const body = event.status === "Submitted"
        ? (tagalog ? "Natanggap ng Dispatch ang iyong ulat." : "Dispatch received your report.")
        : message
        ? (tagalog ? "May bagong mensahe tungkol sa iyong reklamo." : "You have received a new message regarding your complaint.")
        : (tagalog ? "May bagong update sa katayuan ng iyong ulat." : "The status of your report has changed.");
    return {
        token: event.token,
        data: {
            reportId: String(event.report_id),
            kind: event.kind,
            eventId: String(event.id),
            title,
            body,
            sessionBinding: createHash("sha256").update(`${event.session_hash}:resident-push`).digest("hex")
        },
        android: { priority: "high", ttl: 300000 }
    };
}

function createPushWorker(pool, send) {
    let running = false;
    const tick = async () => {
        if (running) return;
        running = true;
        try {
            const { rows: jobs } = await pool.query(`
                WITH pending AS (
                    SELECT id FROM public.resident_push_events
                    WHERE completed_at IS NULL AND available_at <= now()
                      AND created_at > now() - interval '5 minutes'
                      AND (claimed_at IS NULL OR claimed_at < now() - interval '2 minutes')
                    ORDER BY id LIMIT 10 FOR UPDATE SKIP LOCKED
                )
                UPDATE public.resident_push_events e SET claimed_at = now()
                FROM pending p WHERE e.id = p.id RETURNING e.*, e.claimed_at::text AS lease
            `);
            for (const job of jobs) {
                const { rows: devices } = await pool.query(`
                    SELECT u.settings_language AS language, d.token, d.session_hash
                    FROM public.reports r
                    JOIN public.users u ON u.id = r.resident_id AND u.account_status = 'active'
                    JOIN public.account_sessions s ON s.user_id = u.id AND s.expires_at > now()
                    JOIN public.resident_push_devices d ON d.session_hash = s.token_hash
                    WHERE r.id = $1 AND r.deleted_at IS NULL
                      AND CASE WHEN $2 = 'message' THEN u.notify_messages
                               ELSE r.followup = 'Notification' AND u.notify_report_status END
                `, [job.report_id, job.kind]);
                let retry = devices.length === 0;
                for (const device of devices) {
                    const deviceHash = createHash("sha256").update(device.token).digest("hex");
                    if (job.sent_device_hashes.includes(deviceHash)) continue;
                    try {
                        const current = await pool.query(`
                            SELECT 1 FROM public.resident_push_devices d
                            JOIN public.account_sessions s ON s.token_hash = d.session_hash AND s.expires_at > now()
                            JOIN public.users u ON u.id = s.user_id AND u.account_status = 'active'
                            JOIN public.reports r ON r.id = $3 AND r.resident_id = u.id AND r.deleted_at IS NULL
                            WHERE d.token = $1 AND d.session_hash = $2
                              AND CASE WHEN $4 = 'message' THEN u.notify_messages
                                       ELSE r.followup = 'Notification' AND u.notify_report_status END
                        `, [device.token, device.session_hash, job.report_id, job.kind]);
                        if (!current.rowCount) {
                            retry = true;
                            continue;
                        }
                        await send(pushPayload({ ...job, ...device }));
                        await pool.query(`
                            UPDATE public.resident_push_events
                            SET sent_device_hashes = array_append(sent_device_hashes, $2)
                            WHERE id = $1 AND claimed_at = $3
                        `, [job.id, deviceHash, job.lease]);
                    } catch (error) {
                        if (["messaging/registration-token-not-registered", "messaging/invalid-registration-token"].includes(error.code)) {
                            await pool.query("DELETE FROM public.resident_push_devices WHERE token = $1 AND session_hash = $2",
                                [device.token, device.session_hash]);
                        } else {
                            retry = true;
                            console.error("Resident push delivery failed.", {
                                eventId: job.id, code: /^messaging\/[a-z-]+$/.test(error.code) ? error.code : "unknown"
                            });
                        }
                    }
                }
                await pool.query(`
                    UPDATE public.resident_push_events
                    SET completed_at = CASE WHEN $2 THEN NULL ELSE now() END,
                        available_at = now() + interval '20 seconds', claimed_at = NULL
                    WHERE id = $1 AND claimed_at = $3
                `, [job.id, retry, job.lease]);
            }
        } catch {
            console.error("Resident push queue unavailable.");
        } finally {
            running = false;
        }
    };
    return tick;
}

function startResidentPush(pool, send) {
    const tick = createPushWorker(pool, send);
    setInterval(tick, 5000).unref();
    void tick();
}

module.exports = { registerPushDeviceRoutes, startResidentPush, createPushWorker, pushPayload };
