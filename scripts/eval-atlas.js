#!/usr/bin/env node
// Live quality check for Atlas: runs fixed prompts through the real model (and Tavily when configured)
// and scores each answer with simple, objective checks. Usage: npm run eval  (needs the keys from .env).
require('dotenv').config();
const { providerClients, research, intent } = require('../atlas/research');

const env = { ...process.env, ATLAS_FREE_PROVIDERS_CONFIRMED: process.env.ATLAS_FREE_PROVIDERS_CONFIRMED || 'true',
    ATLAS_GROQ_API_KEY: process.env.ATLAS_GROQ_API_KEY || process.env.GROQ_API_KEY,
    ATLAS_TAVILY_API_KEY: process.env.ATLAS_TAVILY_API_KEY || process.env.TAVILY_API_KEY };
if (!env.ATLAS_GROQ_API_KEY) {
    console.error('Set GROQ_API_KEY (or ATLAS_GROQ_API_KEY) in .env to run the evaluation.');
    process.exit(1);
}
const clients = providerClients({ env, store: { async reserve() {} } });

// Each case: a prompt, optional earlier turns, and checks the answer must pass.
const cases = [
    { name: 'arithmetic', text: 'What is 17% of 2,340? Show the key step.', must: [/397\.8/] },
    { name: 'multi-step reasoning', text: 'A train leaves at 14:35 and the trip takes 2 h 50 min. When does it arrive?', must: [/17:25|5:25\s*(?:pm|p\.m\.)/i] },
    { name: 'word problem', text: 'I have 3 boxes with 12 pens each. I give away 7 pens and buy 2 packs of 5. How many pens now?', must: [/\b39\b/] },
    { name: 'code', text: 'Write a JavaScript function that removes duplicate values from an array while keeping order.',
        must: [/```(?:js|javascript)/i, /new Set|filter|includes|indexOf/] },
    { name: 'explanation structure', text: 'Explain the difference between TCP and UDP for a beginner.', must: [/TCP/, /UDP/, /reliab|order/i, /\n[-*\d]/] },
    { name: 'no filler', text: 'Capital of Australia?', must: [/Canberra/], mustNot: [/great question|certainly!|as an ai/i], maxWords: 40 },
    { name: 'follow-up memory', context: [
        { role: 'user', content: 'I am planning a trip to Japan in April with a budget of 2000 euros.' },
        { role: 'assistant', content: 'Great — April is cherry blossom season. Tokyo and Kyoto are popular choices.' }],
    text: 'Which of those two cities is cheaper to stay in, and roughly by how much?', must: [/Kyoto|Tokyo/], mustNot: [/which cities|could you clarify/i] },
    { name: 'language matching', text: 'Explique-moi brièvement ce qu\'est la photosynthèse.', must: [/lumière|énergie|plantes/i], mustNot: [/\bthe\b.*\bthe\b.*\bthe\b/i] },
    { name: 'honest uncertainty', text: 'What did I eat for breakfast this morning?', must: [/(?:don't|do not|can't|cannot|no way to) (?:know|see|access|tell)/i] }
];
const webCases = [
    { name: 'web: current fact with citations', text: 'Who is the current CEO of Microsoft? Verify with sources.', must: [/Nadella/], cited: true }
];

function wordCount(text) { return (text.match(/\S+/g) || []).length; }
function score(test, report, ms) {
    const text = [report.text, ...(report.answer || []).map(sentence => sentence.text)].join(' ');
    const problems = [];
    for (const pattern of test.must || []) if (!pattern.test(report.text || text)) problems.push('missing ' + pattern);
    for (const pattern of test.mustNot || []) if (pattern.test(text)) problems.push('should not match ' + pattern);
    if (test.maxWords && wordCount(report.text) > test.maxWords) problems.push('too long (' + wordCount(report.text) + ' words)');
    if (test.cited && !(report.answer || []).every(sentence => sentence.evidence?.length)) problems.push('uncited sentence');
    return { name: test.name, ok: !problems.length, problems, ms, preview: (report.text || '').replace(/\s+/g, ' ').slice(0, 160) };
}

(async () => {
    const all = [...cases, ...(env.ATLAS_TAVILY_API_KEY ? webCases : [])];
    const results = [];
    for (const test of all) {
        const started = Date.now();
        const kind = intent(test.text, 'auto', false, null);
        try {
            const report = await research({
                input: { text: test.text, depth: 'quick', filters: {}, mode: 'auto', agentic: kind === 'chat' && Boolean(env.ATLAS_TAVILY_API_KEY) },
                kind, prior: null, context: test.context || [], clients, signal: AbortSignal.timeout(90_000),
                stage() {}, partial() {}, delta() {}
            });
            results.push(score(test, report, Date.now() - started));
        } catch (error) {
            results.push({ name: test.name, ok: false, problems: [error.message], ms: Date.now() - started, preview: '' });
        }
        const last = results[results.length - 1];
        console.log((last.ok ? 'PASS ' : 'FAIL ') + last.name.padEnd(34) + String(last.ms).padStart(6) + ' ms  ' +
            (last.ok ? last.preview : last.problems.join('; ')));
        await new Promise(resolve => setTimeout(resolve, 2500)); // Stay under the free-tier per-minute limits.
    }
    const passed = results.filter(result => result.ok).length;
    console.log('\n' + passed + '/' + results.length + ' passed');
    process.exitCode = passed === results.length ? 0 : 1;
})();
