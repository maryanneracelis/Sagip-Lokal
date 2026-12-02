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

function getConversationStatus(report) {
    if (report.lastMessageStatus === "unread") {
        const count = Number(report.unreadCount || 0);
        if (window.SagipLanguage?.get() === "tl") {
            return count + " hindi pa nababasang mensahe";
        }
        return `${count} unread message${count === 1 ? "" : "s"}`;
    }

    return getConversationPreview(report);
}

let renderedReports;

function renderReports() {
    const searchInput = document.getElementById("search-input");
    const container = document.getElementById("reports-container");
    const emptyState = document.getElementById("home-empty-state");
    if (!searchInput || !container || !emptyState) return;

    const query = searchInput.value.trim().toLocaleLowerCase("en-PH");
    const matches = HOME_REPORTS.filter(report => [
        report.reference,
        report.category,
        report.address,
        report.status,
        report.description,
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

    container.innerHTML = matches.map(report => `
        <a class="report-item${Number(report.unreadCount) > 0 ? " is-unread" : ""}" href="chat.html?id=${encodeURIComponent(report.id)}">
            
            <span class="conversation-avatar" aria-hidden="true">
                <img src="./images/User.png" alt="">
            </span>

            <span class="conversation-copy">
                <strong>${escapeHTML(SagipApi.dispatcherName(report.dispatcherName))}</strong>
                <span class="conversation-preview">${escapeHTML(getConversationStatus(report))}</span>
            </span>
            <span class="conversation-meta">
                <time>${escapeHTML(new Date(report.timestamp).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }))}</time>
            </span>
        </a>
    `).join("");
}

async function loadReports() {
    try {
        const response = await window.SagipApi.request("/api/reports", { requireSession: true });
        const result = await response.json();
        if (!response.ok || !result.success || !Array.isArray(result.reports)) {
            throw new Error(result.message || "Unable to retrieve fire reports.");
        }

        const signature = JSON.stringify(result.reports.map(report => [
            report.id, report.reference, report.dispatcherName, report.category, report.address, report.status,
            report.description, report.lastMessage, report.lastMessageStatus,
            report.lastAttachmentType, report.lastAttachmentName,
            report.unreadCount, report.timestamp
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
        container.innerHTML = `<p>${escapeHTML(error.message || "Unable to load reports.")}</p>`;
    }
}

window.loadReports = loadReports;

document.addEventListener("DOMContentLoaded", () => {
    const searchInput = document.getElementById("search-input");
    if (!searchInput) return;
    searchInput.addEventListener("input", renderReports);
    document.addEventListener("sagip:language-change", renderReports);
    window.SagipApi.pollVisible(loadReports);
});
