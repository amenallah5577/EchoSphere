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
    view: 0, draft: null, identity: null, requests: new AbortController(), clientId: null, pending: null, follow: true, seen: new Set(), lastSubmit: null };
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
function icon(name) {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('class', 'i');
    svg.setAttribute('aria-hidden', 'true');
    const use = document.createElementNS('http://www.w3.org/2000/svg', 'use');
    use.setAttribute('href', '#i-' + name);
    svg.append(use);
    return svg;
}
function iconButton(name, label, click, extra = '') {
    const control = button(null, click, 'tool-btn' + (extra ? ' ' + extra : ''));
    control.append(icon(name));
    control.setAttribute('aria-label', label);
    control.title = label;
    return control;
}
function mark() {
    const result = element('span', null, 'mark');
    result.setAttribute('aria-hidden', 'true');
    result.append(icon('logo'));
    return result;
}

// A small, safe Markdown renderer: it builds DOM nodes and never parses HTML, so model output cannot inject markup.
function safeHref(value) {
    try {
        const url = new URL(value);
        return ['https:', 'http:'].includes(url.protocol) ? url.href : '';
    } catch { return ''; }
}
const INLINE = /(`[^`\n]+`)|(\*\*[^*\n]+?\*\*|__[^_\n]+?__)|(\[([^\]\n]+)\]\(([^)\s]+)\))|(https?:\/\/[^\s<>()]+[^\s<>().,;:!?'"\]])|(\*(?!\s)[^*\n]+?\*|(?<![\p{L}\p{N}])_(?!\s)[^_\n]+?_(?![\p{L}\p{N}]))/gu;
function inline(target, text) {
    let last = 0;
    for (const match of String(text).matchAll(INLINE)) {
        if (match.index > last) target.append(document.createTextNode(text.slice(last, match.index)));
        const [token] = match;
        if (match[1]) target.append(element('code', token.slice(1, -1)));
        else if (match[2]) inline(target.appendChild(element('strong')), token.slice(2, -2));
        else if (match[3]) {
            const href = safeHref(match[5]);
            const node = element(href ? 'a' : 'span');
            if (href) { node.href = href; node.target = '_blank'; node.rel = 'noopener noreferrer'; }
            inline(node, match[4]);
            target.append(node);
        } else if (match[6]) {
            const anchor = element('a', token);
            anchor.href = safeHref(token) || '#';
            anchor.target = '_blank';
            anchor.rel = 'noopener noreferrer';
            target.append(anchor);
        } else inline(target.appendChild(element('em')), token.slice(1, -1));
        last = match.index + token.length;
    }
    if (last < text.length) target.append(document.createTextNode(text.slice(last)));
    return target;
}
function markdown(source) {
    const root = element('div', null, 'md');
    const lines = String(source || '').replace(/\r\n?/g, '\n').split('\n');
    const cells = line => line.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map(cell => cell.trim());
    const listLine = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/;
    let paragraph = null;
    let lists = [];
    for (let index = 0; index < lines.length; index++) {
        const line = lines[index];
        const fence = line.match(/^\s*(```|~~~)\s*([\w+#.-]*)/);
        if (fence) {
            paragraph = null; lists = [];
            const body = [];
            while (++index < lines.length && !lines[index].trim().startsWith(fence[1])) body.push(lines[index]);
            const pre = element('pre');
            if (fence[2]) pre.dataset.lang = fence[2];
            pre.append(element('code', body.join('\n')));
            root.append(pre);
            continue;
        }
        if (!line.trim()) {
            paragraph = null;
            if (!listLine.test(lines[index + 1] || '')) lists = [];
            continue;
        }
        const heading = line.match(/^\s*(#{1,6})\s+(.*?)\s*#*\s*$/);
        if (heading) {
            paragraph = null; lists = [];
            root.append(inline(element(heading[1].length <= 3 ? 'h3' : 'h4'), heading[2]));
            continue;
        }
        if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(line)) { paragraph = null; lists = []; root.append(element('hr')); continue; }
        if (/^\s*\|.*\|\s*$/.test(line) && /^\s*\|?\s*:?-{2,}/.test(lines[index + 1] || '')) {
            paragraph = null; lists = [];
            const table = element('table');
            const head = table.createTHead().insertRow();
            for (const cell of cells(line)) head.append(inline(element('th'), cell));
            const body = table.createTBody();
            index++;
            while (index + 1 < lines.length && /^\s*\|.*\|\s*$/.test(lines[index + 1])) {
                const row = body.insertRow();
                for (const cell of cells(lines[++index])) inline(row.insertCell(), cell);
            }
            root.append(table);
            continue;
        }
        const quote = line.match(/^\s*>\s?(.*)$/);
        if (quote) {
            lists = [];
            if (paragraph?.parentElement?.tagName === 'BLOCKQUOTE') { paragraph.append(element('br')); inline(paragraph, quote[1]); continue; }
            const previous = root.lastElementChild;
            const block = previous?.tagName === 'BLOCKQUOTE' ? previous : root.appendChild(element('blockquote'));
            paragraph = block.appendChild(element('p'));
            inline(paragraph, quote[1]);
            continue;
        }
        const item = line.match(listLine);
        if (item) {
            paragraph = null;
            const depth = Math.floor(item[1].replace(/\t/g, '    ').length / 2);
            const ordered = /\d/.test(item[2]);
            while (lists.length && lists[lists.length - 1].depth > depth) lists.pop();
            let current = lists[lists.length - 1];
            if (current && current.depth === depth && current.ordered !== ordered) { lists.pop(); current = lists[lists.length - 1]; }
            if (!current || current.depth < depth) {
                const list = element(ordered ? 'ol' : 'ul');
                if (ordered && Number.parseInt(item[2], 10) > 1) list.start = Number.parseInt(item[2], 10);
                (current ? current.list.lastElementChild || current.list : root).append(list);
                current = { list, depth, ordered };
                lists.push(current);
            }
            current.list.append(inline(element('li'), item[3]));
            continue;
        }
        if (lists.length && /^\s{2,}\S/.test(line)) {
            const last = lists[lists.length - 1].list.lastElementChild;
            if (last) { last.append(document.createTextNode(' ')); inline(last, line.trim()); continue; }
        }
        lists = [];
        if (paragraph && paragraph.parentElement === root) { paragraph.append(element('br')); inline(paragraph, line); }
        else { paragraph = root.appendChild(element('p')); inline(paragraph, line); }
    }
    return root;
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
let feedbackTimer;
function feedback(message = '', { tone = 'info', retry } = {}) {
    const target = $('feedback');
    clearTimeout(feedbackTimer);
    target.replaceChildren();
    target.className = 'feedback' + (tone === 'error' ? ' error' : '');
    if (!message) return;
    if (tone === 'error') target.append(icon('alert'));
    target.append(element('span', message));
    if (retry) target.append(button('Try again', () => { feedback(); retry(); }, 'retry'));
    if (tone !== 'error') feedbackTimer = setTimeout(() => feedback(), 2600);
}
function explainError(error, retry) {
    if (error.name === 'AbortError') return;
    const delay = error.retryAfter;
    const wait = delay ? (delay < 90 ? ' Try again in about ' + Math.max(1, Math.round(delay)) + ' seconds.' : ' Try again in about ' + Math.ceil(delay / 60) + ' minutes.') : '';
    feedback((error.message || 'Something went wrong.') + wait, { tone: 'error', retry: delay ? undefined : retry });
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
function distanceFromBottom() {
    const viewport = $('viewport');
    return viewport.scrollHeight - viewport.scrollTop - viewport.clientHeight;
}
function scrollBottom(smooth = false) {
    state.follow = true;
    $('viewport').scrollTo({ top: $('viewport').scrollHeight, behavior: smooth ? 'smooth' : 'auto' });
}
// Keeps the newest text in view only while the reader is at the bottom; scrolling up hands control back to them.
function followStream() { if (state.follow) $('viewport').scrollTop = $('viewport').scrollHeight; }
function updateScrollState() {
    const distance = distanceFromBottom();
    if (distance < 6) state.follow = true;
    document.querySelector('main').classList.toggle('scrolled', $('viewport').scrollTop > 4);
    $('jump').hidden = !(distance > 160 && !$('transcript').hidden);
}

function renderHistory() {
    const query = $('history-search').value.toLowerCase().trim();
    const matches = state.history.filter(chat => chat.title.toLowerCase().includes(query));
    $('history').replaceChildren();
    if (!matches.length) $('history').append(element('p', state.historyError || (query ? 'No matching chats.' : 'Your conversations will appear here.')));
    for (const chat of matches) {
        const control = button(chat.title, () => openChat(chat.id), 'history-item');
        control.style.animationDelay = Math.min(matches.indexOf(chat), 12) * 18 + 'ms';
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
    $('stop').hidden = !state.run;
    $('stop').disabled = false;
    const chips = $('draft-chips');
    chips.replaceChildren();
    for (const control of document.querySelectorAll('[data-mode]')) control.setAttribute('aria-pressed', String(control.dataset.mode === state.mode));
    if (controls[state.mode]) {
        const summary = Object.values(state.filters).filter(Boolean).join(' · ');
        const edit = button(kindName[state.mode] + (summary ? ' · ' + summary : ' · Add filters'), () => showFilters(state.mode));
        edit.prepend(icon('sliders'));
        chips.append(edit);
        const remove = button(null, () => { state.mode = 'auto'; state.filters = {}; renderComposer(); });
        remove.append(icon('x'));
        remove.setAttribute('aria-label', 'Clear research filters');
        chips.append(remove);
    }
    if (state.file) {
        const remove = button(state.file.name, () => { state.file = null; $('file').value = ''; renderComposer(); });
        remove.prepend(icon('file'));
        remove.append(icon('x'));
        remove.setAttribute('aria-label', 'Remove PDF ' + state.file.name);
        chips.append(remove);
    }
    chips.hidden = !chips.children.length;
    $('send').disabled = busy || !($('message').value.trim() || state.file || controls[state.mode]);
}
function fitComposer() {
    const box = $('message');
    box.style.height = 'auto';
    box.style.height = Math.min(box.scrollHeight, 200) + 'px';
}
function resetDraft() {
    $('message').value = '';
    fitComposer();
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
    const link = externalLink('Open original source ', source.url);
    link?.append(icon('external'));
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
            inline(answer, sentence.text);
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
            const link = externalLink(report.kind === 'jobs' ? 'View vacancy ' : 'View offer ', source?.url);
            link?.append(icon('external'));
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
        section.append(element('summary', report.sources.length + (report.sources.length === 1 ? ' source' : ' sources')));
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
    const copy = iconButton('copy', 'Copy', () => copyAnswer(message, copy));
    footer.append(copy);
    if (idle) {
        const pdf = report.kind === 'pdf' && report.sources.some(source => !source.url);
        if (['jobs', 'marketplace', 'research'].includes(report.kind)) footer.append(iconButton('refresh', 'Refresh research', () => submit(message.id), 'spin'));
        else if (report.kind === 'chat' || pdf) footer.append(iconButton('refresh', 'Regenerate', () => submit(message.id), 'spin'));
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
function flashCopied(control) {
    control.replaceChildren(icon('check'));
    control.classList.add('done');
    setTimeout(() => { control.replaceChildren(icon('copy')); control.classList.remove('done'); }, 1600);
}
async function copyAnswer(message, control) {
    try {
        await navigator.clipboard.writeText(answerText(message));
        if (control) flashCopied(control);
        else feedback('Copied to the clipboard.');
    } catch { feedback('Copying is not available in this browser.'); }
}
function ask(question) {
    if (state.run || state.submitting) return;
    resetDraft();
    $('message').value = question;
    submit();
}
function assistantHead(kind) {
    const head = element('div', null, 'turn-head');
    head.append(mark(), element('span', 'Atlas', 'turn-label'));
    if (kindName[kind]) head.append(element('span', kindName[kind], 'kind'));
    return head;
}
function messageNode(message, last, lastUser) {
    const user = message.role === 'user';
    const article = element('article', null, 'turn ' + (user ? 'user' : 'assistant') + (last && !user ? ' latest' : ''));
    // Only messages appearing for the first time animate in; re-renders keep the page still.
    const key = user ? 'user:' + (message.id || message.clientId || message.text) : message.id;
    if (key && !state.seen.has(key)) { state.seen.add(key); article.classList.add('enter'); }
    if (user && message.id) state.seen.add('user:' + message.id);
    if (user) article.append(element('span', 'You', 'turn-label'));
    else article.append(assistantHead(message.report?.kind));
    if (message.text && !(!user && message.report?.answer?.length)) article.append(user ? element('p', message.text, 'message-text') : markdown(message.text));
    if (message.attachment) {
        const file = element('p', null, 'attachment');
        file.append(icon('file'), message.attachment);
        article.append(file);
    }
    if (message.filters && Object.keys(message.filters).length) article.append(element('p', Object.values(message.filters).join(' · '), 'attachment'));
    renderReport(article, message, last);
    if (user && lastUser && message.text && !state.run && !state.submitting && !state.pending) {
        const tools = element('div', null, 'answer-tools');
        const copy = iconButton('copy', 'Copy', async () => {
            try { await navigator.clipboard.writeText(message.text); flashCopied(copy); } catch { /* Clipboard unavailable. */ }
        });
        tools.append(iconButton('pencil', 'Edit and resend', () => {
            resetDraft();
            $('message').value = message.text;
            $('depth').value = message.depth === 'detailed' ? 'detailed' : 'quick';
            fitComposer();
            renderComposer();
            $('message').focus();
        }), copy);
        article.append(tools);
    }
    return article;
}
function thinkingNode(fresh) {
    const node = element('div', null, 'thinking' + (fresh ? ' enter' : ''));
    node.setAttribute('role', 'status');
    node.append(mark(), element('span', 'Thinking'));
    return node;
}
function render() {
    const messages = state.chat?.messages || [];
    const live = state.run || state.pending;
    const visible = Boolean(messages.length || live);
    $('welcome').hidden = visible;
    $('transcript').hidden = !visible;
    $('chat-title').textContent = state.chat?.title || 'New chat';
    $('chat-actions').hidden = !state.chat;
    const lastUser = messages.findLast(item => item.role === 'user');
    const wasThinking = Boolean($('transcript').querySelector('.thinking'));
    $('transcript').replaceChildren(...messages.map((message, index) => messageNode(message, index === messages.length - 1, message === lastUser)));
    if (live) {
        const pendingUser = state.run?.userMessage || state.pending?.userMessage;
        if (pendingUser && !messages.some(item => item.id && item.id === pendingUser.id)) $('transcript').append(messageNode(pendingUser));
        const shown = state.run?.draft ? state.run.draft.slice(0, state.run.shown || 0) : '';
        if (shown) {
            const draft = element('article', null, 'turn assistant latest');
            if (!state.seen.has(state.run.id)) { state.seen.add(state.run.id); draft.classList.add('enter'); }
            draft.id = 'stream-turn';
            draft.append(assistantHead(), markdown(shown));
            $('transcript').append(draft);
        } else $('transcript').append(thinkingNode(!wasThinking));
    }
    renderHistory();
    renderComposer();
}
function leaveView() {
    state.view++;
    state.run = null;
    state.pending = null;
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
        else { render(); scrollBottom(); updateScrollState(); }
    } catch (error) {
        if (view === state.view) { render(); explainError(error); }
    }
}
// Lets the smooth text reveal catch up before the saved message replaces the live draft.
function drain(run) {
    return new Promise(resolve => {
        const started = Date.now();
        const check = () => (!run.draft || run.shown >= run.draft.length || Date.now() - started > 1500) ? resolve() : requestAnimationFrame(check);
        check();
    });
}
async function finishRun(id, view, data) {
    if (state.run?.id === id) await drain(state.run);
    if (view !== state.view) return;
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
    followStream();
    updateScrollState();
    if (data.error) explainError({ message: data.error, retryAfter: data.retryAfter }, data.state === 'cancelled' ? undefined : state.lastSubmit);
}
// Reveals streamed text at a steady pace, so bursty network chunks read as one smooth stream.
function paintDraft() {
    const run = state.run;
    if (!run || run.painting) return;
    run.painting = true;
    const step = () => {
        if (state.run !== run) return;
        const remaining = run.draft.length - run.shown;
        if (remaining <= 0) { run.painting = false; return; }
        run.shown += Math.max(2, Math.ceil(remaining / 10));
        const body = document.querySelector('#stream-turn .md');
        if (!body) render();
        else body.replaceWith(markdown(run.draft.slice(0, run.shown)));
        followStream();
        requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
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
            if (event === 'done') { reader.cancel().catch(() => {}); return data; }
            if (event === 'snapshot') {
                state.run.started = data.started;
                state.run.stage = data.stage;
                state.run.draft = data.draft || '';
                state.run.shown = state.run.draft.length;
                if (!state.run.userMessage) state.run.userMessage = data.userMessage;
                render();
                followStream();
            } else if (event === 'stage') {
                state.run.stage = data;
            } else if (event === 'sources') {
                state.run.sources = data.length;
            } else if (event === 'delta') {
                state.run.draft += data;
                paintDraft();
            } else if (event === 'reset') {
                state.run.draft = '';
                state.run.shown = 0;
                render();
            }
        }
    }
}
async function watch(id, view, userMessage) {
    state.run = { id, userMessage, started: Date.now(), draft: '', shown: 0, sources: 0 };
    state.pending = null;
    render();
    followStream();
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
                followStream();
            }
            state.run.stage = data.stage;
        } catch (error) {
            if (view !== state.view) return;
            if (++failures >= 3) {
                state.run = null;
                if (state.draft) restoreDraft(state.draft);
                state.draft = null;
                render();
                explainError(error, state.lastSubmit);
                return;
            }
        }
        await new Promise(resolve => setTimeout(resolve, 850));
    }
}
function restoreDraft(draft, saved = false) {
    if (draft.refresh || $('message').value || state.file || state.mode !== 'auto') return;
    $('message').value = draft.text;
    fitComposer();
    $('depth').value = draft.depth;
    state.mode = draft.mode;
    state.filters = draft.filters;
    state.file = draft.file;
    state.clientId = saved ? null : draft.clientId;
}
// Returns a failed message to the composer exactly as it was sent.
function putBack(draft) {
    $('message').value = draft.text;
    $('depth').value = draft.depth;
    state.mode = draft.mode;
    state.filters = draft.filters;
    state.file = draft.file;
    fitComposer();
    renderComposer();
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
    state.lastSubmit = () => {
        if (state.run || state.submitting) return;
        if (!refresh) putBack(draft);
        submit(refresh);
    };
    // Show the message and the thinking indicator at once; the network catches up behind them.
    const userMessage = refresh ? null : { role: 'user', clientId: draft.clientId, text: draft.text || draft.filters.role || draft.filters.product || 'Summarize this PDF.',
        filters: draft.filters, attachment: draft.file?.name };
    state.pending = { userMessage };
    if (!refresh) { $('message').value = ''; fitComposer(); }
    feedback();
    render();
    scrollBottom();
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
            state.pending = null;
            await openChat(state.chat.id);
            return;
        }
        state.draft = draft;
        watch(result.run, view, userMessage);
    } catch (error) {
        if (view !== state.view) return;
        state.submitting = false;
        state.pending = null;
        if (!refresh) {
            putBack(draft);
            state.clientId = draft.clientId;
        }
        render();
        explainError(error, error.clarification ? undefined : state.lastSubmit);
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
            $('identity').textContent = identity ? 'Private workspace' : '';
            $('identity').hidden = !identity;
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
$('message').addEventListener('input', () => { state.clientId = null; fitComposer(); renderComposer(); });
$('viewport').addEventListener('scroll', updateScrollState, { passive: true });
$('viewport').addEventListener('wheel', event => { if (event.deltaY < 0) state.follow = false; }, { passive: true });
let touchY = 0;
$('viewport').addEventListener('touchstart', event => { touchY = event.touches[0].clientY; }, { passive: true });
$('viewport').addEventListener('touchmove', event => { if (event.touches[0].clientY > touchY + 4) state.follow = false; }, { passive: true });
$('viewport').addEventListener('keydown', event => { if (['ArrowUp', 'PageUp', 'Home'].includes(event.key)) state.follow = false; });
new ResizeObserver(() => { if (state.follow && (state.run || state.pending)) followStream(); updateScrollState(); }).observe($('transcript'));
$('jump').addEventListener('click', () => scrollBottom(true));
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
    else { $('message').value = 'Explain '; fitComposer(); renderComposer(); $('message').focus(); }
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
// Crossfades the page between themes; falls back to colour transitions where View Transitions are unavailable.
function switchTheme(theme) {
    const root = document.documentElement;
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return setTheme(theme);
    if (document.startViewTransition) return document.startViewTransition(() => setTheme(theme));
    root.classList.add('theme-fade');
    setTheme(theme);
    setTimeout(() => root.classList.remove('theme-fade'), 320);
}
setTheme(document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light');
$('theme').addEventListener('click', () => {
    const theme = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
    switchTheme(theme);
    try { localStorage.setItem('echosphere-theme', theme); } catch { /* Storage unavailable. */ }
});
render();
loadHistory();
initAccounts();
