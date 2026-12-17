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
            <div class="history-item-icon"><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M20 15a2 2 0 0 1-2 2H8l-4 4V6a2 2 0 0 1 2-2h12a2 2 0 0 1 2-2z"/></svg></div>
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

function applyTheme(theme) {
    document.documentElement.setAttribute('data-theme', theme);
    document.querySelector('.moon-icon').classList.toggle('display-none', theme === 'light');
    document.querySelector('.sun-icon').classList.toggle('display-none', theme !== 'light');
}

// Crossfades between themes; falls back to colour transitions where View Transitions are unavailable.
function toggleTheme() {
    const html = document.documentElement;
    const newTheme = html.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) applyTheme(newTheme);
    else if (document.startViewTransition) document.startViewTransition(() => applyTheme(newTheme));
    else {
        html.classList.add('theme-fade');
        applyTheme(newTheme);
        setTimeout(() => html.classList.remove('theme-fade'), 320);
    }
    try { localStorage.setItem('echosphere-theme', newTheme); } catch (error) { /* ignored */ }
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

    // Echo the request right away, then a single quiet "Thinking" indicator while the agent works.
    const prompt = document.createElement('div');
    prompt.className = 'user-prompt';
    prompt.textContent = task;
    feed.appendChild(prompt);
    const loadingCard = document.createElement('div');
    loadingCard.className = 'thinking-row';
    loadingCard.setAttribute('role', 'status');
    loadingCard.innerHTML = `<span class="thinking-mark">${GLOBE_ICON}</span><span class="thinking-text">Thinking</span>`;
    feed.appendChild(loadingCard);
    feed.scrollTop = feed.scrollHeight;

    {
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
                // Update conversational memory
                updateSessionHistory(task, data);
            }
            renderCard(data);
        } catch (err) {
            console.error('Agent request failed:', err);
            loadingCard.remove();
            renderErrorCard(err.message || 'Unable to process request. Please try again.', task);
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
        <div class="card-icon">${cardIcon(data)}</div>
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

function renderErrorCard(message, task) {
    const feed = document.getElementById('feed');
    const card = document.createElement('div');
    card.className = 'card card-error';
    card.innerHTML = `
        <div class="card-icon">${ICONS.alert}</div>
        <div class="card-content">
            <h3>That didn't go through</h3>
            <p>${escapeHtml(message || 'Unable to process request. Please try again.')}</p>
            ${task ? '<div class="action-buttons"><button class="btn btn-outline js-retry">Try again</button></div>' : ''}
        </div>`;
    const retry = card.querySelector('.js-retry');
    if (retry) retry.addEventListener('click', () => {
        const prompt = card.previousElementSibling;
        if (prompt && prompt.classList.contains('user-prompt')) prompt.remove();
        card.remove();
        setInput(task);
        handleTask();
    });
    feed.appendChild(card);
    feed.scrollTop = feed.scrollHeight;
}

// Consistent line icons instead of model-chosen emoji.
const svg = body => `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${body}</svg>`;
const ICONS = {
    globe: svg('<circle cx="12" cy="12" r="9"/><path d="M3 12h18"/><path d="M12 3c2.6 2.5 3.9 5.5 3.9 9s-1.3 6.5-3.9 9c-2.6-2.5-3.9-5.5-3.9-9s1.3-6.5 3.9-9z"/>'),
    briefcase: svg('<rect x="3" y="7" width="18" height="13" rx="2"/><path d="M8 7V5.5A1.5 1.5 0 0 1 9.5 4h5A1.5 1.5 0 0 1 16 5.5V7M3 12.5h18"/>'),
    chart: svg('<path d="M3 3v18h18"/><path d="m19 9-5 5-4-4-3 3"/>'),
    file: svg('<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5M9 13h6M9 17h4"/>'),
    bag: svg('<path d="M5 8h14l-1.2 11.1a1 1 0 0 1-1 .9H7.2a1 1 0 0 1-1-.9z"/><path d="M9 10V7a3 3 0 0 1 6 0v3"/>'),
    search: svg('<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>'),
    alert: svg('<circle cx="12" cy="12" r="9"/><path d="M12 7.5v5M12 16.2v.3"/>')
};
const GLOBE_ICON = ICONS.globe;
function cardIcon(data) {
    const text = ((data.title || '') + ' ' + (data.desc || '')).toLowerCase();
    if (attachedPdfFile || /\b(pdf|document|report)\b/.test(text)) return ICONS.file;
    if (/\b(jobs?|hiring|vacanc|career|salary|role)\b/.test(text)) return ICONS.briefcase;
    if (/\b(price|buy|product|shop|deal|marketplace)\b/.test(text)) return ICONS.bag;
    if (/\b(revenue|market|financ|stock|growth|trend|percent|%)/.test(text)) return ICONS.chart;
    return ICONS.search;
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

    // Sync the theme icon with the theme applied in <head>, and greet by time of day.
    applyTheme(document.documentElement.getAttribute('data-theme') === 'light' ? 'light' : 'dark');
    const hour = new Date().getHours();
    const greeting = document.getElementById('greeting');
    if (greeting) greeting.textContent = hour < 5 ? 'Working late?' : hour < 12 ? 'Good morning.' : hour < 18 ? 'Good afternoon.' : 'Good evening.';
});
