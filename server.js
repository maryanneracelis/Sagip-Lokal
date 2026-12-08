
require("dotenv").config();

const express = require("express");
const cors = require("cors");
const { Pool } = require("pg");
const axios = require("axios");
const crypto = require("crypto");
const multer = require("multer");
const path = require("node:path");

const app = express();
const PORT = 4000;
const staffGenders = new Set(["Female", "Male", "Non-binary", "Prefer not to say"]);

function manilaTodayISO() {
    const parts = new Intl.DateTimeFormat("en-US", {
        timeZone: "Asia/Manila", year: "numeric", month: "2-digit", day: "2-digit"
    }).formatToParts(new Date());
    const values = Object.fromEntries(parts.map(part => [part.type, part.value]));
    return `${values.year}-${values.month}-${values.day}`;
}

function normalizeStaffDemographics(gender, birthday, required = false) {
    const normalizedGender = typeof gender === "string" && gender.trim() ? gender.trim() : null;
    let normalizedBirthday = typeof birthday === "string" && birthday.trim() ? birthday.trim() : null;
    if ((required && (!normalizedGender || !normalizedBirthday)) ||
        (normalizedGender && !staffGenders.has(normalizedGender))) return null;
    if (normalizedBirthday) {
        const displayedDate = normalizedBirthday.match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
        if (displayedDate) normalizedBirthday = `${displayedDate[3]}-${displayedDate[1]}-${displayedDate[2]}`;
        if (!/^\d{4}-\d{2}-\d{2}$/.test(normalizedBirthday)) return null;
        const parsed = new Date(`${normalizedBirthday}T00:00:00Z`);
        if (Number.isNaN(parsed.valueOf()) || parsed.toISOString().slice(0, 10) !== normalizedBirthday ||
            normalizedBirthday > manilaTodayISO()) return null;
        const [birthYear, birthMonth, birthDay] = normalizedBirthday.split('-').map(Number);
        const [todayYear, todayMonth, todayDay] = manilaTodayISO().split('-').map(Number);
        const age = todayYear - birthYear - (todayMonth < birthMonth || (todayMonth === birthMonth && todayDay < birthDay) ? 1 : 0);
        if (age < 18) return null;
    }
    return { gender: normalizedGender, birthday: normalizedBirthday };
}

// Configure CORS once, before all API routes.
app.use(cors({
    origin: [
        "http://localhost:5500",
        "http://localhost:5501",
        "http://127.0.0.1:5500",
        "http://127.0.0.1:5501"
    ],
    methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allowedHeaders: ["Content-Type"],
    credentials: true
}));

// Read JSON request bodies.
app.use(express.json({ strict: false }));

// Serve the Admin frontend alongside its API so sign-in can use one origin.
for (const file of ["index.html", "admin.js", "admin.css", "screens.js"]) {
    app.get("/" + file, (req, res) => res.sendFile(path.join(__dirname, file)));
}
app.get("/", (req, res) => res.sendFile(path.join(__dirname, "index.html")));
app.use("/assets", express.static(path.join(__dirname, "assets"), { dotfiles: "deny" }));
app.use("/views", express.static(path.join(__dirname, "views"), { dotfiles: "deny" }));

const adminCookie = "sagip_admin_session";
const adminCookieOptions = {
    httpOnly: true,
    sameSite: "strict",
    secure: process.env.NODE_ENV === "production",
    path: "/api/admin"
};
const loginAttempts = new Map();
const loginWindow = 15 * 60 * 1000;
const attemptCleanup = setInterval(() => {
    for (const [ip, attempt] of loginAttempts) {
        if (attempt.until <= Date.now()) loginAttempts.delete(ip);
    }
}, loginWindow);
attemptCleanup.unref();

function adminTokenHash(req) {
    const cookie = (req.headers.cookie || "").split(";")
        .map(value => value.trim())
        .find(value => value.startsWith(adminCookie + "="));
    const token = cookie?.slice(adminCookie.length + 1);
    if (!token || !/^[a-f0-9]{64}$/.test(token)) return null;
    return crypto.createHash("sha256").update(token).digest("hex");
}

app.post("/api/admin/login", async (req, res) => {
    const { adminId, password, rememberMe } = req.body || {};
    const invalid = () => res.status(401).json({ message: "Invalid Admin ID or password." });
    if (typeof adminId !== "string" || !/^SL-A-[0-9]{4}$/.test(adminId)
        || typeof password !== "string" || !password || password.length > 1024) {
        return invalid();
    }

    const ip = req.ip;
    let attempt = loginAttempts.get(ip);
    if (!attempt || attempt.until <= Date.now()) {
        attempt = { count: 0, until: Date.now() + loginWindow };
        loginAttempts.set(ip, attempt);
    }
    if (attempt.count >= 10) {
        return res.status(429).json({ message: "Too many attempts. Try again in 15 minutes." });
    }
    attempt.count++;

    try {
        const { rows: [admin] } = await pool.query(
            "SELECT id, password_hash FROM public.staff_accounts WHERE login_id = $1 AND role = 'admin' AND account_status = 'active'",
            [adminId]
        );
        const stored = /^scrypt:([a-f0-9]{32}):([a-f0-9]{128})$/.exec(admin?.password_hash || "");
        const salt = stored ? Buffer.from(stored[1], "hex") : Buffer.alloc(16);
        const hash = await new Promise((resolve, reject) => {
            crypto.scrypt(password, salt, 64, (error, key) => error ? reject(error) : resolve(key));
        });
        if (!stored || !crypto.timingSafeEqual(hash, Buffer.from(stored[2], "hex"))) return invalid();

        const token = crypto.randomBytes(32).toString("hex");
        const tokenHash = crypto.createHash("sha256").update(token).digest("hex");
        const maxAge = (rememberMe === true ? 7 * 24 : 8) * 60 * 60 * 1000;
        await pool.query(
            "INSERT INTO public.staff_sessions (staff_account_id, token_hash, expires_at) VALUES ($1, $2, $3)",
            [admin.id, tokenHash, new Date(Date.now() + maxAge)]
        );
        loginAttempts.delete(ip);
        res.cookie(adminCookie, token, {
            ...adminCookieOptions,
            ...(rememberMe === true ? { maxAge } : {})
        });
        res.sendStatus(204);
    } catch (error) {
        logDatabaseError("Admin login failed:", error);
        res.status(503).json({ message: "Login is temporarily unavailable." });
    }
});

async function requireAdmin(req, res, next) {
    res.set("Cache-Control", "no-store");
    const hash = adminTokenHash(req);
    if (!hash) return res.sendStatus(401);
    try {
        const result = await pool.query(
            `SELECT a.id, a.login_id, a.full_name, a.recovery_email, a.gender, a.birthday,
                    to_jsonb(a)->'notification_preferences' AS notification_preferences
             FROM public.staff_sessions s
             JOIN public.staff_accounts a ON a.id = s.staff_account_id
             WHERE s.token_hash = $1 AND s.revoked_at IS NULL AND s.expires_at > now()
               AND a.role = 'admin' AND a.account_status = 'active'`,
            [hash]
        );
        if (!result.rowCount) return res.sendStatus(401);
        req.adminName = result.rows[0].full_name;
        req.adminAccount = result.rows[0];
        next();
    } catch (error) {
        logDatabaseError("Admin session check failed:", error);
        res.sendStatus(503);
    }
}

const superAdminId = process.env.SUPER_ADMIN_ID || "SL-A-0001";

app.get("/api/admin/session", requireAdmin, (req, res) => res.json({
    name: req.adminName,
    loginId: req.adminAccount.login_id,
    email: req.adminAccount.recovery_email,
    gender: req.adminAccount.gender,
    birthday: req.adminAccount.birthday,
    canCreateAdmins: req.adminAccount.login_id === superAdminId,
    preferences: req.adminAccount.notification_preferences || {},
    reportOrganization: {
        name: process.env.REPORT_ORGANIZATION_NAME || "Brgy. Yakal",
        address: process.env.REPORT_ORGANIZATION_ADDRESS || "",
        contact: process.env.REPORT_ORGANIZATION_CONTACT || ""
    }
}));

app.get("/api/admin/accounts", requireAdmin, async (req, res) => {
    try {
        const { rows } = await pool.query(
            `SELECT a.login_id AS "loginId", a.full_name AS name, a.gender, a.birthday,
                    a.account_status, a.flagged_at,
                    to_jsonb(a)->>'review_reason' AS review_reason,
                    (SELECT max(created_at) FROM public.staff_sessions WHERE staff_account_id = a.id) AS last_sign_in
             FROM public.staff_accounts a
             WHERE a.role = 'admin' ORDER BY a.full_name, a.login_id`
        );
        res.json(rows);
    } catch (error) {
        logDatabaseError("Admin directory load failed:", error);
        res.status(503).json({ message: "Could not load the Admin Directory." });
    }
});

app.get("/api/admin/accounts/:id/activity", requireAdmin, async (req, res) => {
    const { id } = req.params;
    if (req.adminAccount.login_id !== id && req.adminAccount.login_id !== superAdminId) {
        return res.sendStatus(403);
    }
    try {
        const { rows } = await pool.query(
            `WITH target AS (
                SELECT id, full_name FROM public.staff_accounts WHERE login_id = $1 AND role = 'admin'
             ), events AS (
                SELECT e.action, e.admin_name, e.created_at
                FROM public.admin_profile_activity e JOIN target t ON t.id = e.admin_id
                UNION ALL
                SELECT v.action, t.full_name, v.created_at
                FROM public.staff_sessions s JOIN target t ON t.id = s.staff_account_id
                CROSS JOIN LATERAL (VALUES ('Admin signed in', s.created_at),
                                           ('Admin session ended', s.revoked_at)) v(action, created_at)
             )
             SELECT action, admin_name, created_at FROM events
             WHERE created_at >= date_trunc('day', now() AT TIME ZONE 'Asia/Manila') AT TIME ZONE 'Asia/Manila'
             ORDER BY created_at DESC LIMIT 100`,
            [id]
        );
        res.json(rows);
    } catch (error) {
        logDatabaseError("Admin account activity failed:", error);
        res.status(503).json({ message: "Could not load account activity." });
    }
});

app.patch("/api/admin/accounts/:id/demographics", requireAdmin, async (req, res) => {
    const { id } = req.params;
    const demographics = normalizeStaffDemographics(req.body?.gender, req.body?.birthday, true);
    if (req.adminAccount.login_id !== superAdminId) return res.sendStatus(403);
    if (!/^SL-A-[0-9]{4}$/.test(id) || id === superAdminId || !demographics) {
        return res.status(400).json({ message: "Choose a gender and a valid birthday." });
    }
    try {
        const { rows: [account] } = await pool.query(
            `WITH updated AS (
                 UPDATE public.staff_accounts
                 SET gender = $2, birthday = $3
                 WHERE login_id = $1 AND role = 'admin'
                 RETURNING id, full_name AS name, gender, birthday
             ), logged AS (
                 INSERT INTO public.admin_profile_activity (admin_id, admin_name, action)
                 SELECT $4, $5, 'Updated admin demographics · ' || $1 FROM updated
             )
             SELECT name, gender, birthday FROM updated`,
            [id, demographics.gender, demographics.birthday, req.adminAccount.id, req.adminName]
        );
        if (!account) return res.status(404).json({ message: "Admin account not found." });
        res.json(account);
    } catch (error) {
        logDatabaseError("Admin demographics update failed:", error);
        res.status(503).json({ message: "Could not save the admin details." });
    }
});

app.patch("/api/admin/accounts/:id/access", requireAdmin, async (req, res) => {
    if (req.adminAccount.login_id !== superAdminId) return res.sendStatus(403);
    const { id } = req.params;
    const { operation, reason } = req.body || {};
    const labels = new Map([["flag", "Admin account flagged"], ["unflag", "Admin account unflagged"],
        ["suspend", "Admin account suspended"], ["restore", "Admin access restored"]]);
    if (!/^SL-A-[0-9]{4}$/.test(id) || id === superAdminId || !labels.has(operation)) return res.sendStatus(400);
    if (["flag", "suspend"].includes(operation) &&
        (typeof reason !== "string" || !reason.trim() || reason.trim().length > 300)) {
        return res.status(400).json({ message: "Enter a reason of up to 300 characters." });
    }
    const note = typeof reason === "string" ? reason.trim().slice(0, 300) : "";
    try {
        const result = await pool.query(
            `WITH changed AS (
                UPDATE public.staff_accounts SET
                    account_status = CASE $2 WHEN 'suspend' THEN 'suspended' WHEN 'restore' THEN 'active' ELSE account_status END,
                    flagged_at = CASE $2 WHEN 'flag' THEN now() WHEN 'unflag' THEN NULL ELSE flagged_at END,
                    review_reason = CASE $2 WHEN 'flag' THEN $3 WHEN 'unflag' THEN NULL ELSE review_reason END,
                    reviewed_by = CASE $2 WHEN 'flag' THEN $4 WHEN 'unflag' THEN NULL ELSE reviewed_by END
                WHERE login_id = $1 AND role = 'admin' AND (
                    ($2 = 'flag' AND flagged_at IS NULL) OR ($2 = 'unflag' AND flagged_at IS NOT NULL)
                    OR ($2 = 'suspend' AND account_status = 'active') OR ($2 = 'restore' AND account_status = 'suspended')
                )
                RETURNING id
             ), revoked AS (
                UPDATE public.staff_sessions SET revoked_at = now()
                WHERE $2 = 'suspend' AND revoked_at IS NULL AND staff_account_id IN (SELECT id FROM changed)
             )
             INSERT INTO public.admin_profile_activity (admin_id, admin_name, action)
             SELECT $5, $4, $6 FROM changed`,
            [id, operation, note, req.adminName, req.adminAccount.id,
                labels.get(operation) + " · " + id + (note ? " · Reason: " + note : "")]
        );
        if (!result.rowCount) return res.status(409).json({ message: "The account was unavailable or its status changed." });
        res.sendStatus(204);
    } catch (error) {
        logDatabaseError("Admin account management failed:", error);
        res.status(503).json({ message: "Could not update the admin account." });
    }
});

app.post("/api/admin/accounts", requireAdmin, async (req, res) => {
    if (req.adminAccount.login_id !== superAdminId) return res.sendStatus(403);
    const { name, email, password, gender, birthday } = req.body || {};
    const demographics = normalizeStaffDemographics(gender, birthday, true);
    if (typeof name !== "string" || !name.trim() || name.trim().length > 160 ||
        typeof email !== "string" || email.trim().length > 254 ||
        !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim()) ||
        typeof password !== "string" || password.length < 10 || password.length > 1024 || !demographics) {
        return res.status(400).json({ message: "Enter a name, recovery email, password, gender, and a valid birthday." });
    }
    let client;
    try {
        const salt = crypto.randomBytes(16);
        const hash = await new Promise((resolve, reject) => {
            crypto.scrypt(password, salt, 64, (error, key) => error ? reject(error) : resolve(key));
        });
        client = await pool.connect();
        await client.query("BEGIN");
        await client.query("LOCK TABLE public.staff_accounts IN SHARE ROW EXCLUSIVE MODE");
        const { rows: [{ number }] } = await client.query(
            `SELECT COALESCE(MAX(substring(login_id from 6)::integer), 0) + 1 AS number
             FROM public.staff_accounts WHERE login_id ~ '^SL-A-[0-9]{4}$'`
        );
        if (number > 9999) {
            await client.query("ROLLBACK");
            return res.status(409).json({ message: "No more Admin IDs are available." });
        }
        const loginId = "SL-A-" + String(number).padStart(4, "0");
        const { rows: [account] } = await client.query(
            `INSERT INTO public.staff_accounts (login_id, full_name, recovery_email, password_hash, role, account_status, gender, birthday)
             VALUES ($1, $2, $3, $4, 'admin', 'active', $5, $6)
             RETURNING login_id AS "loginId", full_name AS name, gender, birthday`,
            [loginId, name.trim(), email.trim().toLowerCase(), `scrypt:${salt.toString("hex")}:${hash.toString("hex")}`,
                demographics.gender, demographics.birthday]
        );
        await client.query(
            "INSERT INTO public.admin_profile_activity (admin_id, admin_name, action) VALUES ($1, $2, $3)",
            [req.adminAccount.id, req.adminName, "Admin account created · " + loginId]
        );
        await client.query("COMMIT");
        res.status(201).json(account);
    } catch (error) {
        if (client) await client.query("ROLLBACK").catch(() => {});
        if (error.code === "23505") return res.status(409).json({ message: "That email or Admin ID is already in use." });
        logDatabaseError("Admin account creation failed:", error);
        res.status(503).json({ message: "Could not create the admin account." });
    } finally {
        client?.release();
    }
});

app.get(["/api/admin/profile/photo", "/api/admin/accounts/:id/photo"], requireAdmin, async (req, res) => {
    try {
        const { rows: [image] } = await pool.query(
            `SELECT p.content_type, p.photo FROM public.admin_profile_photos p
             JOIN public.staff_accounts a ON a.id = p.admin_id
             WHERE a.login_id = $1 AND a.role = 'admin'`,
            [req.params.id || req.adminAccount.login_id]
        );
        if (!image) return res.sendStatus(404);
        res.set("X-Content-Type-Options", "nosniff").type(image.content_type).send(image.photo);
    } catch (error) {
        logDatabaseError("Admin profile photo load failed:", error);
        res.sendStatus(503);
    }
});

const adminPhotoUpload = multer({ limits: { fileSize: 5242880, files: 1, fields: 4 } }).single("photo");
app.patch("/api/admin/profile", requireAdmin, (req, res, next) => {
    adminPhotoUpload(req, res, error => {
        if (error) return res.status(400).json({ message: "Choose one photo up to 5 MB." });
        next();
    });
}, async (req, res) => {
    const { name, email, gender, birthday } = req.body || {};
    const demographics = normalizeStaffDemographics(gender, birthday);
    if (typeof name !== "string" || !name.trim() || name.trim().length > 160 ||
        typeof email !== "string" || email.trim().length > 254 ||
        !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim()) || !demographics) {
        return res.status(400).json({ message: "Enter a name, valid recovery email, gender, and birthday." });
    }
    if (req.file && !validProfilePhoto(req.file.buffer, req.file.mimetype)) {
        return res.status(400).json({ message: "Choose a JPG, PNG, or WebP photo." });
    }
    try {
        const { rows: [profile] } = await pool.query(
            `WITH previous AS (
                 SELECT id, full_name, recovery_email, gender, birthday FROM public.staff_accounts
                 WHERE id = $1 AND role = 'admin' AND account_status = 'active'
                 FOR UPDATE
             ), updated AS (
                 UPDATE public.staff_accounts a SET full_name = $2, recovery_email = $3, gender = $4, birthday = $5
                 FROM previous p WHERE a.id = p.id
                 RETURNING a.id, a.full_name AS name, a.recovery_email AS email, a.gender, a.birthday
             ), saved_photo AS (
                 INSERT INTO public.admin_profile_photos AS existing (admin_id, content_type, photo)
                 SELECT id, $6, $7::bytea FROM updated WHERE $7 IS NOT NULL
                 ON CONFLICT (admin_id) DO UPDATE SET content_type = EXCLUDED.content_type, photo = EXCLUDED.photo
                 WHERE (existing.content_type, existing.photo) IS DISTINCT FROM (EXCLUDED.content_type, EXCLUDED.photo)
                 RETURNING admin_id
             ), logged AS (
                 INSERT INTO public.admin_profile_activity (admin_id, admin_name, action)
                 SELECT u.id, u.name, 'Profile updated · ' || concat_ws(', ',
                     CASE WHEN p.full_name IS DISTINCT FROM u.name THEN 'Full name' END,
                     CASE WHEN p.recovery_email IS DISTINCT FROM u.email THEN 'Recovery email' END,
                     CASE WHEN p.gender IS DISTINCT FROM u.gender THEN 'Gender' END,
                     CASE WHEN p.birthday IS DISTINCT FROM u.birthday THEN 'Birthday' END,
                     CASE WHEN photo.admin_id IS NOT NULL THEN 'Profile photo' END)
                 FROM updated u JOIN previous p ON p.id = u.id
                 LEFT JOIN saved_photo photo ON photo.admin_id = u.id
                 WHERE (p.full_name, p.recovery_email, p.gender, p.birthday)
                    IS DISTINCT FROM (u.name, u.email, u.gender, u.birthday) OR photo.admin_id IS NOT NULL
             )
             SELECT name, email, gender, birthday FROM updated`,
            [req.adminAccount.id, name.trim(), email.trim(), demographics.gender, demographics.birthday,
                req.file?.mimetype, req.file?.buffer]
        );
        if (!profile) return res.sendStatus(403);
        res.json(profile);
    } catch (error) {
        if (error.code === "23505") return res.status(409).json({ message: "That recovery email is already in use." });
        logDatabaseError("Admin profile update failed:", error);
        res.status(503).json({ message: "Could not save your profile." });
    }
});

app.patch("/api/admin/preferences", requireAdmin, async (req, res) => {
    const preferences = req.body;
    const keys = ["Notification · New request submitted", "Notification · Urgent request update",
        "Notification · Dispatcher goes offline"];
    if (!preferences || keys.some(key => typeof preferences[key] !== "boolean")) {
        return res.status(400).json({ message: "Invalid notification preferences." });
    }
    try {
        const result = await pool.query(
            "UPDATE public.staff_accounts SET notification_preferences = $2::jsonb WHERE id = $1 AND role = 'admin' AND account_status = 'active'",
            [req.adminAccount.id, JSON.stringify(Object.fromEntries(keys.map(key => [key, preferences[key]])))]
        );
        if (!result.rowCount) return res.sendStatus(403);
        res.sendStatus(204);
    } catch (error) {
        logDatabaseError("Admin preferences save failed:", error);
        res.status(503).json({ message: "Could not save notification preferences." });
    }
});

app.get("/api/admin/activity", requireAdmin, async (req, res) => {
    try {
        const { rows: [schema] } = await pool.query(
            `SELECT to_regclass('public.resident_account_activity') IS NOT NULL AS has_resident_activity,
                    to_regclass('public.dispatcher_account_activity') IS NOT NULL AS has_dispatcher_account_activity,
                    to_regclass('public.admin_profile_activity') IS NOT NULL AS has_admin_profile_activity,
                    to_regclass('public.dispatcher_activity') IS NOT NULL
                    AND to_regclass('public.dispatchers') IS NOT NULL AS has_dispatcher_activity,
                    to_regclass('public.dispatcher_handovers') IS NOT NULL
                    AND to_regclass('public.dispatchers') IS NOT NULL AS has_dispatcher_handovers`
        );
        const { rows } = await pool.query(
            `SELECT activity.created_at, activity.admin_name, activity.action, activity.record, activity.source,
                    COALESCE(activity.actor_login_id, legacy_actor.login_id) AS actor_login_id
             FROM (
                 ${schema.has_dispatcher_account_activity ? `SELECT e.created_at, e.admin_name, e.action,
                        concat_ws(' · ', a.full_name, a.login_id) AS record, e.id AS event_id,
                        'dispatcher' AS source, NULL::text AS actor_login_id
                 FROM public.dispatcher_account_activity e
                 JOIN public.staff_accounts a ON a.id = e.dispatcher_id
                 WHERE a.role = 'dispatcher'
                 UNION ALL` : ""}
                 SELECT event.created_at, a.full_name AS admin_name, event.action, a.login_id AS record,
                        s.id AS event_id, 'admin' AS source, a.login_id AS actor_login_id
                 FROM public.staff_sessions s
                 JOIN public.staff_accounts a ON a.id = s.staff_account_id
                 CROSS JOIN LATERAL (
                     VALUES (s.created_at, 'Admin signed in'),
                            (s.revoked_at, 'Admin session ended')
                 ) event(created_at, action)
                 WHERE a.role = 'admin' AND event.created_at IS NOT NULL
                 ${schema.has_admin_profile_activity ? `UNION ALL
                 SELECT e.created_at, e.admin_name, e.action, a.login_id, e.id, 'admin', a.login_id
                 FROM public.admin_profile_activity e
                 JOIN public.staff_accounts a ON a.id = e.admin_id` : ""}
                 ${schema.has_resident_activity ? `UNION ALL
                 SELECT r.created_at, r.admin_name, r.action, 'Resident #' || r.resident_id, r.id, 'resident', NULL::text
                 FROM public.resident_account_activity r` : ""}
                 ${schema.has_dispatcher_activity ? `UNION ALL
                 SELECT d.created_at, p.name, d.action, p.dispatch_id, d.id, 'dispatcher-log', p.dispatch_id
                 FROM public.dispatcher_activity d
                 JOIN public.dispatchers p ON p.id = d.dispatcher_id` : ""}
                 ${schema.has_dispatcher_handovers ? `UNION ALL
                 SELECT h.created_at, p.name, 'Signed out', p.dispatch_id, h.id, 'dispatcher-log', p.dispatch_id
                 FROM public.dispatcher_handovers h
                 JOIN public.dispatchers p ON p.id = h.from_dispatcher
                 ${schema.has_dispatcher_activity ? `WHERE NOT EXISTS (
                     SELECT 1 FROM public.dispatcher_activity d
                     WHERE d.dispatcher_id = h.from_dispatcher
                       AND lower(d.action) LIKE '%signed out'
                       AND d.created_at BETWEEN h.created_at AND h.created_at + interval '10 seconds'
                 )` : ""}` : ""}
             ) activity
             LEFT JOIN LATERAL (
                 SELECT min(a.login_id) AS login_id
                 FROM public.staff_accounts a
                 WHERE activity.actor_login_id IS NULL AND activity.source IN ('dispatcher', 'resident')
                   AND a.role = 'admin' AND a.full_name = activity.admin_name
                 HAVING count(*) = 1
             ) legacy_actor ON true
             ORDER BY activity.created_at DESC, activity.event_id DESC, activity.action
             LIMIT 100`
        );
        res.json(rows);
    } catch (error) {
        logDatabaseError("Admin activity failed:", error);
        res.status(503).json({ message: "Could not load activity." });
    }
});

app.get("/api/admin/residents/:id/activity", requireAdmin, async (req, res) => {
    if (!/^[1-9][0-9]{0,18}$/.test(req.params.id)) return res.sendStatus(404);
    try {
        const { rows } = await pool.query(
            `SELECT e.action, e.admin_name, e.created_at
             FROM public.resident_account_activity e
             JOIN public.users u ON u.id = e.resident_id
             WHERE u.id::text = $1 AND u.role = 'resident'
               AND lower(regexp_replace(trim(u.barangay), '^(brgy\\.?|barangay)[[:space:]]+', '', 'i')) = 'yakal'
             ORDER BY e.id DESC LIMIT 100`,
            [req.params.id]
        );
        res.json(rows);
    } catch (error) {
        logDatabaseError("Resident activity failed:", error);
        res.status(503).json({ message: "Could not load account activity." });
    }
});

app.get("/api/admin/dispatchers/:id/activity", requireAdmin, async (req, res) => {
    try {
        const { rows } = await pool.query(
            `SELECT event.action, event.admin_name, event.created_at
             FROM public.dispatcher_account_activity event
             JOIN public.staff_accounts account ON account.id = event.dispatcher_id
             WHERE account.login_id = $1 AND account.role = 'dispatcher'
             ORDER BY event.id DESC LIMIT 100`,
            [req.params.id]
        );
        res.json(rows);
    } catch (error) {
        logDatabaseError("Dispatcher activity failed:", error);
        res.status(503).json({ message: "Could not load account activity." });
    }
});

app.patch("/api/admin/dispatchers/:id", requireAdmin, async (req, res) => {
    const { operation, name, email, password, reason, gender, birthday } = req.body || {};
    const id = req.params.id;
    if (!/^SL-D-[0-9]{4}$/.test(id)) return res.sendStatus(404);
    let assignment;
    let values;
    let client;
    try {
        switch (operation) {
            case "referRecovery":
                assignment = "account_status = account_status";
                values = [id];
                break;
            case "flag":
                if (typeof reason !== "string" || !reason.trim() || reason.trim().length > 300) {
                    return res.status(400).json({ message: "Enter a review reason of up to 300 characters." });
                }
                assignment = "review_reason = $2, reviewed_by = $3, flagged_at = now()";
                values = [id, reason.trim(), req.adminName];
                break;
            case "clearFlag":
                assignment = "review_reason = NULL, reviewed_by = NULL, flagged_at = NULL";
                values = [id];
                break;
            case "edit":
                {
                const demographics = normalizeStaffDemographics(gender, birthday);
                if (typeof name !== "string" || !name.trim() || name.trim().length > 160
                    || typeof email !== "string" || email.trim().length > 254
                    || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim()) || !demographics) {
                    return res.status(400).json({ message: "Enter a name, valid email, gender, and birthday." });
                }
                assignment = "full_name = $2, recovery_email = $3, gender = $4, birthday = $5";
                values = [id, name.trim(), email.trim().toLowerCase(), demographics.gender, demographics.birthday];
                break;
                }
            case "suspend":
            case "restore":
                assignment = "account_status = $2";
                values = [id, operation === "suspend" ? "suspended" : "active"];
                break;
            case "password": {
                if (typeof password !== "string" || password.length < 10 || password.length > 1024) {
                    return res.status(400).json({ message: "Use a password of 10 to 1024 characters." });
                }
                const salt = crypto.randomBytes(16);
                const hash = await new Promise((resolve, reject) => {
                    crypto.scrypt(password, salt, 64, (error, key) => error ? reject(error) : resolve(key));
                });
                assignment = "password_hash = $2";
                values = [id, `scrypt:${salt.toString("hex")}:${hash.toString("hex")}`];
                break;
            }
            default:
                return res.status(400).json({ message: "Unknown dispatcher action." });
        }
        client = await pool.connect();
        await client.query("BEGIN");
        const { rows: [dispatcher] } = await client.query(
            `UPDATE public.staff_accounts SET ${assignment}
             WHERE login_id = $1 AND role = 'dispatcher'
             RETURNING id AS staff_id, login_id AS id, full_name AS name, recovery_email AS email,
                       gender, birthday, review_reason, reviewed_by, flagged_at,
                       CASE WHEN account_status = 'suspended' THEN 'Suspended' ELSE 'Offline' END AS status`,
            values
        );
        if (!dispatcher) {
            await client.query("ROLLBACK");
            return res.status(404).json({ message: "Dispatcher account was not found." });
        }
        const { staff_id, ...profile } = dispatcher;
        if (operation === "suspend" || operation === "password") {
            await client.query(
                "UPDATE public.staff_sessions SET revoked_at = now() WHERE staff_account_id = $1 AND revoked_at IS NULL",
                [staff_id]
            );
        }
        const activityLabels = {
            edit: "Profile updated",
            password: "Password reset",
            suspend: "Account suspended",
            restore: "Access restored",
            flag: "Flagged for review",
            clearFlag: "Review flag cleared",
            referRecovery: "Referred for account recovery"
        };
        await client.query(
            "INSERT INTO public.dispatcher_account_activity (dispatcher_id, action, admin_name) VALUES ($1, $2, $3)",
            [staff_id, ['flag', 'suspend', 'restore'].includes(operation) && typeof reason === 'string' && reason.trim()
                ? activityLabels[operation] + ' · Reason: ' + reason.trim().slice(0, 300)
                : activityLabels[operation], req.adminName]
        );
        await client.query("COMMIT");
        res.json(profile);
    } catch (error) {
        if (client) await client.query("ROLLBACK").catch(() => {});
        logDatabaseError("Dispatcher update failed:", error);
        res.status(503).json({ message: "Could not update this dispatcher. Please try again." });
    } finally {
        client?.release();
    }
});

app.patch("/api/admin/residents/:id/access", requireAdmin, async (req, res) => {
    const { id } = req.params;
    const { operation } = req.body || {};
    if (!/^[1-9][0-9]{0,18}$/.test(id) || !["deactivate", "restore"].includes(operation)) {
        return res.status(400).json({ message: "Invalid resident access request." });
    }
    const restoring = operation === "restore";
    try {
        const { rows: [resident] } = await pool.query(
            `WITH changed AS (
             UPDATE public.users SET account_status = $2, updated_at = now()
             WHERE id::text = $1 AND role = 'resident' AND account_status = $3
               AND lower(regexp_replace(trim(barangay), '^(brgy\\.?|barangay)[[:space:]]+', '', 'i')) = 'yakal'
             RETURNING id, account_status
             ), logged AS (
                 INSERT INTO public.resident_account_activity (resident_id, admin_name, action)
                 SELECT id, $4, $5 FROM changed
             )
             SELECT account_status FROM changed`,
            [id, restoring ? "active" : "deactivated", restoring ? "deactivated" : "active",
                req.adminName, restoring ? "Resident access restored" : "Resident account deactivated"]
        );
        if (!resident) return res.status(409).json({ message: "The account is unavailable or its status changed. Refresh and try again." });
        res.json(resident);
    } catch (error) {
        logDatabaseError("Resident access update failed:", error);
        res.status(503).json({ message: "Could not update resident access." });
    }
});

app.patch("/api/admin/residents/:id/review", requireAdmin, async (req, res) => {
    const { operation, reason } = req.body || {};
    const flagging = operation === "flag";
    if (!/^[1-9][0-9]{0,18}$/.test(req.params.id)
        || !["flag", "clear"].includes(operation)
        || (flagging && (typeof reason !== "string" || !reason.trim() || reason.trim().length > 300))) {
        return res.status(400).json({ message: "Enter a review reason of up to 300 characters when flagging an account." });
    }
    try {
        const { rows: [resident] } = await pool.query(
            `WITH changed AS (
             UPDATE public.users
             SET admin_review_reason = $2, admin_review_by = $3,
                 admin_flagged_at = CASE WHEN $2::text IS NULL THEN NULL ELSE now() END
             WHERE id::text = $1 AND role = 'resident'
               AND lower(regexp_replace(trim(barangay), '^(brgy\\.?|barangay)[[:space:]]+', '', 'i')) = 'yakal'
             RETURNING id, admin_review_reason, admin_review_by, admin_flagged_at
             ), logged AS (
                 INSERT INTO public.resident_account_activity (resident_id, admin_name, action)
                 SELECT id, $4, $5 FROM changed
             )
             SELECT admin_review_reason, admin_review_by, admin_flagged_at FROM changed`,
            [req.params.id, flagging ? reason.trim() : null, flagging ? req.adminName : null,
                req.adminName, flagging ? "Resident flagged for review" : "Resident review flag cleared"]
        );
        if (!resident) return res.status(404).json({ message: "Resident account not found." });
        res.json(resident);
    } catch (error) {
        logDatabaseError("Resident review update failed:", error);
        res.status(503).json({ message: "Could not update the review flag." });
    }
});

app.get("/api/admin/residents", requireAdmin, async (req, res) => {
    try {
        const { rows } = await pool.query(
            `SELECT u.id::text AS id, concat_ws(' ', u.first_name, u.last_name) AS name,
                    u.mobile_number, u.created_at, u.is_mobile_verified, u.account_status,
                    EXISTS (SELECT 1 FROM public.resident_profile_pictures photo WHERE photo.user_id = u.id) AS has_photo,
                    (SELECT photo.updated_at FROM public.resident_profile_pictures photo
                     WHERE photo.user_id = u.id ORDER BY photo.updated_at DESC LIMIT 1) AS photo_updated_at,
                    to_jsonb(u)->>'admin_review_reason' AS admin_review_reason,
                    to_jsonb(u)->>'admin_review_by' AS admin_review_by,
                    to_jsonb(u)->>'admin_flagged_at' AS admin_flagged_at,
                    (SELECT count(*)::integer FROM public.reports r WHERE r.resident_id = u.id
                       AND to_jsonb(r)->>'deleted_at' IS NULL
                       AND lower(regexp_replace(trim(r.barangay), '^(brgy\\.?|barangay)[[:space:]]+', '', 'i')) = 'yakal') AS report_count
             FROM public.users u
             WHERE u.role = 'resident'
               AND lower(regexp_replace(trim(u.barangay), '^(brgy\\.?|barangay)[[:space:]]+', '', 'i')) = 'yakal'
             ORDER BY u.created_at DESC NULLS LAST, u.id DESC`
        );
        res.json(rows);
    } catch (error) {
        logDatabaseError("Admin residents failed:", error);
        res.status(503).json({ message: "Could not load resident accounts." });
    }
});

app.get("/api/admin/residents/:id/photo", requireAdmin, async (req, res) => {
    if (!/^[1-9][0-9]{0,18}$/.test(req.params.id)) return res.sendStatus(404);
    try {
        const { rows: [image] } = await pool.query(
            `SELECT photo.image_data
             FROM public.resident_profile_pictures photo
             JOIN public.users u ON u.id = photo.user_id
             WHERE u.id::text = $1 AND u.role = 'resident'
               AND lower(regexp_replace(trim(u.barangay), '^(brgy\\.?|barangay)[[:space:]]+', '', 'i')) = 'yakal'
             ORDER BY photo.updated_at DESC LIMIT 1`,
            [req.params.id]
        );
        if (!image) return res.sendStatus(404);
        res.set({ "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" })
            .type("image/webp").send(image.image_data);
    } catch (error) {
        logDatabaseError("Resident photo load failed:", error);
        res.sendStatus(503);
    }
});

app.get(["/api/admin/requests", "/api/admin/requests/:reference"], requireAdmin, async (req, res) => {
    try {
        const reference = req.params.reference;
        const { rows: [schema] } = await pool.query(
            `SELECT to_regclass('public.dispatchers') IS NOT NULL AND EXISTS (
                SELECT 1 FROM information_schema.columns
                WHERE table_schema = 'public' AND table_name = 'dispatches'
                  AND column_name = 'assigned_dispatcher_id'
            ) AS has_assignments`
        );
        const assignee = schema.has_assignments
            ? `(SELECT p.${reference ? "dispatch_id" : "name"} FROM public.dispatches d
                 JOIN public.dispatchers p ON p.id = d.assigned_dispatcher_id
                 WHERE d.report_id = r.id AND d.outcome IS NULL AND d.closed_at IS NULL
                 ORDER BY d.dispatched_at DESC, d.id DESC LIMIT 1)`
            : "NULL";
        const { rows } = await pool.query(
            `SELECT r.reference, r.name AS resident, r.category, r.category_other, r.report_type,
                    r.address, r.barangay, r.created_at, r.status,
                    to_jsonb(r)->>'urgency' AS urgency, ${assignee} AS assignee
                    ${reference ? `, r.id, r.description, r.contact,
                    CASE WHEN u.id IS NULL THEN NULL ELSE jsonb_build_object(
                        'id', u.id::text,
                        'name', concat_ws(' ', u.first_name, u.last_name),
                        'mobile_number', u.mobile_number,
                        'created_at', u.created_at,
                        'is_mobile_verified', u.is_mobile_verified,
                        'account_status', u.account_status,
                        'has_photo', EXISTS (
                            SELECT 1 FROM public.resident_profile_pictures photo WHERE photo.user_id = u.id
                        ),
                        'photo_updated_at', (
                            SELECT photo.updated_at FROM public.resident_profile_pictures photo
                            WHERE photo.user_id = u.id ORDER BY photo.updated_at DESC LIMIT 1
                        )
                    ) END AS resident_profile` : ""}
             FROM public.reports r
             ${reference ? "LEFT JOIN public.users u ON u.id = r.resident_id" : ""}
             WHERE to_jsonb(r)->>'deleted_at' IS NULL
               AND lower(regexp_replace(trim(r.barangay), '^(brgy\\.?|barangay)[[:space:]]+', '', 'i')) = 'yakal'
               ${reference ? "AND r.reference = $1" : ""}
             ORDER BY r.created_at DESC NULLS LAST, r.id DESC`,
            reference ? [reference] : []
        );
        if (reference) {
            if (!rows.length) return res.status(404).json({ message: "Report not found." });
            const { id, ...report } = rows[0];
            const history = await pool.query(
                `SELECT status, created_at FROM public.report_status_history
                 WHERE report_id = $1 ORDER BY created_at, id`,
                [id]
            );
            return res.json({ ...report, history: history.rows });
        }
        res.json(rows);
    } catch (error) {
        logDatabaseError("Admin requests failed:", error);
        res.status(503).json({ message: "Could not load requests." });
    }
});

app.get("/api/admin/notifications", requireAdmin, async (req, res) => {
    const preferences = req.adminAccount.notification_preferences || {};
    try {
        const { rows: [schema] } = await pool.query(
            `SELECT to_regclass('public.dispatcher_activity') IS NOT NULL
                AND to_regclass('public.dispatchers') IS NOT NULL AS has_dispatcher_activity`
        );
        const { rows } = await pool.query(
            `WITH yakal_reports AS (
                SELECT id, reference, created_at, to_jsonb(reports)->>'urgency' AS urgency
                FROM public.reports
                WHERE to_jsonb(reports)->>'deleted_at' IS NULL
                  AND lower(regexp_replace(trim(barangay), '^(brgy\\.?|barangay)[[:space:]]+', '', 'i')) = 'yakal'
             ), presence_windows AS (
                SELECT a.id, a.full_name,
                       max(least(s.last_seen_at + interval '90 seconds', s.expires_at, s.revoked_at)) AS offline_at
                FROM public.staff_accounts a
                JOIN public.staff_sessions s ON s.staff_account_id = a.id
                WHERE a.role = 'dispatcher' AND a.account_status = 'active' AND s.last_seen_at IS NOT NULL
                GROUP BY a.id
             ), events AS (
                SELECT CASE WHEN trim(urgency) ~* '^(urgent|critical|high|high priority|very urgent)$'
                            THEN 'urgent-request:' ELSE 'request:' END || id AS id,
                       'New request submitted · ' || reference AS message, created_at AS at
                FROM yakal_reports WHERE $1
                UNION ALL
                SELECT 'history:' || h.id, 'Urgent request updated · ' || r.reference, h.created_at
                FROM yakal_reports r JOIN public.report_status_history h ON h.report_id = r.id
                WHERE $2 AND trim(r.urgency) ~* '^(urgent|critical|high|high priority|very urgent)$'
                  AND lower(trim(h.status)) NOT IN ('submitted', 'received')
                UNION ALL
                SELECT 'offline:' || id || ':' || extract(epoch FROM offline_at),
                       full_name || ' went offline', offline_at
                FROM presence_windows WHERE $3 AND offline_at <= now()
                ${schema.has_dispatcher_activity ? `UNION ALL
                SELECT 'online:activity:' || d.id, p.name || ' signed in', d.created_at
                FROM public.dispatcher_activity d
                JOIN public.dispatchers p ON p.id = d.dispatcher_id
                WHERE lower(trim(d.action)) = 'signed in'` : ""}
             )
             SELECT id, message, at FROM events
             WHERE at >= now() - interval '7 days'
             ORDER BY at DESC, id DESC LIMIT 50`,
            ["New request submitted", "Urgent request update", "Dispatcher goes offline"]
                .map(key => preferences["Notification · " + key] !== false)
        );
        res.json(rows);
    } catch (error) {
        logDatabaseError("Admin notifications failed:", error);
        res.status(503).json({ message: "Could not load notifications." });
    }
});

app.get("/api/admin/dispatchers/:id/photo", requireAdmin, async (req, res) => {
    try {
        const { rows: [image] } = await pool.query(
            `SELECT p.content_type, p.photo FROM public.dispatcher_profile_photos p
             JOIN public.staff_accounts a ON a.id = p.staff_account_id
             WHERE a.login_id = $1 AND a.role = 'dispatcher'`, [req.params.id]
        );
        if (!image) return res.sendStatus(404);
        res.set("X-Content-Type-Options", "nosniff").type(image.content_type).send(image.photo);
    } catch (error) {
        logDatabaseError("Dispatcher photo read failed:", error);
        res.sendStatus(503);
    }
});

const dispatcherPhotoTypes = ["image/jpeg", "image/png", "image/webp"];
function validProfilePhoto(photo, type) {
    return Buffer.isBuffer(photo) && (
        type === "image/jpeg" && photo.subarray(0, 3).equals(Buffer.from([255, 216, 255])) ||
        type === "image/png" && photo.subarray(0, 8).equals(Buffer.from("89504e470d0a1a0a", "hex")) ||
        type === "image/webp" && photo.toString("ascii", 0, 4) === "RIFF" && photo.toString("ascii", 8, 12) === "WEBP"
    );
}
app.put("/api/admin/dispatchers/:id/photo", requireAdmin,
    express.raw({ type: dispatcherPhotoTypes, limit: "5mb" }), async (req, res) => {
        const type = req.is(dispatcherPhotoTypes);
        const photo = req.body;
        if (!validProfilePhoto(photo, type)) return res.sendStatus(400);
        try {
            const result = await pool.query(
                `INSERT INTO public.dispatcher_profile_photos (staff_account_id, content_type, photo)
                 SELECT id, $2, $3 FROM public.staff_accounts WHERE login_id = $1 AND role = 'dispatcher'
                 ON CONFLICT (staff_account_id) DO UPDATE
                 SET content_type = EXCLUDED.content_type, photo = EXCLUDED.photo`,
                [req.params.id, type, photo]
            );
            res.sendStatus(result.rowCount ? 204 : 404);
        } catch (error) {
            logDatabaseError("Dispatcher photo save failed:", error);
            res.sendStatus(503);
        }
    }
);

app.get("/api/admin/tanods", requireAdmin, async (req, res) => {
    try {
        const { rows } = await pool.query(`
            SELECT id::text, name, phase, gender, birthday,
                   CASE WHEN lower(status) = 'off-duty' THEN 'Off-duty'
                        WHEN lower(status) IN ('on-patrol', 'unavailable') THEN 'Unavailable'
                        ELSE 'Available' END AS status,
                   contact_number, profile_photo IS NOT NULL AS has_photo
            FROM public.tanods ORDER BY name, id`);
        res.json(rows);
    } catch (error) {
        logDatabaseError("Tanod roster load failed:", error);
        res.status(503).json({ message: "Could not load the tanod roster." });
    }
});

const tanodPhotoUpload = multer({ limits: { fileSize: 5242880, files: 1, fields: 5 } }).single("photo");
app.post("/api/admin/tanods", requireAdmin, (req, res, next) => {
    tanodPhotoUpload(req, res, error => {
        if (error) return res.status(400).json({ message: "Choose one photo up to 5 MB." });
        next();
    });
}, async (req, res) => {
    const { name, contact = "", gender, birthday } = req.body || {};
    const demographics = normalizeStaffDemographics(gender, birthday, true);
    if (typeof contact !== "string" || (contact && !/^09[0-9]{9}$/.test(contact))) {
        return res.status(400).json({ message: "Enter an 11-digit Philippine mobile number starting with 09." });
    }
    if (req.file && !validProfilePhoto(req.file.buffer, req.file.mimetype)) {
        return res.status(400).json({ message: "Choose a JPG, PNG, or WebP photo." });
    }
    if (typeof name !== "string" || !name.trim() || Array.from(name.trim()).length > 120 || !demographics) {
        return res.status(400).json({ message: "Enter a valid name, gender, and birthday." });
    }
    try {
        const { rows: [tanod] } = await pool.query(
            `INSERT INTO public.tanods (name, role, status, contact_number, profile_photo, profile_photo_type, gender, birthday)
             VALUES ($1, 'Tanod', 'Available', $2, $3, $4, $5, $6)
             RETURNING id::text, name, phase, gender, birthday,
                       CASE WHEN lower(status) = 'off-duty' THEN 'Off-duty'
                            WHEN lower(status) IN ('on-patrol', 'unavailable') THEN 'Unavailable'
                            ELSE 'Available' END AS status,
                       contact_number, profile_photo IS NOT NULL AS has_photo`,
            [name.trim(), contact || null, req.file?.buffer, req.file?.mimetype, demographics.gender, demographics.birthday]
        );
        res.status(201).json(tanod);
    } catch (error) {
        logDatabaseError("Tanod creation failed:", error);
        res.status(503).json({ message: "Could not add the tanod." });
    }
});

app.get("/api/admin/tanods/:id/photo", requireAdmin, async (req, res) => {
    if (!/^[1-9][0-9]{0,18}$/.test(req.params.id)) return res.sendStatus(404);
    try {
        const { rows: [row] } = await pool.query(
            "SELECT profile_photo, profile_photo_type FROM public.tanods WHERE id = $1 AND profile_photo IS NOT NULL",
            [req.params.id]
        );
        if (!row) return res.sendStatus(404);
        res.set({ "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" })
            .type(row.profile_photo_type).send(row.profile_photo);
    } catch (error) {
        logDatabaseError("Tanod photo load failed:", error);
        res.sendStatus(503);
    }
});

app.patch("/api/admin/tanods/:id", requireAdmin, (req, res, next) => {
    tanodPhotoUpload(req, res, error => {
        if (error) return res.status(400).json({ message: "Choose one photo up to 5 MB." });
        next();
    });
}, async (req, res) => {
    const { name, contact = "", gender, birthday } = req.body || {};
    const demographics = normalizeStaffDemographics(gender, birthday);
    if (typeof contact !== "string" || (contact && !/^09[0-9]{9}$/.test(contact))) {
        return res.status(400).json({ message: "Enter an 11-digit Philippine mobile number starting with 09." });
    }
    if (!/^[1-9][0-9]{0,18}$/.test(req.params.id) || typeof name !== "string" ||
        !name.trim() || Array.from(name.trim()).length > 120 || !demographics) {
        return res.status(400).json({ message: "Enter a valid name, gender, and birthday." });
    }
    if (req.file && !validProfilePhoto(req.file.buffer, req.file.mimetype)) {
        return res.status(400).json({ message: "Choose a JPG, PNG, or WebP photo." });
    }
    try {
        const { rows: [tanod] } = await pool.query(
            `UPDATE public.tanods
             SET name = $2, gender = $3, birthday = $4, contact_number = $5,
                 profile_photo = COALESCE($6, profile_photo),
                 profile_photo_type = COALESCE($7, profile_photo_type)
             WHERE id = $1
             RETURNING id::text, name, phase, gender, birthday,
                       CASE WHEN lower(status) = 'off-duty' THEN 'Off-duty'
                            WHEN lower(status) IN ('on-patrol', 'unavailable') THEN 'Unavailable'
                            ELSE 'Available' END AS status,
                       contact_number,
                       profile_photo IS NOT NULL AS has_photo`,
            [req.params.id, name.trim(), demographics.gender, demographics.birthday, contact || null,
                req.file?.buffer || null, req.file?.mimetype || null]
        );
        if (!tanod) return res.status(404).json({ message: "Tanod record not found." });
        res.json(tanod);
    } catch (error) {
        logDatabaseError("Tanod roster update failed:", error);
        res.status(503).json({ message: "Could not save the tanod profile." });
    }
});

app.get("/api/admin/dispatchers", requireAdmin, async (req, res) => {
    try {
        const { rows: [schema] } = await pool.query(
            `SELECT to_regclass('public.dispatchers') IS NOT NULL
                AND EXISTS (
                    SELECT 1 FROM information_schema.columns
                    WHERE table_schema = 'public' AND table_name = 'dispatches'
                      AND column_name = 'assigned_dispatcher_id'
                ) AS has_assignments`
        );
        const workload = schema.has_assignments
            ? `(SELECT count(DISTINCT d.report_id)::integer
                 FROM public.dispatches d
                 JOIN public.dispatchers p ON p.id = d.assigned_dispatcher_id
                 WHERE p.dispatch_id = a.login_id
                   AND d.outcome IS NULL AND d.closed_at IS NULL)`
            : "NULL";
        const { rows } = await pool.query(
            `SELECT login_id AS id, full_name AS name, recovery_email AS email, gender, birthday,
                    review_reason, reviewed_by, flagged_at,
                    account_status,
                    presence.last_seen_at,
                    ${workload} AS current_load,
                    CASE WHEN account_status = 'suspended' THEN 'Suspended'
                         WHEN presence.online THEN 'Online' ELSE 'Offline' END AS status
             FROM public.staff_accounts a
             LEFT JOIN LATERAL (
                 SELECT max(s.last_seen_at) AS last_seen_at,
                        bool_or(s.revoked_at IS NULL AND s.expires_at > now()
                            AND s.last_seen_at > now() - interval '90 seconds') AS online
                 FROM public.staff_sessions s WHERE s.staff_account_id = a.id
             ) presence ON true
             WHERE role = 'dispatcher' ORDER BY login_id`
        );
        res.json(rows);
    } catch (error) {
        logDatabaseError("Dispatcher list failed:", error);
        res.status(503).json({ message: "Could not load dispatchers." });
    }
});

app.post("/api/admin/dispatchers", requireAdmin, async (req, res) => {
    const { name, email, password, gender, birthday } = req.body || {};
    const demographics = normalizeStaffDemographics(gender, birthday, true);
    if (typeof name !== "string" || !name.trim() || name.trim().length > 160
        || typeof email !== "string" || email.trim().length > 254
        || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())
        || typeof password !== "string" || password.length < 10 || password.length > 1024 || !demographics) {
        return res.status(400).json({ message: "Enter a name, valid email, password, gender, and birthday." });
    }

    let client;
    try {
        const salt = crypto.randomBytes(16);
        const key = await new Promise((resolve, reject) => {
            crypto.scrypt(password, salt, 64, (error, hash) => error ? reject(error) : resolve(hash));
        });
        const passwordHash = `scrypt:${salt.toString("hex")}:${key.toString("hex")}`;
        client = await pool.connect();
        await client.query("BEGIN");
        await client.query("LOCK TABLE public.staff_accounts IN SHARE ROW EXCLUSIVE MODE");
        const { rows: [result] } = await client.query(
            `SELECT COALESCE(MAX(substring(login_id from 6)::integer), 0) + 1 AS number
             FROM public.staff_accounts WHERE login_id ~ '^SL-D-[0-9]{4}$'`
        );
        if (result.number > 9999) {
            await client.query("ROLLBACK");
            return res.status(409).json({ message: "All dispatcher IDs in this format have been used." });
        }
        const id = "SL-D-" + String(result.number).padStart(4, "0");
        const { rows: [dispatcher] } = await client.query(
            `INSERT INTO public.staff_accounts (login_id, full_name, recovery_email, password_hash, role, gender, birthday)
             VALUES ($1, $2, $3, $4, 'dispatcher', $5, $6)
             RETURNING id AS staff_id, login_id AS id, full_name AS name, recovery_email AS email, gender, birthday`,
            [id, name.trim(), email.trim().toLowerCase(), passwordHash, demographics.gender, demographics.birthday]
        );
        const { staff_id, ...profile } = dispatcher;
        await client.query(
            "INSERT INTO public.dispatcher_account_activity (dispatcher_id, action, admin_name) VALUES ($1, $2, $3)",
            [staff_id, "Account created", req.adminName]
        );
        await client.query("COMMIT");
        res.status(201).json({ ...profile, status: "Offline" });
    } catch (error) {
        if (client) await client.query("ROLLBACK").catch(() => {});
        logDatabaseError("Dispatcher creation failed:", error);
        res.status(503).json({ message: "Could not create the dispatcher. Check the directory before retrying." });
    } finally {
        client?.release();
    }
});

app.post("/api/admin/logout", async (req, res) => {
    const hash = adminTokenHash(req);
    try {
        if (hash) {
            await pool.query("UPDATE public.staff_sessions SET revoked_at = now() WHERE token_hash = $1 AND revoked_at IS NULL", [hash]);
        }
        res.clearCookie(adminCookie, adminCookieOptions);
        res.sendStatus(204);
    } catch (error) {
        logDatabaseError("Admin logout failed:", error);
        res.sendStatus(503);
    }
});

if (!process.env.UNISMS_API_KEY) {
    throw new Error("UNISMS_API_KEY is missing. Check your .env file.");
}

if (!process.env.OTP_SECRET || process.env.OTP_SECRET.length < 32) {
    throw new Error("OTP_SECRET is missing or too short. Check your .env file.");
}

// Generate a cryptographically secure five-digit OTP.
function generateOtp() {
    return crypto.randomInt(10000, 100000).toString();
}

// Hash an OTP before storing it in PostgreSQL.
function hashOtp(mobileNumber, otp) {
    return crypto
        .createHmac("sha256", process.env.OTP_SECRET)
        .update(`${mobileNumber}:${otp}`)
        .digest("hex");
}

function hashPasscode(passcode) {
    return new Promise((resolve, reject) => {
        const salt = crypto.randomBytes(16);

        crypto.scrypt(passcode, salt, 64, (error, derivedKey) => {
            if (error) {
                return reject(error);
            }

            resolve(
                `${salt.toString("hex")}:${derivedKey.toString("hex")}`
            );
        });
    });
}

function verifyPasscode(passcode, storedHash) {
    if (typeof storedHash !== "string") return Promise.resolve(false);

    const [saltHex, hashHex] = storedHash.split(":");
    if (
        !saltHex ||
        !hashHex ||
        !/^[a-f0-9]{32}$/i.test(saltHex) ||
        !/^[a-f0-9]{128}$/i.test(hashHex)
    ) {
        return Promise.resolve(false);
    }

    return new Promise((resolve, reject) => {
        crypto.scrypt(passcode, Buffer.from(saltHex, "hex"), 64, (error, derivedKey) => {
            if (error) return reject(error);

            const expectedHash = Buffer.from(hashHex, "hex");
            resolve(
                expectedHash.length === derivedKey.length &&
                crypto.timingSafeEqual(expectedHash, derivedKey)
            );
        });
    });
}

async function sendOtpSms(mobileNumber, otp) {
    const response = await axios.post(
        "https://unismsapi.com/api/sms",
        {
            recipient: `+63${mobileNumber.slice(1)}`,
            content: `Your Sagip Lokal verification code is ${otp}. It expires in 60 seconds. Do not share this code.`,
            sender_id: process.env.UNISMS_SENDER_ID
        },
        {
            auth: {
                username: process.env.UNISMS_API_KEY,
                password: ""
            },
            timeout: 10000
        }
    );

    return response.data;
}

// Connect to the Sagip Lokal PostgreSQL database.
const pool = new Pool({
    connectionString: process.env.DATABASE_URL,
    connectionTimeoutMillis: 8000
});
pool.on("error", error => logDatabaseError("Idle database connection failed:", error));

function logDatabaseError(context, error) {
    console.error(context, {
        name: error?.name || "UnknownError",
        code: error?.code || "no-code",
        message: error?.message || "no-message",
        syscall: error?.syscall,
        address: error?.address,
        port: error?.port
    });
}

async function ensureCommunicationTables() {
    await pool.query(`
        CREATE TABLE IF NOT EXISTS public.report_chat_messages (
            id BIGSERIAL PRIMARY KEY,
            report_id BIGINT NOT NULL REFERENCES public.reports(id) ON DELETE CASCADE,
            sender VARCHAR(20) NOT NULL CHECK (sender IN ('user', 'system')),
            message_text TEXT NOT NULL,
            attachments JSONB NOT NULL DEFAULT '[]'::jsonb,
            status VARCHAR(50),
            status_update_id TEXT UNIQUE,
            created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
        CREATE TABLE IF NOT EXISTS public.report_notifications (
            id BIGSERIAL PRIMARY KEY,
            report_id BIGINT NOT NULL REFERENCES public.reports(id) ON DELETE CASCADE,
            title VARCHAR(150) NOT NULL,
            message TEXT NOT NULL,
            status VARCHAR(50),
            is_read BOOLEAN NOT NULL DEFAULT FALSE,
            created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
        CREATE TABLE IF NOT EXISTS public.report_chat_state (
            report_id BIGINT PRIMARY KEY REFERENCES public.reports(id) ON DELETE CASCADE,
            is_hidden BOOLEAN NOT NULL DEFAULT FALSE
        );
    `);
}

const STATUS_STAGES = [
    { status: "Received", afterSeconds: 0, message: "Your complaint has been received." },
    { status: "Under Review", afterSeconds: 35, message: "Barangay staff are reviewing your complaint." },
    { status: "Team Dispatched", afterSeconds: 40, message: "A barangay response team has been dispatched." },
    { status: "Team Arrived", afterSeconds: 70, message: "The barangay response team has arrived at the reported location." },
    { status: "Resolved", afterSeconds: 120, message: "The complaint has been marked resolved." }
];

async function advanceReportStatuses() {
    await ensureCommunicationTables();
    const reports = await pool.query(
        "SELECT id, reference, status, created_at FROM public.reports ORDER BY created_at ASC"
    );
    const now = Date.now();

    for (const report of reports.rows) {
        const elapsedSeconds = (now - new Date(report.created_at).getTime()) / 1000;
        const targetIndex = STATUS_STAGES.reduce((latest, stage, index) =>
            elapsedSeconds >= stage.afterSeconds ? index : latest, 0);
        let currentIndex = STATUS_STAGES.findIndex(stage => stage.status === report.status);
        if (currentIndex < 0) currentIndex = 0;

        for (let index = currentIndex + 1; index <= targetIndex; index++) {
            const stage = STATUS_STAGES[index];
            const stageTime = new Date(new Date(report.created_at).getTime() + stage.afterSeconds * 1000);
            await pool.query(
                `UPDATE public.reports SET status = $1 WHERE id = $2 AND status = $3`,
                [stage.status, report.id, STATUS_STAGES[index - 1].status]
            );
            const message = `${report.reference} — ${stage.message}`;
            const statusUpdateId = `${report.id}-${index}`;
            await pool.query(
                `INSERT INTO public.report_chat_messages
                    (report_id, sender, message_text, status, status_update_id, created_at)
                 VALUES ($1, 'system', $2, $3, $4, $5)
                 ON CONFLICT (status_update_id) DO NOTHING`,
                [report.id, message, stage.status, statusUpdateId, stageTime]
            );
            await pool.query(
                `INSERT INTO public.report_notifications
                    (report_id, title, message, status, created_at)
                 SELECT $1, 'Complaint Status Update', $2, $3, $4
                 WHERE NOT EXISTS (
                     SELECT 1 FROM public.report_notifications
                     WHERE report_id = $1 AND status = $3
                 )`,
                [report.id, message, stage.status, stageTime]
            );
        }
    }
}

// Configure report attachment uploads.
const upload = multer({
    storage: multer.memoryStorage(),
    limits: {
        fileSize: 10 * 1024 * 1024,
        files: 5
    }
});

// Check that the backend is running.
app.get("/api/health", (req, res) => {
    res.json({
        success: true,
        message: "Sagip Lokal backend is running!"
    });
});

// Check that PostgreSQL is reachable.
app.get("/api/db-health", async (req, res) => {
    try {
        const result = await pool.query({
            text: "SELECT NOW() AS current_time",
            query_timeout: 12000
        });

        res.json({
            success: true,
            message: "PostgreSQL connection successful!",
            databaseTime: result.rows[0].current_time
        });
    } catch (error) {
        logDatabaseError("Database connection failed:", error);

        res.status(500).json({
            success: false,
            message: "Could not connect to the database. Check the server configuration."
        });
    }
});

// Check whether a mobile number belongs to an active, verified account.
app.post("/api/auth/check-account", async (req, res) => {
    const { mobileNumber } = req.body;

    if (!mobileNumber || !/^09\d{9}$/.test(mobileNumber)) {
        return res.status(400).json({
            success: false,
            message: "Please enter a valid 11-digit mobile number."
        });
    }

    try {
        const result = await pool.query(
            `SELECT id
             FROM users
             WHERE mobile_number = $1
               AND is_mobile_verified = TRUE
               AND account_status = 'active'
             LIMIT 1`,
            [mobileNumber]
        );

        if (result.rows.length === 0) {
            return res.status(404).json({
                success: false,
                message: "No active, verified account was found for that number."
            });
        }

        return res.json({
            success: true,
            message: "Account found. Please verify your identity to continue."
        });
    } catch (error) {
        console.error("Account check failed:", error.message);

        return res.status(500).json({
            success: false,
            message: "Unable to check the account right now."
        });
    }
});

/*
  Request a registration OTP.
  Note: SMS delivery uses real provider credits, so don't test with
  a real phone number until the route's safeguards have been reviewed.
*/
app.post("/api/auth/send-otp", async (req, res) => {
    const { firstName, lastName, birthday, mobileNumber } = req.body;

    if (
        typeof firstName !== "string" ||
        !firstName.trim() ||
        typeof lastName !== "string" ||
        !lastName.trim() ||
        typeof birthday !== "string" ||
        !/^\d{4}-\d{2}-\d{2}$/.test(birthday) ||
        typeof mobileNumber !== "string" ||
        !/^09\d{9}$/.test(mobileNumber)
    ) {
        return res.status(400).json({
            success: false,
            message: "Please provide valid registration details."
        });
    }

    const parsedBirthday = new Date(`${birthday}T00:00:00Z`);

    if (
        Number.isNaN(parsedBirthday.getTime()) ||
        parsedBirthday.toISOString().slice(0, 10) !== birthday ||
        birthday > new Date().toISOString().slice(0, 10)
    ) {
        return res.status(400).json({
            success: false,
            message: "Please provide a valid birthday."
        });
    }

    try {
        const existingUser = await pool.query(
            "SELECT id FROM users WHERE mobile_number = $1",
            [mobileNumber]
        );

        if (existingUser.rows.length > 0) {
            return res.status(409).json({
                success: false,
                message: "An account already exists for this mobile number."
            });
        }

        // Check the existing cooldown before replacing a pending code.
        const existingOtp = await pool.query(
            `SELECT last_sent_at
             FROM registration_otps
             WHERE mobile_number = $1`,
            [mobileNumber]
        );

        if (existingOtp.rows.length > 0) {
            const lastSentAt = new Date(existingOtp.rows[0].last_sent_at);
            const secondsSinceLastSend =
                (Date.now() - lastSentAt.getTime()) / 1000;

            if (secondsSinceLastSend < 60) {
                return res.status(429).json({
                    success: false,
                    message: "Please wait before requesting another code."
                });
            }
        }

        const otp = generateOtp();
        const otpHash = hashOtp(mobileNumber, otp);

        // Save the pending registration before sending the SMS.
        await pool.query(
            `INSERT INTO registration_otps
                (mobile_number, first_name, last_name, birthday,
                 otp_hash, expires_at, attempts, last_sent_at)
             VALUES (
                 $1, $2, $3, $4, $5,
                 NOW() + INTERVAL '60 seconds', 0, NOW()
             )
             ON CONFLICT (mobile_number) DO UPDATE SET
                 first_name = EXCLUDED.first_name,
                 last_name = EXCLUDED.last_name,
                 birthday = EXCLUDED.birthday,
                 otp_hash = EXCLUDED.otp_hash,
                 expires_at = EXCLUDED.expires_at,
                 attempts = 0,
                 last_sent_at = NOW()`,
            [
                mobileNumber,
                firstName.trim(),
                lastName.trim(),
                birthday,
                otpHash
            ]
        );

        try {
            await sendOtpSms(mobileNumber, otp);
        } catch (smsError) {
            console.error("SMS delivery failed:", smsError.message);

            return res.status(502).json({
                success: false,
                message: "The verification SMS could not be sent. Please try again later."
            });
        }

        return res.status(200).json({
            success: true,
            message: "Verification code sent. It expires in 60 seconds."
        });
    } catch (error) {
        console.error("Send OTP error:", error.message);

        return res.status(500).json({
            success: false,
            message: "Could not request a verification code. Please try again."
        });
    }
});

// Verify the OTP and create the account only after successful verification.
app.post("/api/auth/verify-otp", async (req, res) => {
    const { mobileNumber, otp, passcode } = req.body;

    if (
        typeof mobileNumber !== "string" ||
        !/^09\d{9}$/.test(mobileNumber) ||
        typeof otp !== "string" ||
        !/^\d{5}$/.test(otp)
    ) {
        return res.status(400).json({
            success: false,
            message: "Enter a valid mobile number and 5-digit verification code."
        });
    }

    if (
        typeof passcode !== "string" ||
        !/^\d{5}$/.test(passcode)
    ) {
        return res.status(400).json({
            success: false,
            message: "Passcode must be exactly 5 digits."
        });
    }

    try {
        const result = await pool.query(
            `SELECT first_name, last_name, birthday, otp_hash,
                    expires_at, attempts
             FROM registration_otps
             WHERE mobile_number = $1`,
            [mobileNumber]
        );

        if (result.rows.length === 0) {
            return res.status(400).json({
                success: false,
                message: "No pending verification was found. Please request a new code."
            });
        }

        const pending = result.rows[0];

        if (pending.attempts >= 5) {
            await pool.query(
                "DELETE FROM registration_otps WHERE mobile_number = $1",
                [mobileNumber]
            );

            return res.status(429).json({
                success: false,
                message: "Too many attempts. Please request a new code."
            });
        }

        if (new Date(pending.expires_at).getTime() <= Date.now()) {
            await pool.query(
                "DELETE FROM registration_otps WHERE mobile_number = $1",
                [mobileNumber]
            );

            return res.status(400).json({
                success: false,
                message: "Your code has expired. Please request a new one."
            });
        }

        const expectedHash = Buffer.from(pending.otp_hash, "hex");
        const submittedHash = Buffer.from(
            hashOtp(mobileNumber, otp),
            "hex"
        );

        if (
            expectedHash.length !== submittedHash.length ||
            !crypto.timingSafeEqual(expectedHash, submittedHash)
        ) {
            const updated = await pool.query(
                `UPDATE registration_otps
                 SET attempts = attempts + 1
                 WHERE mobile_number = $1
                   AND attempts < 5
                 RETURNING attempts`,
                [mobileNumber]
            );

            const attemptsLeft = Math.max(
                0,
                5 - (updated.rows[0]?.attempts ?? 5)
            );

            return res.status(400).json({
                success: false,
                message: `Incorrect code. Attempts remaining: ${attemptsLeft}.`
            });
        }

        const passcodeHash = await hashPasscode(passcode);
        const client = await pool.connect();

        try {
            await client.query("BEGIN");

            const locked = await client.query(
                `SELECT mobile_number
                 FROM registration_otps
                 WHERE mobile_number = $1
                   AND otp_hash = $2
                   AND expires_at > NOW()
                   AND attempts < 5
                 FOR UPDATE`,
                [mobileNumber, pending.otp_hash]
            );

            if (locked.rows.length === 0) {
                await client.query("ROLLBACK");

                return res.status(400).json({
                    success: false,
                    message: "The code is no longer valid. Please request a new one."
                });
            }

            // Store the securely hashed passcode.
            await client.query(
                `INSERT INTO users
                    (first_name, last_name, birthday, mobile_number,
                     is_mobile_verified, passcode_hash)
                 VALUES ($1, $2, $3, $4, TRUE, $5)`,
                [
                    pending.first_name,
                    pending.last_name,
                    pending.birthday,
                    mobileNumber,
                    passcodeHash
                ]
            );

            await client.query(
                "DELETE FROM registration_otps WHERE mobile_number = $1",
                [mobileNumber]
            );

            await client.query("COMMIT");

            return res.status(201).json({
                success: true,
                message: "Mobile number verified and account created."
            });
        } catch (error) {
            await client.query("ROLLBACK");

            if (error.code === "23505") {
                return res.status(409).json({
                    success: false,
                    message: "An account already exists for this mobile number."
                });
            }

            throw error;
        } finally {
            client.release();
        }
    } catch (error) {
        console.error("OTP verification error:", error.message);

        return res.status(500).json({
            success: false,
            message: "Verification failed due to a server error. Please try again."
        });
    }
});

// Register a user in PostgreSQL.
app.post("/api/auth/register", (req, res) => {
    return res.status(403).json({
        success: false,
        message: "Please verify your mobile number before registering."
    });
});

// Verify a user's mobile number and five-digit passcode.
app.post("/api/auth/login", async (req, res) => {
    const { mobileNumber, passcode } = req.body;

    if (
        typeof mobileNumber !== "string" ||
        !/^09\d{9}$/.test(mobileNumber) ||
        typeof passcode !== "string" ||
        !/^\d{5}$/.test(passcode)
    ) {
        return res.status(400).json({
            success: false,
            message: "Enter a valid mobile number and five-digit passcode."
        });
    }

    try {
        const result = await pool.query(
            `SELECT id, passcode_hash
             FROM users
             WHERE mobile_number = $1
               AND is_mobile_verified = TRUE
               AND account_status = 'active'
             LIMIT 1`,
            [mobileNumber]
        );

        if (result.rows.length === 0) {
            return res.status(401).json({
                success: false,
                message: "Invalid mobile number or passcode."
            });
        }

        const storedHash = result.rows[0].passcode_hash;

        if (typeof storedHash !== "string") {
            return res.status(401).json({
                success: false,
                message: "Invalid mobile number or passcode."
            });
        }

        const [saltHex, hashHex] = storedHash.split(":");

        if (
            !saltHex ||
            !hashHex ||
            !/^[a-f0-9]{32}$/i.test(saltHex) ||
            !/^[a-f0-9]{128}$/i.test(hashHex)
        ) {
            throw new Error("Stored passcode hash has an invalid format.");
        }

        const salt = Buffer.from(saltHex, "hex");
        const expectedHash = Buffer.from(hashHex, "hex");

        crypto.scrypt(passcode, salt, 64, (error, derivedKey) => {
            if (error) {
                console.error("Passcode verification failed:", error.message);

                return res.status(500).json({
                    success: false,
                    message: "Unable to sign in right now. Please try again."
                });
            }

            if (
                expectedHash.length !== derivedKey.length ||
                !crypto.timingSafeEqual(expectedHash, derivedKey)
            ) {
                return res.status(401).json({
                    success: false,
                    message: "Invalid mobile number or passcode."
                });
            }

            return res.status(200).json({
                success: true,
                message: "Login successful."
            });
        });
    } catch (error) {
        console.error("Login error:", error.message);

        return res.status(500).json({
            success: false,
            message: "Unable to sign in right now. Please try again."
        });
    }
});

// Update a registered account's profile after verifying its current five-digit passcode.
app.patch("/api/account/profile", async (req, res) => {
    const { mobileNumber, firstName, lastName, newMobileNumber } = req.body;

    if (
        typeof mobileNumber !== "string" || !/^09\d{9}$/.test(mobileNumber) ||
        typeof firstName !== "string" || !firstName.trim() || firstName.trim().length > 100 ||
        typeof lastName !== "string" || !lastName.trim() || lastName.trim().length > 100 ||
        typeof newMobileNumber !== "string" || !/^09\d{9}$/.test(newMobileNumber)
    ) {
        return res.status(400).json({ success: false, message: "Enter valid account details and an 11-digit contact number." });
    }

    try {
        const account = await pool.query(
            `SELECT id FROM users
             WHERE mobile_number = $1
               AND is_mobile_verified = TRUE
               AND account_status = 'active'
             LIMIT 1`,
            [mobileNumber]
        );

        if (!account.rows.length) {
            return res.status(404).json({ success: false, message: "Account could not be found." });
        }

        const updated = await pool.query(
            `UPDATE users
             SET first_name = $1, last_name = $2, mobile_number = $3
             WHERE id = $4
             RETURNING first_name, last_name, mobile_number`,
            [firstName.trim(), lastName.trim(), newMobileNumber, account.rows[0].id]
        );

        return res.json({ success: true, message: "Profile updated successfully.", profile: updated.rows[0] });
    } catch (error) {
        if (error.code === "23505") {
            return res.status(409).json({ success: false, message: "That contact number is already registered." });
        }
        console.error("Profile update failed:", error.message);
        return res.status(500).json({ success: false, message: "Unable to update the profile right now." });
    }
});

// Change a registered account's five-digit passcode after checking the current one.
app.patch("/api/account/passcode", async (req, res) => {
    const { mobileNumber, currentPasscode, newPasscode } = req.body;

    if (
        typeof mobileNumber !== "string" || !/^09\d{9}$/.test(mobileNumber) ||
        typeof currentPasscode !== "string" || !/^\d{5}$/.test(currentPasscode) ||
        typeof newPasscode !== "string" || !/^\d{5}$/.test(newPasscode)
    ) {
        return res.status(400).json({ success: false, message: "Enter a valid registered number and five-digit passcodes." });
    }

    try {
        const account = await pool.query(
            `SELECT id, passcode_hash FROM users
             WHERE mobile_number = $1
               AND is_mobile_verified = TRUE
               AND account_status = 'active'
             LIMIT 1`,
            [mobileNumber]
        );

        if (!account.rows.length || !(await verifyPasscode(currentPasscode, account.rows[0].passcode_hash))) {
            return res.status(401).json({ success: false, message: "Invalid registered number or current passcode." });
        }

        const passcodeHash = await hashPasscode(newPasscode);
        await pool.query("UPDATE users SET passcode_hash = $1 WHERE id = $2", [passcodeHash, account.rows[0].id]);

        return res.json({ success: true, message: "Passcode updated successfully." });
    } catch (error) {
        console.error("Passcode update failed:", error.message);
        return res.status(500).json({ success: false, message: "Unable to update the passcode right now." });
    }
});

// Create a report and save its attachments in PostgreSQL.
app.post("/api/reports", upload.array("attachments", 5), async (req, res) => {
    const {
        name,
        contact,
        followup,
        reportType,
        category,
        categoryOther,
        description,
        address,
        barangay
    } = req.body;

    if (
        typeof reportType !== "string" || !reportType.trim() ||
        typeof category !== "string" || !category.trim() ||
        typeof description !== "string" || !description.trim()
    ) {
        return res.status(400).json({
            success: false,
            message: "Please complete the required report fields."
        });
    }

    const optionalFields = [
        ["name", name, 150],
        ["contact", contact, 30],
        ["followup", followup, 30],
        ["categoryOther", categoryOther, 150],
        ["address", address, 10000],
        ["barangay", barangay, 150]
    ];

    for (const [field, value, maxLength] of optionalFields) {
        if (
            value !== undefined &&
            (typeof value !== "string" || value.length > maxLength)
        ) {
            return res.status(400).json({
                success: false,
                message: `The ${field} field is invalid or too long.`
            });
        }
    }

    if (
        reportType.length > 50 ||
        category.length > 100 ||
        description.length > 20000
    ) {
        return res.status(400).json({
            success: false,
            message: "One or more report fields are too long."
        });
    }

    const files = req.files || [];

    const allowedMimeTypes = new Set([
        "image/jpeg", "image/png", "image/gif", "image/webp",
        "video/mp4", "video/webm", "video/quicktime",
        "application/pdf",
        "application/msword",
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        "application/vnd.ms-excel",
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "application/vnd.ms-powerpoint",
        "application/vnd.openxmlformats-officedocument.presentationml.presentation",
        "text/plain", "text/csv",
        "application/zip", "application/x-zip-compressed"
    ]);

    for (const file of files) {
        if (!allowedMimeTypes.has(file.mimetype)) {
            return res.status(400).json({
                success: false,
                message: `The file type of "${file.originalname}" is not supported.`
            });
        }
    }

    const client = await pool.connect();

    try {
        await ensureCommunicationTables();
        await client.query("BEGIN");

        const year = new Date().getFullYear();
        const reference =
            `CN-${year}-${crypto.randomBytes(5).toString("hex").toUpperCase()}`;

        const reportResult = await client.query(
            `INSERT INTO public.reports (
                reference, name, contact, followup,
                report_type, category, category_other,
                description, address, barangay
            )
            VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
            RETURNING id, reference, status, created_at`,
            [
                reference,
                name?.trim() || null,
                contact?.trim() || null,
                followup?.trim() || null,
                reportType.trim(),
                category.trim(),
                categoryOther?.trim() || null,
                description.trim(),
                address?.trim() || null,
                barangay?.trim() || null
            ]
        );

        const report = reportResult.rows[0];

        const attachmentRecords = [];
        for (const file of files) {
            const attachmentResult = await client.query(
                `INSERT INTO public.report_attachments (
                    report_id, original_name, mime_type,
                    file_size, file_data
                )
                VALUES ($1, $2, $3, $4, $5)
                RETURNING id`,
                [
                    report.id,
                    file.originalname,
                    file.mimetype,
                    file.size,
                    file.buffer
                ]
            );
            attachmentRecords.push({
                id: attachmentResult.rows[0].id,
                name: file.originalname,
                type: file.mimetype,
                size: file.size
            });
        }

        const receivedMessage = `Your report ${report.reference} has been received. Our team will respond shortly.`;
        await client.query(
            `INSERT INTO public.report_chat_messages (report_id, sender, message_text, attachments, status)
             VALUES ($1, 'system', $2, $3::jsonb, 'Received')`,
            [report.id, receivedMessage, JSON.stringify(attachmentRecords)]
        );
        await client.query(
            `INSERT INTO public.report_notifications (report_id, title, message, status)
             VALUES ($1, 'Report Received', $2, 'Received')`,
            [report.id, receivedMessage]
        );

        await client.query("COMMIT");

        return res.status(201).json({
            success: true,
            message: "Report submitted successfully.",
            report: {
                ...report,
                attachments: attachmentRecords
            }
        });
    } catch (error) {
        await client.query("ROLLBACK");
        console.error("Report submission failed:", error.message);

        return res.status(500).json({
            success: false,
            message: "The report could not be saved. Please try again."
        });
    } finally {
        client.release();
    }
});

// Retrieve all reports and their attachment details from PostgreSQL.
app.get("/api/reports", async (req, res) => {
    try {
        await advanceReportStatuses();
        const result = await pool.query(`
            SELECT
                r.id,
                r.reference,
                r.name,
                r.contact,
                r.followup,
                r.report_type AS "reportType",
                r.category,
                r.category_other AS "categoryOther",
                r.description,
                r.address,
                r.barangay,
                r.status,
                r.created_at AS timestamp,
                COALESCE(cs.is_hidden, FALSE) AS "chatHidden",
                COALESCE(
                    json_agg(
                        json_build_object(
                            'id', a.id,
                            'name', a.original_name,
                            'type', a.mime_type,
                            'size', a.file_size
                        )
                    ) FILTER (WHERE a.id IS NOT NULL),
                    '[]'
                ) AS media
            FROM public.reports r
            LEFT JOIN public.report_attachments a
                ON a.report_id = r.id
            LEFT JOIN public.report_chat_state cs ON cs.report_id = r.id
            GROUP BY r.id
            ORDER BY r.created_at DESC
        `);

        return res.json({
            success: true,
            reports: result.rows
        });
    } catch (error) {
        logDatabaseError("Get reports error:", error);

        return res.status(500).json({
            success: false,
            message: "Unable to retrieve reports."
        });
    }
});

// Chat, notification, and attachment records are persisted with their report in PostgreSQL.
app.get("/api/reports/:id/messages", async (req, res) => {
    const reportId = Number(req.params.id);
    if (!Number.isInteger(reportId) || reportId <= 0) return res.status(400).json({ success: false, message: "Invalid report ID." });
    try {
        await advanceReportStatuses();
        const exists = await pool.query("SELECT id FROM public.reports WHERE id = $1", [reportId]);
        if (!exists.rowCount) return res.status(404).json({ success: false, message: "Report not found." });
        const result = await pool.query(`SELECT id, report_id AS "reportId", sender, message_text AS text, attachments, status, created_at AS time FROM public.report_chat_messages WHERE report_id = $1 ORDER BY created_at, id`, [reportId]);
        res.json({ success: true, messages: result.rows });
    } catch (error) {
        console.error("Get chat messages failed:", error.message);
        res.status(500).json({ success: false, message: "Unable to retrieve chat messages." });
    }
});

app.post("/api/reports/:id/messages", async (req, res) => {
    const reportId = Number(req.params.id);
    const text = typeof req.body.text === "string" ? req.body.text.trim() : "";
    if (!Number.isInteger(reportId) || reportId <= 0 || !text || text.length > 5000) return res.status(400).json({ success: false, message: "Enter a message up to 5,000 characters." });
    try {
        const inserted = await pool.query(`INSERT INTO public.report_chat_messages (report_id, sender, message_text) SELECT id, 'user', $2 FROM public.reports WHERE id = $1 RETURNING id, report_id AS "reportId", sender, message_text AS text, attachments, created_at AS time`, [reportId, text]);
        if (!inserted.rowCount) return res.status(404).json({ success: false, message: "Report not found." });
        res.status(201).json({ success: true, message: inserted.rows[0] });
    } catch (error) {
        console.error("Save chat message failed:", error.message);
        res.status(500).json({ success: false, message: "Unable to save your message." });
    }
});

app.delete("/api/reports/:id/messages", async (req, res) => {
    const reportId = Number(req.params.id);
    if (!Number.isInteger(reportId) || reportId <= 0) return res.status(400).json({ success: false, message: "Invalid report ID." });
    try {
        const client = await pool.connect();
        try {
            await client.query("BEGIN");
            const exists = await client.query("SELECT id FROM public.reports WHERE id = $1", [reportId]);
            if (!exists.rowCount) { await client.query("ROLLBACK"); return res.status(404).json({ success: false, message: "Report not found." }); }
            await client.query("DELETE FROM public.report_chat_messages WHERE report_id = $1", [reportId]);
            await client.query("INSERT INTO public.report_chat_state(report_id, is_hidden) VALUES ($1, TRUE) ON CONFLICT(report_id) DO UPDATE SET is_hidden = TRUE", [reportId]);
            await client.query("COMMIT");
            res.json({ success: true });
        } catch (error) { await client.query("ROLLBACK"); throw error; }
        finally { client.release(); }
    } catch (error) {
        console.error("Delete chat failed:", error.message);
        res.status(500).json({ success: false, message: "Unable to delete this chat." });
    }
});

app.get("/api/notifications", async (req, res) => {
    try {
        await advanceReportStatuses();
        const result = await pool.query(`SELECT id, report_id AS "reportId", title, message, status, is_read AS read, created_at AS time FROM public.report_notifications ORDER BY created_at DESC, id DESC`);
        res.json({ success: true, notifications: result.rows });
    } catch (error) {
        console.error("Get notifications failed:", error.message);
        res.status(500).json({ success: false, message: "Unable to retrieve notifications." });
    }
});

app.patch("/api/notifications/:id/read", async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ success: false, message: "Invalid notification ID." });
    try {
        const result = await pool.query("UPDATE public.report_notifications SET is_read = TRUE WHERE id = $1 RETURNING id", [id]);
        if (!result.rowCount) return res.status(404).json({ success: false, message: "Notification not found." });
        res.json({ success: true });
    } catch (error) {
        console.error("Mark notification read failed:", error.message);
        res.status(500).json({ success: false, message: "Unable to update the notification." });
    }
});

app.get("/api/attachments/:id", async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) return res.sendStatus(400);
    try {
        const result = await pool.query("SELECT original_name, mime_type, file_data FROM public.report_attachments WHERE id = $1", [id]);
        if (!result.rowCount) return res.sendStatus(404);
        const file = result.rows[0];
        res.type(file.mime_type).set("Content-Disposition", `inline; filename*=UTF-8''${encodeURIComponent(file.original_name)}`).send(file.file_data);
    } catch (error) {
        console.error("Get attachment failed:", error.message);
        res.sendStatus(500);
    }
});

// Update report details only while it remains Received (first 35 seconds).
app.patch("/api/reports/:id", async (req, res) => {
    const reportId = Number(req.params.id);
    const {
        name, contact, followup, reportType, category,
        categoryOther, description, address, barangay
    } = req.body;

    if (!Number.isInteger(reportId) || reportId <= 0) {
        return res.status(400).json({ success: false, message: "Invalid report ID." });
    }
    if (
        typeof reportType !== "string" || !reportType.trim() || reportType.length > 50 ||
        typeof category !== "string" || !category.trim() || category.length > 100 ||
        typeof description !== "string" || !description.trim() || description.length > 20000
    ) {
        return res.status(400).json({ success: false, message: "Complete the required complaint details." });
    }

    const optionalFields = [
        ["name", name, 150], ["contact", contact, 30], ["followup", followup, 30],
        ["categoryOther", categoryOther, 150], ["address", address, 10000], ["barangay", barangay, 150]
    ];
    for (const [field, value, maxLength] of optionalFields) {
        if (typeof value !== "string" || value.length > maxLength) {
            return res.status(400).json({ success: false, message: `The ${field} field is invalid or too long.` });
        }
    }

    try {
        const updated = await pool.query(
            `UPDATE public.reports
             SET name = $1, contact = $2, followup = $3, report_type = $4,
                 category = $5, category_other = $6, description = $7,
                 address = $8, barangay = $9
             WHERE id = $10
               AND status = 'Received'
               AND created_at > NOW() - INTERVAL '35 seconds'
             RETURNING id, status`,
            [
                name.trim() || null, contact.trim() || null, followup.trim() || null,
                reportType.trim(), category.trim(), categoryOther.trim() || null,
                description.trim(), address.trim() || null, barangay.trim() || null,
                reportId
            ]
        );

        if (updated.rowCount === 0) {
            const existing = await pool.query("SELECT id FROM public.reports WHERE id = $1", [reportId]);
            if (existing.rowCount === 0) {
                return res.status(404).json({ success: false, message: "Report not found." });
            }
            return res.status(409).json({ success: false, message: "This complaint can only be edited while its status is Received." });
        }

        await pool.query(
            `INSERT INTO public.report_chat_messages (report_id, sender, message_text)
             VALUES ($1, 'system', 'Complaint details were updated.')`,
            [reportId]
        );

        return res.json({ success: true, message: "Complaint updated successfully." });
    } catch (error) {
        console.error("Report update failed:", error.message);
        return res.status(500).json({ success: false, message: "Unable to update the complaint." });
    }
});

// Delete a report from PostgreSQL.
// Its attachment records are also deleted through ON DELETE CASCADE.
app.delete("/api/reports/:id", async (req, res) => {
    try {
        const reportId = Number(req.params.id);

        if (!Number.isInteger(reportId) || reportId <= 0) {
            return res.status(400).json({
                success: false,
                message: "Invalid report ID."
            });
        }

        const result = await pool.query(
            `DELETE FROM public.reports
             WHERE id = $1
             RETURNING id`,
            [reportId]
        );

        if (result.rowCount === 0) {
            return res.status(404).json({
                success: false,
                message: "Report not found."
            });
        }

        return res.json({
            success: true,
            message: "Report deleted successfully."
        });
    } catch (error) {
        console.error("Delete report error:", error.message);

        return res.status(500).json({
            success: false,
            message: "Unable to delete report."
        });
    }
});

// Handle malformed JSON request bodies.
app.use((err, req, res, next) => {
    if (
        err instanceof SyntaxError &&
        err.status === 400 &&
        "body" in err
    ) {
        return res.status(400).json({
            success: false,
            message: "Invalid JSON format. Please check your request body."
        });
    }

    next(err);
});

// Start the server.
app.listen(PORT, error => {
    if (error) {
        console.error(`Admin API failed to listen on port ${PORT}: ${error.code || error.message}`);
        process.exitCode = 1;
        return;
    }
    console.log(`Sagip Lokal backend running at http://localhost:${PORT}`);
});

// Close the database connection pool when needed.
process.on("SIGINT", async () => {
    await pool.end();
    process.exit(0);
});
