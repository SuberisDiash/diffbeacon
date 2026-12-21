# DiffBeacon

**Open-source (MIT), Strict BYOK, 1-click Railway self-hosted competitor pricing, e-commerce price/stock, and webpage change monitor.**

A modern, lightweight, zero-bloat alternative to Visualping and changedetection.io — built with Node.js 22+, TypeScript, built-in SQLite (WAL), smart price/stock extraction, visual diffs, and automatic BYOK fallback when sites block datacenter IPs.

<!-- TODO: Swap in the published Railway Template Marketplace slug URL once DiffBeacon is listed on railway.com/templates -->
[![Deploy on Railway](https://railway.com/button.svg)](https://go.shopintel.dev/railway?src=diffbeacon-readme)

---

## Why DiffBeacon?

| Feature | **DiffBeacon (Self-Hosted)** | **Visualping (Cloud SaaS)** | **changedetection.io** |
| :--- | :--- | :--- | :--- |
| **Pricing Model** | Free & MIT open-source (pay only for hosting + optional BYOK keys) | Per-check SaaS tiers | Open-source + paid cloud |
| **1-Click Railway Deploy** | Built-in `Dockerfile` + `railway.json` + `/health` + `/data` SQLite volume | Cloud only | Manual Docker / proxy setup |
| **Smart Price & Stock Extractor** | JSON-LD, OpenGraph/meta, selectors, multi-currency & stock rules built in | Basic visual/text diff | Requires manual CSS/Playwright setup |
| **Anti-Bot / JS Fallback** | Automatic `auto` fallback: Free Direct &rarr; Firecrawl / Bright Data / Apify | Managed opaque credits | Separate Playwright/browser container |
| **Strict BYOK & Privacy** | Zero telemetry; keys stay strictly in your own Railway env vars or `.env` | Data stored on vendor servers | Self-hosted |
| **Footprint** | Single slim `node:22-slim` container, zero external DB | N/A | Python + optional Selenium/Playwright |

---

## Key Features (v0.1 MVP)

- **Smart Price & Stock Tracking:** Parses Schema.org JSON-LD (`Product` / `Offer`), OpenGraph/meta price tags, common price selectors, multi-currency formats (`$`, `€`, `£`, `¥`, `USD`, `EUR`, `GBP`, `SGD`, etc.), and stock availability (`in_stock`, `out_of_stock`, `limited`, `preorder`).
- **Rule-Driven Alerts:** Trigger notifications on `any_change`, `price_drop_pct`, `price_below`, `back_in_stock`, or `keyword_match`.
- **Visual Diff & Price Sparkline:** Inspect color-coded unified line diffs, price history sparklines, provider badges, and historical snapshots right in the dashboard.
- **Intelligent Block & JS-Shell Detection:** Automatically detects HTTP `403`/`429`/`503`, Cloudflare challenges, CAPTCHA gates, Amazon robot checks, and empty SPA shells (`<div id="root"></div>`), then either falls back to your configured BYOK provider or shows clear unlock diagnostics.
- **Multi-Channel Notifications:** Telegram, Discord, Slack, and generic JSON webhooks with optional `HMAC-SHA256` (`X-DiffBeacon-Signature`) verification — plus a one-click **Send Test Notification** button.
- **Production Security Defaults:** Built-in SSRF protection blocking private/loopback/metadata IPs (with `ALLOW_PRIVATE_URLS=true` for local testing) and optional `ADMIN_PASSWORD` protection (HTTP Basic Auth, Bearer token, or signed `HttpOnly` session cookie).

---

## Quick Start

### Option 1: 1-Click Deploy on Railway (Recommended for 24/7 Monitoring)

1. Click **[Deploy on Railway](https://go.shopintel.dev/railway?src=diffbeacon-readme)** *(affiliate link; see disclosure below)*.
2. Attach a **Railway Volume** mounted at `/data` and set `DATA_DIR=/data` so your SQLite database persists across redeploys.
3. Set `ADMIN_PASSWORD` in Railway Service Variables to protect your dashboard.
4. *(Optional)* Add any BYOK provider keys (`FIRECRAWL_API_KEY`, `BRIGHTDATA_API_KEY`, `APIFY_API_TOKEN`) and alert channel webhooks in Railway Variables.

### Option 2: Run Locally with Node.js 22+

```bash
cp .env.example .env
npm install
npm run dev
```

Open **http://localhost:3000** in your browser.

### Option 3: Docker Compose

```bash
cp .env.example .env
docker compose up -d --build
```

SQLite data is persisted in the `diffbeacon_data` volume mounted at `/data`.

---

## Strict BYOK Fetch Providers

DiffBeacon always tries free **Direct HTTP** first in `auto` mode. When a competitor pricing page requires JavaScript rendering or blocks datacenter IPs with Cloudflare / HTTP 403 / CAPTCHA, add your own API key for any supported provider:

| Provider | Best For | Env Variables | Get Key |
| :--- | :--- | :--- | :--- |
| **Direct HTTP** | Standard HTML pages, changelogs, unprotected sites (Free) | None required | Built-in |
| **Firecrawl** | JS-rendered SaaS pricing tables & clean Markdown extraction | `FIRECRAWL_API_KEY` | [Firecrawl](https://go.shopintel.dev/firecrawl?src=diffbeacon-app) |
| **Bright Data Web Unlocker** | Cloudflare challenges, HTTP 403/429 & anti-bot e-commerce sites | `BRIGHTDATA_API_KEY`, `BRIGHTDATA_ZONE` (default `web_unlocker1`) | [Bright Data](https://go.shopintel.dev/brightdata?src=diffbeacon-app) |
| **Apify Actors** | E-commerce stores & configurable browser scraping Actors | `APIFY_API_TOKEN`, `APIFY_ACTOR_ID` (default `apify~web-scraper`), `APIFY_TIMEOUT_SECS` (default `45`) | [Apify](https://go.shopintel.dev/apify?src=diffbeacon-app) |

**Strict BYOK & Zero Telemetry Guarantee:** Your API keys stay exclusively in your own Railway environment variables or local `.env` file and are transmitted only to the specific provider API you configure. DiffBeacon phones home to zero third-party analytics or telemetry services.

> **Affiliate Disclosure:** DiffBeacon is 100% open-source (MIT). Some links to Railway, Firecrawl, Bright Data, and Apify in this README and inside the app's optional provider setup guides are affiliate links (`go.shopintel.dev`). If you sign up through them, it helps support ongoing open-source maintenance at no extra cost to you.

---

## Environment Variables

See [.env.example](./.env.example) for the full template. Primary runtime, security, provider, and alert variables:

- **Core & Security:** `PORT` (default `3000`; auto-injected on Railway), `DATA_DIR` (default `./data` locally; set `/data` with a mounted Railway Volume), `ADMIN_PASSWORD`, `ALLOW_PRIVATE_URLS` (default `false`; keep `false` in production to enforce SSRF protection).
- **BYOK Providers (optional):** `FIRECRAWL_API_KEY`, `BRIGHTDATA_API_KEY`, `BRIGHTDATA_ZONE` (`web_unlocker1`), `APIFY_API_TOKEN`, `APIFY_ACTOR_ID` (`apify~web-scraper`), `APIFY_TIMEOUT_SECS` (`45`).
- **Alert Channels (optional):** `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID`, `DISCORD_WEBHOOK_URL`, `SLACK_WEBHOOK_URL`, `ALERT_WEBHOOK_URL`, `ALERT_WEBHOOK_SECRET` (optional HMAC-SHA256 signing secret sent in `X-DiffBeacon-Signature`).

---

## REST API Overview

| Method & Path | Description |
| :--- | :--- |
| `GET /health` | Healthcheck (`ok`, `version`, `uptimeSec`, `db`, `providers`, `watchesCount`) |
| `GET /api/dashboard` | Summary KPIs + all watches |
| `GET /api/watches` | List all watches |
| `POST /api/watches` | Create a watch |
| `GET /api/watches/:id` | Get watch details + recent snapshots |
| `PATCH /api/watches/:id` | Update or pause/resume a watch |
| `DELETE /api/watches/:id` | Delete a watch and its snapshots |
| `POST /api/watches/:id/check` | Run an immediate check and return diff/alert results |
| `GET /api/watches/:id/snapshots` | List historical snapshots |
| `GET /api/alerts/settings` | Inspect configured alert channels (masked secrets) |
| `PUT /api/alerts/settings` | Save alert channel overrides in SQLite |
| `POST /api/alerts/test` | Send a live test alert to all configured channels |

---

## Development & Testing

```bash
npm run typecheck    # Strict TypeScript check
npm run build        # Compile ESM output to dist/
npm test             # Run automated unit & integration tests
npm run verify:site  # Verify static SEO/GEO site (site/) and distribution kit
```

---

## License & Maintainer

- **License:** MIT (see [LICENSE](./LICENSE))
- **Maintainer:** **Suberis Diash** ([GitHub](https://github.com/SuberisDiash) · `founder@shopintel.dev`)
