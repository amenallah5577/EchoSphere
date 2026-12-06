'use strict';

const $ = id => document.getElementById(id);
const controls = {
    jobs: ['role', 'location', 'work style', 'experience', 'employment type'],
    marketplace: ['product', 'delivery country', 'budget', 'currency', 'requirements']
};
const columns = {
    jobs: ['title', 'employer', 'location', 'remote eligibility', 'employment type', 'salary and period', 'posted date', 'requirements'],
    marketplace: ['product and variant', 'seller', 'price and currency', 'availability', 'delivery region', 'shipping and taxes', 'specifications']
};
const kindName = { jobs: 'Jobs', marketplace: 'Marketplace', research: 'Web research', pdf: 'PDF analysis' };
const state = { chat: null, history: [], historyError: '', mode: 'auto', filters: {}, file: null, run: null, submitting: false,
    view: 0, draft: null, identity: null, requests: new AbortController(), clientId: null };
const mobile = matchMedia('(max-width: 800px)');

function element(tag, text, className) {
    const item = document.createElement(tag);
    if (text !== undefined && text !== null) item.textContent = text;
    if (className) item.className = className;
    return item;
}
function button(text, click, className = 'quiet') {
    const result = element('button', text, className);
    result.type = 'button';
    result.addEventListener('click', click);
    return result;
}
function externalLink(text, value) {
    try {
        const url = new URL(value);
        if (!['https:', 'http:'].includes(url.protocol)) return null;
        const anchor = element('a', text);
        anchor.href = url.href;
        anchor.target = '_blank';
        anchor.rel = 'noopener noreferrer';
        return anchor;
    } catch { return null; }
}
function dateLabel(value) {
    const date = new Date(value);
    return value && Number.isFinite(date.getTime()) ? date.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' }) : '';
}
function feedback(message = '') { $('feedback').textContent = message; }
function explainError(error) {
    if (error.name === 'AbortError') return;
    const delay = error.retryAfter;
    feedback(error.message + (delay ? ' Retry in about ' + Math.max(1, Math.ceil(delay / 60)) + ' minute(s).' : ''));
}
async function api(path, options = {}) {
    const signal = state.requests.signal;
    const headers = new Headers(options.headers);
    if (window.Clerk?.session) {
        const token = await window.Clerk.session.getToken();
        if (!token) throw new Error('Sign in again to continue.');
        headers.set('Authorization', 'Bearer ' + token);
    }
    const response = await fetch('/api/atlas' + path, { ...options, signal, headers, credentials: 'same-origin' });
    if (response.status === 204) return null;
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw Object.assign(new Error(data.error || 'Atlas could not complete the request.'), data);
    return data;
}
function scrollBottom() { $('viewport').scrollTop = $('viewport').scrollHeight; }

function renderHistory() {
    const query = $('history-search').value.toLowerCase().trim();
    const matches = state.history.filter(chat => chat.title.toLowerCase().includes(query));
    $('history').replaceChildren();
    if (!matches.length) $('history').append(element('p', state.historyError || (query ? 'No matching chats.' : 'Your conversations will appear here.')));
    for (const chat of matches) {
        const control = button(chat.title, () => openChat(chat.id), 'history-item');
        control.title = chat.title;
        if (chat.id === state.chat?.id) control.setAttribute('aria-current', 'true');
        $('history').append(control);
    }
}
async function loadHistory() {
    const signal = state.requests.signal;
    try {
        const list = await api('/conversations');
        if (signal.aborted) return;
        state.history = list;
        state.historyError = '';
    } catch (error) {
        if (signal.aborted) return;
        state.historyError = error.message;
    }
    renderHistory();
}
function library(open) {
    if (mobile.matches) {
        document.body.classList.toggle('mobile-library-open', open);
        $('backdrop').hidden = !open;
        $('open-library').setAttribute('aria-expanded', String(open));
        document.querySelector('main').inert = open;
        if (open) $('close-library').focus();
        else $('open-library').focus();
    } else {
        document.body.classList.toggle('library-closed', !open);
        $('open-library').setAttribute('aria-expanded', String(open));
        if (!open) $('open-library').focus();
    }
}
function renderComposer() {
    const busy = Boolean(state.run || state.submitting);
    $('message').readOnly = state.submitting;
    for (const control of document.querySelectorAll('#composer .shortcuts button, #depth')) control.disabled = state.submitting;
    $('send').hidden = Boolean(state.run);
    $('send').disabled = busy;
    $('stop').hidden = !state.run;
    $('stop').disabled = false;
    const chips = $('draft-chips');
    chips.replaceChildren();
    for (const control of document.querySelectorAll('[data-mode]')) control.setAttribute('aria-pressed', String(control.dataset.mode === state.mode));
    if (controls[state.mode]) {
        const summary = Object.values(state.filters).filter(Boolean).join(' · ');
        chips.append(button(kindName[state.mode] + (summary ? ' · ' + summary : ' · Edit filters'), () => showFilters(state.mode)));
        const remove = button('×', () => { state.mode = 'auto'; state.filters = {}; renderComposer(); });
        remove.setAttribute('aria-label', 'Clear research filters');
        chips.append(remove);
    }
    if (state.file) {
        const remove = button('PDF · ' + state.file.name + ' ×', () => { state.file = null; $('file').value = ''; renderComposer(); });
        remove.setAttribute('aria-label', 'Remove PDF ' + state.file.name);
        chips.append(remove);
    }
    chips.hidden = !chips.children.length;
}
function resetDraft() {
    $('message').value = '';
    $('file').value = '';
    $('depth').value = 'quick';
    state.mode = 'auto';
    state.filters = {};
    state.file = null;
    state.clientId = null;
}
function showFilters(mode, question) {
    const previous = state.mode === mode ? state.filters : {};
    const fields = $('filter-fields');
    $('filters-title').textContent = kindName[mode] + ' filters';
    $('filters-form').querySelector('.dialog-note').textContent = question || 'Add the details that matter to you.';
    $('filters-form').dataset.mode = mode;
    fields.replaceChildren();
    for (const field of controls[mode]) {
        const label = element('label', field);
        const input = element(field === 'work style' ? 'select' : 'input');
        input.name = field;
        if (input.tagName === 'SELECT') {
            for (const value of ['', 'Remote', 'Hybrid', 'On-site']) {
                const option = element('option', value || 'Any work style');
                option.value = value;
                input.append(option);
            }
        } else {
            input.maxLength = 160;
            const placeholders = { role: 'Frontend developer', location: 'Country or city', product: 'Model or category',
                'delivery country': 'Country', budget: 'Maximum amount', currency: 'e.g. TND, EUR, USD', experience: 'Any level' };
            input.placeholder = placeholders[field] || 'Optional';
        }
        input.value = previous[field] || '';
        label.append(input);
        fields.append(label);
    }
    $('filters-dialog').showModal();
}
function sourceEvidence(report, reference) {
    const source = report.sources[reference.source - 1];
    if (!source) return;
    const target = $('evidence-content');
    target.replaceChildren(element('h3', source.title));
    const details = [source.snippetOnly ? 'Search snippet' : '',
        source.publishedAt ? 'Published ' + (dateLabel(source.publishedAt) || source.publishedAt) : '',
        source.checkedAt ? 'Retrieved ' + dateLabel(source.checkedAt) : ''].filter(Boolean);
    if (details.length) target.append(element('p', details.join(' · ')));
    const parts = reference.passage ? [source.passages[reference.passage - 1]].filter(Boolean) : source.passages;
    for (const passage of parts) {
        if (passage.page) target.append(element('p', 'Page ' + passage.page));
        if (reference.quote) target.append(element('blockquote', reference.quote), element('p', 'Full passage'));
        target.append(element('blockquote', passage.text));
    }
    const link = externalLink('Open original source ↗', source.url);
    if (link) target.append(link);
    $('evidence-dialog').showModal();
}
function cite(report, reference) {
    const control = button(String(reference.source), () => sourceEvidence(report, reference), 'cite');
    control.setAttribute('aria-label', 'Inspect evidence from source ' + reference.source);
    return control;
}
function fieldValue(container, report, field) {
    container.textContent = field?.text || 'Not stated';
    if (field) container.append(cite(report, field));
}
function compare(report, listings) {
    const fields = columns[report.kind];
    const table = element('table');
    const head = table.createTHead().insertRow();
    for (const title of ['Field', ...listings.map(item => item.fields[fields[0]].text)]) {
        const cell = element('th', title);
        cell.scope = 'col';
        head.append(cell);
    }
    const body = table.createTBody();
    for (const field of fields.slice(1)) {
        const row = body.insertRow();
        const label = element('th', field);
        label.scope = 'row';
        row.append(label);
        for (const item of listings) fieldValue(row.insertCell(), report, item.fields[field]);
    }
    const stack = element('div', null, 'compare-stack');
    for (const item of listings) {
        const card = element('article', null, 'compare-card');
        card.append(element('h3', item.fields[fields[0]].text));
        const details = element('dl');
        for (const field of fields.slice(1)) {
            const value = element('dd');
            fieldValue(value, report, item.fields[field]);
            details.append(element('dt', field), value);
        }
        card.append(details);
        stack.append(card);
    }
    $('comparison-content').replaceChildren(table, stack);
    $('comparison-dialog').showModal();
}
function renderReport(wrapper, message, last) {
    const report = message.report;
    if (!report) return;
    if (report.answer?.length) {
        const answer = element('p', null, 'answer');
        for (const sentence of report.answer) {
            answer.append(document.createTextNode(sentence.text));
            for (const reference of sentence.evidence) answer.append(cite(report, reference));
            answer.append(document.createTextNode(' '));
        }
        wrapper.append(answer);
    }
    for (const assessment of report.assessments || []) {
        const note = element('p', (assessment.conflict ? 'Sources disagree: ' : 'Atlas assessment: ') + assessment.text, 'assessment');
        for (const reference of assessment.evidence) note.append(cite(report, reference));
        wrapper.append(note);
    }
    if (report.findings.length) {
        const findings = element('ul', null, 'findings');
        for (const finding of report.findings) {
            const item = element('li', finding.text);
            item.append(cite(report, finding));
            findings.append(item);
        }
        wrapper.append(findings);
    }
    if (report.listings.length) {
        const results = element('div', null, 'results');
        const selected = new Set();
        const fields = columns[report.kind];
        const compareControl = button('Compare results', () => compare(report, [...selected]));
        compareControl.disabled = true;
        for (const listing of report.listings) {
            const card = element('article', null, 'result');
            const source = report.sources[listing.source - 1];
            const header = element('header');
            const title = element('h3', listing.fields[fields[0]].text);
            title.append(cite(report, listing.fields[fields[0]]));
            const checkLabel = element('label', null, 'compare-checkbox');
            const checkbox = element('input');
            checkbox.type = 'checkbox';
            checkbox.setAttribute('aria-label', 'Compare ' + listing.fields[fields[0]].text);
            checkbox.addEventListener('change', () => {
                if (checkbox.checked && selected.size === 3) {
                    checkbox.checked = false;
                    feedback('Choose up to three results to compare.');
                    return;
                }
                if (checkbox.checked) selected.add(listing);
                else selected.delete(listing);
                compareControl.disabled = selected.size < 2;
                compareControl.textContent = 'Compare results (' + selected.size + ')';
            });
            checkLabel.append(checkbox, document.createTextNode('Compare'));
            header.append(title, checkLabel);
            const details = element('dl');
            for (const field of fields.slice(1)) {
                const value = element('dd');
                fieldValue(value, report, listing.fields[field]);
                details.append(element('dt', field), value);
            }
            const footer = element('footer');
            const link = externalLink(report.kind === 'jobs' ? 'View vacancy ↗' : 'View offer ↗', source?.url);
            if (link) footer.append(link);
            footer.append(element('span', 'Retrieved ' + dateLabel(source?.checkedAt) + (source?.snippetOnly ? ' · Snippet only' : '')));
            card.append(header, details, footer);
            results.append(card);
        }
        if (report.listings.length > 1) results.append(compareControl);
        wrapper.append(results);
    }
    if (report.sources.length) {
        const section = element('details', null, 'sources');
        section.append(element('summary', 'Sources · ' + report.sources.length));
        for (const [index, source] of report.sources.entries()) {
            section.append(button((index + 1) + '. ' + source.title, () => sourceEvidence(report, { source: index + 1 })));
        }
        wrapper.append(section);
        const appendix = element('section', null, 'print-sources');
        appendix.append(element('h3', 'Sources'));
        for (const [index, source] of report.sources.entries()) {
            appendix.append(element('p', '[' + (index + 1) + '] ' + source.title + (source.url ? ' · ' + source.url : '')));
            for (const passage of source.passages) {
                appendix.append(element('blockquote', (passage.page ? 'Page ' + passage.page + ' · ' : '') + passage.text));
            }
        }
        wrapper.append(appendix);
    }
    const idle = !state.run && !state.submitting;
    if (last && idle && report.followUps?.length) {
        const chips = element('div', null, 'followups');
        for (const question of report.followUps) chips.append(button(question, () => ask(question), ''));
        wrapper.append(chips);
    }
    const footer = element('div', null, 'answer-tools');
    footer.append(button('Copy', () => copyAnswer(message)));
    if (idle) {
        const pdf = report.kind === 'pdf' && report.sources.some(source => !source.url);
        if (['jobs', 'marketplace', 'research'].includes(report.kind)) footer.append(button('Refresh research', () => submit(message.id)));
        else if (report.kind === 'chat' || pdf) footer.append(button('Regenerate', () => submit(message.id)));
    }
    wrapper.append(footer);
}
function answerText(message) {
    const report = message.report;
    const body = report?.answer?.length ?
        report.answer.map(sentence => sentence.text + ' ' + sentence.evidence.map(reference => '[' + reference.source + ']').join('')).join(' ') :
        message.text || '';
    const sources = (report?.sources || []).map((source, index) => '[' + (index + 1) + '] ' + source.title + (source.url ? ' ' + source.url : ''));
    return [body, ...(report?.findings || []).map(finding => '- ' + finding.text + ' [' + finding.source + ']'),
        sources.length ? '\nSources:\n' + sources.join('\n') : ''].filter(Boolean).join('\n');
}
async function copyAnswer(message) {
    try {
        await navigator.clipboard.writeText(answerText(message));
        feedback('Copied to the clipboard.');
    } catch { feedback('Copying is not available in this browser.'); }
}
function ask(question) {
    if (state.run || state.submitting) return;
    resetDraft();
    $('message').value = question;
    submit();
}
function messageNode(message, last, lastUser) {
    const user = message.role === 'user';
    const article = element('article', null, 'turn ' + (user ? 'user' : 'assistant'));
    article.append(element('span', user ? 'You' : 'Atlas' + (kindName[message.report?.kind] ? ' · ' + kindName[message.report.kind] : ''), 'turn-label'));
    if (message.text && !(!user && message.report?.answer?.length)) article.append(element('p', message.text, 'message-text'));
    if (message.attachment) article.append(element('p', 'PDF · ' + message.attachment, 'attachment'));
    if (message.filters && Object.keys(message.filters).length) article.append(element('p', Object.values(message.filters).join(' · '), 'attachment'));
    renderReport(article, message, last);
    if (user && lastUser && message.text && !state.run && !state.submitting) {
        const tools = element('div', null, 'answer-tools');
        tools.append(button('Edit and resend', () => {
            resetDraft();
            $('message').value = message.text;
            $('depth').value = message.depth === 'detailed' ? 'detailed' : 'quick';
            $('message').focus();
        }));
        article.append(tools);
    }
    return article;
}
function render() {
    const messages = state.chat?.messages || [];
    const visible = Boolean(messages.length || state.run);
    $('welcome').hidden = visible;
    $('transcript').hidden = !visible;
    $('chat-title').textContent = state.chat?.title || 'New chat';
    $('chat-actions').hidden = !state.chat;
    const lastUser = messages.findLast(item => item.role === 'user');
    $('transcript').replaceChildren(...messages.map((message, index) => messageNode(message, index === messages.length - 1, message === lastUser)));
    if (state.run) {
        if (state.run.userMessage && !messages.some(item => item.id === state.run.userMessage.id)) $('transcript').append(messageNode(state.run.userMessage));
        if (state.run.draft) {
            const draft = element('article', null, 'turn assistant');
            const text = element('p', state.run.draft, 'message-text streaming');
            text.id = 'stream-text';
            draft.append(element('span', 'Atlas', 'turn-label'), text);
            $('transcript').append(draft);
        }
        const stage = element('div', state.run.stage || 'Preparing the reply', 'progress');
        stage.id = 'progress-stage';
        stage.setAttribute('role', 'status');
        stage.append(element('span', state.run.sources ? state.run.sources + ' sources' : null, 'source-count'), element('span', null, 'elapsed'));
        $('transcript').append(stage);
    }
    renderHistory();
    renderComposer();
}
function leaveView() {
    state.view++;
    state.run = null;
    state.submitting = false;
    state.draft = null;
    resetDraft();
    feedback();
}
function newChat() {
    leaveView();
    state.chat = null;
    render();
    if (mobile.matches) library(false);
    $('message').focus();
}
async function openChat(id) {
    leaveView();
    const view = state.view;
    try {
        const chat = await api('/conversations/' + id);
        if (view !== state.view) return;
        state.chat = chat;
        if (mobile.matches) library(false);
        if (chat.run) watch(chat.run, view);
        else { render(); scrollBottom(); }
    } catch (error) {
        if (view === state.view) { render(); explainError(error); }
    }
}
async function finishRun(id, view, data) {
    const draft = state.draft;
    state.run = null;
    state.draft = null;
    if (data.report) {
        const chat = await api('/conversations/' + state.chat.id).catch(() => null);
        if (view !== state.view) return;
        if (chat) state.chat = chat;
        if (!state.chat.messages.some(item => item.id === id)) {
            state.chat.messages.push(data.userMessage, { id, role: 'assistant', text: data.report.text, report: data.report });
        }
        if (data.state !== 'completed' && draft) {
            restoreDraft(draft, Boolean(chat?.messages.some(item => item.id === id)));
        }
        loadHistory();
    } else if (draft) restoreDraft(draft);
    render();
    scrollBottom();
    if (data.error) explainError({ message: data.error, retryAfter: data.retryAfter });
}
function nearBottom() {
    const viewport = $('viewport');
    return viewport.scrollHeight - viewport.scrollTop - viewport.clientHeight < 120;
}
function showStage(stage) {
    const progress = $('progress-stage');
    if (stage && progress && progress.firstChild?.nodeValue !== stage) progress.firstChild.nodeValue = stage;
}
// Follows the run over server-sent events; returns the final status, or null when the stream is unavailable.
async function streamRun(id, view) {
    const headers = new Headers({ Accept: 'text/event-stream' });
    if (window.Clerk?.session) {
        const token = await window.Clerk.session.getToken();
        if (!token) return null;
        headers.set('Authorization', 'Bearer ' + token);
    }
    const response = await fetch('/api/atlas/runs/' + id + '/events', { headers, signal: state.requests.signal, credentials: 'same-origin' });
    if (!response.ok || !response.body || !/event-stream/.test(response.headers.get('content-type') || '')) return null;
    const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
    let buffer = '';
    for (;;) {
        const { value, done } = await reader.read();
        if (view !== state.view || state.run?.id !== id) { reader.cancel().catch(() => {}); return 'left'; }
        if (done) return null;
        buffer += value;
        const blocks = buffer.split('\n\n');
        buffer = blocks.pop();
        for (const block of blocks) {
            const event = block.match(/^event: (.+)$/m)?.[1];
            const raw = block.match(/^data: (.*)$/m)?.[1];
            if (!event || raw === undefined) continue;
            const data = JSON.parse(raw);
            const follow = nearBottom();
            if (event === 'done') { reader.cancel().catch(() => {}); return data; }
            if (event === 'snapshot') {
                state.run.started = data.started;
                state.run.stage = data.stage;
                state.run.draft = data.draft || '';
                if (!state.run.userMessage) state.run.userMessage = data.userMessage;
                render();
            } else if (event === 'stage') {
                state.run.stage = data;
                showStage(data);
            } else if (event === 'sources') {
                state.run.sources = data.length;
                const count = document.querySelector('#progress-stage .source-count');
                if (count) count.textContent = data.length + ' sources';
            } else if (event === 'delta') {
                const fresh = !state.run.draft;
                state.run.draft += data;
                if (fresh || !$('stream-text')) render();
                else $('stream-text').textContent = state.run.draft;
            } else if (event === 'reset') {
                state.run.draft = '';
                render();
            }
            if (follow) scrollBottom();
        }
    }
}
async function watch(id, view, userMessage) {
    state.run = { id, userMessage, started: Date.now(), draft: '', sources: 0 };
    render();
    scrollBottom();
    try {
        const data = await streamRun(id, view);
        if (data === 'left' || view !== state.view) return;
        if (data) return finishRun(id, view, data);
    } catch (error) {
        if (view !== state.view || error.name === 'AbortError') return;
    }
    for (let failures = 0; view === state.view && state.run?.id === id;) {
        try {
            const data = await api('/runs/' + id);
            if (view !== state.view) return;
            if (data.state !== 'running') return finishRun(id, view, data);
            failures = 0;
            state.run.started = data.started;
            if (!state.run.userMessage && data.userMessage) {
                state.run.userMessage = data.userMessage;
                render();
                scrollBottom();
            }
            state.run.stage = data.stage;
            showStage(data.stage);
        } catch (error) {
            if (view !== state.view) return;
            if (++failures >= 3) {
                state.run = null;
                if (state.draft) restoreDraft(state.draft);
                state.draft = null;
                render();
                explainError(error);
                return;
            }
        }
        await new Promise(resolve => setTimeout(resolve, 850));
    }
}
function restoreDraft(draft, saved = false) {
    if (draft.refresh || $('message').value || state.file || state.mode !== 'auto') return;
    $('message').value = draft.text;
    $('depth').value = draft.depth;
    state.mode = draft.mode;
    state.filters = draft.filters;
    state.file = draft.file;
    state.clientId = saved ? null : draft.clientId;
}
async function submit(refresh = '') {
    if (state.run || state.submitting) return;
    const draft = { text: $('message').value.trim(), mode: state.mode, depth: $('depth').value,
        filters: state.filters, file: state.file, refresh, clientId: refresh ? crypto.randomUUID() : state.clientId || crypto.randomUUID() };
    if (!draft.text && !draft.file && !refresh && !draft.filters.role && !draft.filters.product) {
        feedback('Enter a message or add search details.');
        $('message').focus();
        return;
    }
    const view = state.view;
    state.submitting = true;
    feedback();
    renderComposer();
    try {
        if (!state.chat) {
            const chat = await api('/conversations', { method: 'POST' });
            if (view !== state.view) return;
            state.chat = chat;
        }
        const form = new FormData();
        for (const key of ['text', 'mode', 'depth', 'clientId', 'refresh']) form.append(key, draft[key]);
        form.append('filters', JSON.stringify(draft.filters));
        if (draft.file && !refresh) form.append('file', draft.file);
        const result = await api('/conversations/' + state.chat.id + '/messages', { method: 'POST', body: form });
        if (view !== state.view) return;
        state.submitting = false;
        if (!refresh) resetDraft();
        if (result.saved) {
            await openChat(state.chat.id);
            return;
        }
        state.draft = draft;
        watch(result.run, view, refresh ? null : { role: 'user', text: draft.text || draft.filters.role || draft.filters.product || 'Summarize this PDF.',
            filters: draft.filters, attachment: draft.file?.name });
    } catch (error) {
        if (view !== state.view) return;
        state.submitting = false;
        if (!refresh) state.clientId = draft.clientId;
        renderComposer();
        explainError(error);
        if (error.clarification) showFilters(error.clarification.mode, error.message);
    }
}
function exportMarkdown() {
    const lines = ['# ' + state.chat.title];
    for (const message of state.chat.messages) {
        lines.push('', '## ' + (message.role === 'user' ? 'You' : 'Atlas'), '', message.text || '');
        const report = message.report;
        if (!report) continue;
        if (report.answer?.length) lines[lines.length - 1] = report.answer.map(sentence => sentence.text + ' ' +
            sentence.evidence.map(reference => '[' + reference.source + ']').join('')).join(' ');
        for (const finding of report.findings) lines.push('- ' + finding.text + ' [' + finding.source + ']');
        for (const note of report.assessments || []) {
            lines.push('- ' + (note.conflict ? 'Sources disagree: ' : 'Atlas assessment: ') + note.text +
                ' ' + note.evidence.map(reference => '[' + reference.source + ']').join(' '));
        }
        for (const listing of report.listings) {
            lines.push('');
            for (const [label, field] of Object.entries(listing.fields)) lines.push('- ' + label + ': ' + field.text + ' [' + field.source + ']');
        }
        if (report.followUps?.length) lines.push('', 'Suggested follow-ups:', ...report.followUps.map(question => '- ' + question));
        for (const [index, source] of report.sources.entries()) {
            lines.push('', '[' + (index + 1) + '] ' + source.title + ' ' + source.url + ' (retrieved ' + dateLabel(source.checkedAt) + ')');
            for (const passage of source.passages) lines.push('> ' + (passage.page ? 'Page ' + passage.page + ': ' : '') + passage.text);
        }
    }
    const url = URL.createObjectURL(new Blob([lines.join('\n')], { type: 'text/markdown;charset=utf-8' }));
    const link = element('a');
    link.href = url;
    link.download = 'atlas-' + state.chat.id + '.md';
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function script(src, key) {
    return new Promise((resolve, reject) => {
        const tag = element('script');
        tag.src = src;
        tag.crossOrigin = 'anonymous';
        if (key) tag.dataset.clerkPublishableKey = key;
        tag.onload = resolve;
        tag.onerror = reject;
        document.head.append(tag);
    });
}
async function initAccounts() {
    try {
        const response = await fetch('/api/config', { credentials: 'same-origin' });
        const config = await response.json();
        if (!config.clerkEnabled || !config.clerkPublishableKey) return;
        const key = config.clerkPublishableKey;
        const host = atob(key.split('_')[2]).replace(/\$$/, '');
        if (!/^[a-z\d.-]+\.[a-z]{2,}$/i.test(host)) return;
        const base = 'https://' + host + '/npm/@clerk/';
        await script(base + 'ui@1/dist/ui.browser.js');
        await script(base + 'clerk-js@6/dist/clerk.browser.js', key);
        await window.Clerk.load({ ui: { ClerkUI: window.__internal_ClerkUICtor } });
        const update = () => {
            const identity = window.Clerk.user?.id || null;
            if (identity !== state.identity) {
                state.requests.abort();
                state.requests = new AbortController();
                state.identity = identity;
                state.history = [];
                for (const dialog of document.querySelectorAll('dialog[open]')) dialog.close();
                newChat();
                loadHistory();
            }
            $('identity').textContent = identity ? 'Private workspace' : 'Guest';
            $('signin').hidden = Boolean(identity);
            if (identity && !$('account').hasChildNodes()) window.Clerk.mountUserButton($('account'));
            if (!identity && $('account').hasChildNodes()) window.Clerk.unmountUserButton($('account'));
        };
        window.Clerk.addListener(update);
        update();
    } catch { /* Atlas guest access is available independently of sign-in. */ }
}

$('composer').addEventListener('submit', event => { event.preventDefault(); submit(); });
$('message').addEventListener('keydown', event => {
    if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) { event.preventDefault(); submit(); }
});
$('message').addEventListener('input', () => { state.clientId = null; });
$('stop').addEventListener('click', async () => {
    if (!state.run) return;
    $('stop').disabled = true;
    try { await api('/runs/' + state.run.id, { method: 'DELETE' }); } catch (error) { explainError(error); }
});
$('attach').addEventListener('click', () => $('file').click());
$('file').addEventListener('change', () => {
    const file = $('file').files[0];
    if (!file) return;
    if (!/\.pdf$/i.test(file.name) || file.size > 5 * 1024 * 1024) {
        $('file').value = '';
        feedback('Choose a PDF under 5 MB.');
        return;
    }
    state.file = file;
    state.clientId = null;
    feedback();
    renderComposer();
});
for (const control of document.querySelectorAll('[data-mode]')) control.addEventListener('click', () => showFilters(control.dataset.mode));
for (const control of document.querySelectorAll('[data-example]')) control.addEventListener('click', () => {
    if (controls[control.dataset.example]) showFilters(control.dataset.example);
    else { $('message').value = 'Explain '; $('message').focus(); }
});
$('filters-form').addEventListener('submit', event => {
    event.preventDefault();
    state.mode = event.currentTarget.dataset.mode;
    state.filters = Object.fromEntries([...new FormData(event.currentTarget)].filter(([, value]) => value.trim()));
    state.clientId = null;
    $('filters-dialog').close();
    feedback();
    renderComposer();
    $('message').focus();
});
for (const control of document.querySelectorAll('[data-close]')) control.addEventListener('click', () => control.closest('dialog').close());
for (const dialog of document.querySelectorAll('dialog')) {
    const heading = dialog.querySelector('h2');
    heading.id ||= dialog.id + '-title';
    dialog.setAttribute('aria-labelledby', heading.id);
}
$('open-library').addEventListener('click', () => library(mobile.matches || document.body.classList.contains('library-closed')));
$('hide-library').addEventListener('click', () => library(false));
$('close-library').addEventListener('click', () => library(false));
$('backdrop').addEventListener('click', () => library(false));
document.addEventListener('keydown', event => {
    const dialogOpen = Boolean(document.querySelector('dialog[open]'));
    const typing = /^(?:INPUT|TEXTAREA|SELECT)$/.test(event.target.tagName) || event.target.isContentEditable;
    if (event.key === 'Escape' && document.body.classList.contains('mobile-library-open')) library(false);
    else if (event.key === 'Escape' && state.run && !dialogOpen) $('stop').click();
    else if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k' && !dialogOpen) { event.preventDefault(); newChat(); }
    else if (event.key === '/' && !typing && !dialogOpen) { event.preventDefault(); $('message').focus(); }
});
setInterval(() => {
    const elapsed = document.querySelector('#progress-stage .elapsed');
    if (elapsed && state.run?.started) elapsed.textContent = Math.floor((Date.now() - state.run.started) / 1000) + 's';
}, 1000);
mobile.addEventListener('change', () => {
    document.body.classList.remove('mobile-library-open');
    document.querySelector('main').inert = false;
    $('backdrop').hidden = true;
    $('open-library').setAttribute('aria-expanded', String(!mobile.matches && !document.body.classList.contains('library-closed')));
});
$('open-library').setAttribute('aria-expanded', String(!mobile.matches));
$('history-search').addEventListener('input', renderHistory);
$('new-chat').addEventListener('click', newChat);
$('chat-actions').addEventListener('click', () => $('actions-dialog').showModal());
$('export').addEventListener('click', () => { $('actions-dialog').close(); exportMarkdown(); });
$('print').addEventListener('click', () => {
    $('actions-dialog').close();
    const details = [...document.querySelectorAll('#transcript details')].filter(item => !item.open);
    details.forEach(item => { item.open = true; });
    window.print();
    details.forEach(item => { item.open = false; });
});
$('delete').addEventListener('click', async () => {
    if (!state.chat || !window.confirm('Delete this conversation and its saved evidence?')) return;
    const view = state.view;
    try {
        await api('/conversations/' + state.chat.id, { method: 'DELETE' });
        if (view !== state.view) return;
        $('actions-dialog').close();
        newChat();
        loadHistory();
    } catch (error) { $('actions-dialog').close(); explainError(error); }
});
$('signin').addEventListener('click', () => {
    $('account-dialog').showModal();
    if (!$('account-mount').hasChildNodes()) window.Clerk.mountSignIn($('account-mount'));
});
function setTheme(theme) {
    document.documentElement.dataset.theme = theme;
    $('theme').setAttribute('aria-label', 'Switch to ' + (theme === 'dark' ? 'light' : 'dark') + ' theme');
}
setTheme(localStorage.getItem('atlas-theme') || (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'));
$('theme').addEventListener('click', () => {
    const theme = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
    setTheme(theme);
    localStorage.setItem('atlas-theme', theme);
});
render();
loadHistory();
initAccounts();
