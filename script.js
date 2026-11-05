
const STORAGE_KEYS = {
    REPORTS: 'sagip_reports',
    MESSAGES: 'sagip_messages',
    NOTIFICATIONS: 'sagip_notifs',
    CALLS: 'sagip_calls',
    DELETED_CHATS: 'sagip_deleted_chats'
};

const DEMO_STATUSES = [
    {
        status: 'Received',
        afterSeconds: 0,
        message: 'Your complaint has been received.'
    },
    {
        status: 'Under Review',
        afterSeconds: 35,
        message: 'Barangay staff are reviewing your complaint.'
    },
    {
        status: 'Team Dispatched',
        afterSeconds: 40,
        message: 'A barangay response team has been dispatched.'
    },
    {
        status: 'Team Arrived',
        afterSeconds: 70,
        message: 'The barangay response team has arrived at the reported location.'
    },
    {
        status: 'Resolved',
        afterSeconds: 120,
        message: 'The complaint has been marked resolved.'
    }
];

// Stores an array in localStorage as JSON under the supplied key.
function saveData(key, data) {
    localStorage.setItem(key, JSON.stringify(data));
}

// Reads an array from localStorage and returns an empty array if the saved data is invalid.
function loadData(key) {
    try {
        const data = JSON.parse(localStorage.getItem(key) || '[]');
        return Array.isArray(data) ? data : [];
    } catch {
        return [];
    }
}

// Advances demo complaints when their timers are due and creates matching notifications and chat messages.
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
        if (
            !report.demoProgressStartedAt ||
            !Number.isInteger(report.progressIndex)
        ) {
            return;
        }

        const elapsedSeconds =
            (now - new Date(report.demoProgressStartedAt).getTime()) / 1000;

        while (
            report.progressIndex + 1 < DEMO_STATUSES.length &&
            elapsedSeconds >= DEMO_STATUSES[report.progressIndex + 1].afterSeconds
        ) {
            report.progressIndex += 1;

            const stage = DEMO_STATUSES[report.progressIndex];

            const stageTime = new Date(
                new Date(report.demoProgressStartedAt).getTime() +
                stage.afterSeconds * 1000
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

    if (reportsChanged) {
        saveData(STORAGE_KEYS.REPORTS, reports);
    }

    if (notificationsChanged) {
        saveData(STORAGE_KEYS.NOTIFICATIONS, notifications);
    }

    if (messagesChanged) {
        saveData(STORAGE_KEYS.MESSAGES, messages);
    }

    return reportsChanged;
}

// ========== HOME REPORTS LIST ==========

// Escapes saved user text before it is inserted into the report list HTML.
function escapeHTML(value) {
    return String(value ?? '').replace(/[&<>"']/g, character => ({
        '&': '&amp;',
        '<': '&lt;',
        '>': '&gt;',
        '"': '&quot;',
        "'": '&#039;'
    })[character]);
}

// Shows saved complaints and any emergency calls that are still ongoing.
function loadReports() {
    const searchInput = document.getElementById('search-input');
    const container = document.getElementById('reports-container');
    const emptyState = document.getElementById('home-empty-state');

    if (!searchInput || !container || !emptyState) return;

    advanceComplaintStatuses();

    const query = searchInput.value.trim().toLowerCase();

    // Load all report receipts. Do not delete or modify this list.
    const reports = loadData(STORAGE_KEYS.REPORTS);

    // Load IDs of chats that the user has deleted.
    const deletedChats = loadData(STORAGE_KEYS.DELETED_CHATS)
        .map(id => String(id));

    // Hide deleted chats from the Complaints page only.
    // Their report receipts remain saved.
    const visibleComplaints = reports.filter(report =>
        !deletedChats.includes(String(report.id))
    );

    // Show ongoing emergency calls that are not already linked to a report.
    const activeCalls = loadData(STORAGE_KEYS.CALLS).filter(call =>
        call.status === 'Ongoing' &&
        !reports.some(report =>
            Number(report.id) === Number(call.reportId)
        )
    );

    // Combine emergency calls and visible complaints.
    const entries = [
        ...activeCalls.map(call => ({
            type: 'call',
            record: call
        })),
        ...visibleComplaints.map(report => ({
            type: 'report',
            record: report
        }))
    ];

    // Search across both complaints and emergency calls.
    const filtered = entries.filter(({ type, record }) => {
        const searchable = [
            record.reference,
            record.reportReference,
            record.category,
            record.reportType,
            type === 'call' ? 'urgent call emergency call' : '',
            record.location,
            record.description,
            record.status
        ].join(' ').toLowerCase();

        return !query || searchable.includes(query);
    });

    emptyState.hidden = filtered.length > 0;
    container.hidden = filtered.length === 0;

    if (filtered.length === 0) {
        const message = entries.length > 0 && query
            ? 'No matching complaints or emergency calls.'
            : 'You have no complaints or emergency calls yet. Tap “Create Complaint” or “Urgent Call” to submit one.';

        const emptyMessage = emptyState.querySelector('p');

        if (emptyMessage) {
            emptyMessage.textContent = message;
        }

        container.innerHTML = '';
        return;
    }

    container.innerHTML = filtered.map(({ type, record }) => {
        const isCall = type === 'call';

        const title = escapeHTML(
            record.category ||
            record.reportType ||
            (isCall ? 'Urgent Call' : 'Complaint')
        );

        const reference = escapeHTML(
            record.reference ||
            record.reportReference ||
            'Not available'
        );

        const status = escapeHTML(record.status || 'Received');

        const location = escapeHTML(
            record.location || (isCall ? 'Emergency call' : '')
        );

        const content = `
            <strong>${title}</strong>
            <span class="report-status">${status}</span>
            <small>Ref: ${reference}</small>
            ${location ? `<small>${location}</small>` : ''}
        `;

        return isCall
            ? `<article class="report-item active-call-item">${content}</article>`
            : `<a class="report-item" href="chat.html?id=${encodeURIComponent(record.id)}">${content}</a>`;
    }).join('');
}
