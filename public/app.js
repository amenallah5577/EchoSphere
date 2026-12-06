/* ===================================================
   EchoSphere — app.js
   All client-side functionality for the UI
   =================================================== */

// ---- Sidebar ----

function toggleLeftSidebar() {
    const sidebar = document.getElementById('leftSidebar');
    const overlay = document.getElementById('sidebarOverlay');
    const isOpen = sidebar.classList.toggle('open');
    overlay.classList.toggle('active', isOpen);
    if (isOpen) fetchHistory();
}

// ---- Conversational Memory ----

let currentSessionHistory = [];

const MAX_HISTORY_PAIRS = 10; // keep last 10 user/assistant exchanges (20 messages)

function updateSessionHistory(task, data) {
    currentSessionHistory.push({ role: 'user', content: task });
    // Store a compact summary to stay within token limits
    const summary = (data.title || '') + (data.desc ? ': ' + data.desc.slice(0, 300) : '');
    currentSessionHistory.push({ role: 'assistant', content: summary });
    // Trim to the last MAX_HISTORY_PAIRS exchanges (2 messages per pair)
    if (currentSessionHistory.length > MAX_HISTORY_PAIRS * 2) {
        currentSessionHistory = currentSessionHistory.slice(-MAX_HISTORY_PAIRS * 2);
    }
}

// ---- New Chat ----

function startNewChat() {
    const feed = document.getElementById('feed');
    // Remove all child nodes except the welcome screen
    Array.from(feed.children).forEach(child => {
        if (child.id !== 'welcomeScreen') child.remove();
    });
    document.getElementById('welcomeScreen').classList.remove('display-none');
    currentSessionHistory = [];
    toggleLeftSidebar();
}

// ---- History ----

let allHistory = [];

async function fetchHistory() {
    const list = document.getElementById('historyList');
    list.innerHTML = '<div class="history-empty">Loading…</div>';
    try {
        const res = await fetch('/api/history');
        if (!res.ok) throw new Error('Failed to fetch');
        allHistory = await res.json();
        renderHistory(allHistory);
    } catch (err) {
        console.error('Failed to fetch history:', err);
        list.innerHTML = '<div class="history-empty">Could not load history.</div>';
    }
}

function renderHistory(items) {
    const list = document.getElementById('historyList');
    list.innerHTML = '';
    if (!items.length) {
        list.innerHTML = '<div class="history-empty">No history yet.</div>';
        return;
    }
    items.forEach(item => {
        const date = item.date ? new Date(item.date).toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) : '';
        const el = document.createElement('div');
        el.className = 'history-item';
        el.innerHTML = `
            <div class="history-item-icon">⚡</div>
            <div class="history-item-content">
                <div class="history-item-title">${escapeHtml(item.title || item.prompt)}</div>
                <div class="history-item-date">${escapeHtml(date)}</div>
            </div>`;
        el.addEventListener('click', () => setInput(item.prompt));
        list.appendChild(el);
    });
}

function filterHistory() {
    const q = document.getElementById('historySearch').value.toLowerCase();
    const filtered = allHistory.filter(item =>
        (item.title || '').toLowerCase().includes(q) ||
        (item.prompt || '').toLowerCase().includes(q)
    );
    renderHistory(filtered);
}

// ---- Theme ----

function toggleTheme() {
    const html = document.documentElement;
    const isDark = html.getAttribute('data-theme') === 'dark';
    const newTheme = isDark ? 'light' : 'dark';
    html.setAttribute('data-theme', newTheme);
    document.querySelector('.moon-icon').classList.toggle('display-none', !isDark);
    document.querySelector('.sun-icon').classList.toggle('display-none', isDark);
    localStorage.setItem('echosphere-theme', newTheme);
}

// ---- Input Helpers ----

function setInput(text) {
    const input = document.getElementById('taskInput');
    input.value = text;
    autoResize(input);
    input.focus();
}

function handleKeyPress(event) {
    if (event.key === 'Enter' && !event.shiftKey) {
        event.preventDefault();
        handleTask();
    }
}

function autoResize(textarea) {
    textarea.style.height = 'auto';
    textarea.style.height = textarea.scrollHeight + 'px';
}

// ---- PDF UI ----

let attachedPdfFile = null;

function togglePdfManager() {
    const manager = document.getElementById('inlinePdfManager');
    manager.classList.toggle('display-none');
}

function mockFileUpload() {
    const pdfInput = document.getElementById('pdfInput');
    pdfInput.value = '';
    pdfInput.onchange = (e) => {
        const file = e.target.files && e.target.files[0];
        if (!file) return;
        attachedPdfFile = file;
        const nameEl = document.querySelector('#pdfAttached .pdf-chip span');
        if (nameEl) nameEl.textContent = file.name;
        document.getElementById('uploadZone').classList.add('display-none');
        document.getElementById('pdfAttached').classList.remove('display-none');
    };
    pdfInput.click();
}

function removeAttachedPdf() {
    attachedPdfFile = null;
    document.getElementById('pdfAttached').classList.add('display-none');
    document.getElementById('inlinePdfViewer').classList.add('display-none');
    document.getElementById('uploadZone').classList.remove('display-none');
}

function togglePdfViewer() {
    document.getElementById('inlinePdfViewer').classList.toggle('display-none');
}

// ---- Core Task Handling ----

async function handleTask() {
    const input = document.getElementById('taskInput');
    const task = input.value.trim();
    if (!task) return;

    input.value = '';
    autoResize(input);

    // Hide welcome screen on first submission
    const welcome = document.getElementById('welcomeScreen');
    if (welcome) welcome.classList.add('display-none');

    const feed = document.getElementById('feed');

    // Insert a loading card
    const loadingCard = document.createElement('div');
    loadingCard.className = 'card-loading';
    loadingCard.innerHTML = `
        <div class="loading-icon-placeholder"></div>
        <div class="loading-lines">
            <div class="skeleton-line w-75"></div>
            <div class="skeleton-line w-90"></div>
            <div class="skeleton-line w-55"></div>
        </div>`;
    feed.appendChild(loadingCard);
    feed.scrollTop = feed.scrollHeight;

    // Status text phases
    const statusEl = document.getElementById('loadingStatus');
    const statusText = document.getElementById('statusText');
    if (statusEl && statusText) {
        statusEl.classList.add('active');
        const phases = [
            'Searching live web sources…',
            'Extracting full source context…',
            'Cross-checking source evidence…',
            'Drafting the research brief…'
        ];
        let phaseIndex = 0;
        statusText.textContent = phases[0];
        const phaseInterval = setInterval(() => {
            phaseIndex++;
            if (phaseIndex < phases.length) statusText.textContent = phases[phaseIndex];
        }, 1500);

        try {
            const formData = new FormData();
            formData.append('task', task);
            formData.append('history', JSON.stringify(currentSessionHistory));
            if (attachedPdfFile) {
                formData.append('file', attachedPdfFile, attachedPdfFile.name);
            }
            const response = await fetch('/api/dispatch', {
                method: 'POST',
                body: formData
            });
            const data = await response.json();
            if (!response.ok) throw new Error(data.error || 'Agent request failed');
            clearInterval(phaseInterval);
            statusEl.classList.remove('active');
            loadingCard.remove();
            if (!data.error) {
                // Update conversational memory
                updateSessionHistory(task, data);
            }
            renderCard(data);
        } catch (err) {
            clearInterval(phaseInterval);
            console.error('Agent request failed:', err);
            statusEl.classList.remove('active');
            loadingCard.remove();
            renderErrorCard(err.message || 'Unable to process request. Please try again.');
        }
    } else {
        // Fallback if status elements not present
        try {
            const formData = new FormData();
            formData.append('task', task);
            formData.append('history', JSON.stringify(currentSessionHistory));
            if (attachedPdfFile) {
                formData.append('file', attachedPdfFile, attachedPdfFile.name);
            }
            const response = await fetch('/api/dispatch', {
                method: 'POST',
                body: formData
            });
            const data = await response.json();
            if (!response.ok) throw new Error(data.error || 'Agent request failed');
            loadingCard.remove();
            if (!data.error) {
                updateSessionHistory(task, data);
            }
            renderCard(data);
        } catch (err) {
            console.error('Agent request failed:', err);
            loadingCard.remove();
            renderErrorCard(err.message || 'Unable to process request. Please try again.');
        }
    }
}

function renderCard(data) {
    if (data && data.error) {
        renderErrorCard(data.error);
        return;
    }

    const feed = document.getElementById('feed');
    const metrics = Array.isArray(data.metrics) ? data.metrics : [];
    const metricsHtml = metrics.map(m => `<span class="metric-badge">${escapeHtml(m)}</span>`).join('');
    const sourcesHtml = renderSources(data.sources, data.researchMeta);

    const card = document.createElement('div');
    card.className = 'card';

    const safeUrl = sanitizeUrl(data.realUrl);
    const formattedDesc = escapeHtml(data.desc || '').replace(/\n/g, '<br>');
    card.innerHTML = `
        <div class="card-icon">${data.icon || '⚡'}</div>
        <div class="card-content">
            <h3>${escapeHtml(data.title || '')}</h3>
            <p>${formattedDesc}</p>
            <div class="metrics-row">${metricsHtml}</div>
            ${sourcesHtml}
            <div class="action-buttons">
                <button class="btn js-primary-action">${escapeHtml(data.primaryAction || 'Open')}</button>
                <button class="btn btn-outline js-download-action">Download Report</button>
                <button class="btn btn-outline js-dismiss-action">${escapeHtml(data.secondaryAction || 'Dismiss')}</button>
            </div>
        </div>`;

    card.querySelector('.js-primary-action').addEventListener('click', () => {
        window.open(safeUrl, '_blank', 'noopener,noreferrer');
    });
    card.querySelector('.js-download-action').addEventListener('click', () => {
        const reportText = (data.title || '') + '\n\n' + (data.desc || '');
        const blob = new Blob([reportText], { type: 'text/plain' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = (data.title || 'report').replace(/[^a-z0-9_\-. ]/gi, '_') + '.txt';
        a.click();
        URL.revokeObjectURL(url);
    });
    card.querySelector('.js-dismiss-action').addEventListener('click', () => {
        card.remove();
    });

    feed.appendChild(card);
    feed.scrollTop = feed.scrollHeight;
}

function renderSources(sources, meta) {
    const safeSources = Array.isArray(sources) ? sources.filter(source => sanitizeUrl(source.url) !== '#').slice(0, 6) : [];
    if (!safeSources.length) return '';

    const metaItems = [];
    if (meta && meta.resultCount) metaItems.push(`${meta.resultCount} results`);
    if (meta && meta.enrichedCount) metaItems.push(`${meta.enrichedCount} deep extracts`);
    if (meta && meta.searchDepth) metaItems.push(`${escapeHtml(meta.searchDepth)} search`);

    const sourceLinks = safeSources.map(source => {
        const label = source.host || source.title || 'source';
        const score = typeof source.score === 'number' ? ` · ${(source.score * 100).toFixed(0)}%` : '';
        const method = source.contentSource ? ` · ${formatContentSource(source.contentSource)}` : '';
        return `
            <a class="source-link" href="${sanitizeUrl(source.url)}" target="_blank" rel="noopener noreferrer">
                <span class="source-rank">${escapeHtml(String(source.rank || ''))}</span>
                <span class="source-main">
                    <span class="source-title">${escapeHtml(source.title || label)}</span>
                    <span class="source-host">${escapeHtml(label)}${escapeHtml(score + method)}</span>
                </span>
            </a>`;
    }).join('');

    return `
        <div class="source-panel">
            <div class="source-panel-header">
                <span>Sources</span>
                <span>${escapeHtml(metaItems.join(' · '))}</span>
            </div>
            <div class="source-list">${sourceLinks}</div>
        </div>`;
}

function renderErrorCard(message) {
    const feed = document.getElementById('feed');
    const card = document.createElement('div');
    card.className = 'card card-error';
    card.innerHTML = `
        <div class="card-icon">!</div>
        <div class="card-content">
            <h3>Research request failed</h3>
            <p>${escapeHtml(message || 'Unable to process request. Please try again.')}</p>
        </div>`;
    feed.appendChild(card);
    feed.scrollTop = feed.scrollHeight;
}

function formatContentSource(source) {
    const labels = {
        'tavily-search-raw': 'raw',
        'tavily-extract': 'extract',
        'fallback-scrape': 'scrape',
        'tavily-search-snippet': 'snippet'
    };
    return labels[source] || source;
}

// ---- Utility ----

function escapeHtml(str) {
    if (typeof str !== 'string') return '';
    return str
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#039;');
}

function sanitizeUrl(url) {
    if (!url || typeof url !== 'string') return '#';
    const trimmed = url.trim();
    if (/^https?:\/\//i.test(trimmed)) return trimmed;
    return '#';
}

// ---- Init ----

document.addEventListener('DOMContentLoaded', () => {
    // Inject status bar into feed if not present
    const feed = document.getElementById('feed');
    if (feed && !document.getElementById('loadingStatus')) {
        const status = document.createElement('div');
        status.id = 'loadingStatus';
        status.className = 'loading-status';
        status.innerHTML = '<div class="spinner"></div><span id="statusText">Processing request…</span>';
        feed.parentElement.insertBefore(status, feed.nextSibling);
    }

    // Restore theme preference
    const saved = localStorage.getItem('echosphere-theme');
    if (saved) {
        document.documentElement.setAttribute('data-theme', saved);
        if (saved === 'light') {
            document.querySelector('.moon-icon').classList.add('display-none');
            document.querySelector('.sun-icon').classList.remove('display-none');
        }
    }
});
