const HOME_REPORTS = [];

function escapeHTML(value) {
    return String(value ?? "").replace(/[&<>"']/g, character => ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&#039;"
    })[character]);
}

function getConversationPreview(report) {
    const attachmentLabels = {
        image: "Photo",
        video: "Video"
    };
    const translate = text => window.SagipLanguage?.translate(text) ?? text;
    const lastText = report.lastMessage || "";
    const lastPreview = report.lastAttachmentType &&
        (!lastText || lastText.startsWith("Attachment:") || lastText === "📷 Photo")
        ? translate(attachmentLabels[report.lastAttachmentType.split("/")[0]] || "Attachment") +
            (report.lastAttachmentName ? " · " + report.lastAttachmentName : "")
        : lastText;

    if (report.lastMessageSenderRole === "resident" || report.lastMessageStatus === "my_reply") {
        return `${translate("You")}: ${lastPreview || translate("My reply")}`;
    }

    return lastPreview || translate(report.status || "Status unavailable");
}

let renderedReports;
const conversationTime = new Intl.DateTimeFormat("en-PH", {
    hour: "numeric", minute: "2-digit", timeZone: "Asia/Manila"
});

function renderReports() {
    if (renderedReports === undefined) return;
    const searchInput = document.getElementById("search-input");
    const container = document.getElementById("reports-container");
    const emptyState = document.getElementById("home-empty-state");
    if (!searchInput || !container || !emptyState) return;
    container.removeAttribute("aria-busy");

    const query = searchInput.value.trim().toLocaleLowerCase("en-PH");
    const matches = HOME_REPORTS.filter(report => [
        report.reference,
        report.category,
        report.address,
        report.status,
        report.description,
        SagipApi.dispatcherName(report.dispatcherName),
        window.SagipLanguage?.translate(report.category),
        window.SagipLanguage?.translate(report.status)
    ].join(" ").toLocaleLowerCase("en-PH").includes(query));

    emptyState.hidden = matches.length > 0;
    container.hidden = matches.length === 0;
    if (matches.length === 0) {
        const message = emptyState.querySelector("p");
        if (message) message.textContent = HOME_REPORTS.length && query
            ? "No matching complaint reports."
            : "You have no complaint reports yet. Tap 'Create a Complaint' to submit one.";
        container.replaceChildren();
        return;
    }

    const scrollTop = container.scrollTop;
    const focused = container.contains(document.activeElement) ? document.activeElement.dataset.conversation : undefined;
    container.innerHTML = matches.map(report => `
        <a class="report-item${Number(report.unreadCount) > 0 ? " is-unread" : ""}" data-conversation="${escapeHTML(report.id)}" href="chat.html?id=${encodeURIComponent(report.id)}">
            
            <span class="conversation-avatar" aria-hidden="true">
                <img src="${escapeHTML(SagipApi.dispatcherAvatar(report.dispatcherAvatar))}" alt="" data-dispatcher-avatar referrerpolicy="no-referrer">
            </span>

            <span class="conversation-copy">
                <strong>${escapeHTML(SagipApi.dispatcherName(report.dispatcherName))}</strong>
                <span class="conversation-preview" data-no-translate>${escapeHTML(getConversationPreview(report))}</span>
            </span>
            <span class="conversation-meta">
                <time>${escapeHTML(conversationTime.format(new Date(report.lastMessageAt || report.timestamp)))}</time>
            </span>
        </a>
    `).join("");
    highlightSelectedConversation();
    container.scrollTop = scrollTop;
    if (focused) container.querySelector(`[data-conversation="${CSS.escape(focused)}"]`)?.focus({ preventScroll: true });
}

function highlightSelectedConversation() {
    const id = SagipApi.desktopLayout.matches && document.documentElement.classList.contains("desktop-browser")
        ? new URLSearchParams(location.search).get("conversation") : null;
    for (const row of document.querySelectorAll("a[data-conversation]")) {
        if (row.dataset.conversation === id) row.setAttribute("aria-current", "true");
        else row.removeAttribute("aria-current");
    }
}

async function loadReports() {
    try {
        const response = await window.SagipApi.request("/api/reports?view=conversation", { requireSession: true });
        const result = await response.json();
        if (!response.ok || !result.success || !Array.isArray(result.reports)) {
            throw new Error(result.message || "Unable to retrieve fire reports.");
        }

        const signature = JSON.stringify(result.reports.map(report => [
            report.id, report.reference, report.dispatcherId, report.dispatcherName, SagipApi.dispatcherAvatar(report.dispatcherAvatar),
            report.category, report.address, report.status,
            report.description, report.lastMessage, report.lastMessageStatus,
            report.lastAttachmentType, report.lastAttachmentName,
            report.unreadCount, report.lastMessageAt, report.timestamp
        ]));
        if (signature === renderedReports) return;
        renderedReports = signature;
        HOME_REPORTS.splice(0, HOME_REPORTS.length, ...result.reports);
        renderReports();
    } catch (error) {
        if (renderedReports !== undefined) return;
        const container = document.getElementById("reports-container");
        const emptyState = document.getElementById("home-empty-state");
        if (!container || !emptyState) return;
        emptyState.hidden = true;
        container.hidden = false;
        container.removeAttribute("aria-busy");
        container.innerHTML = '<p role="status">Unable to load reports.</p><button type="button">Retry</button>';
        container.querySelector("button").addEventListener("click", () => {
            void refreshReports.retry("Loading reports...");
        });
    }
}

window.loadReports = loadReports;
let refreshReports;

document.addEventListener("DOMContentLoaded", () => {
    const searchInput = document.getElementById("search-input");
    if (!searchInput) return;
    searchInput.addEventListener("input", renderReports);
    document.addEventListener("sagip:language-change", renderReports);
    refreshReports = window.SagipApi.pollVisible(loadReports);

    const desktop = SagipApi.desktopLayout;
    if (!document.documentElement.classList.contains("desktop-browser")) return;
    const frame = document.getElementById("desktop-conversation-frame");
    const empty = document.getElementById("desktop-conversation-empty");

    function showSelection() {
        const id = new URLSearchParams(location.search).get("conversation");
        const show = desktop.matches && /^\d{1,19}$/.test(id || "");
        frame.hidden = !show;
        empty.hidden = show;
        highlightSelectedConversation();
        if (show) {
            const url = "chat.html?id=" + encodeURIComponent(id);
            if (frame.dataset.url !== url) {
                frame.dataset.url = url;
                frame.contentWindow.location.replace(new URL(url, location.href).href);
            }
        } else if (frame.dataset.url) {
            delete frame.dataset.url;
            frame.contentWindow.location.replace("about:blank");
        }
    }

    document.getElementById("reports-container").addEventListener("click", event => {
        const link = event.target.closest("a.report-item");
        if (!link || !desktop.matches || event.button !== 0 ||
            event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
        event.preventDefault();
        const url = new URL(location.href);
        if (url.searchParams.get("conversation") === link.dataset.conversation) return;
        url.searchParams.set("conversation", link.dataset.conversation);
        history.pushState(null, "", url);
        showSelection();
    });
    window.addEventListener("message", event => {
        if (event.origin !== location.origin || event.source !== frame.contentWindow ||
            event.data !== "sagip:close-conversation") return;
        history.replaceState(null, "", location.pathname);
        showSelection();
        void refreshReports();
    });
    window.addEventListener("popstate", showSelection);
    desktop.addEventListener("change", showSelection);
    showSelection();
});
