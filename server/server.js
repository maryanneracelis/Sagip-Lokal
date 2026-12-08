require("dotenv").config();

const express = require("express");
const cors = require("cors");
const bcrypt = require("bcryptjs");
const staffCrypto = require("node:crypto");
const { promisify } = require("node:util");
const deriveStaffKey = promisify(staffCrypto.scrypt);
const jwt = require("jsonwebtoken");
const { Pool } = require("pg");
const path = require("path");

// the server cannot run safely without these two settings
if (!process.env.DATABASE_URL || !process.env.JWT_SECRET) {
  console.error("DATABASE_URL and JWT_SECRET must be set (in server/.env or in the host's settings).");
  process.exit(1);
}

const pool = new Pool({
  connectionString: process.env.DATABASE_URL
});

pool.on("error", err => {
  console.error("Database connection error (the pool will reconnect):", err.message);
});

const app = express();

// behind a hosting provider the real visitor address is in a header
app.set("trust proxy", 1);

// websites allowed to call the API (comma separated); empty = any
// (the dashboard is served by this same server, so it does not need CORS)
const allowedOrigins = (process.env.ALLOWED_ORIGIN || "")
  .split(",")
  .map(o => o.trim())
  .filter(Boolean);

app.use(cors(allowedOrigins.length ? { origin: allowedOrigins } : {}));
app.use(express.json());

// basic security headers
app.use((req, res, next) => {
  res.set({
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "Referrer-Policy": "no-referrer"
  });
  next();
});

// the dispatcher website (dispatch.html, script.js, style.css, materials)
// SITE_DIR can point to another folder; dotfiles are never served
const SITE_DIR = process.env.SITE_DIR ||
  path.join(__dirname, "..", "CDRMS---SagipLokal-Application-System");

app.use(express.static(SITE_DIR, { index: "dispatch.html", dotfiles: "ignore" }));

// =====================================================
// HELPERS: MAP RESIDENT APP DATA TO DASHBOARD WORDING
// =====================================================

function dashboardCategory(r) {
  const t = `${r.category || ""} ${r.report_type || ""}`.toLowerCase();

  if (/noise|disturb/.test(t))
    return "Noise & Disturbance";

  if (/medical|health|injur|ambulance/.test(t))
    return "Medical & Emergency";

  if (/garbage|waste|sanitation|trash/.test(t))
    return "Sanitation & Waste";

  if (/dispute|lupon|neighbor|boundary|quarrel/.test(t))
    return "Lupon / Dispute";

  return "Hazard & Infrastructure";
}

function dashboardUrgency(r) {
  if (r.urgency && r.urgency !== "Non-Urgent")
    return r.urgency;

  const t = `${r.category || ""} ${r.report_type || ""}`.toLowerCase();

  if (/fire|medical|emergency/.test(t))
    return "Emergency";

  if (/public safety/.test(t))
    return "Urgent";

  return "Non-Urgent";
}

function phaseOf(r) {
  const m = `${r.address || ""} ${r.barangay || ""}`.match(/Phase \d+|Poblacion|Ibayo|Yakal/);
  return m ? m[0] : "Unknown";
}

// the 7 categories the resident app uses (shown in View Full Report)
const REPORT_CATEGORIES = [
  "Noise Complaint",
  "Waste Management",
  "Road and Infrastructure",
  "Water and Drainage",
  "Public Safety",
  "Environmental Concern",
  "Other"
];

// the real category of a report (the "category" column), never the
// short subject the resident typed (that one is "category_other")
function reportCategoryLabel(r) {
  const c = String(r.category || "").trim().toLowerCase();

  const exact = REPORT_CATEGORIES.find(x => x.toLowerCase() === c);
  if (exact) return exact;

  if (/^others?$/.test(c)) return "Other";
  if (/fire/.test(c)) return "Public Safety";   // "Fire Incident" is not one of the 7

  const t = `${r.category || ""} ${r.report_type || ""}`.toLowerCase();

  if (/noise|disturb/.test(t)) return "Noise Complaint";
  if (/waste|garbage|trash|sanitation/.test(t)) return "Waste Management";
  if (/road|infrastructure|hazard/.test(t)) return "Road and Infrastructure";
  if (/water|drain|flood/.test(t)) return "Water and Drainage";
  if (/safety|crime|emergency|medical/.test(t)) return "Public Safety";
  if (/environment|pollution/.test(t)) return "Environmental Concern";

  return "Other";
}

// =====================================================
// LOGIN ATTEMPT LIMIT (stops password guessing)
// 8 wrong passwords for the same ID from the same address
// block that ID for 15 minutes
// =====================================================

const loginFailures = new Map();   // "address|dispatchId" -> { count, first }
const LOGIN_MAX_FAILS = 8;
const LOGIN_WINDOW_MS = 15 * 60 * 1000;

function loginBlocked(key) {
  const f = loginFailures.get(key);

  if (!f) return false;

  if (Date.now() - f.first > LOGIN_WINDOW_MS) {
    loginFailures.delete(key);
    return false;
  }

  return f.count >= LOGIN_MAX_FAILS;
}

function recordLoginFailure(key) {
  const f = loginFailures.get(key);

  if (!f || Date.now() - f.first > LOGIN_WINDOW_MS) {
    loginFailures.set(key, { count: 1, first: Date.now() });
  } else {
    f.count++;
  }
}

setInterval(() => {
  const now = Date.now();
  loginFailures.forEach((f, key) => {
    if (now - f.first > LOGIN_WINDOW_MS) loginFailures.delete(key);
  });
}, 10 * 60 * 1000).unref();

// =====================================================
// OPEN ROUTES
// =====================================================

// API health check
app.get("/api/health", (req, res) => {
  res.json({
    ok: true,
    success: true,
    message: "Sagip Lokal backend is running!"
  });
});

app.get("/api/db-health", async (req, res) => {
  try {
    const { rows } = await pool.query({
      text: "SELECT NOW() AS current_time",
      query_timeout: 12000
    });
    res.json({
      success: true,
      message: "PostgreSQL connection successful!",
      databaseTime: rows[0].current_time
    });
  } catch (error) {
    console.error("Database connection failed:", error.code || error.name);
    res.status(500).json({
      success: false,
      message: "Could not connect to the database. Check the server configuration."
    });
  }
});

// =====================================================
// DISPATCHER LOGIN
// =====================================================

app.post("/api/login", async (req, res) => {
  try {
    const { dispatchId, password } = req.body || {};

    if (!dispatchId || !password) {
      return res.status(400).json({
        ok: false,
        error: "Dispatcher ID and password are required."
      });
    }

    const loginKey = req.ip + "|" + String(dispatchId).toLowerCase();

    if (loginBlocked(loginKey)) {
      return res.status(429).json({
        ok: false,
        error: "Too many failed attempts. Please wait 15 minutes and try again."
      });
    }

    const companyId = String(dispatchId).trim().toUpperCase();
    if (companyId.startsWith("SL-D-")) {
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        const { rows: [staff] } = await client.query(
          "SELECT id, full_name, password_hash, account_status FROM public.staff_accounts WHERE login_id = $1 AND role = 'dispatcher' FOR UPDATE",
          [companyId]
        );
        const stored = /^scrypt:([a-f0-9]{32}):([a-f0-9]{128})$/.exec(staff?.password_hash || "");
        const supplied = String(password);
        const key = supplied.length <= 1024
          ? await deriveStaffKey(supplied, stored ? Buffer.from(stored[1], "hex") : Buffer.alloc(16), 64)
          : null;
        if (!stored || !key || !staffCrypto.timingSafeEqual(key, Buffer.from(stored[2], "hex"))) {
          await client.query("ROLLBACK");
          recordLoginFailure(loginKey);
          return res.status(401).json({ ok: false, error: "Invalid dispatcher ID or password." });
        }
        if (staff.account_status !== "active") {
          await client.query("ROLLBACK");
          return res.status(403).json({ ok: false, error: "Your account is suspended or deactivated. Contact your admin." });
        }
        const { rows: [profile] } = await client.query(
          `INSERT INTO public.dispatchers (dispatch_id, password_hash, name, role, on_duty)
           VALUES ($1, 'staff-login', $2, 'Dispatcher', true)
           ON CONFLICT (dispatch_id) DO UPDATE SET name = EXCLUDED.name, on_duty = true
           RETURNING id`,
          [companyId, Array.from(staff.full_name).slice(0, 120).join("")]
        );
        const session = staffCrypto.randomBytes(32).toString("hex");
        const tokenHash = staffCrypto.createHash("sha256").update(session).digest("hex");
        await client.query(
          "INSERT INTO public.staff_sessions (staff_account_id, token_hash, expires_at, last_seen_at) VALUES ($1, $2, now() + interval '12 hours', now())",
          [staff.id, tokenHash]
        );
        await client.query(
          "INSERT INTO dispatcher_activity (dispatcher_id, action) VALUES ($1, 'Signed in')",
          [profile.id]
        );
        const token = jwt.sign({ id: profile.id, staffSession: session }, process.env.JWT_SECRET, { expiresIn: "12h" });
        await client.query("COMMIT");
        loginFailures.delete(loginKey);
        return res.json({ ok: true, token, name: staff.full_name, dispatchId: companyId });
      } catch (error) {
        await client.query("ROLLBACK").catch(() => {});
        throw error;
      } finally {
        client.release();
      }
    }

    const { rows } = await pool.query(
      `SELECT * FROM dispatchers
       WHERE dispatch_id = $1`,
      [dispatchId]
    );

    const user = rows[0];

    if (
      !user ||
      !(await bcrypt.compare(
        String(password),
        user.password_hash
      ))
    ) {
      recordLoginFailure(loginKey);

      return res.status(401).json({
        ok: false,
        error: "Invalid dispatcher ID or password."
      });
    }

    if (!process.env.JWT_SECRET) {
      throw new Error("JWT_SECRET is not configured.");
    }

    loginFailures.delete(loginKey);

    // logging in starts the shift
    await pool.query(
      "UPDATE dispatchers SET on_duty = true WHERE id = $1",
      [user.id]
    );

    await pool.query(
      "INSERT INTO dispatcher_activity (dispatcher_id, action) VALUES ($1, 'Signed in')",
      [user.id]
    );

    const token = jwt.sign(
      { id: user.id },
      process.env.JWT_SECRET,
      { expiresIn: "12h" }
    );

    res.json({
      ok: true,
      token,
      name: user.name,
      dispatchId: user.dispatch_id
    });

  } catch (e) {
    console.error("Login error:", e.message);

    res.status(500).json({
      ok: false,
      error: "Login failed."
    });
  }
});

// =====================================================
// AUTHENTICATION MIDDLEWARE
// ALL ROUTES BELOW THIS REQUIRE VALID LOGIN
// =====================================================

app.use("/api", async (req, res, next) => {
  try {
    const authHeader = req.headers.authorization || "";

    if (!authHeader.startsWith("Bearer ")) {
      return res.status(401).json({
        ok: false,
        error: "Not logged in."
      });
    }

    const token = authHeader.substring(7);

    req.user = jwt.verify(
      token,
      process.env.JWT_SECRET
    );

  } catch (error) {
    return res.status(401).json({ ok: false, error: "Invalid or expired login session." });
  }

  try {
    if (req.user.staffSession) {
      const hash = staffCrypto.createHash("sha256").update(req.user.staffSession).digest("hex");
      const result = await pool.query(
        `UPDATE public.staff_sessions s
         SET last_seen_at = now()
         FROM public.staff_accounts a
         JOIN public.dispatchers d ON d.dispatch_id = a.login_id
         WHERE a.id = s.staff_account_id AND s.token_hash = $1 AND d.id = $2
           AND a.role = 'dispatcher' AND a.account_status = 'active'
           AND s.revoked_at IS NULL AND s.expires_at > now()
         RETURNING s.id`,
        [hash, req.user.id]
      );
      if (!result.rowCount) {
        return res.status(401).json({ ok: false, error: "Invalid or expired login session." });
      }
    }
  } catch (error) {
    console.error("Dispatcher session lookup failed:", error.code || error.name);
    return res.status(503).json({ ok: false, error: "Could not verify your session right now. Try again shortly." });
  }

  next();
});

// =====================================================
// GET ALL INCOMING COMPLAINTS
// =====================================================

app.get("/api/complaints", async (req, res) => {
  try {
    // accepts 'Received' as well as 'Submitted'
    const { rows } = await pool.query(
      `SELECT *
       FROM public.reports
       WHERE status IN ('Submitted', 'Received', 'Reviewed')
       AND deleted_at IS NULL
       ORDER BY created_at DESC`
    );

    res.json(
      rows.map(r => ({
        id: r.id,
        reference: r.reference,
        resident: r.name,
        residentId: r.resident_id == null ? "" : String(r.resident_id),
        contact: r.contact,

        report:
          r.category_other ||
          r.category ||
          r.report_type,

        location: [
          r.address,
          r.barangay
        ].filter(Boolean).join(", "),

        category: dashboardCategory(r),
        urgency: dashboardUrgency(r),

        message: r.description,

        receivedAt: new Date(r.created_at).getTime()
      }))
    );

  } catch (e) {
    console.error("Load complaints error:", e.message);

    res.status(500).json({
      ok: false,
      error: "Could not load complaints."
    });
  }
});
// =====================================================
// MARK A COMPLAINT AS REVIEWED (dispatcher opened it)
// =====================================================

app.post("/api/complaints/:reference/review", async (req, res) => {
  let client;

  try {
    client = await pool.connect();
    await client.query("BEGIN");

    const found = await client.query(
      `SELECT id, status
       FROM public.reports
       WHERE reference = $1 AND deleted_at IS NULL
       FOR UPDATE`,
      [req.params.reference]
    );

    if (found.rows.length === 0) {
      await client.query("ROLLBACK");
      return res.status(404).json({ ok: false, error: "Complaint not found." });
    }

    const report = found.rows[0];

    // already reviewed: nothing to do
    if (report.status === "Reviewed") {
      await client.query("ROLLBACK");
      return res.json({ ok: true, changed: false });
    }

    // only waiting complaints can be reviewed
    if (!["Submitted", "Received", "Reviewed"].includes(report.status)) {
      await client.query("ROLLBACK");
      return res.status(409).json({
        ok: false,
        error: `Complaint cannot be reviewed from status "${report.status}".`
      });
    }

    await client.query(
      "UPDATE public.reports SET status = 'Reviewed' WHERE id = $1",
      [report.id]
    );

    await client.query(
      `INSERT INTO public.report_status_history (report_id, status, changed_by, notes)
       VALUES ($1, 'Reviewed', NULL, 'Reviewed by dispatcher')`,
      [report.id]
    );

    await client.query("COMMIT");

    res.json({ ok: true, changed: true });

  } catch (e) {
    if (client) {
      try { await client.query("ROLLBACK"); } catch (err) { console.error("Rollback error:", err.message); }
    }

    console.error("Review error:", e.message);
    res.status(500).json({ ok: false, error: "Could not mark the complaint as reviewed." });

  } finally {
    if (client) client.release();
  }
});

// =====================================================
// FULL REPORT DETAILS (the "View Full Report" button)
// =====================================================

// the first of these columns that has a value
function firstValue(row, names) {
  for (const name of names) {
    const v = row[name];
    if (v != null && String(v).trim() !== "") return String(v);
  }
  return null;
}

app.get("/api/complaints/:reference/details", async (req, res) => {
  try {
    const found = await pool.query(
      `SELECT * FROM public.reports
       WHERE reference = $1 AND deleted_at IS NULL`,
      [req.params.reference]
    );

    if (found.rows.length === 0) {
      return res.status(404).json({ ok: false, error: "Report not found." });
    }

    const r = found.rows[0];

    // the report's files (files the dispatcher desk sent in chat are left out)
    const files = await pool.query(
      `SELECT a.id, a.original_name, a.mime_type, a.file_size
       FROM public.report_attachments a
       WHERE a.report_id = $1
         AND NOT EXISTS (
           SELECT 1 FROM public.report_messages m
           WHERE m.attachment_id = a.id AND m.sender_role = 'dispatch'
         )
       ORDER BY a.id`,
      [r.id]
    );

    res.json({
      reference: r.reference,
      category: reportCategoryLabel(r),
      categoryOther: r.category_other || null,
      status: r.status,
      filedAt: new Date(r.created_at).getTime(),
      resident: r.name,
      contact: r.contact,
      followUp: firstValue(r, [
        "preferred_follow_up", "follow_up_method", "preferred_contact",
        "preferred_contact_method", "contact_preference", "follow_up"
      ]),
      additional: firstValue(r, [
        "additional_details", "additional_info", "additional_complaint_details",
        "other_details", "details"
      ]),
      description: r.description,
      address: r.address,
      barangay: r.barangay,
      attachments: files.rows.map(a => ({
        id: a.id,
        name: a.original_name,
        type: a.mime_type,
        size: Number(a.file_size) || 0
      }))
    });

  } catch (e) {
    console.error("Load full report error:", e.message);
    res.status(500).json({ ok: false, error: "Could not load the full report." });
  }
});

// =====================================================
// CREATE DISPATCH
// =====================================================

app.post("/api/dispatches", async (req, res) => {
  let client;

  try {
    const {
      report_id,
      unit,
      unit_detail,
      eta,
      notes
    } = req.body || {};

    if (!report_id || !unit) {
      return res.status(400).json({
        ok: false,
        error: "Complaint ID and responder unit are required."
      });
    }

    client = await pool.connect();

    await client.query("BEGIN");

    // Lock complaint to prevent simultaneous dispatches
    const reportResult = await client.query(
      `SELECT id, reference, status
       FROM public.reports
       WHERE id = $1
         AND deleted_at IS NULL
       FOR UPDATE`,
      [report_id]
    );

    if (reportResult.rows.length === 0) {
      await client.query("ROLLBACK");

      return res.status(404).json({
        ok: false,
        error: "Complaint not found."
      });
    }

    const report = reportResult.rows[0];

    // Only waiting complaints can receive a new dispatch.
    if (!["Submitted", "Received", "Reviewed"].includes(report.status)) {
      await client.query("ROLLBACK");

      return res.status(409).json({
        ok: false,
        error: `Complaint cannot be dispatched from status "${report.status}".`
      });
    }

    // Check existing active dispatch
    const activeDispatch = await client.query(
      `SELECT id
       FROM public.dispatches
       WHERE report_id = $1
         AND status IN (
           'Dispatched',
           'En Route',
           'On-Site'
         )
         AND outcome IS NULL
       LIMIT 1`,
      [report_id]
    );

    if (activeDispatch.rows.length > 0) {
      await client.query("ROLLBACK");

      return res.status(409).json({
        ok: false,
        error: "This complaint already has an active dispatch."
      });
    }

    // Support databases that have not applied the assignment migration yet.
    const { rows: [schema] } = await client.query(
      `SELECT EXISTS (
         SELECT 1 FROM information_schema.columns
         WHERE table_schema = 'public' AND table_name = 'dispatches'
           AND column_name = 'assigned_dispatcher_id'
       ) AS has_assignment,
       EXISTS (
         SELECT 1 FROM information_schema.columns
         WHERE table_schema = 'public' AND table_name = 'dispatches'
           AND column_name = 'assigned_tanod_id'
       ) AS has_tanod_assignment`
    );
    if (unit === "Tanod Patrol" && !schema.has_tanod_assignment) {
      await client.query("ROLLBACK");
      return res.status(503).json({ ok: false, error: "Apply the Tanod assignment database update before dispatching a Tanod Patrol." });
    }

    let assignedTanod = null;
    if (unit === "Tanod Patrol") {
      const available = await client.query(
        `SELECT id, name FROM public.tanods
         WHERE status = 'Available'
         ORDER BY id
         LIMIT 1
         FOR UPDATE SKIP LOCKED`
      );
      if (!available.rows.length) {
        await client.query("ROLLBACK");
        return res.status(409).json({ ok: false, error: "No Tanod is currently available for assignment." });
      }
      assignedTanod = available.rows[0];
      await client.query("UPDATE public.tanods SET status = 'On-Patrol' WHERE id = $1", [assignedTanod.id]);
      await client.query(
        `INSERT INTO public.tanod_log (tanod_id, title, detail, logged_by)
         VALUES ($1, 'Assigned to dispatch', $2, $3)`,
        [assignedTanod.id, `Assigned to report ${report.reference}`, req.user.id]
      );
    }

    const assignmentColumn = schema.has_assignment ? ", assigned_dispatcher_id" : "";
    const assignmentValue = schema.has_assignment ? ", $6" : "";
    const tanodAssignmentColumn = schema.has_tanod_assignment ? ", assigned_tanod_id" : "";
    const tanodAssignmentValue = schema.has_tanod_assignment ? ", $7" : "";
    const dispatchValues = [report_id, unit, unit_detail || null, notes || null, eta || null, req.user.id];
    if (schema.has_tanod_assignment) dispatchValues.push(assignedTanod?.id || null);
    const dispatchResult = await client.query(
      `INSERT INTO public.dispatches
        (
          report_id,
          unit,
          unit_detail,
          status,
          notes,
          eta,
          dispatched_by${assignmentColumn}${tanodAssignmentColumn}
        )
       VALUES
        ($1, $2, $3, 'Dispatched', $4, $5, $6${assignmentValue}${tanodAssignmentValue})
       RETURNING *`,
      dispatchValues
    );

    // Update complaint status
    await client.query(
      `UPDATE public.reports
       SET status = 'Dispatched'
       WHERE id = $1`,
      [report_id]
    );

    // Record complaint status history
    await client.query(
      `INSERT INTO public.report_status_history
        (
          report_id,
          status,
          changed_by,
          notes
        )
       VALUES ($1, 'Dispatched', NULL, $2)`,
      [
        report_id,
        notes || `Dispatched to ${unit}`
      ]
    );

    await client.query("COMMIT");

    res.status(201).json({
      ok: true,
      message: "Dispatch successfully saved.",
      dispatch: dispatchResult.rows[0],
      reference: report.reference,
      status: "Dispatched",
      assignedTanod: assignedTanod ? { id: String(assignedTanod.id), name: assignedTanod.name } : null
    });

  } catch (e) {
    if (client) {
      try {
        await client.query("ROLLBACK");
      } catch (rollbackError) {
        console.error("Rollback error:", rollbackError.message);
      }
    }

    console.error("Dispatch error:", e.message);

    res.status(500).json({
      ok: false,
      error: "Failed to save dispatch."
    });

  } finally {
    if (client) {
      client.release();
    }
  }
});

// =====================================================
// GET ACTIVE DISPATCHES 
// =====================================================

app.get("/api/dispatches", async (req, res) => {
  try {
    const { rows } = await pool.query(
      `SELECT d.unit, d.unit_detail, d.status, d.eta, d.dispatched_at,
              (SELECT t.name FROM public.tanods t WHERE t.id::text = to_jsonb(d)->>'assigned_tanod_id') AS assigned_tanod_name,
              d.arrived_at, d.response_minutes,
              r.id AS report_id, r.reference, r.name, r.resident_id, r.contact,
              r.category, r.report_type, r.category_other, r.address,
              r.barangay, r.urgency, dp.name AS officer
       FROM public.dispatches d
       JOIN public.reports r ON r.id = d.report_id
       LEFT JOIN public.dispatchers dp ON dp.id = d.dispatched_by
       WHERE d.outcome IS NULL
       ORDER BY d.dispatched_at DESC`
    );

    res.json(rows.map(r => ({
      reportId: r.report_id,
      reference: r.reference,
      resident: r.name,
      residentId: r.resident_id == null ? "" : String(r.resident_id),
      contact: r.contact,
      incident: r.category_other || r.category || r.report_type,
      location: [r.address, r.barangay].filter(Boolean).join(", "),
      phase: phaseOf(r),
      category: dashboardCategory(r),
      urgency: dashboardUrgency(r),
      receivedBy: r.officer,
      unit: r.unit,
      unitDetail: r.assigned_tanod_name
        ? [r.assigned_tanod_name, r.unit_detail].filter(Boolean).join(" • ")
        : r.unit_detail,
      status: r.status,
      eta: r.eta,
      dispatchedAt: new Date(r.dispatched_at).getTime(),
      arrivedAt: r.arrived_at ? new Date(r.arrived_at).getTime() : null,
      responseMinutes: r.response_minutes
    })));

  } catch (e) {
    console.error("Load dispatches error:", e.message);

    res.status(500).json({
      ok: false,
      error: "Could not load dispatches."
    });
  }
});

// =====================================================
// UPDATE DISPATCH STATUS (En Route / On-Site)
// =====================================================

app.patch("/api/dispatches/:reference/status", async (req, res) => {
  let client;

  try {
    const { status } = req.body || {};
    const order = ["Dispatched", "En Route", "On-Site"];

    if (!["En Route", "On-Site"].includes(status)) {
      return res.status(400).json({ ok: false, error: "Invalid status." });
    }

    client = await pool.connect();
    await client.query("BEGIN");

    const found = await client.query(
      `SELECT d.id AS dispatch_id, d.status AS dispatch_status, d.unit,
              r.id AS report_id
       FROM public.dispatches d
       JOIN public.reports r ON r.id = d.report_id
       WHERE r.reference = $1
         AND d.outcome IS NULL
       FOR UPDATE OF d`,
      [req.params.reference]
    );

    if (found.rows.length === 0) {
      await client.query("ROLLBACK");
      return res.status(404).json({ ok: false, error: "Active dispatch not found." });
    }

    const d = found.rows[0];

    // only one step forward at a time
    if (order.indexOf(status) !== order.indexOf(d.dispatch_status) + 1) {
      await client.query("ROLLBACK");
      return res.status(409).json({
        ok: false,
        error: `Cannot change from "${d.dispatch_status}" to "${status}".`
      });
    }

    let result;

    if (status === "En Route") {
      result = await client.query(
        `UPDATE public.dispatches
         SET status = 'En Route', eta = '5-8 mins'
         WHERE id = $1
         RETURNING eta, arrived_at, response_minutes`,
        [d.dispatch_id]
      );
    } else {
      result = await client.query(
        `UPDATE public.dispatches
         SET status = 'On-Site',
             arrived_at = now(),
             eta = 'On site',
             response_minutes = GREATEST(1, ROUND(EXTRACT(EPOCH FROM (now() - dispatched_at)) / 60))
         WHERE id = $1
         RETURNING eta, arrived_at, response_minutes`,
        [d.dispatch_id]
      );

      await client.query(
        `UPDATE public.reports SET status = 'On-Site' WHERE id = $1`,
        [d.report_id]
      );

      await client.query(
        `INSERT INTO public.report_status_history (report_id, status, changed_by, notes)
         VALUES ($1, 'On-Site', NULL, $2)`,
        [d.report_id, `${d.unit} arrived on-site`]
      );
    }

    await client.query("COMMIT");

    const row = result.rows[0];

    res.json({
      ok: true,
      status,
      eta: row.eta,
      arrivedAt: row.arrived_at ? new Date(row.arrived_at).getTime() : null,
      responseMinutes: row.response_minutes
    });

  } catch (e) {
    if (client) {
      try { await client.query("ROLLBACK"); } catch (err) { console.error("Rollback error:", err.message); }
    }

    console.error("Update dispatch status error:", e.message);
    res.status(500).json({ ok: false, error: "Could not update dispatch status." });

  } finally {
    if (client) client.release();
  }
});

// =====================================================
// MARK DISPATCH RESOLVED
// =====================================================

app.post("/api/dispatches/:reference/resolve", async (req, res) => {
  let client;

  try {
    client = await pool.connect();
    await client.query("BEGIN");

    const found = await client.query(
      `SELECT d.id AS dispatch_id, d.unit, r.id AS report_id,
              to_jsonb(d)->>'assigned_tanod_id' AS assigned_tanod_id
       FROM public.dispatches d
       JOIN public.reports r ON r.id = d.report_id
       WHERE r.reference = $1
         AND d.outcome IS NULL
       FOR UPDATE OF d`,
      [req.params.reference]
    );

    if (found.rows.length === 0) {
      await client.query("ROLLBACK");
      return res.status(404).json({ ok: false, error: "Active dispatch not found." });
    }

    const d = found.rows[0];

    await client.query(
      `UPDATE public.dispatches
       SET outcome = 'Resolved', closed_at = now()
       WHERE id = $1`,
      [d.dispatch_id]
    );

    await client.query(
      `UPDATE public.reports SET status = 'Resolved' WHERE id = $1`,
      [d.report_id]
    );
    if (d.assigned_tanod_id) {
      await client.query("UPDATE public.tanods SET status = 'Available' WHERE id = $1 AND status = 'On-Patrol'", [d.assigned_tanod_id]);
      await client.query(
        `INSERT INTO public.tanod_log (tanod_id, title, detail, logged_by)
         VALUES ($1, 'Returned to Available', $2, $3)`,
        [d.assigned_tanod_id, `Report ${req.params.reference} resolved`, req.user.id]
      );
    }

    await client.query(
      `INSERT INTO public.report_status_history (report_id, status, changed_by, notes)
       VALUES ($1, 'Resolved', NULL, $2)`,
      [d.report_id, `Resolved by ${d.unit}`]
    );

    await client.query("COMMIT");

    res.json({ ok: true });

  } catch (e) {
    if (client) {
      try { await client.query("ROLLBACK"); } catch (err) { console.error("Rollback error:", err.message); }
    }

    console.error("Resolve dispatch error:", e.message);
    res.status(500).json({ ok: false, error: "Could not resolve dispatch." });

  } finally {
    if (client) client.release();
  }
});

// =====================================================
// GET ARCHIVE (resolved / closed cases, newest first)
// feeds the Archive page and "Resolved Today"
// =====================================================

app.get("/api/archive", async (req, res) => {
  try {
    const { rows } = await pool.query(
      `SELECT d.unit, d.outcome, d.closed_at,
              r.reference, r.name, r.category, r.report_type, r.category_other,
              r.address, r.barangay, dp.name AS officer
       FROM public.dispatches d
       JOIN public.reports r ON r.id = d.report_id
       LEFT JOIN public.dispatchers dp ON dp.id = d.dispatched_by
       WHERE d.outcome IS NOT NULL
       ORDER BY d.closed_at DESC
       LIMIT 300`
    );

    // cases escalated to the Lupon / marked out of scope
    const escalated = await pool.query(
      `SELECT e.created_at, e.action,
              r.reference, r.name, r.category, r.report_type, r.category_other,
              r.address, r.barangay, dp.name AS officer
       FROM public.report_escalations e
       JOIN public.reports r ON r.id = e.report_id
       LEFT JOIN public.dispatchers dp ON dp.id = e.escalated_by
       ORDER BY e.created_at DESC
       LIMIT 300`
    );

    const list = rows.map(r => ({
      reference: r.reference,
      resolvedAt: new Date(r.closed_at).getTime(),
      incident: r.category_other || r.category || r.report_type,
      resident: r.name,
      phase: phaseOf(r),
      category: dashboardCategory(r),
      receivedBy: r.officer || "Dispatcher",
      unit: r.unit,
      status: r.outcome
    })).concat(escalated.rows.map(r => ({
      reference: r.reference,
      resolvedAt: new Date(r.created_at).getTime(),
      incident: r.category_other || r.category || r.report_type,
      resident: r.name,
      phase: phaseOf(r),
      category: dashboardCategory(r),
      receivedBy: r.officer || "Dispatcher",
      unit: "—",
      status: r.action.startsWith("Out-of-Scope") ? "Out of Scope" : "Escalated (Lupon)"
    })));

    list.sort((x, y) => y.resolvedAt - x.resolvedAt);

    res.json(list.slice(0, 300));

  } catch (e) {
    console.error("Load archive error:", e.message);

    res.status(500).json({
      ok: false,
      error: "Could not load the archive."
    });
  }
});

// =====================================================
// GET ONE FULL RECORD (the "View Record" button)
// =====================================================

app.get("/api/archive/:reference", async (req, res) => {
  try {
    const found = await pool.query(
      `SELECT r.id, r.reference, r.name, r.contact, r.report_type, r.category,
              r.category_other, r.description, r.address, r.barangay, r.status,
              r.urgency, r.created_at,
              d.unit, d.unit_detail, d.notes, d.status AS dispatch_status,
              d.dispatched_at, d.arrived_at, d.response_minutes, d.outcome,
              d.closed_at, dp.name AS officer
       FROM public.reports r
       LEFT JOIN LATERAL (
         SELECT * FROM public.dispatches
         WHERE report_id = r.id
         ORDER BY dispatched_at DESC
         LIMIT 1
       ) d ON true
       LEFT JOIN public.dispatchers dp ON dp.id = d.dispatched_by
       WHERE r.reference = $1
         AND r.deleted_at IS NULL`,
      [req.params.reference]
    );

    if (found.rows.length === 0) {
      return res.status(404).json({ ok: false, error: "Record not found." });
    }

    const r = found.rows[0];

    const history = await pool.query(
      `SELECT status, notes, created_at
       FROM public.report_status_history
       WHERE report_id = $1
       ORDER BY created_at, id`,
      [r.id]
    );

    const escalation = await pool.query(
      `SELECT e.action, e.hearing_at, e.notes, e.created_at, dp.name AS officer
       FROM public.report_escalations e
       LEFT JOIN public.dispatchers dp ON dp.id = e.escalated_by
       WHERE e.report_id = $1
       ORDER BY e.created_at DESC
       LIMIT 1`,
      [r.id]
    );

    const esc = escalation.rows[0];

    res.json({
      reference: r.reference,
      status: r.status,
      urgency: dashboardUrgency(r),
      category: dashboardCategory(r),
      incident: r.category_other || r.category || r.report_type,
      reportType: r.report_type,
      description: r.description,
      resident: r.name,
      contact: r.contact,
      location: [r.address, r.barangay].filter(Boolean).join(", "),
      phase: phaseOf(r),
      filedAt: new Date(r.created_at).getTime(),
      dispatch: r.unit ? {
        unit: r.unit,
        unitDetail: r.unit_detail,
        officer: r.officer,
        notes: r.notes,
        status: r.dispatch_status,
        dispatchedAt: new Date(r.dispatched_at).getTime(),
        arrivedAt: r.arrived_at ? new Date(r.arrived_at).getTime() : null,
        responseMinutes: r.response_minutes,
        outcome: r.outcome,
        closedAt: r.closed_at ? new Date(r.closed_at).getTime() : null
      } : null,
      escalation: esc ? {
        action: esc.action,
        officer: esc.officer,
        notes: esc.notes,
        hearingAt: esc.hearing_at ? new Date(esc.hearing_at).getTime() : null,
        at: new Date(esc.created_at).getTime()
      } : null,
      history: history.rows.map(h => ({
        status: h.status,
        notes: h.notes,
        at: new Date(h.created_at).getTime()
      }))
    });

  } catch (e) {
    console.error("Load record error:", e.message);

    res.status(500).json({
      ok: false,
      error: "Could not load the record."
    });
  }
});

// =====================================================
// CLOSE CASE (without resolving it)
// =====================================================

app.post("/api/dispatches/:reference/close", async (req, res) => {
  let client;

  try {
    client = await pool.connect();
    await client.query("BEGIN");

    const found = await client.query(
      `SELECT d.id AS dispatch_id, d.unit, r.id AS report_id,
              to_jsonb(d)->>'assigned_tanod_id' AS assigned_tanod_id
       FROM public.dispatches d
       JOIN public.reports r ON r.id = d.report_id
       WHERE r.reference = $1
         AND d.outcome IS NULL
       FOR UPDATE OF d`,
      [req.params.reference]
    );

    if (found.rows.length === 0) {
      await client.query("ROLLBACK");
      return res.status(404).json({ ok: false, error: "Active dispatch not found." });
    }

    const d = found.rows[0];

    await client.query(
      `UPDATE public.dispatches
       SET outcome = 'Closed', closed_at = now()
       WHERE id = $1`,
      [d.dispatch_id]
    );

    await client.query(
      `UPDATE public.reports SET status = 'Closed' WHERE id = $1`,
      [d.report_id]
    );
    if (d.assigned_tanod_id) {
      await client.query("UPDATE public.tanods SET status = 'Available' WHERE id = $1 AND status = 'On-Patrol'", [d.assigned_tanod_id]);
      await client.query(
        `INSERT INTO public.tanod_log (tanod_id, title, detail, logged_by)
         VALUES ($1, 'Returned to Available', $2, $3)`,
        [d.assigned_tanod_id, `Report ${req.params.reference} closed`, req.user.id]
      );
    }

    await client.query(
      `INSERT INTO public.report_status_history (report_id, status, changed_by, notes)
       VALUES ($1, 'Closed', NULL, $2)`,
      [d.report_id, `Closed without resolution (${d.unit})`]
    );

    await client.query("COMMIT");

    res.json({ ok: true });

  } catch (e) {
    if (client) {
      try { await client.query("ROLLBACK"); } catch (err) { console.error("Rollback error:", err.message); }
    }

    console.error("Close dispatch error:", e.message);
    res.status(500).json({ ok: false, error: "Could not close the case." });

  } finally {
    if (client) client.release();
  }
});

// =====================================================
// ESCALATE A COMPLAINT (Lupon / Peace & Order / Out of Scope)
// =====================================================

const ESCALATION_ACTIONS = [
  "Schedule Lupon Conciliation Hearing",
  "Refer to Barangay Peace & Order Committee",
  "Out-of-Scope / External Agency Advisory"
];

app.post("/api/escalations", async (req, res) => {
  let client;

  try {
    const { report_id, action, hearing_at, notes } = req.body || {};

    if (!report_id || !ESCALATION_ACTIONS.includes(action)) {
      return res.status(400).json({ ok: false, error: "A complaint and an escalation action are required." });
    }

    let hearingAt = null;

    if (hearing_at) {
      const d = new Date(hearing_at);

      if (Number.isNaN(d.getTime())) {
        return res.status(400).json({ ok: false, error: "The hearing schedule is not a valid date." });
      }

      hearingAt = d.toISOString();
    }

    if (action === ESCALATION_ACTIONS[0] && !hearingAt) {
      return res.status(400).json({ ok: false, error: "A hearing schedule is required." });
    }

    const outOfScope = action === ESCALATION_ACTIONS[2];
    const newStatus = outOfScope ? "Out of Scope" : "Escalated";
    const cleanNotes = String(notes || "").trim().slice(0, 2000) || null;

    client = await pool.connect();
    await client.query("BEGIN");

    const found = await client.query(
      `SELECT id, status
       FROM public.reports
       WHERE id = $1 AND deleted_at IS NULL
       FOR UPDATE`,
      [report_id]
    );

    if (found.rows.length === 0) {
      await client.query("ROLLBACK");
      return res.status(404).json({ ok: false, error: "Complaint not found." });
    }

      if (!["Submitted", "Received", "Reviewed"].includes(found.rows[0].status)) {
      await client.query("ROLLBACK");
      return res.status(409).json({
        ok: false,
        error: `Complaint cannot be escalated from status "${found.rows[0].status}".`
      });
    }

    await client.query(
      `INSERT INTO public.report_escalations (report_id, action, hearing_at, notes, escalated_by)
       VALUES ($1, $2, $3, $4, $5)`,
      [report_id, action, hearingAt, cleanNotes, req.user.id]
    );

    await client.query(
      `UPDATE public.reports SET status = $2 WHERE id = $1`,
      [report_id, newStatus]
    );

    await client.query(
      `INSERT INTO public.report_status_history (report_id, status, changed_by, notes)
       VALUES ($1, $2, NULL, $3)`,
      [report_id, newStatus, action + (cleanNotes ? ": " + cleanNotes : "")]
    );

    await client.query("COMMIT");

    res.status(201).json({ ok: true, status: newStatus });

  } catch (e) {
    if (client) {
      try { await client.query("ROLLBACK"); } catch (err) { console.error("Rollback error:", err.message); }
    }

    console.error("Escalation error:", e.message);
    res.status(500).json({ ok: false, error: "Could not save the escalation." });

  } finally {
    if (client) client.release();
  }
});

// =====================================================
// DISPATCHER PROFILE, DUTY STATUS AND SESSION LOG
// =====================================================

// the logged-in dispatcher
app.get("/api/me/photo", async (req, res) => {
  if (!req.user?.staffSession) return res.sendStatus(403);
  try {
    const { rows: [image] } = await pool.query(
      `SELECT p.content_type, p.photo FROM public.dispatcher_profile_photos p
       JOIN public.staff_accounts a ON a.id = p.staff_account_id AND a.role = 'dispatcher'
       JOIN public.dispatchers d ON d.dispatch_id = a.login_id WHERE d.id = $1`, [req.user.id]
    );
    if (!image) return res.sendStatus(404);
    res.set({ "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" }).type(image.content_type).send(image.photo);
  } catch (error) {
    console.error("Dispatcher photo load failed:", error.code);
    res.sendStatus(503);
  }
});

app.get("/api/me", async (req, res) => {
  try {
    const { rows } = await pool.query(
      `SELECT dispatch_id, name, role, shift, contact, on_duty, avatar
       FROM public.dispatchers
       WHERE id = $1`,
      [req.user.id]
    );

    if (rows.length === 0) {
      return res.status(404).json({ ok: false, error: "Dispatcher not found." });
    }

    const d = rows[0];

    res.json({
      dispatchId: d.dispatch_id,
      name: d.name,
      role: d.role,
      shift: d.shift,
      contact: d.contact,
      onDuty: d.on_duty,
      avatar: d.avatar,
      staffProfile: Boolean(req.user.staffSession)
    });

  } catch (e) {
    console.error("Load profile error:", e.message);
    res.status(500).json({ ok: false, error: "Could not load the profile." });
  }
});

// duty switch on the Profile page
app.patch("/api/me/duty", async (req, res) => {
  try {
    const { onDuty } = req.body || {};

    if (typeof onDuty !== "boolean") {
      return res.status(400).json({ ok: false, error: "onDuty must be true or false." });
    }

    await pool.query(
      "UPDATE public.dispatchers SET on_duty = $1 WHERE id = $2",
      [onDuty, req.user.id]
    );

    res.json({ ok: true, onDuty });

  } catch (e) {
    console.error("Duty status error:", e.message);
    res.status(500).json({ ok: false, error: "Could not save the duty status." });
  }
});

// Active Session Log: what this dispatcher did (the last 2 days)
app.get("/api/activity", async (req, res) => {
  try {
    const { rows } = await pool.query(
      `SELECT a.action, a.created_at, d.name
       FROM public.dispatcher_activity a
       JOIN public.dispatchers d ON d.id = a.dispatcher_id
       WHERE a.dispatcher_id = $1
         AND a.created_at >= now() - interval '2 days'
       ORDER BY a.created_at DESC, a.id DESC
       LIMIT 300`,
      [req.user.id]
    );

    res.json(rows.map(r => ({
      ts: new Date(r.created_at).getTime(),
      action: r.action,
      name: r.name
    })));

  } catch (e) {
    console.error("Load activity error:", e.message);
    res.status(500).json({ ok: false, error: "Could not load the session log." });
  }
});

app.post("/api/activity", async (req, res) => {
  try {
    const action = String((req.body || {}).action || "").trim().slice(0, 300);

    if (!action) {
      return res.status(400).json({ ok: false, error: "An action is required." });
    }

    await pool.query(
      "INSERT INTO public.dispatcher_activity (dispatcher_id, action) VALUES ($1, $2)",
      [req.user.id, action]
    );

    res.status(201).json({ ok: true });

  } catch (e) {
    console.error("Save activity error:", e.message);
    res.status(500).json({ ok: false, error: "Could not save the activity." });
  }
});

// =====================================================
// SIGN OUT & HANDOVER
// =====================================================

// the other dispatchers who are on duty (they can take over the desk)
app.get("/api/handover-officers", async (req, res) => {
  try {
    const { rows } = await pool.query(
      `SELECT id, name
       FROM public.dispatchers
       WHERE on_duty = true
         AND id <> $1
       ORDER BY name`,
      [req.user.id]
    );

    res.json(rows.map(r => ({ id: String(r.id), name: r.name })));

  } catch (e) {
    console.error("Load handover officers error:", e.message);
    res.status(500).json({ ok: false, error: "Could not load the officers." });
  }
});

// confirm sign out: save the handover and end the shift
app.post("/api/handover", async (req, res) => {
  let client;
  try {
    const body = req.body || {};
    const count = v => (Number.isInteger(Number(v)) && Number(v) >= 0 ? Number(v) : 0);
    const fromId = String(req.user.id);
    const toId = body.toId == null ? null : String(body.toId);
    if (toId && (!/^[1-9][0-9]{0,17}$/.test(toId) || toId === fromId)) {
      return res.status(400).json({ error: "Choose another dispatcher." });
    }

    client = await pool.connect();
    await client.query("BEGIN");
    let transferred = 0;
    if (toId) {
      const officers = await client.query(
        "SELECT id, on_duty FROM public.dispatchers WHERE id IN ($1, $2) ORDER BY id FOR UPDATE",
        [fromId, toId]
      );
      if (!officers.rows.some(officer => String(officer.id) === toId && officer.on_duty)) {
        await client.query("ROLLBACK");
        return res.status(409).json({ error: "The receiving dispatcher is no longer on duty." });
      }
      const { rows: [schema] } = await client.query(
        `SELECT EXISTS (SELECT 1 FROM information_schema.columns
          WHERE table_schema = 'public' AND table_name = 'dispatches'
            AND column_name = 'assigned_dispatcher_id') AS ready`
      );
      if (!schema.ready) {
        await client.query("ROLLBACK");
        return res.status(503).json({ error: "Dispatch assignment is not enabled on this database." });
      }
      const result = await client.query(
        `UPDATE public.dispatches SET assigned_dispatcher_id = $2
         WHERE assigned_dispatcher_id = $1 AND outcome IS NULL AND closed_at IS NULL`,
        [fromId, toId]
      );
      transferred = result.rowCount;
    }

    await client.query(
      `INSERT INTO public.dispatcher_handovers
         (from_dispatcher, to_dispatcher, resolved, active_handed_over, unassigned)
       VALUES ($1, $2, $3, $4, $5)`,
      [fromId, toId, count(body.resolved), transferred, count(body.unassigned)]
    );
    await client.query("UPDATE public.dispatchers SET on_duty = false WHERE id = $1", [fromId]);
    await client.query(
      "INSERT INTO public.dispatcher_activity (dispatcher_id, action) VALUES ($1, $2)",
      [fromId, toId ? "Handover complete / Signed out" : "Signed out"]
    );
    if (req.user.staffSession) {
      const hash = staffCrypto.createHash("sha256").update(req.user.staffSession).digest("hex");
      await client.query(
        "UPDATE public.staff_sessions SET revoked_at = now() WHERE token_hash = $1 AND revoked_at IS NULL",
        [hash]
      );
    }
    await client.query("COMMIT");
    res.status(201).json({ ok: true, transferred });
  } catch (e) {
    if (client) await client.query("ROLLBACK").catch(() => {});
    console.error("Handover error:", e.message);
    res.status(500).json({ ok: false, error: "Could not save the handover." });
  } finally {
    client?.release();
  }
});

// =====================================================
// RESIDENT MESSAGES (report_messages)
// one conversation per complaint
// dispatcher messages use sender_role 'dispatch' and no sender_id
// =====================================================

// conversations + number of unread resident messages
app.get("/api/threads", async (req, res) => {
  try {
    const { rows } = await pool.query(
      `SELECT r.reference, r.name, r.resident_id, r.category, r.report_type,
              r.category_other, r.created_at,
              m.unread, m.last_at
       FROM public.reports r
       LEFT JOIN LATERAL (
         SELECT COUNT(*) FILTER (WHERE x.sender_role = 'resident' AND dr.message_id IS NULL) AS unread,
                MAX(x.created_at) AS last_at
         FROM public.report_messages x
         LEFT JOIN public.dispatcher_message_reads dr ON dr.message_id = x.id
         WHERE x.report_id = r.id
       ) m ON true
       WHERE r.deleted_at IS NULL
         AND (r.status NOT IN ('Resolved', 'Closed', 'Out of Scope') OR m.last_at IS NOT NULL)
       ORDER BY COALESCE(m.last_at, r.created_at) DESC
       LIMIT 100`
    );

    res.json(rows.map(r => ({
      id: r.reference,
      resident: r.name,
      residentId: r.resident_id == null ? "" : String(r.resident_id),
      ticket: r.reference,
      subject: r.category_other || r.category || r.report_type,
      unread: Number(r.unread) || 0,
      lastAt: new Date(r.last_at || r.created_at).getTime()
    })));

  } catch (e) {
    console.error("Load threads error:", e.message);
    res.status(500).json({ ok: false, error: "Could not load the conversations." });
  }
});

// the messages of one conversation
app.get("/api/threads/:reference/messages", async (req, res) => {
  try {
    const found = await pool.query(
      `SELECT id, name, description, created_at
       FROM public.reports
       WHERE reference = $1 AND deleted_at IS NULL`,
      [req.params.reference]
    );

    if (found.rows.length === 0) {
      return res.status(404).json({ ok: false, error: "Conversation not found." });
    }

    const report = found.rows[0];

    const { rows } = await pool.query(
      `SELECT m.id, m.sender_role, m.sender_name, m.message, m.attachment_id, m.created_at,
              a.original_name AS attachment_name, a.mime_type AS attachment_type,
              m.sender_role = 'dispatch' AND EXISTS (
                SELECT 1
                FROM public.report_message_reads rd
                JOIN public.reports r ON r.id = m.report_id AND r.resident_id = rd.user_id
                WHERE rd.message_id = m.id
              ) AS read_by_resident
       FROM public.report_messages m
       LEFT JOIN public.report_attachments a ON a.id = m.attachment_id AND a.report_id = m.report_id
       WHERE m.report_id = $1
       ORDER BY m.created_at DESC, m.id DESC
       LIMIT 500`,
      [report.id]
    );

    const list = rows.reverse().map(m => ({
      id: m.id,
      from: m.sender_role === "resident" ? "resident" : "officer",
      // the resident's name, or the name of the dispatcher who wrote it
      sender: m.sender_role === "resident" ? report.name : (m.sender_name || "Dispatcher"),
      text: m.message,
      attachment: m.attachment_id != null,
      attachmentId: m.attachment_id,
      attachmentName: m.attachment_name,
      attachmentType: m.attachment_type,
      readByResident: m.read_by_resident,
      at: new Date(m.created_at).getTime()
    }));

    // the complaint itself is the first message of the conversation
    // (unless the resident app already saved it as a message)
    if (report.description && !(rows[0] && rows[0].message === report.description)) {
      list.unshift({
        id: "complaint-" + report.id,
        from: "resident",
        sender: report.name,
        text: report.description,
        attachment: false,
        at: new Date(report.created_at).getTime()
      });
    }

    res.json(list);

  } catch (e) {
    console.error("Load messages error:", e.message);
    res.status(500).json({ ok: false, error: "Could not load the messages." });
  }
});

// send a message to the resident
app.post("/api/threads/:reference/messages", async (req, res) => {
  try {
    const text = String((req.body || {}).text || "").trim();

    if (text.length < 1 || text.length > 2000) {
      return res.status(400).json({
        ok: false,
        error: "A message must be 1 to 2000 characters."
      });
    }

    const found = await pool.query(
      `SELECT id FROM public.reports
       WHERE reference = $1 AND deleted_at IS NULL`,
      [req.params.reference]
    );

    if (found.rows.length === 0) {
      return res.status(404).json({ ok: false, error: "Conversation not found." });
    }

    // the name of the dispatcher who is writing (shown to the resident)
    const who = await pool.query(
      "SELECT name FROM public.dispatchers WHERE id = $1",
      [req.user.id]
    );

    const senderName = who.rows[0]?.name || "Dispatcher";

    const saved = await pool.query(
      `INSERT INTO public.report_messages (report_id, sender_id, sender_role, sender_name, message)
       VALUES ($1, NULL, 'dispatch', $2, $3)
       RETURNING id, message, created_at`,
      [found.rows[0].id, senderName, text]
    );

    res.status(201).json({
      id: saved.rows[0].id,
      sender: senderName,
      text: saved.rows[0].message,
      at: new Date(saved.rows[0].created_at).getTime()
    });

  } catch (e) {
    console.error("Send message error:", e.message);
    res.status(500).json({ ok: false, error: "Could not send the message." });
  }
});

// mark the resident's messages of a conversation as read (by the dispatcher desk)
app.post("/api/threads/:reference/read", async (req, res) => {
  try {
    const found = await pool.query(
      `SELECT id FROM public.reports
       WHERE reference = $1 AND deleted_at IS NULL`,
      [req.params.reference]
    );

    if (found.rows.length === 0) {
      return res.status(404).json({ ok: false, error: "Conversation not found." });
    }

    await pool.query(
      `INSERT INTO public.dispatcher_message_reads (message_id, dispatcher_id)
       SELECT m.id, $2
       FROM public.report_messages m
       WHERE m.report_id = $1
         AND m.sender_role = 'resident'
       ON CONFLICT (message_id) DO NOTHING`,
      [found.rows[0].id, req.user.id]
    );

    res.json({ ok: true });

  } catch (e) {
    console.error("Mark read error:", e.message);
    res.status(500).json({ ok: false, error: "Could not mark the messages as read." });
  }
});

// =====================================================
// CONSOLE SETTINGS (saved per dispatcher)
// =====================================================

const SLA_CHOICES = [5, 10, 15, 30, 45, 60];

app.get("/api/me/settings", async (req, res) => {
  try {
    const { rows } = await pool.query(
      "SELECT settings FROM public.dispatchers WHERE id = $1",
      [req.user.id]
    );

    res.json((rows[0] && rows[0].settings) || {});

  } catch (e) {
    console.error("Load settings error:", e.message);
    res.status(500).json({ ok: false, error: "Could not load the settings." });
  }
});

app.put("/api/me/settings", async (req, res) => {
  try {
    const body = req.body || {};
    const clean = {};

    ["soundNew", "soundChat", "slaOn", "autoStamp", "autoArchive"].forEach(key => {
      if (typeof body[key] === "boolean") clean[key] = body[key];
    });

    if (SLA_CHOICES.includes(Number(body.slaMinutes))) {
      clean.slaMinutes = Number(body.slaMinutes);
    }

    await pool.query(
      "UPDATE public.dispatchers SET settings = $1::jsonb WHERE id = $2",
      [JSON.stringify(clean), req.user.id]
    );

    res.json({ ok: true });

  } catch (e) {
    console.error("Save settings error:", e.message);
    res.status(500).json({ ok: false, error: "Could not save the settings." });
  }
});

// =====================================================
// CHAT ATTACHMENTS (report_attachments)
// =====================================================

const CHAT_ATTACHMENT_TYPES = [
  "image/jpeg", "image/png", "image/gif", "image/webp",
  "video/mp4", "video/webm", "video/quicktime",
  "application/pdf", "application/msword",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/vnd.ms-excel",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  "application/vnd.ms-powerpoint",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  "text/plain", "text/csv", "application/zip", "application/x-zip-compressed"
];

// check the first bytes, so only real images are stored
function looksLikeImage(buf, mime) {
  if (mime === "image/jpeg") return buf[0] === 0xFF && buf[1] === 0xD8 && buf[2] === 0xFF;
  if (mime === "image/png") return buf.slice(0, 4).equals(Buffer.from([0x89, 0x50, 0x4E, 0x47]));
  if (mime === "image/gif") return buf.slice(0, 4).toString("ascii") === "GIF8";
  if (mime === "image/webp") {
    return buf.slice(0, 4).toString("ascii") === "RIFF" &&
           buf.slice(8, 12).toString("ascii") === "WEBP";
  }
  return false;
}

// The authentication middleware above protects all attachment requests.
app.get("/api/attachments/:id", async (req, res) => {
  try {
    const id = Number(req.params.id);

    if (!Number.isSafeInteger(id) || id < 1) {
      return res.status(400).json({ ok: false, error: "Invalid attachment." });
    }

    const { rows } = await pool.query(
      `SELECT a.original_name, a.mime_type, a.file_data
       FROM public.report_attachments a
       JOIN public.reports r ON r.id = a.report_id
       WHERE a.id = $1 AND r.deleted_at IS NULL`,
      [id]
    );

    const file = rows[0];
    if (!file) {
      return res.status(404).json({ ok: false, error: "Attachment not found." });
    }

    if (!CHAT_ATTACHMENT_TYPES.includes(file.mime_type)) {
      return res.status(415).json({ ok: false, error: "Unsupported attachment type." });
    }

    if (!/^(image|video)\//.test(file.mime_type)) {
      res.attachment(file.original_name);
    }
    res.set({
      "Content-Type": file.mime_type,
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff"
    });

    res.send(file.file_data);

  } catch (e) {
    console.error("Load photo error:", e.message);
    res.status(500).json({ ok: false, error: "Could not load the photo." });
  }
});

// send a photo to the resident (the photo is the request body)
app.post(
  ["/api/threads/:reference/photo", "/api/threads/:reference/attachment"],
  express.raw({ type: CHAT_ATTACHMENT_TYPES, limit: "10mb" }),
  async (req, res) => {
    let client;

    try {
      const file = req.body;
      const mime = String(req.headers["content-type"] || "").split(";")[0].trim();

      const photoOnly = req.path.endsWith("/photo");
      const isImage = mime.startsWith("image/");
      if (!Buffer.isBuffer(file) || file.length === 0 ||
          !CHAT_ATTACHMENT_TYPES.includes(mime) ||
          (isImage && !looksLikeImage(file, mime)) ||
          (photoOnly && (!isImage || file.length > 5 * 1024 * 1024))) {
        return res.status(400).json({
          ok: false,
          error: "Choose a supported attachment within the upload limit."
        });
      }

      const name = path.basename(String(req.query.name || "attachment")).slice(0, 120);
      const caption = String(req.query.caption || "").trim().slice(0, 2000) || "Attachment: " + name;

      client = await pool.connect();
      await client.query("BEGIN");

      const found = await client.query(
        `SELECT id FROM public.reports
         WHERE reference = $1 AND deleted_at IS NULL`,
        [req.params.reference]
      );

      if (found.rows.length === 0) {
        await client.query("ROLLBACK");
        return res.status(404).json({ ok: false, error: "Conversation not found." });
      }

      const reportId = found.rows[0].id;

      const who = await client.query(
        "SELECT name FROM public.dispatchers WHERE id = $1",
        [req.user.id]
      );

      const senderName = who.rows[0]?.name || "Dispatcher";

      const attachment = await client.query(
        `INSERT INTO public.report_attachments
           (report_id, original_name, mime_type, file_size, file_data)
         VALUES ($1, $2, $3, $4, $5)
         RETURNING id`,
        [reportId, name, mime, file.length, file]
      );

      const message = await client.query(
        `INSERT INTO public.report_messages
           (report_id, sender_id, sender_role, sender_name, message, attachment_id)
         VALUES ($1, NULL, 'dispatch', $2, $3, $4)
         RETURNING id, message, created_at`,
        [reportId, senderName, caption, attachment.rows[0].id]
      );

      await client.query("COMMIT");

      res.status(201).json({
        id: message.rows[0].id,
        sender: senderName,
        text: message.rows[0].message,
        attachmentId: attachment.rows[0].id,
        at: new Date(message.rows[0].created_at).getTime()
      });

    } catch (e) {
      if (client) {
        try { await client.query("ROLLBACK"); } catch (err) { console.error("Rollback error:", err.message); }
      }

      console.error("Send photo error:", e.message);
      res.status(500).json({ ok: false, error: "Could not send the photo." });

    } finally {
      if (client) client.release();
    }
  }
);
// =====================================================
// TANOD & RESPONDER DIRECTORY
// =====================================================

const TANOD_STATUSES = ["Available", "On-Patrol", "Off-Duty"];
const TANOD_LABELS = {
  "Available": "Available",
  "On-Patrol": "On-Patrol / Break",
  "Off-Duty": "Off-Duty"
};

app.get("/api/tanods", async (req, res) => {
  try {
    const { rows } = await pool.query(
      `SELECT id, name, role, phase, shift, status, avatar, profile_photo IS NOT NULL AS has_photo
       FROM public.tanods
       ORDER BY name`
    );

    res.json(rows.map(t => ({
      id: String(t.id),
      name: t.name,
      role: t.role,
      phase: t.phase,
      shift: t.shift,
      status: t.status,
      avatar: t.avatar,
      hasPhoto: Boolean(req.user.staffSession && t.has_photo)
    })));

  } catch (e) {
    console.error("Load tanods error:", e.message);
    res.status(500).json({ ok: false, error: "Could not load the responders." });
  }
});

app.get("/api/tanods/:id/photo", async (req, res) => {
  if (!req.user?.staffSession) return res.sendStatus(403);
  if (!/^[1-9][0-9]{0,18}$/.test(req.params.id)) return res.sendStatus(404);
  try {
    const { rows: [image] } = await pool.query(
      "SELECT profile_photo, profile_photo_type FROM public.tanods WHERE id::text = $1 AND profile_photo IS NOT NULL",
      [req.params.id]
    );
    if (!image) return res.sendStatus(404);
    res.set({ "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" }).type(image.profile_photo_type).send(image.profile_photo);
  } catch (error) {
    console.error("Tanod photo load failed:", error.code);
    res.sendStatus(503);
  }
});

app.patch("/api/tanods/:id/status", async (req, res) => {
  let client;

  try {
    const id = Number(req.params.id);
    const { status, sector, note } = req.body || {};

    if (!Number.isInteger(id) || id < 1) {
      return res.status(400).json({ ok: false, error: "Invalid responder." });
    }

    if (!TANOD_STATUSES.includes(status)) {
      return res.status(400).json({ ok: false, error: "Invalid duty status." });
    }

    const cleanSector = String(sector || "").trim().slice(0, 60) || null;
    const cleanNote = String(note || "").trim().slice(0, 300) || null;

    client = await pool.connect();
    await client.query("BEGIN");

    const found = await client.query(
      "SELECT id FROM public.tanods WHERE id = $1 FOR UPDATE",
      [id]
    );

    if (found.rows.length === 0) {
      await client.query("ROLLBACK");
      return res.status(404).json({ ok: false, error: "Responder not found." });
    }
    if (status !== "On-Patrol") {
      const activeAssignment = await client.query(
        `SELECT 1 FROM public.dispatches d
         WHERE to_jsonb(d)->>'assigned_tanod_id' = $1::text AND d.outcome IS NULL LIMIT 1`,
        [id]
      );
      if (activeAssignment.rows.length) {
        await client.query("ROLLBACK");
        return res.status(409).json({ ok: false, error: "This Tanod is assigned to an active case and cannot be marked available or off-duty yet." });
      }
    }

    const who = await client.query(
      "SELECT name FROM public.dispatchers WHERE id = $1",
      [req.user.id]
    );

    const officer = who.rows[0]?.name || "Dispatcher";

    await client.query(
      "UPDATE public.tanods SET status = $2, phase = COALESCE($3, phase) WHERE id = $1",
      [id, status, cleanSector]
    );

    const title = "Status set to " + TANOD_LABELS[status] +
      (cleanSector ? " (" + cleanSector + ")" : "");

    const detail = (cleanNote ? "Note: " + cleanNote + " • " : "") +
      "Logged By: " + officer;

    await client.query(
      `INSERT INTO public.tanod_log (tanod_id, title, detail, logged_by)
       VALUES ($1, $2, $3, $4)`,
      [id, title, detail, req.user.id]
    );

    await client.query("COMMIT");

    res.json({ ok: true });

  } catch (e) {
    if (client) {
      try { await client.query("ROLLBACK"); } catch (err) { console.error("Rollback error:", err.message); }
    }

    console.error("Update tanod status error:", e.message);
    res.status(500).json({ ok: false, error: "Could not save the duty status." });

  } finally {
    if (client) client.release();
  }
});

app.get("/api/tanods/:id/log", async (req, res) => {
  try {
    const id = Number(req.params.id);

    if (!Number.isInteger(id) || id < 1) {
      return res.status(400).json({ ok: false, error: "Invalid responder." });
    }

    const { rows } = await pool.query(
      `SELECT title, detail, created_at
       FROM public.tanod_log
       WHERE tanod_id = $1
       ORDER BY created_at DESC, id DESC
       LIMIT 100`,
      [id]
    );

    res.json({
      // dispatches only store the team name, not which tanod went,
      // so per-responder numbers cannot be calculated yet
      stats: { dispatchesToday: 0, avgArrival: "—", monthly: 0 },
      entries: rows.map(r => ({
        ts: new Date(r.created_at).getTime(),
        title: r.title,
        detail: r.detail
      }))
    });

  } catch (e) {
    console.error("Load tanod log error:", e.message);
    res.status(500).json({ ok: false, error: "Could not load the responder log." });
  }
});
// =====================================================
// GET ANALYTICS DATA (every report of the last 9 days)
// the dashboard builds the chart + category numbers from this
// =====================================================

app.get("/api/analytics", async (req, res) => {
  try {
    const { rows } = await pool.query(
      `SELECT category, report_type, created_at
       FROM public.reports
       WHERE deleted_at IS NULL
         AND created_at >= now() - interval '9 days'
       ORDER BY created_at`
    );

    res.json(rows.map(r => ({
      receivedAt: new Date(r.created_at).getTime(),
      category: dashboardCategory(r)
    })));

  } catch (e) {
    console.error("Load analytics error:", e.message);

    res.status(500).json({
      ok: false,
      error: "Could not load analytics."
    });
  }
});

// =====================================================
// START SERVER
// =====================================================

const PORT = process.env.PORT || 3000;

app.listen(PORT, () => {
  console.log(
    `SAGIP LOKAL API running on port ${PORT}`
  );
});