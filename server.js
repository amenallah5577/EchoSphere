require('dotenv').config();
const dns = require('node:dns').promises;
const net = require('node:net');
const path = require('node:path');
const express = require('express');
const cors = require('cors');
const Groq = require('groq-sdk');
const mongoose = require('mongoose');
const basicAuth = require('express-basic-auth');
const multer = require('multer');
const pdfParse = require('pdf-parse');
const rateLimit = require('express-rate-limit');

const app = express();
app.use(cors());
app.use(express.json({ limit: '1mb' }));
app.use(express.urlencoded({ extended: true, limit: '1mb' }));

const TAVILY_API_BASE_URL = 'https://api.tavily.com';
const DEFAULT_USER_AGENT = 'Mozilla/5.0 (compatible; EchoSphereBot/2.0; +https://github.com/amenallah5577/EchoSphere)';

function parseIntegerEnv(name, fallback, min, max) {
    const value = Number.parseInt(process.env[name], 10);
    if (Number.isNaN(value)) return fallback;
    return Math.min(Math.max(value, min), max);
}

function parseListEnv(name) {
    return (process.env[name] || '')
        .split(',')
        .map(item => item.trim())
        .filter(Boolean);
}

function parseBoolEnv(name, fallback = false) {
    if (!process.env[name]) return fallback;
    return ['1', 'true', 'yes', 'on'].includes(process.env[name].toLowerCase());
}

function parseBooleanValue(value, fallback = false) {
    if (typeof value === 'boolean') return value;
    if (typeof value !== 'string') return fallback;
    if (['1', 'true', 'yes', 'on'].includes(value.toLowerCase())) return true;
    if (['0', 'false', 'no', 'off'].includes(value.toLowerCase())) return false;
    return fallback;
}

function pickAllowed(value, allowed, fallback) {
    const normalized = String(value || '').toLowerCase();
    return allowed.includes(normalized) ? normalized : fallback;
}

const config = {
    searchMaxResults: parseIntegerEnv('SEARCH_MAX_RESULTS', 8, 1, 20),
    searchDeepResults: parseIntegerEnv('SEARCH_DEEP_RESULTS', 5, 0, 10),
    searchDepth: pickAllowed(process.env.SEARCH_DEPTH, ['advanced', 'basic', 'fast', 'ultra-fast'], 'advanced'),
    searchContentFormat: pickAllowed(process.env.SEARCH_CONTENT_FORMAT, ['markdown', 'text'], 'markdown'),
    searchTimeoutMs: parseIntegerEnv('SEARCH_TIMEOUT_MS', 20000, 1000, 60000),
    scrapeTimeoutMs: parseIntegerEnv('SCRAPE_TIMEOUT_MS', 12000, 1000, 60000),
    scrapeMaxBytes: parseIntegerEnv('SCRAPE_MAX_BYTES', 2 * 1024 * 1024, 256 * 1024, 10 * 1024 * 1024),
    scrapeMaxChars: parseIntegerEnv('SCRAPE_MAX_CHARS', 5000, 1000, 20000),
    pdfMaxBytes: parseIntegerEnv('PDF_MAX_BYTES', 15 * 1024 * 1024, 1024 * 1024, 50 * 1024 * 1024),
    includeImages: parseBoolEnv('SEARCH_INCLUDE_IMAGES', false),
    includeDomains: parseListEnv('SEARCH_INCLUDE_DOMAINS'),
    excludeDomains: parseListEnv('SEARCH_EXCLUDE_DOMAINS'),
    country: process.env.SEARCH_COUNTRY || ''
};

const apiLimiter = rateLimit({
    windowMs: 60 * 1000,
    max: 30,
    standardHeaders: true,
    legacyHeaders: false
});

const historyLimiter = rateLimit({
    windowMs: 60 * 1000,
    max: 60,
    standardHeaders: true,
    legacyHeaders: false
});

const upload = multer({
    storage: multer.memoryStorage(),
    limits: {
        fileSize: config.pdfMaxBytes,
        files: 1
    },
    fileFilter: (req, file, cb) => {
        if (file.mimetype === 'application/pdf') return cb(null, true);
        return cb(new Error('Only PDF uploads are supported.'));
    }
});

const adminLock = basicAuth({
    users: { [process.env.ADMIN_USERNAME || 'admin']: process.env.ADMIN_PASSWORD || 'password123' },
    challenge: true,
    realm: 'Secure Admin Area'
});

app.get('/admin.html', adminLock, (req, res) => {
    res.sendFile(path.join(__dirname, 'public', 'admin.html'));
});

app.get('/atlas', (req, res) => {
    res.sendFile(path.join(__dirname, 'public', 'atlas.html'));
});

app.use('/api/atlas', require('./atlas/router').createAtlasRouter());

app.use(express.static('public'));

let mongoReady = false;

if (process.env.MONGODB_URI) {
    mongoose.connect(process.env.MONGODB_URI)
        .then(() => {
            mongoReady = true;
            console.log('Connected to MongoDB.');
        })
        .catch(err => console.error('MongoDB connection error:', err.message));
} else {
    console.warn('MONGODB_URI is not set. History persistence is disabled.');
}

const HistorySchema = new mongoose.Schema({
    prompt: String,
    title: String,
    url: String,
    sourceCount: Number,
    date: { type: Date, default: Date.now }
});
const History = mongoose.model('History', HistorySchema);

let groqClient = null;

function getGroqClient() {
    if (!process.env.GROQ_API_KEY) {
        throw new Error('GROQ_API_KEY is not set.');
    }

    if (!groqClient) {
        groqClient = new Groq({ apiKey: process.env.GROQ_API_KEY });
    }

    return groqClient;
}

function normalizeWhitespace(value) {
    return String(value || '')
        .replace(/\r/g, '\n')
        .replace(/\u0000/g, '')
        .replace(/[ \t]+/g, ' ')
        .replace(/\n{3,}/g, '\n\n')
        .trim();
}

function truncateText(value, maxChars = config.scrapeMaxChars) {
    const text = normalizeWhitespace(value);
    if (text.length <= maxChars) return text;
    return `${text.slice(0, maxChars - 1).trim()}...`;
}

function normalizeUrl(url) {
    try {
        const parsed = new URL(url);
        parsed.hash = '';
        if ((parsed.protocol === 'https:' && parsed.port === '443') || (parsed.protocol === 'http:' && parsed.port === '80')) {
            parsed.port = '';
        }
        parsed.pathname = parsed.pathname.replace(/\/+$/, '') || '/';
        return parsed.toString();
    } catch {
        return '';
    }
}

function getHostname(url) {
    try {
        return new URL(url).hostname.replace(/^www\./i, '');
    } catch {
        return '';
    }
}

function isPublicHostname(hostname) {
    const host = hostname.toLowerCase();
    return host &&
        host !== 'localhost' &&
        host !== '0.0.0.0' &&
        host !== '::1' &&
        !host.endsWith('.local') &&
        !host.endsWith('.internal') &&
        !host.endsWith('.localhost');
}

function isPrivateIp(address) {
    const ipVersion = net.isIP(address);
    if (!ipVersion) return false;

    if (ipVersion === 4) {
        const parts = address.split('.').map(Number);
        const first = parts[0];
        const second = parts[1];
        return first === 10 ||
            first === 127 ||
            first === 0 ||
            (first === 100 && second >= 64 && second <= 127) ||
            (first === 169 && second === 254) ||
            (first === 172 && second >= 16 && second <= 31) ||
            (first === 192 && second === 168) ||
            (first === 198 && (second === 18 || second === 19)) ||
            first >= 224;
    }

    const normalized = address.toLowerCase();
    return normalized === '::1' ||
        normalized === '::' ||
        normalized.startsWith('fc') ||
        normalized.startsWith('fd') ||
        normalized.startsWith('fe80:') ||
        normalized.startsWith('::ffff:10.') ||
        normalized.startsWith('::ffff:127.') ||
        normalized.startsWith('::ffff:192.168.');
}

async function validatePublicUrl(url) {
    let parsed;
    try {
        parsed = new URL(url);
    } catch {
        return null;
    }

    if (!['http:', 'https:'].includes(parsed.protocol)) return null;
    if (!isPublicHostname(parsed.hostname)) return null;

    const hostnameIp = net.isIP(parsed.hostname);
    if (hostnameIp && isPrivateIp(parsed.hostname)) return null;

    try {
        const records = await dns.lookup(parsed.hostname, { all: true, verbatim: true });
        if (!records.length || records.some(record => isPrivateIp(record.address))) return null;
    } catch {
        return null;
    }

    return parsed;
}

async function filterPublicUrls(urls, limit = 10) {
    const normalizedUrls = urls.map(normalizeUrl).filter(Boolean).slice(0, limit);
    const validations = await Promise.all(normalizedUrls.map(async (url) => {
        const parsed = await validatePublicUrl(url);
        return parsed ? normalizeUrl(parsed.toString()) : '';
    }));
    return validations.filter(Boolean);
}

async function readLimitedText(response, maxBytes) {
    const reader = response.body && response.body.getReader ? response.body.getReader() : null;
    if (!reader) {
        const text = await response.text();
        return text.slice(0, maxBytes);
    }

    const decoder = new TextDecoder();
    let bytesRead = 0;
    let output = '';

    while (true) {
        const { done, value } = await reader.read();
        if (done) break;

        bytesRead += value.byteLength;
        if (bytesRead > maxBytes) {
            await reader.cancel();
            throw new Error('Response body exceeded the configured scrape limit.');
        }

        output += decoder.decode(value, { stream: true });
    }

    output += decoder.decode();
    return output;
}

async function fetchPublicHtml(url, redirectCount = 0) {
    if (redirectCount > 4) throw new Error('Too many redirects while scraping.');

    const parsed = await validatePublicUrl(url);
    if (!parsed) return null;

    const response = await fetch(parsed.toString(), {
        headers: {
            'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,text/plain;q=0.8,*/*;q=0.5',
            'User-Agent': DEFAULT_USER_AGENT
        },
        redirect: 'manual',
        signal: AbortSignal.timeout(config.scrapeTimeoutMs)
    });

    if ([301, 302, 303, 307, 308].includes(response.status)) {
        const location = response.headers.get('location');
        if (!location) return null;
        return fetchPublicHtml(new URL(location, parsed).toString(), redirectCount + 1);
    }

    if (!response.ok) return null;

    const contentType = response.headers.get('content-type') || '';
    if (!/text\/html|application\/xhtml\+xml|text\/plain/i.test(contentType)) return null;

    const contentLength = Number.parseInt(response.headers.get('content-length') || '0', 10);
    if (contentLength > config.scrapeMaxBytes) return null;

    return readLimitedText(response, config.scrapeMaxBytes);
}

function decodeHtmlEntities(value) {
    return value
        .replace(/&nbsp;/gi, ' ')
        .replace(/&amp;/gi, '&')
        .replace(/&quot;/gi, '"')
        .replace(/&#039;/gi, "'")
        .replace(/&apos;/gi, "'")
        .replace(/&lt;/gi, '<')
        .replace(/&gt;/gi, '>')
        .replace(/&#(\d+);/g, (_, code) => String.fromCharCode(Number(code)))
        .replace(/&#x([0-9a-f]+);/gi, (_, code) => String.fromCharCode(Number.parseInt(code, 16)));
}

function extractHtmlMetadata(html) {
    const title = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] || '';
    const description = html.match(/<meta[^>]+name=["']description["'][^>]+content=["']([^"']+)["'][^>]*>/i)?.[1] ||
        html.match(/<meta[^>]+property=["']og:description["'][^>]+content=["']([^"']+)["'][^>]*>/i)?.[1] || '';

    return {
        title: truncateText(decodeHtmlEntities(title), 160),
        description: truncateText(decodeHtmlEntities(description), 320)
    };
}

function htmlToText(html) {
    const withoutNoise = html
        .replace(/<!--[\s\S]*?-->/g, ' ')
        .replace(/<script[\s\S]*?<\/script>/gi, ' ')
        .replace(/<style[\s\S]*?<\/style>/gi, ' ')
        .replace(/<noscript[\s\S]*?<\/noscript>/gi, ' ')
        .replace(/<svg[\s\S]*?<\/svg>/gi, ' ')
        .replace(/<(nav|footer|header|form|aside)[\s\S]*?<\/\1>/gi, ' ')
        .replace(/<(br|p|div|li|tr|h[1-6])\b[^>]*>/gi, '\n')
        .replace(/<[^>]*>/g, ' ');

    return truncateText(decodeHtmlEntities(withoutNoise));
}

function queryTerms(query) {
    return normalizeWhitespace(query)
        .toLowerCase()
        .replace(/[^a-z0-9\s-]/g, ' ')
        .split(/\s+/)
        .filter(term => term.length > 2)
        .slice(0, 18);
}

function selectRelevantExtract(text, query, maxChars = config.scrapeMaxChars) {
    const normalized = normalizeWhitespace(text);
    if (normalized.length <= maxChars) return normalized;

    const terms = queryTerms(query);
    if (!terms.length) return truncateText(normalized, maxChars);

    const paragraphs = normalized.split(/\n{2,}|(?<=[.!?])\s+(?=[A-Z0-9])/).filter(Boolean);
    const ranked = paragraphs
        .map((paragraph, index) => {
            const haystack = paragraph.toLowerCase();
            const score = terms.reduce((sum, term) => sum + (haystack.includes(term) ? 1 : 0), 0);
            return { paragraph, index, score };
        })
        .filter(item => item.score > 0)
        .sort((a, b) => b.score - a.score || a.index - b.index)
        .slice(0, 8)
        .sort((a, b) => a.index - b.index)
        .map(item => item.paragraph)
        .join('\n\n');

    return truncateText(ranked || normalized, maxChars);
}

async function scrapeUrl(url, query = '') {
    try {
        const html = await fetchPublicHtml(url);
        if (!html) return null;

        const metadata = extractHtmlMetadata(html);
        const text = htmlToText(html);
        const content = selectRelevantExtract(text, query);

        return {
            title: metadata.title,
            description: metadata.description,
            content
        };
    } catch (err) {
        console.error(`Fallback scrape failed for ${url}:`, err.message);
        return null;
    }
}

async function tavilyRequest(endpoint, payload) {
    if (!process.env.TAVILY_API_KEY) {
        throw new Error('TAVILY_API_KEY is not set.');
    }

    const response = await fetch(`${TAVILY_API_BASE_URL}/${endpoint}`, {
        method: 'POST',
        headers: {
            'Authorization': `Bearer ${process.env.TAVILY_API_KEY}`,
            'Content-Type': 'application/json'
        },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(config.searchTimeoutMs)
    });

    const raw = await response.text();
    let data = {};
    try {
        data = raw ? JSON.parse(raw) : {};
    } catch {
        data = { error: raw };
    }

    if (!response.ok) {
        const message = data.error || data.detail || raw || response.statusText;
        throw new Error(`Tavily ${endpoint} failed (${response.status}): ${message}`);
    }

    return data;
}

function normalizeDomainList(value) {
    if (Array.isArray(value)) return value.map(String).map(item => item.trim()).filter(Boolean);
    if (typeof value === 'string') return value.split(',').map(item => item.trim()).filter(Boolean);
    return [];
}

const JOB_MARKETPLACE_PRESETS = {
    all: [],
    broad: ['linkedin.com', 'indeed.com', 'glassdoor.com', 'ziprecruiter.com'],
    remote: ['remoteok.com', 'weworkremotely.com', 'remotive.com', 'workingnomads.com'],
    tech: ['wellfound.com', 'builtin.com', 'dice.com', 'linkedin.com'],
    freelance: ['upwork.com', 'freelancer.com', 'peopleperhour.com']
};

function resolveJobMarketplaceDomains(rawOptions = {}) {
    const preset = JOB_MARKETPLACE_PRESETS[rawOptions.marketplacePreset] || [];
    const customDomains = normalizeDomainList(rawOptions.includeDomains || rawOptions.include_domains);
    return Array.from(new Set([...preset, ...customDomains]));
}

function buildJobMarketplaceQuery(rawOptions = {}) {
    return normalizeWhitespace([
        rawOptions.role || rawOptions.query || '',
        rawOptions.experienceLevel || '',
        rawOptions.employmentType || '',
        rawOptions.workMode || '',
        rawOptions.location || '',
        'jobs hiring apply'
    ].filter(Boolean).join(' '));
}

function inferFreshness(query) {
    const normalized = query.toLowerCase();
    if (/\b(today|breaking|past 24|last 24|right now)\b/.test(normalized)) return 'day';
    if (/\b(this week|last week|recent|latest|new|posted this week)\b/.test(normalized)) return 'week';
    if (/\b(this month|last month|past month)\b/.test(normalized)) return 'month';
    return '';
}

function inferTopic(query) {
    const normalized = query.toLowerCase();
    if (/\b(news|breaking|election|politics|sports|war|earthquake|weather)\b/.test(normalized)) return 'news';
    if (/\b(stock|stocks|earnings|market cap|revenue|finance|financial|crypto|bitcoin|nasdaq|nyse)\b/.test(normalized)) return 'finance';
    return 'general';
}

function buildSearchOptions(query, rawOptions = {}) {
    const maxResults = Number.parseInt(rawOptions.maxResults || rawOptions.max_results || config.searchMaxResults, 10);
    const deepResults = Number.parseInt(rawOptions.deepResults || rawOptions.deep_results || config.searchDeepResults, 10);
    const includeDomains = rawOptions.vertical === 'jobs'
        ? resolveJobMarketplaceDomains(rawOptions)
        : normalizeDomainList(rawOptions.includeDomains || rawOptions.include_domains);
    const excludeDomains = normalizeDomainList(rawOptions.excludeDomains || rawOptions.exclude_domains);
    const inferredFreshness = inferFreshness(query);

    return {
        maxResults: Math.min(Math.max(Number.isNaN(maxResults) ? config.searchMaxResults : maxResults, 1), 20),
        deepResults: Math.min(Math.max(Number.isNaN(deepResults) ? config.searchDeepResults : deepResults, 0), 10),
        searchDepth: pickAllowed(rawOptions.searchDepth || rawOptions.search_depth, ['advanced', 'basic', 'fast', 'ultra-fast'], config.searchDepth),
        topic: pickAllowed(rawOptions.topic, ['general', 'news', 'finance'], inferTopic(query)),
        timeRange: pickAllowed(rawOptions.timeRange || rawOptions.time_range, ['day', 'week', 'month', 'year', 'd', 'w', 'm', 'y'], inferredFreshness),
        includeDomains: includeDomains.length ? includeDomains : config.includeDomains,
        excludeDomains: excludeDomains.length ? excludeDomains : config.excludeDomains,
        country: rawOptions.country || config.country,
        includeImages: parseBooleanValue(rawOptions.includeImages ?? rawOptions.include_images, config.includeImages)
    };
}

function compactResult(result, query) {
    const url = normalizeUrl(result.url);
    const rawContent = result.raw_content || result.rawContent || '';
    const content = normalizeWhitespace(result.content || '');
    const deepContent = truncateText(rawContent || content, config.scrapeMaxChars);

    return {
        title: normalizeWhitespace(result.title || ''),
        url,
        sourceHost: getHostname(url),
        content: truncateText(content, 1200),
        score: typeof result.score === 'number' ? result.score : null,
        publishedDate: result.published_date || result.publishedDate || '',
        favicon: result.favicon || '',
        deepContent: selectRelevantExtract(deepContent, query),
        contentSource: rawContent ? 'tavily-search-raw' : (content ? 'tavily-search-snippet' : 'empty')
    };
}

function dedupeResults(results) {
    const seen = new Map();
    for (const result of results) {
        if (!result.url) continue;
        const key = result.url.replace(/[?#].*$/, '').replace(/\/$/, '');
        const existing = seen.get(key);
        if (!existing || (result.score || 0) > (existing.score || 0)) {
            seen.set(key, result);
        }
    }
    return Array.from(seen.values()).sort((a, b) => (b.score || 0) - (a.score || 0));
}

async function extractUrlsWithTavily(urls, query = '') {
    const validUrls = await filterPublicUrls(urls, 10);
    if (!validUrls.length) return new Map();

    try {
        const data = await tavilyRequest('extract', {
            urls: validUrls,
            query,
            chunks_per_source: 5,
            extract_depth: 'advanced',
            include_images: false,
            include_favicon: true,
            format: config.searchContentFormat === 'text' ? 'text' : 'markdown',
            timeout: Math.min(Math.max(Math.ceil(config.searchTimeoutMs / 1000), 1), 60),
            include_usage: true
        });

        const extracted = new Map();
        for (const result of data.results || []) {
            const url = normalizeUrl(result.url);
            const content = selectRelevantExtract(result.raw_content || '', query);
            if (url && content) {
                extracted.set(url, {
                    content,
                    favicon: result.favicon || '',
                    contentSource: 'tavily-extract'
                });
            }
        }

        return extracted;
    } catch (err) {
        console.error('Tavily extract failed:', err.message);
        return new Map();
    }
}

async function enrichSearchResults(results, query, options) {
    const enriched = dedupeResults(results.map(result => compactResult(result, query)));
    const candidates = enriched
        .slice(0, options.deepResults)
        .filter(result => !result.deepContent || result.deepContent.length < 800);

    if (candidates.length) {
        const extracted = await extractUrlsWithTavily(candidates.map(result => result.url), query);
        for (const result of candidates) {
            const extraction = extracted.get(result.url);
            if (extraction) {
                result.deepContent = extraction.content;
                result.contentSource = extraction.contentSource;
                if (!result.favicon && extraction.favicon) result.favicon = extraction.favicon;
            }
        }
    }

    const fallbackCandidates = enriched
        .slice(0, options.deepResults)
        .filter(result => !result.deepContent || result.deepContent.length < 500);

    await Promise.allSettled(fallbackCandidates.map(async (result) => {
        const fallback = await scrapeUrl(result.url, query);
        if (!fallback || !fallback.content) return;
        result.deepContent = fallback.content;
        result.contentSource = 'fallback-scrape';
        if (!result.title && fallback.title) result.title = fallback.title;
        if (!result.content && fallback.description) result.content = fallback.description;
    }));

    return enriched;
}

async function searchWebForAgent(query, rawOptions = {}) {
    const options = buildSearchOptions(query, rawOptions);
    const payload = {
        query: truncateText(query, 400),
        search_depth: options.searchDepth,
        chunks_per_source: 3,
        include_answer: 'advanced',
        include_raw_content: config.searchContentFormat === 'text' ? 'text' : 'markdown',
        include_favicon: true,
        include_images: Boolean(options.includeImages),
        include_usage: true,
        max_results: options.maxResults,
        topic: options.topic,
        auto_parameters: true
    };

    if (options.timeRange) payload.time_range = options.timeRange;
    if (options.includeDomains.length) payload.include_domains = options.includeDomains;
    if (options.excludeDomains.length) payload.exclude_domains = options.excludeDomains;
    if (options.country && options.topic === 'general') payload.country = options.country;

    const data = await tavilyRequest('search', payload);
    const results = Array.isArray(data.results) ? data.results : [];
    const enrichedResults = await enrichSearchResults(results, query, options);

    return {
        ...data,
        results: enrichedResults,
        searchOptions: options,
        extractionStats: {
            totalResults: enrichedResults.length,
            enrichedResults: enrichedResults.filter(result => result.deepContent && result.contentSource !== 'tavily-search-snippet').length,
            sources: Array.from(new Set(enrichedResults.map(result => result.contentSource)))
        }
    };
}

function buildClientSources(results) {
    return results.slice(0, 8).map((result, index) => ({
        rank: index + 1,
        title: result.title || result.sourceHost || 'Untitled source',
        url: result.url,
        host: result.sourceHost,
        score: result.score,
        publishedDate: result.publishedDate,
        contentSource: result.contentSource,
        favicon: result.favicon
    }));
}

function buildLiveContext(searchResults) {
    const sources = searchResults.results || [];
    const answer = searchResults.answer ? `Search Answer:\n${truncateText(searchResults.answer, 1600)}\n\n` : '';
    const sourceBlocks = sources.map((result, index) => {
        const lines = [
            `Source ${index + 1}`,
            `Title: ${result.title || 'Untitled'}`,
            `URL: ${result.url}`,
            `Host: ${result.sourceHost || 'unknown'}`,
            result.publishedDate ? `Published or Updated: ${result.publishedDate}` : '',
            typeof result.score === 'number' ? `Relevance Score: ${result.score.toFixed(3)}` : '',
            `Snippet: ${truncateText(result.content || '', 1200)}`,
            `Extracted Content (${result.contentSource}): ${truncateText(result.deepContent || result.content || '', config.scrapeMaxChars)}`
        ].filter(Boolean);

        return lines.join('\n');
    });

    return `${answer}${sourceBlocks.join('\n\n---\n\n')}`.trim();
}

function parseJsonObject(value) {
    if (!value || typeof value !== 'string') return {};
    try {
        return JSON.parse(value);
    } catch {
        const match = value.match(/\{[\s\S]*\}/);
        if (!match) throw new Error('Model did not return a JSON object.');
        return JSON.parse(match[0]);
    }
}

function safeExternalUrl(url) {
    try {
        const parsed = new URL(url);
        return ['http:', 'https:'].includes(parsed.protocol) ? parsed.toString() : '';
    } catch {
        return '';
    }
}

function normalizeAgentResponse(agentResponse, searchResults) {
    const sources = buildClientSources(searchResults.results || []);
    const firstSourceUrl = sources.find(source => safeExternalUrl(source.url))?.url || '';
    const sourceUrlSet = new Set(sources.map(source => normalizeUrl(source.url)));
    const candidateUrl = normalizeUrl(safeExternalUrl(agentResponse.realUrl));
    const realUrl = candidateUrl && sourceUrlSet.has(candidateUrl) ? candidateUrl : firstSourceUrl || '#';

    return {
        icon: typeof agentResponse.icon === 'string' ? agentResponse.icon.slice(0, 8) : '*',
        title: truncateText(agentResponse.title || 'Research Report', 120),
        desc: normalizeWhitespace(agentResponse.desc || ''),
        metrics: Array.isArray(agentResponse.metrics)
            ? agentResponse.metrics.map(item => truncateText(item, 120)).filter(Boolean).slice(0, 4)
            : [],
        primaryAction: truncateText(agentResponse.primaryAction || 'Open primary source', 80),
        secondaryAction: truncateText(agentResponse.secondaryAction || 'Dismiss', 40),
        realUrl,
        sources,
        researchMeta: {
            answer: truncateText(searchResults.answer || '', 800),
            resultCount: sources.length,
            enrichedCount: searchResults.extractionStats?.enrichedResults || 0,
            responseTime: searchResults.response_time || '',
            requestId: searchResults.request_id || '',
            usage: searchResults.usage || null,
            searchDepth: searchResults.searchOptions?.searchDepth || config.searchDepth,
            timeRange: searchResults.searchOptions?.timeRange || ''
        }
    };
}

function parseMaybeJson(value, fallback) {
    if (!value) return fallback;
    if (typeof value !== 'string') return value;
    try {
        return JSON.parse(value);
    } catch {
        return fallback;
    }
}

async function getHistory(limit) {
    if (!mongoReady) return [];
    return History.find({}).sort({ date: -1 }).limit(limit);
}

async function saveHistory(entry) {
    if (!mongoReady) return;
    try {
        await new History(entry).save();
    } catch (dbErr) {
        console.error('Could not save history:', dbErr.message);
    }
}

app.post('/api/jobs', apiLimiter, async (req, res) => {
    try {
        const query = buildJobMarketplaceQuery(req.body);
        if (!query) return res.status(400).json({ error: 'A role or skill is required.' });

        const searchResults = await searchWebForAgent(query, {
            ...req.body,
            vertical: 'jobs',
            topic: 'general'
        });
        const firstListing = searchResults.results.find(result => safeExternalUrl(result.url));

        await saveHistory({
            prompt: query,
            title: `${normalizeWhitespace(req.body.role || 'Job')} opportunities${req.body.location ? ` in ${normalizeWhitespace(req.body.location)}` : ''}`,
            url: firstListing?.url || '#',
            sourceCount: searchResults.results.length
        });

        res.json({
            query,
            jobs: searchResults.results,
            extractionStats: searchResults.extractionStats,
            marketplacePreset: req.body.marketplacePreset || 'broad',
            usage: searchResults.usage || null,
            requestId: searchResults.request_id || ''
        });
    } catch (error) {
        console.error('Jobs API error:', error);
        res.status(500).json({ error: error.message || 'Job search failed.' });
    }
});

app.post('/api/search', apiLimiter, async (req, res) => {
    try {
        const query = normalizeWhitespace(req.body.query || req.body.task || '');
        if (!query) return res.status(400).json({ error: 'A query is required.' });

        const searchResults = await searchWebForAgent(query, req.body);
        res.json({
            query,
            answer: searchResults.answer || '',
            results: searchResults.results,
            extractionStats: searchResults.extractionStats,
            usage: searchResults.usage || null,
            requestId: searchResults.request_id || ''
        });
    } catch (error) {
        console.error('Search API error:', error);
        res.status(500).json({ error: error.message || 'Search failed.' });
    }
});

app.post('/api/scrape', apiLimiter, async (req, res) => {
    try {
        const urls = Array.isArray(req.body.urls) ? req.body.urls : [req.body.url].filter(Boolean);
        const query = normalizeWhitespace(req.body.query || '');
        if (!urls.length) return res.status(400).json({ error: 'At least one URL is required.' });

        const normalizedUrls = await filterPublicUrls(urls, 10);
        if (!normalizedUrls.length) return res.status(400).json({ error: 'No public HTTP or HTTPS URLs were provided.' });

        const extracted = await extractUrlsWithTavily(normalizedUrls, query);
        const results = await Promise.all(normalizedUrls.map(async (url) => {
            const tavilyContent = extracted.get(url);
            if (tavilyContent) {
                return {
                    url,
                    host: getHostname(url),
                    content: tavilyContent.content,
                    contentSource: tavilyContent.contentSource,
                    favicon: tavilyContent.favicon
                };
            }

            const fallback = await scrapeUrl(url, query);
            return {
                url,
                host: getHostname(url),
                title: fallback?.title || '',
                content: fallback?.content || '',
                contentSource: fallback?.content ? 'fallback-scrape' : 'failed'
            };
        }));

        res.json({ results });
    } catch (error) {
        console.error('Scrape API error:', error);
        res.status(500).json({ error: error.message || 'Scrape failed.' });
    }
});

app.post('/api/dispatch', apiLimiter, upload.single('file'), async (req, res) => {
    try {
        const task = normalizeWhitespace(req.body.task || '');
        if (!task) return res.status(400).json({ error: 'A research task is required.' });

        const history = parseMaybeJson(req.body.history, []);
        const searchOptions = parseMaybeJson(req.body.searchOptions, {});
        const searchResults = await searchWebForAgent(task, searchOptions);
        let liveContext = buildLiveContext(searchResults);

        if (req.file && req.file.mimetype === 'application/pdf') {
            try {
                const pdfData = await pdfParse(req.file.buffer);
                const pdfText = truncateText(pdfData.text, 8000);
                liveContext += `\n\n--- Uploaded PDF: ${req.file.originalname} ---\n${pdfText}`;
            } catch (pdfErr) {
                console.error('PDF parse error:', pdfErr.message);
            }
        }

        const MAX_HISTORY = 20;
        const conversationHistory = Array.isArray(history) ? history.slice(-MAX_HISTORY) : [];
        const sourceList = buildClientSources(searchResults.results || [])
            .map(source => `${source.rank}. ${source.title} (${source.url})`)
            .join('\n');
        const isJobSearch = searchOptions.vertical === 'jobs';
        const analystRole = isJobSearch
            ? 'You are EchoSphere, a job-market analyst helping a candidate evaluate marketplace listings.'
            : 'You are EchoSphere, a senior research analyst for an enterprise intelligence workspace.';
        const analysisInstructions = isJobSearch
            ? 'Use the retrieved job listings and uploaded resume text as source material. Summarize the strongest opportunities, recurring skills, work-style patterns, locations, and any salary or posting-date signals. If a resume is present, explain where the candidate appears well aligned and what they should emphasize. Treat each URL as a potential listing, avoid inventing missing job details, and recommend the most relevant listing as the primary action.'
            : 'Use the live web data and uploaded PDF text below as source material. Compare sources, prefer specific facts over vague summaries, and call out uncertainty or conflicting evidence when it matters. Do not invent metrics or URLs. Use source titles naturally inside the analysis when helpful.';

        const messages = [
            {
                role: 'system',
                content: `${analystRole} Current date: ${new Date().toISOString().slice(0, 10)}.

${analysisInstructions}

Available sources:
${sourceList || 'No sources available.'}

Live Data:
${liveContext || 'No live context was retrieved.'}

Respond ONLY in valid JSON using this exact schema:
{
  "icon": "A single relevant emoji or short symbol that represents the topic",
  "title": "A concise, professional title of no more than 10 words",
  "desc": "A detailed analysis of 2 to 3 paragraphs separated by \\n\\n. Paragraph 1: key findings and important facts from the live data. Paragraph 2: implications, notable patterns, contradictions, statistics, or data points. Paragraph 3 optional: actionable recommendations or a forward-looking conclusion. Each paragraph should be 3 to 5 sentences.",
  "metrics": ["Specific data point 1", "Specific data point 2", "Specific data point 3", "Specific data point 4"],
  "primaryAction": "A descriptive label for the primary source link",
  "secondaryAction": "Dismiss",
  "realUrl": "The exact URL of the most relevant source from the live data"
}`
            },
            ...conversationHistory,
            { role: 'user', content: task }
        ];

        const completion = await getGroqClient().chat.completions.create({
            model: process.env.GROQ_MODEL || 'llama-3.3-70b-versatile',
            messages,
            temperature: 0.25,
            response_format: { type: 'json_object' }
        });

        const parsedResponse = parseJsonObject(completion.choices[0].message.content);
        const agentResponse = normalizeAgentResponse(parsedResponse, searchResults);

        await saveHistory({
            prompt: task,
            title: agentResponse.title,
            url: agentResponse.realUrl,
            sourceCount: agentResponse.sources.length
        });

        res.json(agentResponse);
    } catch (error) {
        console.error('Agent Error:', error);
        res.status(500).json({ error: error.message || 'Agent node failed.' });
    }
});

app.get('/api/history', historyLimiter, async (req, res) => {
    try {
        const history = await getHistory(50);
        res.json(history);
    } catch (err) {
        res.status(500).json({ error: 'Could not fetch history' });
    }
});

app.get('/api/admin/history', adminLock, async (req, res) => {
    try {
        const history = await getHistory(100);
        res.json(history);
    } catch (err) {
        res.status(500).json({ error: 'Could not fetch admin history' });
    }
});

app.use((err, req, res, next) => {
    if (err instanceof multer.MulterError) {
        return res.status(400).json({ error: err.message });
    }

    if (err && err.message === 'Only PDF uploads are supported.') {
        return res.status(400).json({ error: err.message });
    }

    return next(err);
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => console.log(`EchoSphere running on port ${PORT}`));
