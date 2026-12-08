// ==================================================
// SAGIP LOKAL DISPATCHER SCRIPT
// ==================================================
// TABLE OF CONTENTS (in the order the system is used)
//  1. API connection (the server)
//  2. Application state, DOM references & shared helpers
//  3. Database layer (SagipDB)  <-- CO-MEMBER: REPLACE THE BODIES HERE
//  4. Login page
//  5. Dashboard display, date and time, page navigation
//  6. General message pop-up
//  7. Dashboard statistics
//  8. Incoming complaints queue (receive, search, filters, SLA)
//  9. Dispatch control panel and dispatch confirmation
// 10. Barangay escalation / mediation
// 11. Active dispatches page
// 12. Archive page
// 13. Analytics chart
// 14. Export complaint summary report
// 15. Tanod & responder directory
// 16. Side panels + resident messages (inbox / chat)
// 17. Profile page
// 18. Dispatch console settings
// 19. Confirm sign out & end shift
// 20. Start-up and timers
// ==================================================


// ==================================================
// 1. API CONNECTION (the server)
// ==================================================
// The browser never talks to the database directly. Every request goes to the
// SAGIP LOKAL API (server/server.js), which holds the database connection.
// When the server is hosted online, change this address.

const API = (location.protocol === "file:" || location.port === "5500")
    ? "http://localhost:3000/api"   // testing with Live Server
    : "/api";                       // the server also serves this website

async function api(path, options = {}) {

    const res = await fetch(API + path, {
        ...options,
        headers: {
            "Content-Type": "application/json",
            Authorization: "Bearer " + (sessionStorage.getItem("sagip_token") || ""),
            ...(options.headers || {})
        }
    });

    // the login expired (or the token is wrong): go back to the login page
    if (res.status === 401) throw sessionExpired();

    const data = await res.json().catch(() => ({}));

    if (res.status === 413) throw new Error("The attachment is too large. The limit is 10 MB.");

    if (!res.ok) throw new Error(data.error || "API error " + res.status);

    return data;

}

// signs the dispatcher out and returns the error to throw
function sessionExpired() {

    performSignOut();

    messageBox.textContent = "Your session expired. Please log in again.";
    messageBox.className = "message error";

    const expired = new Error("Session expired");
    expired.expired = true;

    return expired;

}

// download a file (a chat photo) with the login header
async function apiBlob(path) {

    const res = await fetch(API + path, {
        headers: { Authorization: "Bearer " + (sessionStorage.getItem("sagip_token") || "") }
    });

    if (res.status === 401) throw sessionExpired();

    if (!res.ok) throw new Error("API error " + res.status);

    return res.blob();

}


// ==================================================
// 2. APPLICATION STATE, DOM REFERENCES & SHARED HELPERS
// ==================================================

// ---------- dashboard counters ----------

let unassignedCount = 0;
let activeCount = 0;
let availableCount = 0;
let resolvedCount = 0;

// ---------- complaint data (starts empty, filled by the database) ----------

const complaintData = {};

// Starts empty. Dispatches are added when a dispatch is confirmed.
let activeDispatchRecords = [];

// Everything the dashboard shows is stored here (empty until the DB fills it)
const SagipStore = {
    log: [],
    archive: [],
    resolvedToday: [],
    onDuty: 0,
    sessionLog: [],
    tanodLog: {},
    held: []
};

// ---------- selection state ----------

let selectedComplaintID = null;

// ---------- console settings ----------

const SETTINGS_DEFAULTS = {
    soundNew: true,
    soundChat: true,
    slaOn: true,
    slaMinutes: 15,
    autoStamp: true,
    autoArchive: true
};

let consoleSettings = { ...SETTINGS_DEFAULTS };

// ---------- login page elements ----------

const loginForm = document.getElementById("loginForm");
const dispatchInput = document.getElementById("dispatchId");
const passwordInput = document.getElementById("password");
const rememberCheckbox = document.getElementById("rememberMe");
const messageBox = document.getElementById("loginMessage");
const loginButton = document.getElementById("loginButton");
const togglePasswordButton = document.getElementById("togglePassword");

const loginPage = document.getElementById("loginPage");
const dashboardPage = document.getElementById("dashboardPage");

// ---------- dashboard pages (only one is visible at a time) ----------

const dashboardContainer = document.querySelector(".dashboard-container");
const archivePage = document.getElementById("archivePage");
const dispatchesPage = document.getElementById("dispatchesPage");
const profilePage = document.getElementById("profilePage");
const settingsPage = document.getElementById("settingsPage");
const tnPage = document.getElementById("tanodPage");

const PAGES = {
    dashboard: dashboardContainer,
    archive: archivePage,
    dispatches: dispatchesPage,
    profile: profilePage,
    settings: settingsPage,
    tanods: tnPage
};

// ---------- shared helpers ----------

function escapeHtml(value) {
    return String(value ?? "").replace(/[&<>"']/g, c => ({
        "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
    }[c]));
}

function csvEscape(value) {
    return '"' + String(value ?? "").replaceAll('"', '""') + '"';
}

function downloadTextFile(content, filename, mime) {

    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");

    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);

}

function emptyState(text) {
    return `<p class="side-empty">${escapeHtml(text)}</p>`;
}

function timeAgo(ms) {
    const m = Math.floor((Date.now() - ms) / 60000);
    return m < 1 ? "Just now" : m + (m === 1 ? " min ago" : " mins ago");
}

function getCurrentDispatcherId() {
    return sessionStorage.getItem("sagip_dispatch_user") || "";
}

// name shown in logs / audit stamps (the profile name when it is loaded)
function currentOfficerName() {
    return SagipDB._profile?.name || document.getElementById("pfName")?.dataset.name || getCurrentDispatcherId();
}

// hide the directory whenever another page opens (only one page is shown at a time)
function showPage(name) {

    Object.entries(PAGES).forEach(([key, el]) => {
        el?.classList.toggle("hidden", key !== name);
    });

    window.scrollTo({ top: 0, behavior: "smooth" });

}

// return to dashboard
function returnToDashboard() {
    showPage("dashboard");
}

// session log (records what the dispatcher does today)
// shown at once, and saved in the database (dispatcher_activity)
async function logSession(action) {

    const now = new Date();

    SagipStore.sessionLog.unshift({
        ts: now.getTime(),
        time: now.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" }),
        action: action,
        name: currentOfficerName()
    });

    if (!sessionStorage.getItem("sagip_token")) return;

    try {
        await api("/activity", { method: "POST", body: JSON.stringify({ action }) });
    } catch (error) {
        if (!error.expired) console.error("Could not save the activity:", error);
    }

}


// ==================================================
// 3. DATABASE LAYER  (CO-MEMBER: REPLACE THE BODIES)
// ==================================================
// Every read/write the dashboard needs goes through SagipDB.
// The placeholders below keep data in memory so the demo works without a server.
// Replace each method body with the real database call and keep the return shapes.
//
// Thread  : { id, resident, avatar, ticket, subject, unread }
// Message : { id, from: "officer" | "resident", text, imageUrl, time }
// Tanod   : { id, name, role, phase, shift, status, avatar }
//           status is "Available" | "On-Patrol" | "Off-Duty"
// --------------------------------------------------

const SagipDB = {

    // ---------- placeholders (start empty, delete when DB is connected) ----------
    _threads: [],
    _profile: null,
    _profilePhotoUrl: null,
    _tanodList: [],
    // -----------------------------------------------------------------------------


    // ---------- LOGIN ----------
    // returns true when the Dispatch ID and password are valid
    // (the server checks them against the dispatchers table)
    async login(dispatchId, password) {

        const res = await fetch(API + "/login", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ dispatchId, password })
        });

        const data = await res.json().catch(() => ({}));

        if (res.status === 429) {
            const limited = new Error(data.error || "Too many attempts. Please try again later.");
            limited.rateLimited = true;
            throw limited;
        }
        if (!res.ok && res.status !== 401) {
            const failure = new Error(data.error || "The server could not complete sign-in.");
            failure.serverRejected = true;
            throw failure;
        }

        if (data.ok) sessionStorage.setItem("sagip_token", data.token);

        return data.ok === true;

    },


    // ---------- RESIDENT MESSAGES ----------
    // One conversation per complaint (thread id = the complaint reference).
    // The messages are saved in the report_messages table.

    // reload the list of conversations (with the unread numbers) from the server
    async syncThreads() {

        if (!sessionStorage.getItem("sagip_token")) return;

        try {
            this._threads = await api("/threads");
        } catch (error) {
            if (!error.expired) console.error("Could not load the conversations:", error);
        }

    },

    async getThreads() {
        return this._threads.map(t => ({ ...t }));
    },

    async getMessages(threadId) {

        const list = await api("/threads/" + encodeURIComponent(threadId) + "/messages");

        return list.map(m => ({
            id: m.id,
            from: m.from,
            sender: m.sender,
            text: m.text,
            attachmentId: m.attachmentId,
            attachmentName: m.attachmentName,
            attachmentType: m.attachmentType,
            readByResident: m.readByResident,
            time: chatTime(m.at)
        }));

    },

    async sendMessage(threadId, { text = "" } = {}) {

        const saved = await api("/threads/" + encodeURIComponent(threadId) + "/messages", {
            method: "POST",
            body: JSON.stringify({ text })
        });

        return { id: saved.id, from: "officer", sender: saved.sender, text: saved.text, time: chatTime(saved.at) };

    },

    async sendAttachment(threadId, file, caption = "") {

        const saved = await api(
            "/threads/" + encodeURIComponent(threadId) + "/attachment" +
            "?name=" + encodeURIComponent(file.name || "photo") +
            "&caption=" + encodeURIComponent(caption),
            { method: "POST", headers: { "Content-Type": file.type }, body: file }
        );

        return { id: saved.id };

    },

    async markThreadRead(threadId) {

        await api("/threads/" + encodeURIComponent(threadId) + "/read", { method: "POST" });

        const thread = this._threads.find(t => t.id === threadId);
        if (thread) thread.unread = 0;

    },


    // ---------- DASHBOARD LISTS ----------

    async getUnassignedComplaints() {
        return Object.entries(complaintData)
            .filter(([ref]) => {
                const card = document
                    .querySelector(`.dispatch-select-btn[data-id="${ref}"]`)
                    ?.closest(".complaint-card");
                return card && !card.classList.contains("processed");
            })
            .map(([reference, c]) => ({ reference, ...c }));
    },

    async getActiveDispatches() {
        return activeDispatchRecords.filter(r => !r.closed && !r.resolved);
    },

    async getResolvedToday() {
        return SagipStore.resolvedToday.filter(
            e => new Date(e.resolvedAt).toDateString() === new Date().toDateString()
        );
    },


    // ---------- COMPLAINT RECEIVED ----------
    // The resident conversations now come from the database (report_messages),
    // so no thread has to be created here. This hook stays for anything extra
    // that should happen when a complaint arrives.

    async onComplaintReceived(c) {
    },


    // ---------- ANALYTICS ----------
    // period is "Today", "Yesterday" or "Week". It must return:
    // {
    //   total: 38,                           // optional; defaults to the sum of points
    //   compareText: "↗ +14% vs yesterday",  // optional text under the total
    //   points: [ { label: "12 AM", value: 2 }, ... ],
    //        Today / Yesterday -> 24 points, one per hour
    //        Week              -> 7 points, one per day (oldest first)
    //        Use value: null for hours that have not happened yet.
    //   categories: [ { name: "Noise & Disturbance", count: 16 }, ... ]
    // }

    async getAnalytics(period) {

        const CATEGORIES = [
            "Noise & Disturbance", "Hazard & Infrastructure", "Medical & Emergency",
            "Sanitation & Waste", "Lupon / Dispute"
        ];

        const DAY = 86400000;
        const now = new Date();

        // every report of the last days, from the database
        // (nothing is loaded while the dispatcher is not logged in)
        let log = [];

        if (sessionStorage.getItem("sagip_token")) {
            try {
                log = await api("/analytics");
            } catch (error) {
                if (!error.expired) console.error("Could not load analytics data:", error);
            }
        }

        const startOfDay = d => { const x = new Date(d); x.setHours(0, 0, 0, 0); return x.getTime(); };
        const hourLabel = h => (h % 12 === 0 ? 12 : h % 12) + (h < 12 ? " AM" : " PM");
        const categoriesFor = list => CATEGORIES.map(name => ({ name, count: list.filter(c => c.category === name).length }));

        if (period === "Week") {

            const points = [];

            for (let i = 6; i >= 0; i--) {
                const d = new Date();
                d.setDate(d.getDate() - i);
                const s = startOfDay(d);
                points.push({
                    label: d.toLocaleDateString("en-US", { weekday: "short" }),
                    value: log.filter(c => c.receivedAt >= s && c.receivedAt < s + DAY).length
                });
            }

            return {
                points,
                categories: categoriesFor(log.filter(c => c.receivedAt >= startOfDay(now) - 6 * DAY)),
                compareText: ""
            };

        }

        const base = startOfDay(now) - (period === "Yesterday" ? DAY : 0);
        const list = log.filter(c => c.receivedAt >= base && c.receivedAt < base + DAY);

        // "+14% vs yesterday" under the total (Today only)
        let compareText = "";

        if (period === "Today") {
            const yesterday = log.filter(c => c.receivedAt >= base - DAY && c.receivedAt < base).length;

            if (yesterday) {
                const change = Math.round((list.length - yesterday) / yesterday * 100);
                compareText = (change >= 0 ? "↗ +" : "↘ ") + change + "% vs yesterday";
            }
        }

        const points = Array.from({ length: 24 }, (_, h) => ({
            label: hourLabel(h),
            value: (period === "Today" && h > now.getHours())
                ? null
                : list.filter(c => new Date(c.receivedAt).getHours() === h).length
        }));

        return { points, categories: categoriesFor(list), total: list.length, compareText };

    },


    // ---------- DISPATCHER PROFILE ----------
    // getDispatcherProfile must return:
    // { name: "Martin Edwards", role: "Lead Desk Officer / Dispatcher",
    //   shift: "Day Shift (6:00 - 18:00)", contact: "+63 914 555 0192",
    //   onDuty: true, avatar: "materials/dispatch avatar.png" }

    async getDispatcherProfile() {

        const empty = { name: "", role: "", shift: "", contact: "", onDuty: false, avatar: "" };

        if (!sessionStorage.getItem("sagip_token")) return empty;

        if (!this._profile) {
            try {
                this._profile = await api("/me");
            } catch (error) {
                if (!error.expired) console.error("Could not load the profile:", error);
                return empty;
            }
        }

        if (this._profile.staffProfile && !this._profilePhotoUrl) {
            try {
                this._profilePhotoUrl = URL.createObjectURL(await apiBlob("/me/photo"));
            } catch (error) {
                if (!error.expired && !String(error.message).includes("404")) console.warn("Dispatcher photo unavailable:", error.message);
            }
        }

        return { ...this._profile, avatar: this._profilePhotoUrl || this._profile.avatar || "materials/dispatch avatar.png" };

    },

    async setDutyStatus(onDuty) {

        const saved = await api("/me/duty", { method: "PATCH", body: JSON.stringify({ onDuty }) });

        if (this._profile) this._profile.onDuty = saved.onDuty;

    },

    async getSessionLog() {

        if (sessionStorage.getItem("sagip_token")) {
            try {

                const list = await api("/activity");

                return list.map(e => ({
                    ts: e.ts,
                    time: new Date(e.ts).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" }),
                    action: e.action,
                    name: e.name
                }));

            } catch (error) {
                if (!error.expired) console.error("Could not load the session log:", error);
            }
        }

        return SagipStore.sessionLog || [];

    },


    // ---------- DISPATCH CONSOLE SETTINGS ----------
    // Settings object:
    // { soundNew, soundChat, slaOn, slaMinutes, autoStamp, autoArchive }

    async getSettings() {

        // this browser's copy (used when the server cannot be reached)
        let saved = {};

        try {
            saved = JSON.parse(localStorage.getItem("sagip_console_settings") || "{}");
        } catch (error) { /* ignore */ }

        // the dispatcher's own settings from the database
        if (sessionStorage.getItem("sagip_token")) {
            try {
                saved = await api("/me/settings");
            } catch (error) {
                if (!error.expired) console.error("Could not load the settings:", error);
            }
        }

        return { ...SETTINGS_DEFAULTS, ...saved };

    },

    async saveSettings(settings) {

        // saved in the database for this dispatcher (and kept in this browser as a backup)
        try {
            localStorage.setItem("sagip_console_settings", JSON.stringify(settings));
        } catch (error) { /* ignore */ }

        if (sessionStorage.getItem("sagip_token")) {
            try {
                await api("/me/settings", { method: "PUT", body: JSON.stringify(settings) });
            } catch (error) {
                if (!error.expired) console.error("Could not save the settings:", error);
            }
        }

    },


    // ---------- SIGN OUT & HANDOVER ----------
    // getHandoverOfficers returns the officers who can take over the desk:
    //   [ { name: "Asia Reyes" }, ... ]
    // recordHandover is called when the dispatcher confirms the sign out:
    //   { from, to, resolved, activeHandedOver, unassigned, at }

    async getHandoverOfficers() {

        if (!sessionStorage.getItem("sagip_token")) return [];

        try {
            return await api("/handover-officers");
        } catch (error) {
            if (!error.expired) console.error("Could not load the officers:", error);
            return [];
        }

    },

    async recordHandover(handover) {

        await api("/handover", {
            method: "POST",
            body: JSON.stringify({
                toId: handover.toId,
                resolved: handover.resolved,
                activeHandedOver: handover.activeHandedOver,
                unassigned: handover.unassigned
            })
        });

    },


    // ---------- TANOD & RESPONDER DIRECTORY ----------
    // updateTanodStatus(id, { status, sector, note, by }) saves a change
    // getTanodLog(id) returns
    //   { stats: { dispatchesToday, avgArrival, monthly },
    //     entries: [ { ts, time, title, detail } ] }  (newest first)

    async getTanods() {

        if (!sessionStorage.getItem("sagip_token")) return [];

        try {
            this._tanodList = await api("/tanods");
        } catch (error) {
            if (!error.expired) console.error("Could not load the responders:", error);
        }

        return this._tanodList.map(t => ({ ...t }));

    },

    async updateTanodStatus(id, change) {

        await api("/tanods/" + encodeURIComponent(id) + "/status", {
            method: "PATCH",
            body: JSON.stringify({
                status: change.status,
                sector: change.sector,
                note: change.note
            })
        });

    },

    async getTanodLog(id) {

        const empty = { stats: { dispatchesToday: 0, avgArrival: "—", monthly: 0 }, entries: [] };

        if (!sessionStorage.getItem("sagip_token")) return empty;

        try {

            const log = await api("/tanods/" + encodeURIComponent(id) + "/log");

            return {
                stats: log.stats,
                entries: log.entries.map(e => ({
                    ts: e.ts,
                    time: chatTime(e.ts),
                    title: e.title,
                    detail: e.detail
                }))
            };

        } catch (error) {
            if (!error.expired) console.error("Could not load the responder log:", error);
            return empty;
        }

    }
};

// ==================================================
// 4. LOGIN PAGE
// ==================================================

// ---------- restore remembered dispatch id ----------

const savedDispatchId = localStorage.getItem("sagip_dispatch_id");

if (savedDispatchId && dispatchInput && rememberCheckbox) {
    dispatchInput.value = savedDispatchId;
    rememberCheckbox.checked = true;
}


// ---------- show / hide password ----------

if (togglePasswordButton && passwordInput) {

    togglePasswordButton.addEventListener("click", () => {

        const isPasswordHidden = passwordInput.type === "password";

        passwordInput.type = isPasswordHidden ? "text" : "password";

        togglePasswordButton.textContent = isPasswordHidden ? "Hide" : "Show";

        togglePasswordButton.setAttribute(
            "aria-label",
            isPasswordHidden ? "Hide password" : "Show password"
        );

    });

}


// ---------- login validation ----------

if (loginForm) {

    loginForm.addEventListener("submit", async event => {

        event.preventDefault();

        const dispatchId = dispatchInput.value.trim();
        const password = passwordInput.value;

        messageBox.className = "message";
        messageBox.textContent = "";

        let valid = false;

        try {
            valid = await SagipDB.login(dispatchId, password);
        } catch (error) {
            console.error("Login failed:", error);
            messageBox.textContent = error.rateLimited || error.serverRejected
                ? error.message
                : "Cannot reach the server. Please check that it is running and try again.";
            messageBox.className = "message error";
            return;
        }

        if (valid) {

            if (rememberCheckbox.checked) {
                localStorage.setItem("sagip_dispatch_id", dispatchId);
            } else {
                localStorage.removeItem("sagip_dispatch_id");
            }

            sessionStorage.setItem("sagip_dispatch_logged_in", "true");
            sessionStorage.setItem("sagip_dispatch_user", dispatchId);

            messageBox.textContent = "Login successful. Dispatcher account verified.";
            messageBox.className = "message success";

            loginButton.textContent = "Logged in";
            loginButton.disabled = true;

            setTimeout(() => {
                showDashboard(dispatchId);
            }, 500);

        } else {

            messageBox.textContent = "Invalid Dispatch ID or password. Please try again.";
            messageBox.className = "message error";

            passwordInput.value = "";
            passwordInput.focus();

        }

    });

}


// ---------- forgot password ----------

const forgotPassword = document.getElementById("forgotPassword");

if (forgotPassword) {

    forgotPassword.addEventListener("click", event => {

        event.preventDefault();

        messageBox.textContent =
            "Please contact the system administrator to reset your dispatcher password.";

        messageBox.className = "message error";

    });

}


// ==================================================
// 5. DASHBOARD DISPLAY, DATE AND TIME, PAGE NAVIGATION
// ==================================================

// ---------- load the data from the database ----------

// the dispatcher's console settings
async function loadSettings() {
    consoleSettings = await SagipDB.getSettings();
    applySettingsToUI();
    checkSla();
}

// every 15 seconds: new complaints, complaints another dispatcher already took,
// and new resident messages
let polling = false;

async function pollLive() {

    if (polling || !sessionStorage.getItem("sagip_token")) return;

    polling = true;

    try {
        await Promise.all([pollComplaints(), pollMessages()]);
    } finally {
        polling = false;
    }

}

async function pollComplaints() {

    // wait while a dispatch is being saved (it would still look "waiting")
    if (confirmDispatchBtn?.disabled) return;

    let list;

    try {
        list = await api("/complaints");
    } catch (error) {
        if (!error.expired) console.error("Could not check for new complaints:", error);
        return;
    }

    // new complaints (these beep)
    for (const c of list) await SagipComplaints.receive(c);

    // complaints that are no longer waiting (another dispatcher took them)
    const waiting = new Set(list.map(c => c.reference));
    let taken = 0;

    document.querySelectorAll(".complaint-card:not(.processed)").forEach(card => {

        const ref = card.querySelector(".dispatch-select-btn")?.dataset.id;

        if (ref && !waiting.has(ref)) {
            card.classList.add("processed");
            unassignedCount = Math.max(0, unassignedCount - 1);
            taken++;
        }

    });

    if (taken) {
        updateStatistics();
        applyComplaintFilters();
        loadActiveDispatches();   // they now appear in Active Dispatches
    }

}

// complaints that are waiting for a dispatcher
async function loadComplaints() {

    try {
        const list = await api("/complaints");
        for (const c of list) await SagipComplaints.receive(c, { silent: true });
    } catch (error) {
        if (error.expired) return;
        console.error("Could not load complaints:", error);
        showMessage("Connection problem", "Could not load complaints from the server. Is it running?");
    }

}

// dispatches that are still active (so they survive a page refresh)
async function loadActiveDispatches() {

    try {

        const list = await api("/dispatches");

        activeDispatchRecords.length = 0;

        list.forEach(d => {

            complaintData[d.reference] = complaintData[d.reference] || {
                id: d.reportId, resident: d.resident, residentId: d.residentId,
                contact: d.contact, report: d.incident, location: d.location,
                category: d.category, urgency: d.urgency, phase: d.phase,
                receivedBy: d.receivedBy, timestamp: "", receivedAt: d.dispatchedAt
            };

            activeDispatchRecords.push({
                reference: d.reference, incident: d.incident, phase: d.phase,
                resident: d.resident, urgency: d.urgency,
                receivedBy: d.receivedBy || "Dispatcher",
                unit: d.unit, unitDetail: d.unitDetail || "", status: d.status,
                dispatchedAt: d.dispatchedAt, arrivedAt: d.arrivedAt,
                eta: d.eta, responseMinutes: d.responseMinutes
            });

        });

        activeCount = activeDispatchRecords.length;

        renderActiveDispatches();
        updateStatistics();

    } catch (error) {
        if (error.expired) return;
        console.error("Could not load dispatches:", error);
    }

}


// resolved / closed cases (Archive page + Resolved Today)
async function loadArchive() {

    try {

        const list = await api("/archive");

        // start clean (this also runs after signing out and back in)
        if (archiveTableBody) archiveTableBody.innerHTML = "";
        SagipStore.archive = [];
        SagipStore.held = [];
        SagipStore.resolvedToday = [];

        const today = new Date().toDateString();

        list.forEach(e => {
            e.time = new Date(e.resolvedAt).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
        });

        // the list is newest first, but addArchiveRow puts every new row on top
        [...list].reverse().forEach(e => {
            SagipStore.archive.unshift(e);
            addArchiveRow(e);
        });

        // Resolved Today (newest first)
        list.forEach(e => {
            if (e.status === "Resolved" && new Date(e.resolvedAt).toDateString() === today) {
                SagipStore.resolvedToday.push(e);
            }
        });

        resolvedCount = SagipStore.resolvedToday.length;

        updateStatistics();
        filterArchiveRecords();

    } catch (error) {
        if (error.expired) return;
        console.error("Could not load the archive:", error);
    }

}


// ---------- display dashboard ----------

function showDashboard(dispatchId) {

    if (loginPage) loginPage.classList.add("hidden");
    if (dashboardPage) dashboardPage.classList.remove("hidden");

    // always land on the main dashboard (also after signing out and back in)
    showPage("dashboard");

    const dispatcherName = document.getElementById("dispatcherName");
    const userInitials = document.getElementById("userInitials");
    const topAvatar = document.getElementById("topAvatar");

    if (dispatcherName) dispatcherName.textContent = dispatchId;

    const initials = dispatchId.substring(0, 2).toUpperCase();

    if (userInitials) userInitials.textContent = initials;
    if (topAvatar) topAvatar.textContent = initials;

    updateDateTime();

    loadComplaints();
    loadActiveDispatches();
    loadArchive();
    renderAnalytics();
    pollMessages();
    SagipDB.getDispatcherProfile().then(profile => {
        [topAvatar, userInitials].forEach(avatar => {
            if (!avatar || !profile.avatar) return;
            avatar.textContent = "";
            avatar.style.backgroundImage = `url("${profile.avatar}")`;
            avatar.style.backgroundSize = "cover";
            avatar.style.backgroundPosition = "center";
        });
    });
    startTanodAvailabilityPolling();
    loadSettings();
    renderTanodDirectory();
}


// ---------- date and time ----------

function updateDateTime() {

    const now = new Date();

    const currentDate = document.getElementById("currentDate");
    const currentTime = document.getElementById("currentTime");

    if (currentDate) {
        currentDate.textContent = now.toLocaleDateString("en-GB", {
            day: "2-digit", month: "short", year: "numeric"
        }).toUpperCase();
    }

    if (currentTime) {
        currentTime.textContent = now.toLocaleTimeString("en-GB", {
            hour: "2-digit", minute: "2-digit", hour12: false
        });
    }

}


// ---------- page navigation buttons ----------

document.getElementById("archiveBtn")?.addEventListener("click", () => showPage("archive"));

document.getElementById("closeArchiveBtn")?.addEventListener("click", returnToDashboard);

document.getElementById("closeDispatchesPageBtn")?.addEventListener("click", returnToDashboard);

document.getElementById("profileBackBtn")?.addEventListener("click", returnToDashboard);

document.getElementById("settingsDoneBtn")?.addEventListener("click", returnToDashboard);

document.getElementById("tnCloseBtn")?.addEventListener("click", returnToDashboard);

document.getElementById("logoHomeBtn")?.addEventListener("click", returnToDashboard);

// ==================================================
// 6. GENERAL MESSAGE POP-UP
// ==================================================

const messageModal = document.getElementById("messageModal");

function showMessage(title, message) {

    const messageTitle = document.getElementById("messageTitle");
    const messageText = document.getElementById("messageText");

    if (messageTitle) messageTitle.textContent = title;
    if (messageText) messageText.textContent = message;
    if (messageModal) messageModal.classList.add("show");

}

function closeMessage() {
    if (messageModal) messageModal.classList.remove("show");
}

const closeMessageBtn = document.getElementById("closeMessageBtn");
const confirmMessageBtn = document.getElementById("confirmMessageBtn");

if (closeMessageBtn) closeMessageBtn.addEventListener("click", closeMessage);
if (confirmMessageBtn) confirmMessageBtn.addEventListener("click", closeMessage);

if (messageModal) {
    messageModal.addEventListener("click", event => {
        if (event.target === messageModal) closeMessage();
    });
}


// ==================================================
// 7. DASHBOARD STATISTICS
// ==================================================

function updateStatistics() {

    const set = (selector, value) => {
        const el = document.querySelector(selector);
        if (el) el.textContent = value;
    };

    set("#unassignedCount", unassignedCount);
    set("#activeCount", activeCount);
    set("#availableCount", availableCount);
    set("#resolvedCount", resolvedCount);

    const remaining = document.querySelectorAll(".complaint-card:not(.processed)").length;
    set("#complaintTotal", remaining);
    document.getElementById("complaintEmpty")?.classList.toggle("hidden", remaining > 0);

    const hourAgo = Date.now() - 3600000;
    const newCount = SagipStore.log.filter(c => c.receivedAt >= hourAgo).length;
    const active = activeDispatchRecords.filter(r => !r.closed && !r.resolved);

    set('[data-panel="unassigned"] small', newCount + " new in last hour");
    set('[data-panel="active"] small',
        "En route: " + active.filter(r => r.status === "En Route").length +
        " | On-site: " + active.filter(r => r.status === "On-Site").length);
    set('[data-panel="tanods"] small', "Total On-Duty: " + SagipStore.onDuty);
    set('[data-panel="resolved"] small', "Cases resolved today");

}


// ==================================================
// 8. INCOMING COMPLAINTS QUEUE
// ==================================================

const URGENCY_PRIORITY = { "Emergency": "emergency", "Urgent": "urgent", "Non-Urgent": "non-urgent" };

function complaintCardHtml(ref, c) {
    return `
        <article class="complaint-card" data-priority="${URGENCY_PRIORITY[c.urgency] || "non-urgent"}">
            <div class="complaint-meta">
                <strong>${escapeHtml(c.urgency.toUpperCase())}</strong>
                <span>${escapeHtml(ref)}</span>
                <small data-received="${c.receivedAt}">${timeAgo(c.receivedAt)}</small>
            </div>
            <h4>${escapeHtml(c.report)}</h4>
            <p>Resident: ${escapeHtml(c.resident)}</p>
            <p>Location: ${escapeHtml(c.location)}</p>
            <div class="complaint-actions">
            <button class="view-report-btn" data-id="${escapeHtml(ref)}" type="button">View Full Report</button>
            <button class="dispatch-select-btn" data-id="${escapeHtml(ref)}" type="button">Select to Dispatch</button>
            </div>
        </article>`;
}


// --------------------------------------------------
// ENTRY POINT FOR THE DATABASE (CO-MEMBER)
// --------------------------------------------------
// Call SagipComplaints.receive({...}) for every complaint that is waiting
// (on page load) and for every new complaint that arrives.
//
// {
//   reference: "CH-20263514",  resident: "Maria Delmonte",  residentId: "R-001",
//   contact: "0975-595-0192",  report: "Phase 3 - Domestic / Noise Disturbance",
//   location: "Phase 3, Silang, Cavite",
//   category: "Noise & Disturbance",   // one of the 5 chart categories
//   urgency: "Emergency",              // "Emergency" | "Urgent" | "Non-Urgent"
//   message: "optional first message from the resident",
//   avatar: "materials/resident icon 1.png",   // optional
//   receivedAt: 1730000000000                  // optional (ms)
// }
// Also call SagipComplaints.setTeams(available, onDuty) for the Available Teams card.

window.SagipComplaints = {

    // options.silent = true for the complaints loaded at login (no beep, no log entry)
    async receive(c, options = {}) {

        if (!c || !c.reference || complaintData[c.reference]) return;

        // auto-stamp "Received By" with the officer name
        let receivedBy = c.receivedBy;

        if (!receivedBy && consoleSettings.autoStamp) {
            const profile = (await SagipDB.getDispatcherProfile()) || {};
            receivedBy = profile.name || getCurrentDispatcherId();
        }

        if (complaintData[c.reference]) return;   // arrived twice while waiting

        const complaint = Object.assign({
            resident: "Unknown resident", contact: "Not provided", report: "New complaint",
            location: "", category: "Other", urgency: "Non-Urgent", receivedBy: "Dispatcher"
        }, c, receivedBy ? { receivedBy } : {});

        complaint.receivedAt = complaint.receivedAt || Date.now();
        complaint.timestamp = complaint.timestamp ||
            new Date(complaint.receivedAt).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
        complaint.residentId = complaint.residentId || complaint.resident;
        complaint.phase = complaint.phase ||
            (complaint.location.match(/Phase \d+|Poblacion|Ibayo|Yakal/) || ["Unknown"])[0];

        complaintData[complaint.reference] = complaint;
        SagipStore.log.push(complaint);

        document.getElementById("complaintList")
            ?.insertAdjacentHTML("afterbegin", complaintCardHtml(complaint.reference, complaint));

        unassignedCount++;
        updateStatistics();
        applyComplaintFilters();

        muteChatSound = true;      // the first chat message must not beep twice

        try {
            await SagipDB.onComplaintReceived(complaint);
        } finally {
            muteChatSound = false;
        }

        if (consoleSettings.soundNew && !options.silent) beep(COMPLAINT_SOUND);   // new complaint sound alert
        checkSla();

        if (!options.silent) {
            logSession("Received #" + complaint.reference);
            window.SagipCharts?.refresh();
        }

    },

    setTeams(available, onDuty) {
        availableCount = available;
        SagipStore.onDuty = onDuty;
        updateStatistics();
    }

};


// ---------- search complaints ----------

const searchComplaint = document.getElementById("searchComplaint");

if (searchComplaint) {
    searchComplaint.addEventListener("input", applyComplaintFilters);
}


// ---------- complaint filter buttons ----------

let activeFilter = "all";

document.querySelectorAll(".filter-btn").forEach(button => {

    button.addEventListener("click", () => {

        document.querySelectorAll(".filter-btn").forEach(btn => btn.classList.remove("active"));

        button.classList.add("active");
        activeFilter = button.dataset.filter;

        applyComplaintFilters();

    });

});


// ---------- apply complaint search and filters ----------

function applyComplaintFilters() {

    const searchValue = searchComplaint ? searchComplaint.value.toLowerCase() : "";

    document.querySelectorAll(".complaint-card").forEach(card => {

        const matchesSearch = card.textContent.toLowerCase().includes(searchValue);
        const matchesFilter = activeFilter === "all" || card.dataset.priority === activeFilter;
        const isProcessed = card.classList.contains("processed");

        card.style.display = matchesSearch && matchesFilter && !isProcessed ? "block" : "none";

    });

}


// ---------- complaint past the target response time (SLA) ----------

function checkSla() {

    document.querySelectorAll(".complaint-card").forEach(card => {

        const received = Number(card.querySelector("small[data-received]")?.dataset.received || 0);
        const minutes = (Date.now() - received) / 60000;

        const late = consoleSettings.slaOn &&
            received > 0 &&
            !card.classList.contains("processed") &&
            minutes >= consoleSettings.slaMinutes;

        card.classList.toggle("sla-late", late);

    });

}


// ==================================================
// 9. DISPATCH CONTROL PANEL AND DISPATCH CONFIRMATION
// ==================================================

const dispatchModal = document.getElementById("dispatchModal");
const closeModalBtn = document.getElementById("closeModalBtn");
const deploymentModal = document.getElementById("deploymentModal");
const confirmDispatchBtn = document.getElementById("confirmDispatchBtn");


// ---------- mark a complaint as Reviewed ----------

// the dispatcher opened the complaint: mark it Reviewed in the database
async function markReviewed(ref) {

    const c = complaintData[ref];
    if (!c || c.reviewed) return;

    try {

        const saved = await api("/complaints/" + encodeURIComponent(ref) + "/review", { method: "POST" });

        c.reviewed = true;

        if (saved.changed) logSession("Reviewed #" + ref);

    } catch (error) {
        if (!error.expired) console.error("Could not mark as reviewed:", error);
    }

}


// ---------- open dispatch control panel ----------

function openDispatchPanel(complaintID) {

    selectedComplaintID = complaintID;

    const complaint = complaintData[complaintID];
    if (!complaint || !dispatchModal) return;

    const set = (id, value) => {
        const el = document.getElementById(id);
        if (el) el.textContent = value;
    };

    set("modalReference", complaintID);
    set("modalResident", "Resident: " + complaint.resident);
    set("modalContact", "Contact: " + complaint.contact + " | Report: " + complaint.report);
    set("modalLocation",
        "Location: " + complaint.location +
        " | Timestamp: " + complaint.timestamp +
        " | Urgency: " + complaint.urgency);

    const notes = document.getElementById("dispatchNotes");
    if (notes) notes.value = "";

    const msg = document.getElementById("dispatchMessage");
    if (msg) msg.textContent = "";

    document.querySelectorAll('input[name="responder"]').forEach(r => {
        r.checked = false;
    });

    dispatchModal.classList.add("show");

    // opening the complaint counts as the dispatcher reviewing it
    markReviewed(complaintID);

}


// ---------- full report (the "View Full Report" button) ----------

const fullReportModal = document.getElementById("fullReportModal");

function closeFullReportModal() {
    fullReportModal?.classList.remove("show");
}

document.getElementById("closeFullReportX")?.addEventListener("click", closeFullReportModal);
document.getElementById("closeFullReportBtn")?.addEventListener("click", closeFullReportModal);

fullReportModal?.addEventListener("click", event => {
    if (event.target === fullReportModal) closeFullReportModal();
});

function renderFullReport(r) {

    const row = (label, value) =>
        `<div class="rec-row"><span>${escapeHtml(label)}</span><strong>${escapeHtml(value || "Not provided")}</strong></div>`;

    const fileSize = bytes => bytes >= 1048576
        ? (bytes / 1048576).toFixed(1) + " MB"
        : Math.max(1, Math.round(bytes / 1024)) + " KB";

    const files = r.attachments.length
        ? r.attachments.map(a => `
            <div class="rec-file">
                ${chatAttachment({ attachmentId: a.id, attachmentType: a.type, attachmentName: a.name })}
                <small>${escapeHtml(a.name || "Attachment")} • ${fileSize(a.size)}</small>
            </div>`).join("")
        : `<p class="rec-empty">No attachments.</p>`;

    document.getElementById("fullReportRef").textContent = r.reference;

    document.getElementById("fullReportBody").innerHTML = `
        <p class="rec-label">REPORT OVERVIEW</p>
        <div class="rec-card">
            ${row("Report category", r.category)}
            ${row("Subject", r.categoryOther)}
            ${row("Reference number", r.reference)}
            ${row("Submission date", recordDate(r.filedAt))}
            ${row("Report status", r.status)}
        </div>

        <p class="rec-label">COMPLAINANT DETAILS</p>
        <div class="rec-card">
            ${row("Full name", r.resident)}
            ${row("Contact number", r.contact)}
            ${row("Preferred follow-up", r.followUp)}
        </div>

        <p class="rec-label">COMPLAINT DETAILS</p>
        <div class="rec-card">
            ${row("Additional details", r.additional)}
            ${row("Report description", r.description)}
        </div>

        <p class="rec-label">ATTACHMENTS</p>
        <div class="rec-card rec-files">${files}</div>

        <p class="rec-label">INCIDENT LOCATION</p>
        <div class="rec-card">
            ${row("Address", r.address)}
            ${row("Designated barangay", r.barangay)}
        </div>`;

    document.getElementById("fullReportBody").scrollTop = 0;
    fullReportModal?.classList.add("show");

    // photos and videos need the login header, so they load after the pop-up opens
    hydrateChatImages("#fullReportBody");

}

async function openFullReport(ref, button) {

    if (button) button.disabled = true;

    try {
        renderFullReport(await api("/complaints/" + encodeURIComponent(ref) + "/details"));
    } catch (error) {
        if (!error.expired) {
            console.error("Could not open the full report:", error);
            showMessage("Could not open the report", error.message);
        }
    } finally {
        if (button) button.disabled = false;
    }

}


// works for complaints added later too
document.getElementById("complaintList")?.addEventListener("click", event => {

    const viewButton = event.target.closest(".view-report-btn");

    if (viewButton) {
        openFullReport(viewButton.dataset.id, viewButton);
        return;
    }

    const button = event.target.closest(".dispatch-select-btn");
    if (button) openDispatchPanel(button.dataset.id);

});

// ---------- close dispatch control panel ----------

function closeDispatchModal() {
    if (dispatchModal) dispatchModal.classList.remove("show");
}

if (closeModalBtn) {
    closeModalBtn.addEventListener("click", closeDispatchModal);
}

if (dispatchModal) {
    dispatchModal.addEventListener("click", event => {
        if (event.target === dispatchModal) closeDispatchModal();
    });
}


// ---------- confirm dispatch unit ----------

if (confirmDispatchBtn) {

    confirmDispatchBtn.addEventListener("click", async () => {

        if (!selectedComplaintID) return;

        const selectedResponder = document.querySelector('input[name="responder"]:checked');
        const dispatchMessage = document.getElementById("dispatchMessage");

        if (!selectedResponder) {

            if (dispatchMessage) {
                dispatchMessage.textContent = "Please select a responder unit first.";
                dispatchMessage.style.color = "#d9362b";
            }

            return;

        }

        const complaintID = selectedComplaintID;
        const responder = selectedResponder.value;

        const notesElement = document.getElementById("dispatchNotes");
        const notes = notesElement ? notesElement.value.trim() : "";

        const complaint = complaintData[complaintID];
        if (!complaint) return;

        const complaintCard = document
            .querySelector(`.dispatch-select-btn[data-id="${complaintID}"]`)
            ?.closest(".complaint-card");

        if (complaintCard?.classList.contains("processed")) return;

        // save the dispatch in the database first (the screen changes only if it is saved)
        const unitDetail = (selectedResponder.closest("label")?.querySelector("small")?.textContent || "")
            .trim().split(" - ")[0];

        const saving = document.createElement("div");
        saving.className = "dispatch-saving-overlay";
        saving.setAttribute("role", "status");
        saving.textContent = "Saving dispatch…";
        document.body.append(saving);
        const modal = document.getElementById("dispatchModal");
        modal.inert = true;
        confirmDispatchBtn.disabled = true;

        let savedDispatch;
        try {

            savedDispatch = await api("/dispatches", {
                method: "POST",
                body: JSON.stringify({
                    report_id: complaint.id,
                    unit: responder,
                    unit_detail: unitDetail,
                    eta: "Awaiting acknowledgment",
                    notes
                })
            });

        } catch (error) {

            if (!error.expired) {
                console.error("Could not save dispatch:", error);

                if (dispatchMessage) {
                    dispatchMessage.textContent = "Could not save the dispatch: " + error.message;
                    dispatchMessage.style.color = "#d9362b";
                }
            }

            return;

        } finally {
            saving.remove();
            modal.inert = false;
            confirmDispatchBtn.disabled = false;
        }

        if (complaintCard) complaintCard.classList.add("processed");

        unassignedCount = Math.max(0, unassignedCount - 1);
        activeCount++;
        availableCount = Math.max(0, availableCount - 1);

        // add to Active Dispatches and message the resident
        addActiveDispatch(complaintID, responder, savedDispatch?.assignedTanod);

        updateStatistics();

        const set = (id, value) => {
            const el = document.getElementById(id);
            if (el) el.textContent = value;
        };

        set("deploymentReference", complaintID);
        const assignedUnitLabel = responder + (savedDispatch?.assignedTanod ? " (" + savedDispatch.assignedTanod.name + ")" : "");
        set("deploymentUnit", "Deploying " + assignedUnitLabel + " to " + complaint.location);

        set("deploymentIncident",
            "Incident: " + complaint.report +
            " • Resident: " + complaint.resident +
            " (" + complaint.contact + ")" +
            " • Location: " + complaint.location);

        set("deploymentSuccessText",
            "Alert successfully assigned to " + assignedUnitLabel + ". The resident has been notified.");

        const deploymentNotes = document.getElementById("deploymentNotes");

        if (deploymentNotes) {
            deploymentNotes.value = notes || (
                "Deploying " + responder +
                " to respond to " + complaint.report +
                " at " + complaint.location + "."
            );
        }

        closeDispatchModal();

        if (deploymentModal) deploymentModal.classList.add("show");

        selectedComplaintID = null;

    });

}


// ---------- close dispatch confirmation ----------

function closeDeploymentModal() {
    if (deploymentModal) deploymentModal.classList.remove("show");
}

document.getElementById("closeDeploymentBtn")?.addEventListener("click", closeDeploymentModal);
document.getElementById("closeDeploymentX")?.addEventListener("click", closeDeploymentModal);

if (deploymentModal) {
    deploymentModal.addEventListener("click", event => {
        if (event.target === deploymentModal) closeDeploymentModal();
    });
}


// ==================================================
// 10. BARANGAY ESCALATION / MEDIATION
// ==================================================

const escalationModal = document.getElementById("escalationModal");
const escalateBtn = document.getElementById("escalateBtn");
const submitEscalationBtn = document.getElementById("submitEscalationBtn");


// ---------- open escalation form ----------

if (escalateBtn) {

    escalateBtn.addEventListener("click", () => {

        if (!selectedComplaintID) return;

        const complaint = complaintData[selectedComplaintID];
        if (!complaint || !escalationModal) return;

        const set = (id, value) => {
            const el = document.getElementById(id);
            if (el) el.textContent = value;
        };

        set("escalationReference", selectedComplaintID);
        set("escalationResident", "Resident: " + complaint.resident);
        set("escalationLocation", complaint.location);
        set("escalationCategory", complaint.report);
        set("escalationReport",
            "Report: " + complaint.report +
            " • Filed: " + complaint.timestamp +
            " • Urgency: " + complaint.urgency);

        document.querySelectorAll('input[name="escalationAction"]').forEach(radio => {
            radio.checked = false;
        });

        const escalationMessage = document.getElementById("escalationMessage");

        if (escalationMessage) {
            escalationMessage.textContent = "";
            escalationMessage.classList.remove("show");
        }

        const hearingDateElement = document.getElementById("hearingDate");

        if (hearingDateElement) {

            const hearingDate = new Date();
            hearingDate.setHours(hearingDate.getHours() + 48);
            hearingDate.setMinutes(0, 0, 0);

            hearingDateElement.value = new Date(
                hearingDate.getTime() - hearingDate.getTimezoneOffset() * 60000
            ).toISOString().slice(0, 16);

        }

        closeDispatchModal();
        escalationModal.classList.add("show");

    });

}


// ---------- close escalation form ----------

function closeEscalationModal() {
    if (escalationModal) escalationModal.classList.remove("show");
}

// "Go Back" returns to the Dispatch Control Panel (its choices are kept)
document.getElementById("backEscalationBtn")?.addEventListener("click", () => {
    closeEscalationModal();
    if (selectedComplaintID) dispatchModal?.classList.add("show");
});

document.getElementById("closeEscalationX")?.addEventListener("click", closeEscalationModal);

if (escalationModal) {
    escalationModal.addEventListener("click", event => {
        if (event.target === escalationModal) closeEscalationModal();
    });
}


// ---------- submit barangay escalation ----------

if (submitEscalationBtn) {

    submitEscalationBtn.addEventListener("click", async () => {

        if (!selectedComplaintID) return;

        const selectedAction = document.querySelector('input[name="escalationAction"]:checked');
        const hearingDateElement = document.getElementById("hearingDate");
        const mediationNotesElement = document.getElementById("mediationNotes");
        const escalationMessage = document.getElementById("escalationMessage");

        const hearingDate = hearingDateElement ? hearingDateElement.value : "";
        const notes = mediationNotesElement ? mediationNotesElement.value.trim() : "";

        if (!selectedAction) {

            if (escalationMessage) {
                escalationMessage.textContent = "Please select an escalation action.";
                escalationMessage.classList.add("show");
            }

            return;

        }

        if (selectedAction.value === "Schedule Lupon Conciliation Hearing" && !hearingDate) {

            if (escalationMessage) {
                escalationMessage.textContent = "Please provide the proposed hearing schedule.";
                escalationMessage.classList.add("show");
            }

            return;

        }

        const complaintID = selectedComplaintID;

        const complaintCard = document
            .querySelector(`.dispatch-select-btn[data-id="${complaintID}"]`)
            ?.closest(".complaint-card");

        // save the escalation in the database first
        submitEscalationBtn.disabled = true;

        try {

            await api("/escalations", {
                method: "POST",
                body: JSON.stringify({
                    report_id: complaintData[complaintID]?.id,
                    action: selectedAction.value,
                    hearing_at: hearingDate ? new Date(hearingDate).toISOString() : null,
                    notes
                })
            });

        } catch (error) {

            if (!error.expired) {
                console.error("Could not save the escalation:", error);

                if (escalationMessage) {
                    escalationMessage.textContent = "Could not save the escalation: " + error.message;
                    escalationMessage.classList.add("show");
                }
            }

            return;

        } finally {
            submitEscalationBtn.disabled = false;
        }

        if (complaintCard) complaintCard.classList.add("processed");

        unassignedCount = Math.max(0, unassignedCount - 1);

        const outOfScope = selectedAction.value.startsWith("Out-of-Scope");

        archiveComplaint(complaintID, outOfScope ? "Out of Scope" : "Escalated (Lupon)");

        notifyResident(complaintID,
            outOfScope
                ? "Status update: Your complaint is outside barangay jurisdiction. Please contact the proper agency (PNP, BFP or RHU)."
                : "Status update: Your complaint was referred to the Lupong Tagapamayapa for mediation.");

        updateStatistics();

        const formattedHearingDate = hearingDate
            ? new Date(hearingDate).toLocaleString("en-PH", { dateStyle: "medium", timeStyle: "short" })
            : "Not applicable";

        closeEscalationModal();

        showMessage(
            "Barangay Escalation Submitted",
            "Complaint " + complaintID +
            " has been processed for: " + selectedAction.value +
            ". Proposed hearing schedule: " + formattedHearingDate +
            ". Internal mediation notes: " + (notes || "None provided") + "."
        );

        selectedComplaintID = null;

    });

}


// ==================================================
// 11. ACTIVE DISPATCHES PAGE
// ==================================================

const dispatchesButton = document.getElementById("dispatchesBtn");
const dispatchSearch = document.getElementById("dispatchSearch");
const dispatchStatusFilter = document.getElementById("dispatchStatusFilter");
const dispatchUnitFilter = document.getElementById("dispatchUnitFilter");
const dispatchPhaseFilter = document.getElementById("dispatchPhaseFilter");
const activeDispatchTableBody = document.getElementById("activeDispatchTableBody");
const dispatchEmptyMessage = document.getElementById("dispatchEmptyMessage");

function addActiveDispatch(ref, responder, assignedTanod = null) {

    const c = complaintData[ref];
    if (!c || activeDispatchRecords.some(r => r.reference === ref)) return;

    // team detail from the option the dispatcher picked, e.g. "2 Officers | Silang, Cavite"
    const option = [...document.querySelectorAll('input[name="responder"]')].find(r => r.value === responder);
    const selectedDetail = (option?.closest("label")?.querySelector("small")?.textContent || "").trim().split(" - ")[0];
    const unitDetail = assignedTanod
        ? [assignedTanod.name, selectedDetail].filter(Boolean).join(" • ")
        : selectedDetail;

    activeDispatchRecords.unshift({
        reference: ref,
        incident: c.report,
        phase: c.phase,
        resident: c.resident,
        urgency: c.urgency,
        receivedBy: c.receivedBy || "Dispatcher",
        unit: responder,
        unitDetail: unitDetail,
        status: "Dispatched",
        dispatchedAt: Date.now(),
        arrivedAt: null,
        eta: "Awaiting acknowledgment",
        responseMinutes: null
    });

    logSession("Dispatched #" + ref);

    renderActiveDispatches();

    notifyResident(ref, "Status update: " + responder + " has been dispatched to your location.");

}

function elapsedLabel(record) {
    const mins = Math.max(0, Math.floor((Date.now() - record.dispatchedAt) / 60000));
    return mins + "m";
}

function timelineMarkup(status) {

    const steps = ["Submitted", "Reviewed", "Dispatched", "En Route", "On-Site"];
    const current = { "Dispatched": 2, "En Route": 3, "On-Site": 4 }[status] ?? 2;

    return `<div class="dp-timeline">` +
        steps.map((s, i) => `
            <div class="dp-step ${i < current ? "done" : i === current ? "current" : ""}">
                <span class="dp-dot">${i < current ? "✓" : ""}</span>
                <small>${s}</small>
            </div>`).join("") +
        `</div>`;

}

function renderActiveDispatches() {

    if (!activeDispatchTableBody) return;

    activeDispatchTableBody.innerHTML = "";

    activeDispatchRecords.filter(r => !r.closed && !r.resolved).forEach(record => {

        const tr = document.createElement("tr");
        tr.dataset.status = record.status;
        tr.dataset.unit = record.unit;
        tr.dataset.phase = record.phase;

        const urgency = (record.urgency || "").toUpperCase();
        const urgencyClass = (record.urgency || "").toLowerCase().replace(/\s/g, "-");

        tr.innerHTML = `
            <td><span class="dp-ref">${escapeHtml(record.reference)}</span></td>
            <td>
                <strong>${escapeHtml(record.incident)}</strong>
                <small>${escapeHtml(record.resident)} • ${escapeHtml(record.phase)}</small>
                ${urgency ? `<span class="dp-urgency ${urgencyClass}">${escapeHtml(urgency)}</span>` : ""}
            </td>
            <td>${escapeHtml(record.receivedBy || "Dispatcher")}</td>
            <td>
                <strong>${escapeHtml(record.unit)}</strong>
                <small>${escapeHtml(record.unitDetail || "")}</small>
            </td>
            <td>${timelineMarkup(record.status)}</td>
            <td>
                <span class="dp-elapsed">Elapsed: ${elapsedLabel(record)}</span>
                <span class="dp-eta">ETA: ${escapeHtml(record.eta || "Pending")}</span>
            </td>
            <td>
                <div class="dp-actions">
                    <button class="dispatch-update-btn" data-ref="${escapeHtml(record.reference)}" type="button">Update Status</button>
                    <button class="dispatch-resolve-btn" data-ref="${escapeHtml(record.reference)}" type="button">Mark Resolved</button>
                    <button class="dispatch-close-btn" data-ref="${escapeHtml(record.reference)}" type="button">Close case</button>
                </div>
            </td>`;

        activeDispatchTableBody.appendChild(tr);

    });

    filterActiveDispatches();
    updateDispatchSummary();

}

function updateDispatchSummary() {

    const active = activeDispatchRecords.filter(r => !r.closed && !r.resolved);

    const responses = activeDispatchRecords
        .filter(r => r.responseMinutes != null)
        .map(r => r.responseMinutes);

    const avg = responses.length
        ? Math.round(responses.reduce((a, b) => a + b, 0) / responses.length) + " min"
        : "—";

    const set = (id, value) => {
        const el = document.getElementById(id);
        if (el) el.textContent = value;
    };

    set("dispatchTotalActive", active.length);
    set("dispatchEnRouteCount", active.filter(r => r.status === "En Route").length);
    set("dispatchOnSiteCount", active.filter(r => r.status === "On-Site").length);
    set("dispatchAverageResponse", avg);

}

function filterActiveDispatches() {

    if (!activeDispatchTableBody) return;

    const search = (dispatchSearch?.value || "").toLowerCase();
    const status = dispatchStatusFilter?.value || "all";
    const unit = dispatchUnitFilter?.value || "all";
    const phase = dispatchPhaseFilter?.value || "all";

    let count = 0;

    activeDispatchTableBody.querySelectorAll("tr").forEach(row => {

        const match =
            row.textContent.toLowerCase().includes(search) &&
            (status === "all" || row.dataset.status === status) &&
            (unit === "all" || row.dataset.unit === unit) &&
            (phase === "all" || row.dataset.phase === phase);

        row.style.display = match ? "" : "none";

        if (match) count++;

    });

    if (dispatchEmptyMessage) {
        dispatchEmptyMessage.classList.toggle("hidden", count !== 0);
    }

}

// Mark Resolved / Close on the Dispatches page
function finishDispatch(record, outcome) {

    if (outcome === "Resolved") record.resolved = true;
    else record.closed = true;

    activeCount = Math.max(0, activeCount - 1);
    availableCount++;

    const entry = archiveComplaint(record.reference, outcome, record.unit);
    entry.incident = record.incident;

    if (outcome === "Resolved") {

        resolvedCount++;
        SagipStore.resolvedToday.unshift(entry);

        notifyResident(record.reference,
            "Status update: Your complaint " + record.reference + " has been resolved. Thank you for reporting.");

    }

    updateStatistics();
    renderActiveDispatches();

}

// open the page
if (dispatchesButton && dispatchesPage && dashboardContainer) {
    dispatchesButton.addEventListener("click", () => {
        showPage("dispatches");
        renderActiveDispatches();
    });
}

// filters
[dispatchSearch, dispatchStatusFilter, dispatchUnitFilter, dispatchPhaseFilter]
    .forEach(el => el?.addEventListener("input", filterActiveDispatches));

[dispatchStatusFilter, dispatchUnitFilter, dispatchPhaseFilter]
    .forEach(el => el?.addEventListener("change", filterActiveDispatches));

// Update Status / Mark Resolved / Close
if (activeDispatchTableBody) {

    activeDispatchTableBody.addEventListener("click", async event => {

        const button = event.target.closest("button[data-ref]");
        if (!button) return;

        const record = activeDispatchRecords.find(r => r.reference === button.dataset.ref);
        if (!record) return;

        if (button.classList.contains("dispatch-update-btn")) {

            const next = record.status === "Dispatched" ? "En Route"
                : record.status === "En Route" ? "On-Site"
                : null;

            if (!next) return;

            button.disabled = true;

            try {

                const saved = await api(
                    "/dispatches/" + encodeURIComponent(record.reference) + "/status",
                    { method: "PATCH", body: JSON.stringify({ status: next }) }
                );

                record.status = next;
                record.eta = saved.eta;

                if (next === "En Route") {
                    notifyResident(record.reference, "Status update: Our Tanod unit is on the way.");
                } else {
                    record.arrivedAt = saved.arrivedAt;
                    record.responseMinutes = saved.responseMinutes;
                    notifyResident(record.reference, "Status update: Our Tanod unit has arrived on-site.");
                }

            } catch (error) {

                button.disabled = false;

                if (!error.expired) {
                    console.error("Could not update status:", error);
                    showMessage("Could not save", "The status change was not saved: " + error.message);
                }

                return;

            }

            renderActiveDispatches();
            updateStatistics();

        } else if (button.classList.contains("dispatch-resolve-btn")) {

            if (confirm("Mark " + record.reference + " as resolved?")) {

                button.disabled = true;

                try {
                    await api("/dispatches/" + encodeURIComponent(record.reference) + "/resolve", { method: "POST" });
                } catch (error) {

                    button.disabled = false;

                    if (!error.expired) {
                        console.error("Could not resolve:", error);
                        showMessage("Could not save", "The case was not marked resolved: " + error.message);
                    }

                    return;

                }

                finishDispatch(record, "Resolved");

            }

        } else if (button.classList.contains("dispatch-close-btn")) {

            if (confirm("Close " + record.reference + " without resolving it?")) {

                button.disabled = true;

                try {
                    await api("/dispatches/" + encodeURIComponent(record.reference) + "/close", { method: "POST" });
                } catch (error) {

                    button.disabled = false;

                    if (!error.expired) {
                        console.error("Could not close the case:", error);
                        showMessage("Could not save", "The case was not closed: " + error.message);
                    }

                    return;

                }

                finishDispatch(record, "Closed");

            }

        }

    });

}


// ==================================================
// 12. ARCHIVE PAGE
// ==================================================

// ---------- archive search and filter elements ----------

const archiveSearch = document.getElementById("archiveSearch");
const archivePhase = document.getElementById("archivePhase");
const archiveCategory = document.getElementById("archiveCategory");
const archiveDate = document.getElementById("archiveDate");
const archiveReceived = document.getElementById("archiveReceived");
const archiveTableBody = document.getElementById("archiveTableBody");
const archiveEmptyMessage = document.getElementById("archiveEmptyMessage");


// ---------- filter archived records ----------

function filterArchiveRecords() {

    if (!archiveTableBody) return;

    const searchText = archiveSearch ? archiveSearch.value.toLowerCase() : "";
    const selectedPhase = archivePhase ? archivePhase.value : "all";
    const selectedCategory = archiveCategory ? archiveCategory.value : "all";
    const selectedDate = archiveDate ? archiveDate.value : "all";
    const selectedReceived = archiveReceived ? archiveReceived.value : "all";

    let visibleRecords = 0;

    archiveTableBody.querySelectorAll("tr").forEach(row => {

        const ts = Number(row.dataset.ts || 0);
        const age = Date.now() - ts;

        const matchesSearch = row.textContent.toLowerCase().includes(searchText);
        const matchesPhase = selectedPhase === "all" || row.dataset.phase === selectedPhase;
        const matchesCategory = selectedCategory === "all" || row.dataset.category === selectedCategory;
        const matchesReceived = selectedReceived === "all" || row.dataset.received === selectedReceived;

        const matchesDate =
            selectedDate === "all" ||
            (selectedDate === "today" && new Date(ts).toDateString() === new Date().toDateString()) ||
            (selectedDate === "week" && age <= 7 * 86400000) ||
            (selectedDate === "month" && age <= 31 * 86400000);

        const showRow = matchesSearch && matchesPhase && matchesCategory && matchesReceived && matchesDate;

        row.style.display = showRow ? "" : "none";

        if (showRow) visibleRecords++;

    });

    if (archiveEmptyMessage) {
        archiveEmptyMessage.classList.toggle("hidden", visibleRecords > 0);
    }

}


// ---------- archive filter event listeners ----------

archiveSearch?.addEventListener("input", filterArchiveRecords);
archivePhase?.addEventListener("change", filterArchiveRecords);
archiveCategory?.addEventListener("change", filterArchiveRecords);
archiveDate?.addEventListener("change", filterArchiveRecords);
archiveReceived?.addEventListener("change", filterArchiveRecords);


// ---------- view archived complaint (full record from the database) ----------

const recordModal = document.getElementById("recordModal");

function recordDate(ms) {
    return ms
        ? new Date(ms).toLocaleString("en-US", {
            month: "short", day: "2-digit", year: "numeric", hour: "numeric", minute: "2-digit"
        })
        : "—";
}

function openRecordModal(r) {

    const row = (label, value) =>
        `<div class="rec-row"><span>${escapeHtml(label)}</span><strong>${escapeHtml(value || "—")}</strong></div>`;

    const d = r.dispatch;

    document.getElementById("recordReference").textContent = r.reference;

    document.getElementById("recordBody").innerHTML = `
        <div class="rec-summary">
            <div><span>Status</span><b>${escapeHtml(r.status)}</b></div>
            <div><span>Category</span><b>${escapeHtml(r.category)}</b></div>
            <div><span>Urgency</span><b>${escapeHtml(r.urgency)}</b></div>
        </div>

        <p class="rec-label">RESIDENT &amp; REPORT</p>
        <div class="rec-card">
            ${row("Incident", r.incident)}
            ${row("Resident", r.resident)}
            ${row("Contact", r.contact)}
            ${row("Location", r.location)}
            ${row("Phase", r.phase)}
            ${row("Filed", recordDate(r.filedAt))}
        </div>

        <p class="rec-label">DESCRIPTION</p>
        <div class="rec-card rec-text">${escapeHtml(r.description || "No description provided.")}</div>

        <p class="rec-label">DISPATCH</p>
        <div class="rec-card">
            ${d ? `
                ${row("Assigned unit", d.unit)}
                ${row("Team", d.unitDetail)}
                ${row("Dispatched by", d.officer)}
                ${row("Dispatched at", recordDate(d.dispatchedAt))}
                ${row("Arrived on-site", recordDate(d.arrivedAt))}
                ${row("Response time", d.responseMinutes != null ? d.responseMinutes + " min" : "")}
                ${row("Outcome", d.outcome)}
                ${row("Closed at", recordDate(d.closedAt))}
                ${row("Dispatcher notes", d.notes)}`
                : `<p class="rec-empty">No dispatch was recorded for this case.</p>`}
        </div>

        ${r.escalation ? `
        <p class="rec-label">ESCALATION</p>
        <div class="rec-card">
            ${row("Action", r.escalation.action)}
            ${row("Escalated by", r.escalation.officer)}
            ${row("Escalated at", recordDate(r.escalation.at))}
            ${row("Hearing schedule", recordDate(r.escalation.hearingAt))}
            ${row("Mediation notes", r.escalation.notes)}
        </div>` : ""}

        <p class="rec-label">STATUS HISTORY</p>
        <div class="rec-card">
            ${r.history.length
                ? r.history.map(h => `
                    <div class="rec-step">
                        <time>${escapeHtml(recordDate(h.at))}</time>
                        <div><b>${escapeHtml(h.status)}</b>${escapeHtml(h.notes || "")}</div>
                    </div>`).join("")
                : `<p class="rec-empty">No status history recorded.</p>`}
        </div>`;

    document.getElementById("recordBody").scrollTop = 0;
    recordModal?.classList.add("show");

}

function closeRecordModal() {
    recordModal?.classList.remove("show");
}

document.getElementById("closeRecordX")?.addEventListener("click", closeRecordModal);
document.getElementById("closeRecordBtn")?.addEventListener("click", closeRecordModal);

recordModal?.addEventListener("click", event => {
    if (event.target === recordModal) closeRecordModal();
});

archiveTableBody?.addEventListener("click", async event => {

    const button = event.target.closest(".view-archive-btn");
    if (!button) return;

    button.disabled = true;

    try {

        const record = await api("/archive/" + encodeURIComponent(button.dataset.reference || ""));
        openRecordModal(record);

    } catch (error) {

        if (!error.expired) {
            console.error("Could not open the record:", error);
            showMessage("Could not open the record", error.message);
        }

    } finally {
        button.disabled = false;
    }

});


// ---------- add / archive records ----------

function addArchiveRow(e) {

    // AUTO-ARCHIVE RESOLVED TICKETS (24h)
    // ON  = resolved tickets go to the Archive right away
    // OFF = resolved tickets stay in "Resolved Today" and move to the
    //       Archive after 24 hours
    if (e.status === "Resolved" && !e.release && !consoleSettings.autoArchive) {
        SagipStore.held.push(e);
        return;
    }

    const body = document.getElementById("archiveTableBody");
    if (!body) return;

    const d = new Date(e.resolvedAt);
    const tr = document.createElement("tr");

    tr.dataset.phase = e.phase;
    tr.dataset.category = e.category;
    tr.dataset.received = e.receivedBy;
    tr.dataset.ts = e.resolvedAt;

    tr.innerHTML = `
        <td><span class="archive-ref">${escapeHtml(e.reference)}</span></td>
        <td>${d.toLocaleDateString("en-US", { month: "short", day: "2-digit", year: "numeric" })}<br>
            ${d.toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit" })}</td>
        <td>${escapeHtml(e.resident)}<br><small>${escapeHtml(e.phase)}</small></td>
        <td><span class="archive-category">${escapeHtml(e.category)}</span></td>
        <td>${escapeHtml(e.receivedBy)}</td>
        <td>${escapeHtml(e.unit)}</td>
        <td><span class="archive-status">${escapeHtml(e.status)}</span></td>
        <td><button class="view-archive-btn" data-reference="${escapeHtml(e.reference)}" type="button">View Record</button></td>`;

    body.prepend(tr);

    // make "Received By" filter list the officer names
    if (archiveReceived && e.receivedBy &&
        ![...archiveReceived.options].some(o => o.value === e.receivedBy)) {
        archiveReceived.add(new Option(e.receivedBy, e.receivedBy));
    }

    filterArchiveRecords();

}

function archiveComplaint(ref, status, unit = "—") {

    const c = complaintData[ref] || {};

    const entry = {
        reference: ref, resolvedAt: Date.now(),
        incident: c.report || "", resident: c.resident || "Unknown", phase: c.phase || "Unknown",
        category: c.category || "Other", receivedBy: c.receivedBy || "Dispatcher", unit, status
    };

    entry.time = new Date(entry.resolvedAt).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });

    SagipStore.archive.unshift(entry);
    addArchiveRow(entry);

    logSession(status + " #" + ref);

    return entry;

}

function releaseHeldTickets(all = false) {

    const keep = [];

    SagipStore.held.forEach(e => {
        if (all || Date.now() - e.resolvedAt >= 86400000) {
            e.release = true;
            addArchiveRow(e);
        } else {
            keep.push(e);
        }
    });

    SagipStore.held = keep;

}


// ==================================================
// 13. ANALYTICS CHART (TODAY / YESTERDAY / WEEK)
// ==================================================
// The data comes from SagipDB.getAnalytics (section 3).

// --------------------------------------------------
// A. CHART DRAWING  (no changes needed when connecting the DB)
// --------------------------------------------------

const chartSvg = document.getElementById("complaintChart");

const CHART = { width: 600, x0: 45, x1: 585, yTop: 20, yBottom: 270 };

const PERIOD_TEXT = {
    Today:     { title: "Complaints Sent Today",     sub: "Real-time hourly report generation", chart: "Hourly Complaint Volume", category: "TODAY" },
    Yesterday: { title: "Complaints Sent Yesterday", sub: "Hourly report for yesterday",        chart: "Hourly Complaint Volume", category: "YESTERDAY" },
    Week:      { title: "Complaints Sent This Week", sub: "Daily report for the last 7 days",   chart: "Daily Complaint Volume",  category: "LAST 7 DAYS" }
};

let chartPeriod = "Today";
let chartRequest = 0;
let chartPoints = [];
let chartPeak = 0;
let hoverIndex = -1;

// picks a clean y-axis step so there are always 5 intervals
function niceStep(maxValue) {
    const steps = [2, 5, 10, 20, 50, 100, 200, 500, 1000];
    const need = maxValue / 5;
    return steps.find(s => s >= need) || Math.ceil(need / 1000) * 1000;
}

// smooth curve through the points without overshooting
function smoothPath(pts) {

    if (!pts.length) return "";

    const f = n => n.toFixed(1);
    let d = "M" + f(pts[0].x) + " " + f(pts[0].y);

    for (let i = 0; i < pts.length - 1; i++) {

        const p0 = pts[i - 1] || pts[i];
        const p1 = pts[i];
        const p2 = pts[i + 1];
        const p3 = pts[i + 2] || p2;

        const lo = Math.min(p1.y, p2.y);
        const hi = Math.max(p1.y, p2.y);
        const clamp = y => Math.min(Math.max(y, lo), hi);

        const c1x = p1.x + (p2.x - p0.x) / 6;
        const c1y = clamp(p1.y + (p2.y - p0.y) / 6);
        const c2x = p2.x - (p3.x - p1.x) / 6;
        const c2y = clamp(p2.y - (p3.y - p1.y) / 6);

        d += " C" + f(c1x) + " " + f(c1y) + ", " + f(c2x) + " " + f(c2y) + ", " + f(p2.x) + " " + f(p2.y);

    }

    return d;

}

function drawChart(points) {
    hoverIndex = -1;
    if (!chartSvg) return;

    const values = points.map(p => p.value).filter(v => v != null);
    const step = niceStep(Math.max(0, ...values));
    const top = step * 5;
    const n = points.length;

    const xAt = i => CHART.x0 + (n > 1 ? i / (n - 1) : 0.5) * (CHART.x1 - CHART.x0);
    const yAt = v => CHART.yBottom - (v / top) * (CHART.yBottom - CHART.yTop);

    chartPoints = points
        .map((p, i) => ({ label: p.label, value: p.value, x: xAt(i), y: p.value == null ? null : yAt(p.value) }))
        .filter(p => p.value != null);

    chartPeak = 0;
    chartPoints.forEach((p, i) => { if (p.value >= chartPoints[chartPeak].value) chartPeak = i; });

    let grid = "";
    let yLabels = "";

    for (let k = 0; k <= 5; k++) {
        const y = CHART.yBottom - k * ((CHART.yBottom - CHART.yTop) / 5);
        grid += `<line x1="${CHART.x0}" y1="${y}" x2="${CHART.x1}" y2="${y}"/>`;
        yLabels += `<text x="38" y="${y + 4}" text-anchor="end">${k * step}</text>`;
    }

    let xLabels = "";

    points.forEach((p, i) => {
        const showLabel = n <= 8 || i % 4 === 0 || i === n - 1;
        if (!showLabel) return;
        const anchor = i === 0 ? "start" : i === n - 1 ? "end" : "middle";
        xLabels += `<text x="${xAt(i)}" y="279" text-anchor="${anchor}">${escapeHtml(p.label)}</text>`;
    });

    const dots = n <= 8
        ? chartPoints.map(p => `<circle class="chart-point" cx="${p.x}" cy="${p.y}" r="2.5"/>`).join("")
        : "";

    const empty = chartPoints.length
        ? ""
        : `<text x="315" y="150" text-anchor="middle" fill="#888" font-size="11">No data for this period</text>`;

    chartSvg.innerHTML =
        `<g class="chart-grid">${grid}</g>` +
        `<g class="chart-labels">${yLabels}${xLabels}</g>` +
        `<path class="chart-line" d="${smoothPath(chartPoints)}"/>` +
        dots + empty +
        `<g id="chartHover" pointer-events="none"></g>`;

    setChartHover(chartPeak);

}

// highlight line, dot and tooltip for one point
function setChartHover(i) {

    const hover = document.getElementById("chartHover");
    if (!hover) return;

    const p = chartPoints[i];

    if (!p) {
        hover.innerHTML = "";
        return;
    }

    const text = p.label + " - " + p.value + (p.value === 1 ? " complaint" : " complaints");
    const w = text.length * 5 + 18;
    const tx = Math.min(Math.max(p.x - w / 2, CHART.x0), CHART.x1 - w);

    let ty = p.y - 34;
    if (ty < 2) ty = p.y + 12;

    hover.innerHTML =
        `<line class="chart-highlight" x1="${p.x}" y1="${CHART.yTop}" x2="${p.x}" y2="${CHART.yBottom}"/>` +
        `<circle class="chart-point" cx="${p.x}" cy="${p.y}" r="4"/>` +
        `<rect class="chart-tooltip" x="${tx}" y="${ty}" width="${w}" height="22" rx="4"/>` +
        `<text class="chart-tooltip-text" x="${tx + w / 2}" y="${ty + 15}" text-anchor="middle">${escapeHtml(text)}</text>`;

}

if (chartSvg) {

    chartSvg.style.cursor = "crosshair";

    chartSvg.addEventListener("pointermove", event => {

        if (!chartPoints.length) return;

        const rect = chartSvg.getBoundingClientRect();
        const vx = (event.clientX - rect.left) / rect.width * CHART.width;

        let best = 0;
        let bestDistance = Infinity;

        chartPoints.forEach((p, i) => {
            const distance = Math.abs(p.x - vx);
            if (distance < bestDistance) { bestDistance = distance; best = i; }
        });

        if (best === hoverIndex) return;   // nothing changed, skip redraw
        hoverIndex = best;
        setChartHover(best);

    });

    chartSvg.addEventListener("pointerleave", () => {
        hoverIndex = -1;
        setChartHover(chartPeak);
    });

}


// --------------------------------------------------
// B. LOAD A PERIOD (chart + total + category breakdown)
// --------------------------------------------------

async function renderAnalytics(period = chartPeriod) {

    chartPeriod = period;
    const request = ++chartRequest;
    const periodSelect = document.getElementById("periodSelect");
    if (periodSelect) periodSelect.value = period;
    
    document.querySelectorAll(".period-btn").forEach(btn => {
        btn.classList.toggle("active", btn.dataset.period === period);
    });

    let data;

    try {
        data = await SagipDB.getAnalytics(period);
    } catch (error) {
        console.error("Could not load analytics:", error);
        return;
    }

    if (request !== chartRequest) return;   // a newer click already replaced this one

    data = data || {};

    const points = Array.isArray(data.points) ? data.points : [];
    const categories = Array.isArray(data.categories) ? data.categories : [];
    const text = PERIOD_TEXT[period] || PERIOD_TEXT.Today;

    const setText = (selector, value) => {
        const el = document.querySelector(selector);
        if (el) el.textContent = value;
    };

    setText(".analytics-header h3", text.title);
    setText(".analytics-header p", text.sub);
    setText(".chart-container h4", text.chart);
    setText(".category-breakdown h4", "CATEGORY BREAKDOWN (" + text.category + ")");

    const sum = points.reduce((s, p) => s + (Number(p.value) || 0), 0);
    setText("#volumeCount", data.total ?? sum);
    setText(".volume-card small", data.compareText ?? "");

    drawChart(points);

    const categoryTotal = categories.reduce((s, c) => s + (Number(c.count) || 0), 0);

    document.querySelectorAll(".category-row").forEach((row, i) => {

        const name = (row.querySelector(".category-name")?.textContent || "")
            .replace(/\s+/g, " ").trim().toLowerCase();

        const match = categories.find(c => String(c.name).toLowerCase() === name) || categories[i];
        const count = Number(match?.count) || 0;
        const percent = categoryTotal ? Math.round(count / categoryTotal * 100) : 0;

        const fill = row.querySelector(".category-fill");
        const percentEl = row.querySelector(".percentage");
        const countEl = row.querySelector("small");

        if (fill) fill.style.width = percent + "%";
        if (percentEl) percentEl.textContent = percent + "%";
        if (countEl) countEl.textContent = count + (count === 1 ? " complaint" : " complaints");

    });

}


// --------------------------------------------------
// C. BUTTONS
// --------------------------------------------------

document.getElementById("periodSelect")?.addEventListener("change", event => {
    renderAnalytics(event.target.value);
});

// clicking a category opens the Archive filtered to that category
function openArchiveForCategory(name) {

    if (archiveSearch) archiveSearch.value = "";
    if (archivePhase) archivePhase.value = "all";
    if (archiveDate) archiveDate.value = "all";
    if (archiveReceived) archiveReceived.value = "all";
    if (archiveCategory) archiveCategory.value = name;

    showPage("archive");
    filterArchiveRecords();

}

document.querySelectorAll(".category-row").forEach(row => {

    const open = () => openArchiveForCategory(
        (row.querySelector(".category-name")?.textContent || "").replace(/\s+/g, " ").trim()
    );

    row.setAttribute("role", "button");
    row.tabIndex = 0;
    row.title = "View in Archive";

    row.addEventListener("click", open);
    row.addEventListener("keydown", event => {
        if (event.key === "Enter" || event.key === " ") {
            event.preventDefault();
            open();
        }
    });

});

// co-member: call SagipCharts.refresh() whenever a new complaint arrives
window.SagipCharts = { refresh: () => renderAnalytics() };


// ==================================================
// 14. EXPORT COMPLAINT SUMMARY REPORT
// ==================================================

const exportReportBtn = document.getElementById("exportReportBtn");
const exportModal = document.getElementById("exportModal");
const closeExportBtn = document.getElementById("closeExportBtn");
const closeExportX = document.getElementById("closeExportX");
const downloadExportBtn = document.getElementById("downloadExportBtn");
const exportFormatRadios = document.querySelectorAll('input[name="exportFormat"]');

function updateExportModalSummary() {

    const total = Number(document.getElementById("volumeCount")?.textContent || 0);

    const values = {
        exportTotal: total,
        exportUnassigned: unassignedCount,
        exportActive: activeCount,
        exportResolved: resolvedCount
    };

    Object.entries(values).forEach(([id, value]) => {
        const el = document.getElementById(id);
        if (el) el.textContent = value;
    });

    const dateEl = document.getElementById("exportSummaryDate");

    if (dateEl) {
        dateEl.textContent = "Today's Summary (" +
            new Date().toLocaleDateString("en-US", { month: "short", day: "2-digit", year: "numeric" }) + ")";
    }

}

function openExportModal() {
    updateExportModalSummary();
    if (exportModal) exportModal.classList.add("show");
    updateExportDownloadLabel();
}

function closeExportModal() {
    if (exportModal) exportModal.classList.remove("show");
}

function selectedExportFormat() {
    return document.querySelector('input[name="exportFormat"]:checked')?.value || "PDF";
}

function updateExportDownloadLabel() {

    if (!downloadExportBtn) return;

    const format = selectedExportFormat().toLowerCase();

    downloadExportBtn.textContent =
        "Download " + (format === "pdf" ? "PDF Summary" : format === "csv" ? "CSV Summary" : "Excel Summary");

}

if (exportReportBtn) exportReportBtn.addEventListener("click", openExportModal);
if (closeExportBtn) closeExportBtn.addEventListener("click", closeExportModal);
if (closeExportX) closeExportX.addEventListener("click", closeExportModal);

if (exportModal) {
    exportModal.addEventListener("click", e => {
        if (e.target === exportModal) closeExportModal();
    });
}

exportFormatRadios.forEach(radio => radio.addEventListener("change", updateExportDownloadLabel));

function exportRows() {

    const total = Number(document.getElementById("volumeCount")?.textContent || 0);

    const rows = [
        ["SAGIP LOKAL - Complaints Summary Report"],
        ["Report Date", new Date().toLocaleString()],
        [],
        ["Metric", "Count"],
        ["Total Complaints", total],
        ["Unassigned", unassignedCount],
        ["Active", activeCount],
        ["Resolved", resolvedCount]
    ];

    if (document.getElementById("includeHourlyChart")?.checked)
        rows.push([], ["Hourly Complaint Volume Chart", "Included as a section marker"]);

    if (document.getElementById("includeDispatchLogs")?.checked)
        rows.push([], ["Dispatch Notes & Responder Logs", "See the Dispatches page"]);

    if (document.getElementById("includeLuponRecords")?.checked)
        rows.push([], ["Lupon Mediation Records", "See the Archive page"]);

    return rows;

}

if (downloadExportBtn) {

    downloadExportBtn.addEventListener("click", () => {

        const format = selectedExportFormat();
        const rows = exportRows();
        const total = Number(document.getElementById("volumeCount")?.textContent || 0);

        if (format === "PDF") {

            const reportWindow = window.open("", "_blank");

            if (!reportWindow) {
                showMessage("Pop-up Blocked", "Allow pop-ups to print or save the PDF report.");
                return;
            }

            const esc = value => String(value ?? "").replace(/[&<>]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" }[c]));
            const dateText = new Date().toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" });

            const stats =
                `<div class="stats">` +
                `<div><small>Total Complaints</small><b>${total}</b></div>` +
                `<div><small>Unassigned</small><b>${unassignedCount}</b></div>` +
                `<div><small>Active</small><b>${activeCount}</b></div>` +
                `<div><small>Resolved</small><b>${resolvedCount}</b></div></div>`;

            const optionalSections = [];

            if (document.getElementById("includeHourlyChart")?.checked)
                optionalSections.push("Hourly Complaint Volume Chart");
            if (document.getElementById("includeDispatchLogs")?.checked)
                optionalSections.push("Dispatch Notes & Responder Logs (see Dispatches page)");
            if (document.getElementById("includeLuponRecords")?.checked)
                optionalSections.push("Lupon Mediation Records (see Archive page)");

            const optionalHtml = optionalSections.length
                ? `<section><h3>Included Report Sections</h3><ul>${optionalSections.map(x => `<li>${esc(x)}</li>`).join("")}</ul></section>`
                : "";

            reportWindow.document.write(
                `<!doctype html><html><head><meta charset="utf-8"><title>SAGIP LOKAL Summary</title><style>` +
                `body{font-family:Arial,sans-serif;padding:36px;color:#222;max-width:900px;margin:auto}` +
                `header{border-bottom:3px solid #ff5b32;padding-bottom:16px;margin-bottom:22px}` +
                `h1{margin:0;color:#ff5b32;font-size:24px}h2{margin:8px 0 0;font-size:20px}p{color:#666}` +
                `.stats{display:grid;grid-template-columns:repeat(4,1fr);gap:12px;margin:22px 0}` +
                `.stats div{border:1px solid #ff5b32;background:#fff3ed;border-radius:8px;padding:14px}` +
                `.stats small{display:block;color:#666;margin-bottom:8px}.stats b{font-size:24px;color:#ff5b32}` +
                `section{border:1px solid #ddd;border-radius:8px;padding:16px;margin-top:18px}h3{margin-top:0}` +
                `@media print{body{padding:0}}</style></head><body>` +
                `<header><h1>SAGIP LOKAL</h1><h2>Complaints Summary Report</h2>` +
                `<p>Internal Barangay Complaint Records · ${dateText}</p></header>` +
                `${stats}<section><h3>Report Summary</h3><p>Generated for internal documentation and reporting.</p></section>` +
                `${optionalHtml}<script>window.onload=()=>window.print()<\/script></body></html>`
            );

            reportWindow.document.close();

        } else if (format === "CSV") {

            downloadTextFile(
                rows.map(row => row.map(csvEscape).join(",")).join("\r\n"),
                "sagip-lokal-summary.csv",
                "text/csv;charset=utf-8"
            );

        } else {

            const htmlTable = "<table>" + rows.map(row =>
                "<tr>" + row.map(cell =>
                    "<td>" + String(cell).replace(/[&<>]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" }[c])) + "</td>"
                ).join("") + "</tr>"
            ).join("") + "</table>";

            downloadTextFile(
                "<html><head><meta charset='utf-8'></head><body>" + htmlTable + "</body></html>",
                "sagip-lokal-summary.xls",
                "application/vnd.ms-excel"
            );

        }

        closeExportModal();

    });

}


// ==================================================
// 15. TANOD & RESPONDER DIRECTORY
// ==================================================
// The data comes from SagipDB (section 3).

// co-member: SagipTanods.load([...]) fills the directory, SagipTanods.refresh() reloads it
window.SagipTanods = {
    load(list) { SagipDB._tanodList = Array.isArray(list) ? list : []; renderTanodDirectory(); },
    refresh() { renderTanodDirectory(); }
};


// --------------------------------------------------
// HELPERS
// --------------------------------------------------

const tn = id => document.getElementById(id);

const STATUS_NAMES = { "Available": "Available", "On-Patrol": "On-Patrol / Break", "Off-Duty": "Off-Duty" };

function statusLabel(s) { return STATUS_NAMES[s] || s; }
function statusClass(s) { return String(s || "").toLowerCase(); }
const tanodPhotoUrls = new Map();
function tanodAvatar(t) { return tanodPhotoUrls.get(String(t.id)) || t.avatar || "materials/dispatch avatar.png"; }

async function loadTanodPhoto(t) {
    const id = String(t.id || "");
    if (!t.hasPhoto || !id || tanodPhotoUrls.has(id)) return;
    try {
        const url = URL.createObjectURL(await apiBlob("/tanods/" + encodeURIComponent(id) + "/photo"));
        tanodPhotoUrls.set(id, url);
    } catch (error) {
        if (!error.expired) console.warn("Tanod photo unavailable:", id, error.message);
    }
}

let tnList = [];
let tnTarget = null;
let tnAvailabilityTimer = null;

async function refreshLiveTanodAvailability() {
    if (document.hidden || !sessionStorage.getItem("sagip_token")) return;
    try {
        const latest = await SagipDB.getTanods();
        if (!Array.isArray(latest)) return;
        tnList = latest;
        const onDuty = latest.filter(t => t.status !== "Off-Duty").length;
        const available = latest.filter(t => t.status === "Available").length;
        const deployed = latest.filter(t => t.status === "On-Patrol").length;
        [["tnTotal", latest.length], ["tnOnDuty", onDuty], ["tnAvailable", available], ["tnDeployed", deployed]]
            .forEach(([id, value]) => { const el = tn(id); if (el) el.textContent = value; });
        if (latest.length) {
            availableCount = available;
            SagipStore.onDuty = onDuty;
            updateStatistics();
        }
        if (PAGES.tanods && !PAGES.tanods.classList.contains("hidden")) {
            await renderTanodDirectory(latest);
        }
    } catch (error) {
        if (!error.expired) console.warn("Tanod availability refresh failed:", error.message);
    }
}

function startTanodAvailabilityPolling() {
    clearInterval(tnAvailabilityTimer);
    void refreshLiveTanodAvailability();
    tnAvailabilityTimer = setInterval(refreshLiveTanodAvailability, 10000);
}
// refill a <select> but keep the choice
function fillSelect(select, firstLabel, values) {

    if (!select) return;

    const keep = select.value;

    select.innerHTML = `<option value="all">${firstLabel}</option>` +
        values.map(v => `<option value="${escapeHtml(v)}">${escapeHtml(v)}</option>`).join("");

    if ([...select.options].some(o => o.value === keep)) select.value = keep;

}


// --------------------------------------------------
// SHOW THE DIRECTORY
// --------------------------------------------------

async function renderTanodDirectory(freshList) {

    tnList = freshList || (await SagipDB.getTanods()) || [];
    await Promise.all(tnList.map(loadTanodPhoto));

    const onDuty = tnList.filter(t => t.status !== "Off-Duty").length;
    const available = tnList.filter(t => t.status === "Available").length;
    const deployed = tnList.filter(t => t.status === "On-Patrol").length;

    tn("tnTotal").textContent = tnList.length;
    tn("tnOnDuty").textContent = onDuty;
    tn("tnAvailable").textContent = available;
    tn("tnDeployed").textContent = deployed;

    // keep the dashboard card in step (only once a roster is loaded,
    // so numbers given by SagipComplaints.setTeams() are not wiped)
    if (tnList.length) {
        availableCount = available;
        SagipStore.onDuty = onDuty;
        updateStatistics();
    }

    fillSelect(tn("tnShiftFilter"), "All Shifts", [...new Set(tnList.map(t => t.shift).filter(Boolean))]);
    fillSelect(tn("tnPhaseFilter"), "All Phase", [...new Set(tnList.map(t => t.phase).filter(Boolean))]);

    const search = (tn("tnSearch").value || "").toLowerCase();
    const status = tn("tnStatusFilter").value;
    const shift = tn("tnShiftFilter").value;
    const phase = tn("tnPhaseFilter").value;

    const rows = tnList.filter(t =>
        [t.name, t.role, t.phase].join(" ").toLowerCase().includes(search) &&
        (status === "all" || (status === "active" ? t.status !== "Off-Duty" : t.status === status)) &&
        (shift === "all" || t.shift === shift) &&
        (phase === "all" || t.phase === phase)
    );

    tn("tnBody").innerHTML = rows.map(t => `
        <tr>
            <td><div class="tn-name"><img src="${escapeHtml(tanodAvatar(t))}" alt=""><span>${escapeHtml(t.name)}</span></div></td>
            <td>${escapeHtml(t.role || "—")}</td>
            <td>${escapeHtml(t.phase || "—")}</td>
            <td>${escapeHtml(t.shift || "—")}</td>
            <td><span class="tn-pill ${statusClass(t.status)}">${escapeHtml(statusLabel(t.status).toUpperCase())}</span></td>
            <td>
                <div class="tn-actions">
                    <button type="button" data-toggle="${escapeHtml(t.id)}">Toggle Status</button>
                    <button type="button" data-log="${escapeHtml(t.id)}">View Log</button>
                </div>
            </td>
        </tr>`).join("");

    tn("tnEmpty").classList.toggle("hidden", rows.length > 0);

}

["input", "change"].forEach(type => {
    ["tnSearch", "tnStatusFilter", "tnShiftFilter", "tnPhaseFilter"].forEach(id => {
        tn(id)?.addEventListener(type, renderTanodDirectory);
    });
});


// --------------------------------------------------
// OPEN THE PAGE (the Available Tanods card opens the directory page)
// --------------------------------------------------

function openTanodPage() {

    // close the side panel if it was open
    closeSidePanel();

    showPage("tanods");
    renderTanodDirectory();

}


// --------------------------------------------------
// TOGGLE STATUS POP-UP
// --------------------------------------------------

const tnStatusModal = tn("tnStatusModal");

function closeTnStatus() { tnStatusModal.classList.remove("show"); }

function openTnStatus(t) {

    tnTarget = t;

    tn("tnStAvatar").src = tanodAvatar(t);
    tn("tnStName").textContent = t.name;
    tn("tnStRole").textContent = "Role: " + (t.role || "—");
    tn("tnStCurrent").textContent = statusLabel(t.status).toUpperCase();

    document.querySelectorAll('input[name="tnNewStatus"]').forEach(r => { r.checked = false; });

    const sectors = [...new Set(["Phase 2", "Phase 3", "Poblacion", "Ibayo", "Yakal"].concat(tnList.map(x => x.phase).filter(Boolean)))];

    tn("tnSector").innerHTML = `<option value="">Keep current sector</option>` +
        sectors.map(s => `<option value="${escapeHtml(s)}">${escapeHtml(s)}</option>`).join("");

    tn("tnNote").value = "";
    tn("tnStError").textContent = "";

    tnStatusModal.classList.add("show");

}

tn("tnBody")?.addEventListener("click", event => {

    const toggle = event.target.closest("[data-toggle]");
    const log = event.target.closest("[data-log]");

    if (toggle) {
        const t = tnList.find(x => String(x.id) === toggle.dataset.toggle);
        if (t) openTnStatus(t);
    }

    if (log) {
        const t = tnList.find(x => String(x.id) === log.dataset.log);
        if (t) openTnLog(t);
    }

});

tn("tnStSave")?.addEventListener("click", async () => {

    const chosen = document.querySelector('input[name="tnNewStatus"]:checked');

    if (!chosen) {
        tn("tnStError").textContent = "Please select a new duty status.";
        return;
    }

    try {
        await SagipDB.updateTanodStatus(tnTarget.id, {
            status: chosen.value,
            sector: tn("tnSector").value,
            note: tn("tnNote").value.trim()
        });
    } catch (error) {
        if (!error.expired) tn("tnStError").textContent = "Could not save: " + error.message;
        return;
    }

    logSession(tnTarget.name + " set to " + statusLabel(chosen.value));

    closeTnStatus();
    renderTanodDirectory();

});

tn("tnStCancel")?.addEventListener("click", closeTnStatus);
tn("tnStatusX")?.addEventListener("click", closeTnStatus);

tnStatusModal?.addEventListener("click", e => { if (e.target === tnStatusModal) closeTnStatus(); });


// --------------------------------------------------
// VIEW LOG POP-UP
// --------------------------------------------------

const tnLogModal = tn("tnLogModal");
let tnLogData = { t: null, log: null };

function closeTnLog() { tnLogModal.classList.remove("show"); }

async function openTnLog(t) {

    const log = (await SagipDB.getTanodLog(t.id)) || { stats: {}, entries: [] };
    const stats = log.stats || {};
    const entries = log.entries || [];

    tnLogData = { t, log };

    tn("tnLgAvatar").src = tanodAvatar(t);
    tn("tnLgName").textContent = t.name;
    tn("tnLgRole").textContent = "Role: " + (t.role || "—");
    tn("tnLgShift").textContent = t.shift || "—";
    tn("tnLgDispatches").textContent = stats.dispatchesToday ?? 0;
    tn("tnLgArrival").textContent = stats.avgArrival || "—";
    tn("tnLgMonthly").textContent = stats.monthly ?? 0;

    tn("tnLgTrail").innerHTML = entries.length
        ? entries.map(e => `
            <div class="tn-trail-row">
                <time>${escapeHtml(e.time)}</time>
                <div><b>${escapeHtml(e.title)}</b>${escapeHtml(e.detail || "")}</div>
            </div>`).join("")
        : `<p class="tn-trail-empty">No activity recorded yet.</p>`;

    tnLogModal.classList.add("show");

}

tn("tnLgClose")?.addEventListener("click", closeTnLog);
tn("tnLogX")?.addEventListener("click", closeTnLog);


tnLogModal?.addEventListener("click", e => { if (e.target === tnLogModal) closeTnLog(); });

tn("tnLgExport")?.addEventListener("click", () => {

    const { t, log } = tnLogData;
    if (!t) return;

    const w = window.open("", "_blank");

    if (!w) {
        showMessage("Pop-up Blocked", "Allow pop-ups to print or save the log as a PDF.");
        return;
    }

    const esc = escapeHtml;
    const stats = log.stats || {};

    const rows = (log.entries || []).map(e =>
        `<tr><td>${esc(e.time)}</td><td><b>${esc(e.title)}</b><br>${esc(e.detail || "")}</td></tr>`
    ).join("") || `<tr><td colspan="2">No activity recorded.</td></tr>`;

    w.document.write(
        `<!doctype html><html><head><meta charset="utf-8"><title>Responder Log</title><style>` +
        `body{font-family:Arial,sans-serif;padding:36px;color:#222;max-width:800px;margin:auto}` +
        `h1{color:#ff5b32;font-size:22px;margin:0 0 4px}p{color:#666;margin:2px 0}` +
        `table{border-collapse:collapse;width:100%;margin-top:18px}` +
        `td{border:1px solid #ddd;padding:9px;font-size:13px;vertical-align:top}td:first-child{width:90px}` +
        `</style></head><body><h1>Responder Shift &amp; Dispatch Log</h1>` +
        `<p><b>${esc(t.name)}</b> • ${esc(t.role || "")}</p><p>Shift: ${esc(t.shift || "—")}</p>` +
        `<p>Dispatches today: ${esc(stats.dispatchesToday ?? 0)} • Avg arrival: ${esc(stats.avgArrival || "—")} • Monthly: ${esc(stats.monthly ?? 0)}</p>` +
        `<table>${rows}</table><script>window.onload=()=>window.print()<\/script></body></html>`
    );

    w.document.close();

});


// ==================================================
// 16. SIDE PANELS + RESIDENT MESSAGES (INBOX / CHAT)
// ==================================================
// The data comes from SagipDB (section 3).


// --------------------------------------------------
// A. REAL-TIME HOOK  (CO-MEMBER: CALL THIS WHEN A RESIDENT MESSAGE ARRIVES)
// --------------------------------------------------
// The conversations live in the database (report_messages). The dashboard asks the
// server for news every 15 seconds (pollMessages). A real-time push can call
// SagipInbox.receive() to refresh right away.

window.SagipInbox = {

    async receive() {
        await pollMessages();
    }

};

let lastUnread = null;   // unread number of every conversation at the previous check

// reload the conversations and beep when a resident wrote a new message
async function pollMessages() {

    if (!sessionStorage.getItem("sagip_token")) return;

    await SagipDB.syncThreads();

    const threads = await SagipDB.getThreads();

    if (lastUnread) {

        const gotNew = threads.some(t =>
            t.unread > (lastUnread[t.id] || 0) &&
            !(panelState === "chat" && currentThreadId === t.id)
        );

        // resident chat message alert
        if (gotNew && consoleSettings.soundChat) beep(CHAT_SOUND);

    }

    lastUnread = Object.fromEntries(threads.map(t => [t.id, t.unread]));

    await refreshMessageBadge();

    if (panelState === "inbox") renderInbox();
    else if (panelState === "chat" && currentThreadId) openThread(currentThreadId, true);

}


// --------------------------------------------------
// B. PANEL ELEMENTS + STATE
// --------------------------------------------------

const sidePanelOverlay = document.getElementById("sidePanelOverlay");
const sidePanelTitle = document.getElementById("sidePanelTitle");
const sidePanelBody = document.getElementById("sidePanelBody");
const sidePanelBack = document.getElementById("sidePanelBack");

let panelState = null;   // "unassigned" | "active" | "resolved" | "inbox" | "chat"
let currentThreadId = null;


// --------------------------------------------------
// C. OPEN / CLOSE PANEL
// --------------------------------------------------

function setActiveStatCard(name) {
    document.querySelectorAll(".stat-card[data-panel]").forEach(card => {
        card.classList.toggle("nav-active", card.dataset.panel === name);
    });
}

function closeSidePanel() {
    sidePanelOverlay?.classList.remove("show");
    setActiveStatCard(null);
    panelState = null;
    currentThreadId = null;
}

async function openSidePanel(name) {

    setActiveStatCard(name);
    sidePanelOverlay.classList.add("show");
    currentThreadId = null;
    sidePanelBack.classList.add("hidden");

    if (name === "messages") {
        panelState = "inbox";
        await renderInbox();
        return;
    }

    panelState = name;

    if (name === "unassigned") await renderUnassigned();
    if (name === "active") await renderActive();
    if (name === "resolved") await renderResolved();

}


// --------------------------------------------------
// D. STAT CARD CLICKS
// --------------------------------------------------

// the Available Tanods card opens the directory page instead of the side panel
function openStatCard(name) {
    if (name === "tanods") openTanodPage();
    else openSidePanel(name);
}

document.querySelectorAll(".stat-card[data-panel]").forEach(card => {

    card.addEventListener("click", () => openStatCard(card.dataset.panel));

    card.addEventListener("keydown", event => {
        if (event.key === "Enter" || event.key === " ") {
            event.preventDefault();
            openStatCard(card.dataset.panel);
        }
    });

});

document.getElementById("sidePanelX")?.addEventListener("click", closeSidePanel);
document.getElementById("sidePanelClose")?.addEventListener("click", closeSidePanel);

sidePanelOverlay?.addEventListener("click", event => {
    if (event.target === sidePanelOverlay) closeSidePanel();
});

sidePanelBack?.addEventListener("click", () => {
    panelState = "inbox";
    currentThreadId = null;
    sidePanelBack.classList.add("hidden");
    renderInbox();
});


// --------------------------------------------------
// E. SIMPLE LIST PANELS
// --------------------------------------------------

async function renderUnassigned() {

    sidePanelTitle.textContent = "Unassigned Complaints";

    const list = await SagipDB.getUnassignedComplaints();

    sidePanelBody.innerHTML = `<div class="side-scroll">` + (list.length
        ? list.map(c => `
            <div class="side-item">
                <div class="side-item-top">
                    <strong class="side-ref">${escapeHtml(c.reference)}</strong>
                    <span class="side-tag">${escapeHtml(c.urgency)}</span>
                </div>
                <p>${escapeHtml(c.report)}</p>
                <small>Resident: ${escapeHtml(c.resident)} • ${escapeHtml(c.location)}</small>
                <button class="side-action-btn" data-dispatch="${escapeHtml(c.reference)}" type="button">Select to Dispatch</button>
            </div>`).join("")
        : emptyState("No unassigned complaints.")) + `</div>`;

}

async function renderActive() {

    sidePanelTitle.textContent = "Active Dispatches";

    const list = await SagipDB.getActiveDispatches();

    sidePanelBody.innerHTML = `<div class="side-scroll">` + (list.length
        ? list.map(r => `
            <div class="side-item">
                <div class="side-item-top">
                    <strong class="side-ref">${escapeHtml(r.reference)}</strong>
                    <span class="side-tag">${escapeHtml(r.status)}</span>
                </div>
                <p>${escapeHtml(r.incident)}</p>
                <small>${escapeHtml(r.unit)} • ${escapeHtml(r.phase)} • ETA: ${escapeHtml(r.eta || "Pending")}</small>
            </div>`).join("")
        : emptyState("No active dispatches.")) +
        `<button class="side-action-btn solid" id="openDispatchesPageFromPanel" type="button">Open full Dispatches page</button></div>`;

}

async function renderResolved() {

    sidePanelTitle.textContent = "Resolved Today";

    const list = await SagipDB.getResolvedToday();

    sidePanelBody.innerHTML = `<div class="side-scroll">` + (list.length
        ? list.map(r => `
            <div class="side-item">
                <div class="side-item-top">
                    <strong class="side-ref">${escapeHtml(r.reference)}</strong>
                    <span class="side-tag green">RESOLVED</span>
                </div>
                <p>${escapeHtml(r.incident)}</p>
                <small>Resident: ${escapeHtml(r.resident)} • ${escapeHtml(r.time)}</small>
            </div>`).join("")
        : emptyState("Nothing resolved yet today.")) + `</div>`;

}

// Buttons inside the panel body (event delegation)
sidePanelBody?.addEventListener("click", event => {

    const dispatchBtn = event.target.closest("[data-dispatch]");

    if (dispatchBtn) {
        const ref = dispatchBtn.dataset.dispatch;
        closeSidePanel();
        openDispatchPanel(ref);
        return;
    }

    if (event.target.closest("#openDispatchesPageFromPanel")) {
        closeSidePanel();
        document.getElementById("dispatchesBtn")?.click();
        return;
    }

    const threadBtn = event.target.closest("[data-thread]");

    if (threadBtn) {
        openThread(threadBtn.dataset.thread);
        return;
    }

    const statusBtn = event.target.closest("[data-status-msg]");

    if (statusBtn && currentThreadId) {
        sendChatMessage({ text: statusBtn.dataset.statusMsg });
    }

});


// --------------------------------------------------
// F. RESIDENT MESSAGES: INBOX
// --------------------------------------------------

async function refreshMessageBadge() {

    const threads = await SagipDB.getThreads();
    const unreadTotal = threads.reduce((sum, t) => sum + (t.unread || 0), 0);
    const unreadThreads = threads.filter(t => t.unread > 0).length;

    const countEl = document.getElementById("residentMsgCount");
    const subEl = document.getElementById("residentMsgSub");

    if (countEl) countEl.textContent = unreadTotal;

    if (subEl) {
        subEl.textContent = unreadThreads
            ? unreadThreads + (unreadThreads === 1 ? " thread" : " threads") + " waiting"
            : "No unread messages";
    }

}

async function renderInbox() {

    const threads = await SagipDB.getThreads();

    sidePanelTitle.textContent = "Resident Messages (" + threads.length + " Threads)";

    sidePanelBody.innerHTML = `<div class="side-scroll">` + (threads.length
        ? threads.map(t => `
            <button class="thread-item ${t.unread ? "unread" : ""}" data-thread="${escapeHtml(t.id)}" type="button">
                <img class="thread-avatar-img" src="${escapeHtml(t.avatar || "materials/resident icon 1.png")}" alt="">
                <span class="thread-name">${escapeHtml(t.resident)}</span>
                ${t.unread ? `<span class="thread-badge">${t.unread}</span>` : ""}
            </button>`).join("")
        : emptyState("No resident messages yet.")) + `</div>`;

    refreshMessageBadge();

}


// --------------------------------------------------
// G. RESIDENT MESSAGES: CHAT (MESSENGER STYLE)
// --------------------------------------------------

const STATUS_REPLIES = [
    { label: "Tanod Dispatched",    text: "Status update: Tanod units have been dispatched to your location." },
    { label: "On-Site Arrival",     text: "Status update: Our Tanod unit has arrived on-site." },
    { label: "Need Exact Landmark", text: "Please send the exact landmark or address so our unit can find you faster." }
];

// time shown under a message (with the date when it is not from today)
function chatTime(ms) {

    const d = new Date(ms);

    const time = d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });

    return d.toDateString() === new Date().toDateString()
        ? time
        : d.toLocaleDateString("en-US", { month: "short", day: "numeric" }) + ", " + time;

}

// Cache object URLs by attachment ID while the dashboard is open.
const chatImages = new Map();
window.addEventListener("pagehide", event => {
    if (event.persisted) return;
    for (const url of chatImages.values()) URL.revokeObjectURL(url);
    chatImages.clear();
});

// load the photos of the open conversation (they need the login header)
async function hydrateChatImages(root = "#chatMessages") {

    const images = [...document.querySelectorAll(root + " [data-attachment]")];

    for (const img of images) {

        const id = img.dataset.attachment;

        try {

            if (!chatImages.has(id)) {
                const blob = await apiBlob("/attachments/" + encodeURIComponent(id));
                chatImages.set(id, URL.createObjectURL(blob));
            }

            const url = chatImages.get(id);

            if (!img.isConnected) continue;
            if (img instanceof HTMLAnchorElement) {
                img.href = url;
            } else {
                img.src = url;
                if (img instanceof HTMLImageElement) {
                    img.style.cursor = "pointer";
                    img.onclick = () => window.open(url, "_blank", "noopener");
                }
            }

        } catch (error) {

            if (error.expired) return;

            console.error("Could not load the photo:", error);
            img.alt = "Photo could not be loaded";

        }

    }

}

function chatAttachment(message) {
    if (!message.attachmentId || !message.attachmentType) return "";
    const id = escapeHtml(message.attachmentId);
    const name = escapeHtml(message.attachmentName || "Attachment");
    if (message.attachmentType.startsWith("image/")) {
        return `<img class="chat-image" data-attachment="${id}" alt="${name}">`;
    }
    if (message.attachmentType.startsWith("video/")) {
        return `<video class="chat-image" data-attachment="${id}" controls playsinline preload="metadata"></video>`;
    }
    return `<a data-attachment="${id}" download="${name}">${name}</a>`;
}

function messageBubble(m) {

    const mine = m.from === "officer";

    return `
        <div class="chat-row ${mine ? "mine" : "theirs"}">
            <div class="chat-bubble">
                <span class="chat-who"><small>${escapeHtml(m.time)}</small></span>
                ${m.text ? `<span class="chat-text">${escapeHtml(m.text)}</span>` : ""}
                ${chatAttachment(m)}
                ${mine && m.readByResident ? "<small>Seen</small>" : ""}
            </div>
        </div>`;

}

let chatShown = { thread: null, signature: "" };   // what the chat panel is showing now

async function openThread(threadId, keepScroll = false) {

    const threads = await SagipDB.getThreads();
    const thread = threads.find(t => t.id === threadId);
    if (!thread) return;

    // opening the conversation marks the resident's messages as read
    if (!keepScroll || thread.unread > 0) {

        try {
            await SagipDB.markThreadRead(threadId);
        } catch (error) {
            if (error.expired) return;
            console.error("Could not mark the messages as read:", error);
        }

        refreshMessageBadge();

    }

    let messages;

    try {
        messages = await SagipDB.getMessages(threadId);
    } catch (error) {

        if (!error.expired) {
            console.error("Could not load the messages:", error);
            if (!keepScroll) showMessage("Could not open the conversation", error.message);
        }

        return;

    }

    // the panel was closed (or changed) while the messages were loading
    if (keepScroll && (panelState !== "chat" || currentThreadId !== threadId)) return;

    // nothing new in the open conversation: leave the panel as it is
    const signature = JSON.stringify(messages.map(item => [item.id, item.readByResident]));
    if (keepScroll && chatShown.thread === threadId && chatShown.signature === signature) return;

    const previousBox = document.getElementById("chatMessages");
    const scrollTop = previousBox?.scrollTop || 0;
    const atBottom = !keepScroll || !previousBox ||
    previousBox.scrollHeight - previousBox.clientHeight - scrollTop < 32;

    // keep what the officer was typing
    const typing = document.getElementById("chatInput");
    const draft = typing && chatShown.thread === threadId ? typing.value : "";
    const hadFocus = Boolean(typing) && document.activeElement === typing;

    panelState = "chat";
    currentThreadId = threadId;
    chatShown = { thread: threadId, signature };

    sidePanelTitle.textContent = "Resident: " + thread.resident;
    sidePanelBack.classList.remove("hidden");

    sidePanelBody.innerHTML = `
        <div class="chat-view">
        <div class="chat-ticket">Ticket ${escapeHtml(thread.ticket)} • ${escapeHtml(thread.subject)}</div>

            <div class="chat-messages" id="chatMessages">
                ${messages.length ? messages.map(messageBubble).join("") : emptyState("No messages yet. Say hello to the resident.")}
            </div>

            <div class="chat-quick">
                ${STATUS_REPLIES.map(s => `<button type="button" data-status-msg="${escapeHtml(s.text)}">${escapeHtml(s.label)}</button>`).join("")}
            </div>

            <div class="chat-composer">
                <input type="text" id="chatInput" placeholder="Message" autocomplete="off" maxlength="2000">
                <button type="button" id="chatSendBtn" class="chat-send">Send</button>
                <label class="chat-attach" title="Attach file">
                    🖼
                    <input type="file" id="chatFile" accept="image/jpeg,image/png,image/gif,image/webp,video/mp4,video/webm,video/quicktime,.pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.txt,.csv,.zip" hidden>
                </label>
            </div>
        </div>`;

    const box = document.getElementById("chatMessages");
    if (box) box.scrollTop = atBottom ? box.scrollHeight : scrollTop;

    hydrateChatImages();

    const input = document.getElementById("chatInput");

    if (draft) input.value = draft;
    if (hadFocus) input.focus();

    document.getElementById("chatSendBtn").addEventListener("click", sendTypedMessage);

    input.addEventListener("keydown", event => {
        if (event.key === "Enter") {
            event.preventDefault();
            sendTypedMessage();
        }
    });

    document.getElementById("chatFile").addEventListener("change", async event => {

        const file = event.target.files[0];
        event.target.value = "";

        // the photo is saved in the database (report_attachments) and sent to the resident
        if (file) await sendChatAttachment(file);

    });

}

// send a photo; whatever is typed in the message box becomes its caption
async function sendChatAttachment(file) {

    if (!currentThreadId) return;

    if (file.size > 10 * 1024 * 1024) {
        showMessage("File not sent", "The attachment limit is 10 MB.");
        return;
    }

    const input = document.getElementById("chatInput");
    const caption = input ? input.value.trim() : "";

    try {
        await SagipDB.sendAttachment(currentThreadId, file, caption);
    } catch (error) {

        if (!error.expired) {
            console.error("Could not send the attachment:", error);
            showMessage("File not sent", error.message);
        }

        return;

    }

    if (input) input.value = "";

    await openThread(currentThreadId);

}

async function sendTypedMessage() {

    const input = document.getElementById("chatInput");
    const text = input.value.trim();

    if (!text) return;

    input.value = "";

    const sent = await sendChatMessage({ text });

    // the message was not sent: give the text back so it is not lost
    if (!sent) {
        const again = document.getElementById("chatInput");
        if (again && !again.value) again.value = text;
    }

}

async function sendChatMessage(payload) {

    if (!currentThreadId) return false;

    try {
        await SagipDB.sendMessage(currentThreadId, payload);
    } catch (error) {

        if (!error.expired) {
            console.error("Could not send the message:", error);
            showMessage("Message not sent", error.message);
        }

        return false;

    }

    await openThread(currentThreadId);

    document.getElementById("chatInput")?.focus();

    return true;

}

// Sends a status message from the dispatcher to the resident of a complaint
// (saved in report_messages, so the resident sees it in their app too)
async function notifyResident(ref, text) {

    if (!complaintData[ref]) return;

    try {
        await SagipDB.sendMessage(ref, { text });
    } catch (error) {
        if (!error.expired) console.error("Could not message the resident:", error);
        return;
    }

    if (panelState === "chat" && currentThreadId === ref) openThread(ref, true);

}


// ==================================================
// 17. PROFILE PAGE (DETAILS + SESSION LOG)
// ==================================================
// The data comes from SagipDB (section 3).

async function renderProfile() {

    const p = (await SagipDB.getDispatcherProfile()) || {};
    const name = p.name || getCurrentDispatcherId();

    const set = (id, value) => {
        const el = document.getElementById(id);
        if (el) el.textContent = value || "—";
    };

    set("pfName", name);
    set("pfRoleSub", p.role);
    set("pfRole", p.role);
    set("pfShift", p.shift);
    set("pfContact", p.contact);

    const nameEl = document.getElementById("pfName");
    if (nameEl) nameEl.dataset.name = name;

    const avatar = document.getElementById("pfAvatar");
    if (avatar && p.avatar) avatar.src = p.avatar;

    const duty = document.getElementById("pfDuty");
    if (duty) duty.checked = Boolean(p.onDuty);

    await renderSessionLog();

}

async function renderSessionLog() {

    const body = document.getElementById("pfLogBody");
    if (!body) return;

    const today = new Date().toDateString();
    const log = (await SagipDB.getSessionLog()).filter(e => new Date(e.ts).toDateString() === today);

    body.innerHTML = log.length
        ? log.map(e => `
            <tr>
                <td>${escapeHtml(e.time)}</td>
                <td>${escapeHtml(e.action)}</td>
                <td>${escapeHtml(e.name)}</td>
            </tr>`).join("")
        : `<tr><td class="pf-empty" colspan="3">No activity yet today.</td></tr>`;

}

// open profile
document.getElementById("profileBtn")?.addEventListener("click", () => {
    showPage("profile");
    renderProfile();
});

// the avatars (top bar and dispatcher bar) open the Profile page
["topAvatar", "userInitials"].forEach(id => {

    const el = document.getElementById(id);
    if (!el) return;

    el.setAttribute("role", "button");
    el.tabIndex = 0;
    el.title = "Open profile";

    el.addEventListener("click", () => document.getElementById("profileBtn")?.click());
    el.addEventListener("keydown", event => {
        if (event.key === "Enter" || event.key === " ") {
            event.preventDefault();
            document.getElementById("profileBtn")?.click();
        }
    });

});

// --------------------------------------------------
// DUTY SWITCH + EXPORT LOG
// --------------------------------------------------

document.getElementById("pfDuty")?.addEventListener("change", async event => {

    const onDuty = event.target.checked;

    try {
        await SagipDB.setDutyStatus(onDuty);
    } catch (error) {

        event.target.checked = !onDuty;

        if (!error.expired) {
            console.error("Could not save the duty status:", error);
            showMessage("Could not save", "The duty status was not saved: " + error.message);
        }

        return;

    }

    await logSession(onDuty ? "Went on duty" : "Went off duty");
    renderSessionLog();

});

document.getElementById("pfExportLog")?.addEventListener("click", async () => {

    const today = new Date().toDateString();
    const log = (await SagipDB.getSessionLog()).filter(e => new Date(e.ts).toDateString() === today);

    const rows = [["Time", "Action", "Name"]]
        .concat(log.map(e => [e.time, e.action, e.name]));

    downloadTextFile(
        rows.map(row => row.map(csvEscape).join(",")).join("\r\n"),
        "sagip-session-log.csv",
        "text/csv;charset=utf-8"
    );

});


// ==================================================
// 18. DISPATCH CONSOLE SETTINGS
// ==================================================
// The data comes from SagipDB (section 3).

const stEl = id => document.getElementById(id);

// --------------------------------------------------
// SHOW THE SETTINGS ON THE PAGE
// --------------------------------------------------

function applySettingsToUI() {

    if (stEl("stSoundNew")) stEl("stSoundNew").checked = consoleSettings.soundNew;
    if (stEl("stSoundChat")) stEl("stSoundChat").checked = consoleSettings.soundChat;
    if (stEl("stSlaOn")) stEl("stSlaOn").checked = consoleSettings.slaOn;
    if (stEl("stSlaSelect")) {
        stEl("stSlaSelect").value = String(consoleSettings.slaMinutes);
        stEl("stSlaSelect").disabled = !consoleSettings.slaOn;
    }
    if (stEl("stAutoStamp")) stEl("stAutoStamp").checked = consoleSettings.autoStamp;
    if (stEl("stAutoArchive")) stEl("stAutoArchive").checked = consoleSettings.autoArchive;

}

function saveSetting(key, value) {
    consoleSettings[key] = value;
    SagipDB.saveSettings(consoleSettings);
}

// open settings
document.getElementById("settingsBtn")?.addEventListener("click", () => {
    applySettingsToUI();
    showPage("settings");
});


// --------------------------------------------------
// SOUND ALERTS
// --------------------------------------------------

let alertAudio = null;
let muteChatSound = false;

const COMPLAINT_SOUND = [880, 1175];
const CHAT_SOUND = [660];

function beep(notes) {

    try {

        alertAudio = alertAudio || new (window.AudioContext || window.webkitAudioContext)();
        alertAudio.resume?.();

        const start = alertAudio.currentTime;

        notes.forEach((freq, i) => {

            const osc = alertAudio.createOscillator();
            const gain = alertAudio.createGain();
            const t = start + i * 0.18;

            osc.type = "sine";
            osc.frequency.value = freq;

            gain.gain.setValueAtTime(0.0001, t);
            gain.gain.exponentialRampToValueAtTime(0.25, t + 0.02);
            gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.16);

            osc.connect(gain);
            gain.connect(alertAudio.destination);

            osc.start(t);
            osc.stop(t + 0.18);

        });

    } catch (error) { /* sound is optional */ }

}

stEl("stSoundNew")?.addEventListener("change", e => {
    saveSetting("soundNew", e.target.checked);
    if (e.target.checked) beep(COMPLAINT_SOUND);   // preview
});

stEl("stSoundChat")?.addEventListener("change", e => {
    saveSetting("soundChat", e.target.checked);
    if (e.target.checked) beep(CHAT_SOUND);        // preview
});


// --------------------------------------------------
// OFFICER AUDIT STAMP
// --------------------------------------------------

stEl("stAutoStamp")?.addEventListener("change", e => saveSetting("autoStamp", e.target.checked));


// --------------------------------------------------
// TARGET RESPONSE TIME (SLA)
// --------------------------------------------------

stEl("stSlaOn")?.addEventListener("change", e => {
    saveSetting("slaOn", e.target.checked);
    if (stEl("stSlaSelect")) stEl("stSlaSelect").disabled = !e.target.checked;
    checkSla();
});

stEl("stSlaSelect")?.addEventListener("change", e => {
    saveSetting("slaMinutes", Number(e.target.value));
    checkSla();
});


// --------------------------------------------------
// AUTO-ARCHIVE RESOLVED TICKETS (24h)
// (the hold logic is in addArchiveRow, section 12)
// --------------------------------------------------

stEl("stAutoArchive")?.addEventListener("change", e => {
    saveSetting("autoArchive", e.target.checked);
    if (e.target.checked) releaseHeldTickets(true);
});


// ==================================================
// 19. CONFIRM SIGN OUT & END SHIFT
// ==================================================
// The data comes from SagipDB (section 3).

const soModal = document.getElementById("signoutModal");
const soHandover = document.getElementById("soHandover");
const soCheck = document.getElementById("soCheck");
const soError = document.getElementById("soError");

let soOfficerName = "";
let soNeedsHandover = false;

function soUpdateNote() {

    const chosen = soHandover?.selectedOptions?.[0];
    const to = chosen && chosen.value && chosen.value !== "__none" ? chosen.text : "the incoming officer";

    const note = document.getElementById("soNote");
    if (!note) return;

    note.textContent =
        "Ending your shift requires careful handover to ensure all unassigned complaints (" +
        unassignedCount + " pending) are covered and dispatch accuracy is maintained. " +
        "The log will tag: 'Handover complete from " + soOfficerName + " to " + to + "'.";

}

async function openSignOutModal() {

    const profile = (await SagipDB.getDispatcherProfile?.()) || {};
    soOfficerName = profile.name || getCurrentDispatcherId();

    const activeNow = activeDispatchRecords.filter(r => !r.closed && !r.resolved).length;

    document.getElementById("soOfficer").textContent =
        "Officer: " + soOfficerName + (profile.role ? " (" + profile.role + ")" : "");

    document.getElementById("soResolved").textContent = resolvedCount;
    document.getElementById("soActive").textContent = activeNow;

    soNeedsHandover = activeNow > 0 || unassignedCount > 0;

    // fill the handover list (officers other than this dispatcher)
    const officers = ((await SagipDB.getHandoverOfficers()) || []).filter(o => o.name !== soOfficerName);

    soHandover.innerHTML = `<option value="">Officer</option>` +
        (officers.length
            ? officers.map(o => `<option value="${escapeHtml(o.id ?? o.name)}">${escapeHtml(o.name)}</option>`).join("")
            : `<option value="__none">No other officer on duty</option>`);

    soCheck.checked = false;
    soError.textContent = "";
    document.getElementById("soConfirmBtn").disabled = false;
    soUpdateNote();

    soModal.classList.add("show");

}

function closeSignOutModal() {
    soModal?.classList.remove("show");
}

// the Sign out button only opens the confirmation; the sign-out itself runs after confirming
document.getElementById("signoutBtn")?.addEventListener("click", openSignOutModal);

// the actual sign-out (runs only after confirming)
function performSignOut() {

    clearInterval(tnAvailabilityTimer);
    tnAvailabilityTimer = null;
    sessionStorage.removeItem("sagip_dispatch_logged_in");
    sessionStorage.removeItem("sagip_dispatch_user");
    sessionStorage.removeItem("sagip_token");

    lastUnread = null;
    SagipDB._threads = [];
    SagipDB._profile = null;
    if (SagipDB._profilePhotoUrl) URL.revokeObjectURL(SagipDB._profilePhotoUrl);
    SagipDB._profilePhotoUrl = null;
    tanodPhotoUrls.forEach(url => URL.revokeObjectURL(url));
    tanodPhotoUrls.clear();
    ["topAvatar", "userInitials"].forEach(id => {
        const avatar = document.getElementById(id);
        if (avatar) { avatar.style.backgroundImage = ""; avatar.textContent = getCurrentDispatcherId().substring(0, 2).toUpperCase(); }
    });

    chatImages.forEach(url => URL.revokeObjectURL(url));
    chatImages.clear();

    closeSidePanel();

    dashboardPage?.classList.add("hidden");
    loginPage?.classList.remove("hidden");

    if (passwordInput) passwordInput.value = "";

    if (loginButton) {
        loginButton.disabled = false;
        loginButton.textContent = "Login";
    }

    if (messageBox) {
        messageBox.textContent = "";
        messageBox.className = "message";
    }

    const rememberedId = localStorage.getItem("sagip_dispatch_id");

    if (dispatchInput) dispatchInput.value = rememberedId || "";
    if (rememberCheckbox) rememberCheckbox.checked = Boolean(rememberedId);

    window.scrollTo({ top: 0, behavior: "smooth" });

}

soHandover?.addEventListener("change", soUpdateNote);

document.getElementById("soCloseBtn")?.addEventListener("click", closeSignOutModal);

soModal?.addEventListener("click", event => {
    if (event.target === soModal) closeSignOutModal();
});

document.getElementById("soConfirmBtn")?.addEventListener("click", async () => {

    if (soNeedsHandover && !soHandover.value) {
        soError.textContent = "Please select the handover desk officer.";
        return;
    }

    if (!soCheck.checked) {
        soError.textContent = "Please confirm that all active tickets are accounted for.";
        return;
    }

    // a second click while the handover is being saved must not save it twice
    const confirmBtn = document.getElementById("soConfirmBtn");

    if (confirmBtn.disabled) return;
    confirmBtn.disabled = true;

    const hasOfficer = soHandover.value && soHandover.value !== "__none";
    const to = hasOfficer ? soHandover.selectedOptions[0].text : "";

    const handover = {
        from: soOfficerName,
        to: to,
        toId: hasOfficer ? soHandover.value : null,
        resolved: resolvedCount,
        activeHandedOver: activeDispatchRecords.filter(r => !r.closed && !r.resolved).length,
        unassigned: unassignedCount,
        at: Date.now()
    };

    // the handover must be saved before the shift ends
    try {
        await SagipDB.recordHandover(handover);
    } catch (error) {

        if (error.expired) return;

        console.error("Could not save the handover:", error);
        soError.textContent = "The handover could not be saved: " + error.message;
        confirmBtn.disabled = false;

        return;

    }

    logSession("Handover complete" + (to ? " to " + to : "") + " / Signed out");

    closeSignOutModal();
    performSignOut();

});


// ==================================================
// 20. START-UP AND TIMERS
// ==================================================

// close the open pop-up / panel with the Escape key
document.addEventListener("keydown", event => {

    if (event.key !== "Escape") return;

    if (sidePanelOverlay?.classList.contains("show")) closeSidePanel();
    if (soModal?.classList.contains("show")) closeSignOutModal();

    closeTnStatus();
    closeTnLog();
    closeRecordModal();
    closeFullReportModal();

});

// ---------- lock the page while a pop-up is open ----------

const POPUP_SELECTOR = [
    ".modal-overlay.show",
    ".deployment-overlay.show",
    ".escalation-overlay.show",
    ".message-modal-overlay.show",
    ".side-overlay.show",
    ".tn-overlay.show",
    ".so-overlay.show",
    ".rec-overlay.show",
    ".dispatch-saving-overlay",
    "dialog[open]"
].join(",");

function syncScrollLock() {
    document.documentElement.classList.toggle(
        "modal-open",
        Boolean(document.querySelector(POPUP_SELECTOR))
    );
}

// a pop-up opens or closes (class "show" / attribute "open" changes)
new MutationObserver(syncScrollLock).observe(document.body, {
    subtree: true,
    attributes: true,
    attributeFilter: ["class", "open"]
});

// the "Saving dispatch…" overlay is added to / removed from the body
new MutationObserver(syncScrollLock).observe(document.body, { childList: true });

syncScrollLock();

// load the saved console settings
loadSettings();

// first draw of every screen (all start empty until the database fills them)
updateDateTime();
renderAnalytics("Today");
renderActiveDispatches();
renderTanodDirectory();   // loads the numbers for the dashboard card
refreshMessageBadge();
updateStatistics();
filterArchiveRecords();

// restore the session after a page refresh
if (sessionStorage.getItem("sagip_dispatch_logged_in") === "true") {
    showDashboard(sessionStorage.getItem("sagip_dispatch_user") || "");
}

// every 15 seconds: new complaints and new resident messages
setInterval(pollLive, 15000);

// every 30 seconds
setInterval(checkSla, 30000);

// every minute
setInterval(() => {

    updateDateTime();

    document.querySelectorAll(".complaint-meta small[data-received]").forEach(el => {
        el.textContent = timeAgo(Number(el.dataset.received));
    });

    updateStatistics();
    renderAnalytics();
    releaseHeldTickets(false);

    // keep the elapsed time fresh while the page is open
    if (dispatchesPage && !dispatchesPage.classList.contains("hidden")) renderActiveDispatches();

}, 60000);


// ==================================================
// END OF SAGIP LOKAL DISPATCHER SCRIPT
// ==================================================
