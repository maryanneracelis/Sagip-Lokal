
const STORAGE_KEYS = {
    REPORTS: 'sagip_reports',
    MESSAGES: 'sagip_messages',
    NOTIFICATIONS: 'sagip_notifs',
    CALLS: 'sagip_calls',
    DELETED_CHATS: 'sagip_deleted_chats'
};

const DEMO_STATUSES = [
    { status: 'Received', afterSeconds: 0, message: 'Your complaint has been received.' },
    { status: 'Under Review', afterSeconds: 15, message: 'Barangay staff are reviewing your complaint.' },
    { status: 'Team Dispatched', afterSeconds: 40, message: 'A barangay response team has been dispatched.' },
    { status: 'Team Arrived', afterSeconds: 70, message: 'The barangay response team has arrived at the reported location.' },
    { status: 'Resolved', afterSeconds: 120, message: 'The complaint has been marked resolved.' }
];

function saveData(key, data) {
    localStorage.setItem(key, JSON.stringify(data));
}

function loadData(key) {
    try {
        const data = JSON.parse(localStorage.getItem(key) || '[]');
        return Array.isArray(data) ? data : [];
    } catch {
        return [];
    }
}

function advanceComplaintStatuses() {
    const reports = loadData(STORAGE_KEYS.REPORTS);
    const notifications = loadData(STORAGE_KEYS.NOTIFICATIONS);
    const messages = loadData(STORAGE_KEYS.MESSAGES);
    let reportsChanged = false;
    let notificationsChanged = false;
    let messagesChanged = false;
    const now = Date.now();

    reports.forEach(report => {
        // Only advance complaints submitted with the demo workflow enabled.
        if (!report.demoProgressStartedAt || !Number.isInteger(report.progressIndex)) return;

        const elapsedSeconds = (now - new Date(report.demoProgressStartedAt).getTime()) / 1000;

        while (
            report.progressIndex + 1 < DEMO_STATUSES.length &&
            elapsedSeconds >= DEMO_STATUSES[report.progressIndex + 1].afterSeconds
        ) {
            report.progressIndex += 1;

            const stage = DEMO_STATUSES[report.progressIndex];

            const stageTime = new Date(
                new Date(report.demoProgressStartedAt).getTime() + stage.afterSeconds * 1000
            ).toISOString();

            const updateId = `${report.id}-${report.progressIndex}`;
            const updateMessage = `${report.reference} — ${stage.message}`;

            report.status = stage.status;
            report.updatedAt = stageTime;

            notifications.unshift({
                id: updateId,
                title: 'Complaint Status Update',
                message: updateMessage,
                status: stage.status,
                reportId: report.id,
                read: false,
                time: stageTime
            });

            if (!messages.some(message => message.statusUpdateId === updateId)) {
                messages.push({
                    reportId: report.id,
                    sender: 'system',
                    text: updateMessage,
                    status: stage.status,
                    statusUpdateId: updateId,
                    time: stageTime
                });

                messagesChanged = true;
            }

            reportsChanged = true;
            notificationsChanged = true;
        }
    });

    if (reportsChanged) saveData(STORAGE_KEYS.REPORTS, reports);
    if (notificationsChanged) saveData(STORAGE_KEYS.NOTIFICATIONS, notifications);
    if (messagesChanged) saveData(STORAGE_KEYS.MESSAGES, messages);

    return reportsChanged;
}

// ========== REPORTS LIST ==========

function loadReports() {
    const searchInput = document.getElementById('search-input');
    const container = document.getElementById('reports-container');

    if (!searchInput || !container) return;

    advanceComplaintStatuses();

    const searchQuery = searchInput.value.toLowerCase();

    // Load all report receipts. Do not delete or modify this list.
    const reports = loadData(STORAGE_KEYS.REPORTS);

    // Load IDs of chats that the user has deleted.
    const deletedChats = loadData(STORAGE_KEYS.DELETED_CHATS)
        .map(id => String(id));

    // Hide deleted chats from the Complaints page only.
    const visibleComplaints = reports.filter(report =>
        !deletedChats.includes(String(report.id))
    );

    // Apply the search to the remaining visible complaints.
    const filtered = visibleComplaints.filter(report =>
        !searchQuery ||
        (report.reference || '').toLowerCase().includes(searchQuery) ||
        (report.category || '').toLowerCase().includes(searchQuery) ||
        (report.location || '').toLowerCase().includes(searchQuery)
    );

    if (filtered.length === 0) {
        container.innerHTML = '<p>No complaints found.</p>';
        return;
    }

    container.innerHTML = filtered.map(report => `
        <div class="report-item"
             onclick="location.href='chat.html?id=${encodeURIComponent(report.id)}'">
            <strong>${report.category || 'Complaint'}</strong><br>
            Ref: ${report.reference || 'Not available'}<br>
            Status: ${report.status || 'Received'}<br>
            <small>${report.location || ''}</small>
        </div>
    `).join('');
}