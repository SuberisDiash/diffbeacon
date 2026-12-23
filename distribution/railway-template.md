# DiffBeacon — Railway Template Marketplace Publishing Kit

Complete copy-paste metadata, service configuration checklist, environment variable UI descriptions, and Creator Kickback checklist for publishing **DiffBeacon** to the **Railway Template Marketplace**.

> **Maintainer Identity:** Suberis Diash (`https://github.com/SuberisDiash`, `founder@shopintel.dev`)  
> **Repository:** `https://github.com/SuberisDiash/diffbeacon` (MIT License)  
> **Docs Site:** `https://diffbeacon.pages.dev`

---

## 1. Template Marketplace Listing Fields (Copy-Paste)

### Template Name
```text
DiffBeacon — Competitor Pricing & Page-Change Monitor
```

### Short Tagline (Under 120 chars)
```text
Self-hosted, Strict BYOK competitor pricing, e-commerce price/stock & webpage diff monitor with SQLite & multi-channel alerts.
```

### Categories & Tags
- **Primary Category:** Monitoring / Developer Tools
- **Tags:** `monitoring`, `price-tracker`, `web-scraping`, `change-detection`, `sqlite`, `nodejs`, `self-hosted`, `alerts`, `ecommerce`, `saas`

---

## 2. Full Markdown Overview (Paste into Railway Template Overview)

````markdown
## What is DiffBeacon?

**DiffBeacon** is an open-source (MIT), Strict BYOK competitor pricing, e-commerce price/stock, and webpage change monitor built to run 24/7 on a single lightweight Railway container—with **zero headless Chromium RAM overhead** and **zero telemetry**.

Track SaaS pricing tables, product restocks, and landing-page edits on your own Railway instance with SQLite persistence (`/data` volume) and instant alerts to **Telegram, Discord, Slack, or custom JSON Webhooks**.

### Key Features

- **24/7 Cloud Cron on Railway**: Single lightweight container with `/health` check and persistent SQLite storage on `/data`.
- **Structured Price & Stock Extraction**: Detects price drops/increases (`$99 -> $79/mo (-20.2%)`) and stock-state flips (`Back in stock + $149.99`).
- **Visual Diff & Snapshot History**: Review clean line-by-line diffs inside your password-protected dashboard (`ADMIN_PASSWORD`).
- **Multi-Channel Alerts**: Native support for Telegram, Discord, Slack, and generic JSON Webhooks—no paid alert add-ons.
- **Strict BYOK Per-Watch Extraction**:
  - **Direct Free (Built-in)** — `$0` for static HTML, docs, changelogs, and open SaaS pricing pages.
  - **Firecrawl (BYOK)** — Plug in `FIRECRAWL_API_KEY` for JS-rendered SaaS pricing pages and clean Markdown diffs.
  - **Bright Data (BYOK)** — Plug in `BRIGHTDATA_API_KEY` + `BRIGHTDATA_ZONE` for Cloudflare / Amazon / anti-bot retail targets.
  - **Apify (BYOK)** — Plug in `APIFY_API_TOKEN` + `APIFY_ACTOR_ID` for structured e-commerce Actors.
- **Zero Telemetry & MIT Licensed**: Your watched URLs, snapshots, and API keys stay 100% inside your Railway project.

### Quick Start After Deploy

1. Confirm a persistent **Volume** is mounted at `/data` and `DATA_DIR=/data` is set.
2. Set a strong `ADMIN_PASSWORD` in Railway Variables (auto-generated in this template).
3. Open your generated `*.up.railway.app` domain and sign in with `ADMIN_PASSWORD`.
4. Add your first competitor pricing or product URL on **Direct Free**.
5. Optionally add alert webhook variables and BYOK keys for blocked/JS-heavy watches.

### Documentation & Source

- Documentation & BYOK Guide: https://diffbeacon.pages.dev/providers
- GitHub Repository (MIT): https://github.com/SuberisDiash/diffbeacon
- Maintainer: Suberis Diash (`founder@shopintel.dev`)
````

---

## 3. Railway Service Configuration Checklist

Configure these exact settings inside the Railway Template Composer before publishing:

- [ ] **Source Repo:** `SuberisDiash/diffbeacon` (default branch `main`, builds via root `Dockerfile` + `railway.json`).
- [ ] **Public Networking:** Enable **Generate Domain** (`*.up.railway.app`) on the web service.
- [ ] **Persistent Volume Mount:** Attach a Railway Volume mounted at **`/data`** (critical so SQLite watch history survives redeploys).
- [ ] **Healthcheck Path:** Set Healthcheck Path to **`/health`** (expected HTTP `200 OK`).
- [ ] **Restart Policy:** `ON_FAILURE` (max retries `10`, matching `railway.json`).
- [ ] **Smoke Test Deploy:** Deploy the template from a clean test project, verify `/health` returns 200, log in with `ADMIN_PASSWORD`, create a Direct Free watch, trigger a redeploy, and confirm the watch persists in `/data`.

### Railway UI Environment Variable Definitions

Add each variable below to the template's service variable schema with clear descriptions for deployers:

| Variable | Default / Generator | Required in UI | Railway UI Description |
| --- | --- | --- | --- |
| `PORT` | *(Auto-injected by Railway)* | No | HTTP listen port automatically provided by Railway. |
| `DATA_DIR` | `/data` | Yes | Mount path for the persistent Railway Volume storing DiffBeacon's SQLite database and snapshots. |
| `ADMIN_PASSWORD` | `${{secret(24)}}` | Yes | Password protecting your DiffBeacon web dashboard and management API. |
| `ALLOW_PRIVATE_URLS` | `false` | Optional | Keep `false` in production to block SSRF against private/loopback/metadata IPs. |
| `FIRECRAWL_API_KEY` | *(blank)* | Optional | Optional BYOK Firecrawl API key for JS-rendered SaaS pricing pages and clean Markdown diffs. |
| `BRIGHTDATA_API_KEY` | *(blank)* | Optional | Optional BYOK Bright Data API token for Web Unlocker on Cloudflare/anti-bot retail pages. |
| `BRIGHTDATA_ZONE` | `web_unlocker1` | Optional | Optional Bright Data Web Unlocker zone name (defaults to `web_unlocker1`), used when Bright Data is enabled. |
| `APIFY_API_TOKEN` | *(blank)* | Optional | Optional BYOK Apify API token for running structured e-commerce extraction Actors. |
| `APIFY_ACTOR_ID` | `apify~web-scraper` | Optional | Optional default Apify Actor ID or tilde slug (defaults to `apify~web-scraper`), used when Apify is enabled. |
| `APIFY_TIMEOUT_SECS` | `45` | Optional | Optional synchronous Apify Actor run timeout in seconds (defaults to `45`). |
| `TELEGRAM_BOT_TOKEN` | *(blank)* | Optional | Optional Telegram BotFather token for instant mobile/channel alerts. |
| `TELEGRAM_CHAT_ID` | *(blank)* | Optional | Optional target Telegram chat or channel ID (paired with `TELEGRAM_BOT_TOKEN`). |
| `DISCORD_WEBHOOK_URL` | *(blank)* | Optional | Optional Discord Incoming Webhook URL for rich change notifications. |
| `SLACK_WEBHOOK_URL` | *(blank)* | Optional | Optional Slack Incoming Webhook URL for team channel alerts. |
| `ALERT_WEBHOOK_URL` | *(blank)* | Optional | Optional generic HTTP POST JSON webhook URL (n8n, Zapier, Make, or custom APIs). |
| `ALERT_WEBHOOK_SECRET` | *(blank)* | Optional | Optional HMAC-SHA256 signing secret sent via `X-DiffBeacon-Signature` header on generic webhooks. |

---

## 4. Live Railway 1-Click Deploy URL & Redirect Routing

The DiffBeacon Railway 1-click deploy template (`yw0h4Z`) is live:

1. **Live Railway 1-Click Deploy URL (with Creator Referral Code):**
   ```text
   https://railway.com/deploy/yw0h4Z?referralCode=fIWl4k&utm_medium=integration&utm_source=template&utm_campaign=generic
   ```
2. **Cloudflare Redirect Routing (`go.shopintel.dev/railway?src=diffbeacon-*`):**
   Every `https://go.shopintel.dev/railway?src=diffbeacon-*` URL automatically 302-redirects straight to the live `yw0h4Z` 1-click Railway deploy URL above while preserving `?src=diffbeacon-*` click attribution in Cloudflare telemetry—without affecting ShopIntel's default `/railway` route.
3. **Unified CTAs Across README, Docs Site & Syndication:**
   - GitHub `README.md` **Deploy on Railway** badge: `https://go.shopintel.dev/railway?src=diffbeacon-readme`
   - Docs site (`site/`): `https://go.shopintel.dev/railway?src=diffbeacon-(home|providers|guides|guide-visualping|guide-scraping|ftc|privacy)`
   - Syndication article (`distribution/syndication-article-1.md`): `https://go.shopintel.dev/railway?src=diffbeacon-syndicate-visualping`

---

## 5. Railway Creator Kickback Checklist (15% Base + 10% Central Station Bonus)

Railway's Template Creator program rewards verified, actively supported open-source templates with up to **25% recurring usage kickbacks** on deployments launched from your template:

- [ ] **Base 15% Template Creator Kickback:**
  - [ ] Publish the template publicly on the Railway Template Marketplace under your verified creator profile.
  - [ ] Ensure `referralCode=fIWl4k` is appended to all direct Railway template links so referred signups and template deploys attribute cleanly.
  - [ ] Keep the template **Verified** (passing clean deploys, valid `/health`, pinned working Dockerfile, zero startup crashes).
- [ ] **+10% Central Station Support Bonus (Total 25% Potential Kickback):**
  - [ ] Link and monitor the official **Railway Central Station** help thread / community category for the DiffBeacon template.
  - [ ] Respond promptly and helpfully to user questions in Railway Central Station (volume mount setup, `ADMIN_PASSWORD`, BYOK provider configuration, upgrade questions) to maintain eligibility for the +10% support bonus.
  - [ ] Maintain a concise troubleshooting FAQ in the Central Station post covering `/data` volume persistence, `/health` checks, and upgrading 403 watches via Strict BYOK.
- [ ] **Compliance Reminder:** Keep FTC affiliate disclosure visible on docs and syndication posts (`https://diffbeacon.pages.dev/ftc-disclosure`) and adhere strictly to organic content/open-source documentation distribution (no paid brand-keyword ads).
