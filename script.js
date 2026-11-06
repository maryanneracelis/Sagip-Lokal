const SAGIP_API_BASE = `${location.protocol}//${location.hostname}:4000`;
async function sagipApi(path, options = {}) {
    const response = await fetch(`${SAGIP_API_BASE}${path}`, options);
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.message || `Request failed (${response.status})`);
    return data;
}

function escapeHTML(value) {
    return String(value ?? '').replace(/[&<>"']/g, character => ({
        '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#039;'
    })[character]);
}

async function loadReports() {
    const searchInput = document.getElementById('search-input');
    const container = document.getElementById('reports-container');
    const emptyState = document.getElementById('home-empty-state');
    if (!searchInput || !container || !emptyState) return;

    const query = searchInput.value.trim().toLowerCase();
    try {
        const { reports } = await sagipApi('/api/reports');
        const visible = reports.filter(report => !report.chatHidden);
        const filtered = visible.filter(report => [report.reference, report.category, report.reportType, report.address, report.barangay, report.description, report.status].join(' ').toLowerCase().includes(query));
        emptyState.hidden = filtered.length > 0;
        container.hidden = filtered.length === 0;
        if (!filtered.length) {
            const p = emptyState.querySelector('p');
            if (p) p.textContent = query ? 'No matching complaints.' : 'You have no complaints yet. Tap “Create Complaint” or “Urgent Call” to submit one.';
            container.innerHTML = '';
            return;
        }
        container.innerHTML = filtered.map(report => {
            const title = escapeHTML(report.category || report.reportType || 'Complaint');
            const locationText = escapeHTML([report.address, report.barangay].filter(Boolean).join(', '));
            return `<a class="report-item" href="chat.html?id=${encodeURIComponent(report.id)}"><strong>${title}</strong><span class="report-status">${escapeHTML(report.status || 'Received')}</span><small>Ref: ${escapeHTML(report.reference || 'Not available')}</small>${locationText ? `<small>${locationText}</small>` : ''}</a>`;
        }).join('');
    } catch (error) {
        container.hidden = false;
        emptyState.hidden = true;
        container.innerHTML = `<p role="alert">${escapeHTML(error.message)}. Check that the backend is running and connected to PostgreSQL.</p>`;
    }
}
