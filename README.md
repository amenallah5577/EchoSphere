# EchoSphere

EchoSphere is an AI research workspace for turning web searches and uploaded PDFs into structured analysis reports. It combines live web discovery, advanced source extraction, Groq-powered response generation, MongoDB-backed history, and a protected admin view.

## Screenshots

![EchoSphere workspace](docs/screenshots/workspace.png)

![AI research report](docs/screenshots/research-report.png)

![History drawer](docs/screenshots/history-drawer.png)

## Features

- AI research reports generated from live Tavily search results and Groq chat completions.
- Upgraded research pipeline using Tavily Search raw content, Tavily Extract, and a guarded fallback scraper.
- Query-aware retrieval options for freshness, topic, domain filters, country boosting, and result depth.
- Standalone `/api/search` and `/api/scrape` endpoints for external research workflows.
- Source cards with extraction method, relevance score, and deep-extraction counts.
- DNS-backed private-network URL safeguards, redirect validation, response byte limits, and PDF upload limits.
- PDF upload support with in-memory parsing.
- Shared research history stored in MongoDB.
- Basic-auth protected admin history dashboard.
- Dark and light theme support with responsive layout.

## Tech Stack

- Node.js and Express
- MongoDB with Mongoose
- Groq SDK
- Tavily Search API
- Multer and pdf-parse for PDF uploads
- Vanilla HTML, CSS, and JavaScript

## Getting Started

```bash
git clone https://github.com/amenallah5577/EchoSphere.git
cd EchoSphere
npm install
cp .env.example .env
npm run check
npm start
```

The app runs at `http://localhost:3000` by default.

## Environment Variables

Copy `.env.example` to `.env`, then fill in:

| Variable | Purpose |
| --- | --- |
| `MONGODB_URI` | MongoDB connection string for saved report history. |
| `GROQ_API_KEY` | Groq API key for report generation. |
| `TAVILY_API_KEY` | Tavily API key for live web search. |
| `GROQ_MODEL` | Optional Groq model override. Defaults to `llama-3.3-70b-versatile`. |
| `SEARCH_MAX_RESULTS` | Number of Tavily search results to retrieve. Defaults to `8`. |
| `SEARCH_DEEP_RESULTS` | Number of top results to deep-extract. Defaults to `5`. |
| `SEARCH_DEPTH` | Tavily search depth. Defaults to `advanced`. |
| `SEARCH_CONTENT_FORMAT` | Tavily raw/extract content format: `markdown` or `text`. |
| `SEARCH_INCLUDE_DOMAINS` | Optional comma-separated domain allowlist. |
| `SEARCH_EXCLUDE_DOMAINS` | Optional comma-separated domain blocklist. |
| `SEARCH_COUNTRY` | Optional country boost for general searches. |
| `SCRAPE_TIMEOUT_MS` | Timeout for fallback page scraping. |
| `SCRAPE_MAX_BYTES` | Maximum response bytes accepted by the fallback scraper. |
| `SCRAPE_MAX_CHARS` | Maximum extracted characters per source sent to the model. |
| `PDF_MAX_BYTES` | Maximum uploaded PDF size in bytes. |
| `ADMIN_USERNAME` | Username for the admin history dashboard. |
| `ADMIN_PASSWORD` | Password for the admin history dashboard. |

## API Overview

| Route | Method | Description |
| --- | --- | --- |
| `/atlas` | `GET` | Opens the Atlas job marketplace finder with job filters, marketplace groups, resume upload, and optional market briefs. |
| `/api/jobs` | `POST` | Searches job marketplaces with role, location, work-style, experience, and marketplace filters. |
| `/api/dispatch` | `POST` | Runs a research task, optionally with an uploaded PDF. |
| `/api/search` | `POST` | Runs the upgraded Tavily search and extraction pipeline without generating a Groq report. |
| `/api/scrape` | `POST` | Extracts content from one or more URLs through Tavily Extract with fallback scraping. |
| `/api/history` | `GET` | Returns recent shared research history. |
| `/api/admin/history` | `GET` | Returns recent research history for the admin dashboard. Requires basic auth. |
| `/admin.html` | `GET` | Protected admin dashboard for reviewing saved reports. |

### Search API Example

```bash
curl -X POST http://localhost:3000/api/search \
  -H "Content-Type: application/json" \
  -d "{\"query\":\"latest AI search API trends\", \"maxResults\": 8, \"timeRange\": \"week\"}"
```

### Scrape API Example

```bash
curl -X POST http://localhost:3000/api/scrape \
  -H "Content-Type: application/json" \
  -d "{\"urls\":[\"https://example.com\"], \"query\":\"key product details\"}"
```

## Quality Checks

```bash
npm run check
npm audit
```

`npm run check` validates the server syntax. `npm audit` is useful before releases because upstream provider SDK advisories can change over time.

## Project Structure

```text
.
|-- public/
|   |-- admin.html
|   |-- app.js
|   |-- index.html
|   `-- styles.css
|-- docs/
|   `-- screenshots/
|-- server.js
|-- package.json
`-- .env.example
```
