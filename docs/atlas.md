# Atlas setup

Atlas is served at `/atlas` and uses the same MongoDB connection as EchoSphere. On the deployment branch it uses EchoSphere's existing signed guest sessions and configured Clerk accounts. On the older local checkout it uses a separate signed guest cookie.

Set the following server environment variables for Atlas. Put the provider keys in Render's environment settings or an ignored local `.env` file.

| Variable | Value |
| --- | --- |
| `MONGODB_URI` | Working MongoDB connection string |
| `SESSION_SECRET` | Stable signing secret for guest sessions |
| `ATLAS_GROQ_API_KEY` | Dedicated key from a Groq Free-plan account |
| `ATLAS_TAVILY_API_KEY` | Dedicated Tavily free-tier key with paid overages disabled |
| `ATLAS_FREE_PROVIDERS_CONFIRMED` | Set to `true` after confirming both provider accounts above |

Optionally set `ATLAS_MAX_ACTIVE` (default `4`) to cap how many replies run at once across all users.

In auto mode, Atlas lets the model decide when a chat message needs a web, jobs, marketplace or PDF lookup. Search results are cached in MongoDB (6 hours for listings, 24 hours for research) so repeated queries don't use Tavily quota; **Refresh research** bypasses the cache. Replies stream to the browser over `GET /api/atlas/runs/:id/events`. Research answers are written as sentences, and any sentence without a verified citation is dropped. Shortcuts: Ctrl+K starts a new chat, `/` focuses the composer, Esc stops a reply.

Atlas reserves up to 900 basic Tavily searches per UTC calendar month and applies model request and token limits. Provider limits still apply to the entire provider account. The free-plan confirmation is an operator setting. A provider key does not identify the account's billing plan to Atlas.

Run `npm ci`, then `npm start`. Open `http://localhost:3000/atlas`. Run `node --test test/atlas.test.js` for the Atlas fixture evaluation and HTTP workflow. On the deployment branch, `npm test` includes those checks with the existing EchoSphere suite.

For a hosted smoke test, open Atlas in two guest sessions, send an ordinary message and one small research request, reopen the results, and verify the sessions see only their own history. Run the same check with Clerk when configured. Measure live extraction and citation quality with reviewed results before treating the fixture scores as production accuracy.
