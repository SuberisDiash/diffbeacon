#!/usr/bin/env node
/**
 * Zero-dependency static SEO/GEO site & distribution kit verifier for DiffBeacon.
 * Usage: node distribution/verify-site.mjs
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, "..");
const SITE_DIR = path.join(ROOT, "site");
const DIST_DIR = path.join(ROOT, "distribution");
const BASE_URL = "https://diffbeacon.pages.dev";

const REQUIRED_SITE_FILES = [
  "index.html",
  "providers.html",
  "guides/index.html",
  "guides/self-hosted-visualping-alternative.html",
  "guides/competitor-pricing-monitor-firecrawl-brightdata-apify.html",
  "ftc-disclosure.html",
  "privacy.html",
  "styles.css",
  "robots.txt",
  "sitemap.xml",
  "llms.txt",
  "llms-full.txt",
  "_headers",
];

const REQUIRED_DIST_FILES = [
  "railway-template.md",
  "syndication-article-1.md",
  "verify-site.mjs",
];

const EXPECTED_ENV_VARS = [
  "PORT",
  "DATA_DIR",
  "ADMIN_PASSWORD",
  "ALLOW_PRIVATE_URLS",
  "FIRECRAWL_API_KEY",
  "BRIGHTDATA_API_KEY",
  "BRIGHTDATA_ZONE",
  "APIFY_API_TOKEN",
  "APIFY_ACTOR_ID",
  "APIFY_TIMEOUT_SECS",
  "TELEGRAM_BOT_TOKEN",
  "TELEGRAM_CHAT_ID",
  "DISCORD_WEBHOOK_URL",
  "SLACK_WEBHOOK_URL",
  "ALERT_WEBHOOK_URL",
  "ALERT_WEBHOOK_SECRET",
];

const AFFILIATE_URL_RE =
  /^https:\/\/go\.shopintel\.dev\/(railway|firecrawl|brightdata|apify)\?src=diffbeacon-[a-z0-9-]+$/;

const DISALLOWED_DIRECT_PARTNER_HOSTS = [
  "railway.app",
  "railway.com",
  "firecrawl.dev",
  "brightdata.com",
  "apify.com",
];

const SECRET_PATTERNS = [
  { name: "Firecrawl API key", re: /\bfc-[A-Za-z0-9]{20,}\b/ },
  { name: "Apify API token", re: /\bapify_api_[A-Za-z0-9]{20,}\b/ },
  { name: "OpenAI/Stripe-style secret key", re: /\bsk-[A-Za-z0-9]{20,}\b/ },
  { name: "GitHub PAT", re: /\bghp_[A-Za-z0-9]{20,}\b/ },
  { name: "Slack token", re: /\bxox[baprs]-[A-Za-z0-9-]{12,}\b/ },
  { name: "AWS access key", re: /\bAKIA[0-9A-Z]{16}\b/ },
  { name: "Private key block", re: /BEGIN (?:RSA |OPENSSH |EC )?PRIVATE KEY/ },
  {
    name: "Real Discord webhook",
    re: /discord\.com\/api\/webhooks\/\d{15,}\/[A-Za-z0-9_-]{20,}/,
  },
  {
    name: "Real Slack webhook",
    re: /hooks\.slack\.com\/services\/T[A-Z0-9]{8,}\/B[A-Z0-9]{8,}\/[A-Za-z0-9]{16,}/,
  },
  { name: "Local filesystem path", re: /(?:\/home\/[a-z0-9_-]+\/|\/Users\/[a-z0-9_-]+\/|C:\\Users\\)/i },
  { name: "Unresolved TODO/FIXME", re: /\b(?:TODO|FIXME)\b/ },
];

const errors = [];
let checksPassed = 0;

function pass(msg) {
  checksPassed += 1;
  console.log(`  [PASS] ${msg}`);
}

function fail(msg) {
  errors.push(msg);
  console.error(`  [FAIL] ${msg}`);
}

function walkFiles(dir) {
  const results = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...walkFiles(fullPath));
    } else if (entry.isFile()) {
      results.push(fullPath);
    }
  }
  return results;
}

function toCanonicalPath(relHtmlPath) {
  const normalized = relHtmlPath.replace(/\\/g, "/");
  if (normalized === "index.html") return "/";
  if (normalized.endsWith("/index.html")) {
    return "/" + normalized.slice(0, -"/index.html".length);
  }
  if (normalized.endsWith(".html")) {
    return "/" + normalized.slice(0, -".html".length);
  }
  return "/" + normalized;
}

function resolveSiteTarget(fromHtmlAbs, hrefPath) {
  let clean = hrefPath.split("?")[0];
  let resolvedBase;
  if (clean.startsWith("/")) {
    resolvedBase = path.join(SITE_DIR, clean.slice(1));
  } else {
    resolvedBase = path.resolve(path.dirname(fromHtmlAbs), clean);
  }

  // Must stay inside SITE_DIR
  if (!resolvedBase.startsWith(SITE_DIR)) return null;

  const candidates = [];
  if (clean === "/" || clean === "") {
    candidates.push(path.join(SITE_DIR, "index.html"));
  } else {
    candidates.push(resolvedBase);
    if (!path.extname(resolvedBase)) {
      candidates.push(`${resolvedBase}.html`);
      candidates.push(path.join(resolvedBase, "index.html"));
    }
  }

  for (const candidate of candidates) {
    if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
      return candidate;
    }
  }
  return null;
}

function extractIds(html) {
  const ids = new Set();
  for (const m of html.matchAll(/\bid=["']([^"']+)["']/gi)) {
    ids.add(m[1]);
  }
  return ids;
}

console.log("=== DiffBeacon Site & Distribution Kit Verification ===\n");

// 1. Required files exist & non-empty
console.log("1. Checking required files...");
for (const rel of REQUIRED_SITE_FILES) {
  const abs = path.join(SITE_DIR, rel);
  if (!fs.existsSync(abs)) {
    fail(`Missing required site file: site/${rel}`);
  } else if (fs.statSync(abs).size === 0) {
    fail(`Empty required site file: site/${rel}`);
  } else {
    pass(`site/${rel} exists (${fs.statSync(abs).size} bytes)`);
  }
}

for (const rel of REQUIRED_DIST_FILES) {
  const abs = path.join(DIST_DIR, rel);
  if (!fs.existsSync(abs)) {
    fail(`Missing required distribution file: distribution/${rel}`);
  } else if (fs.statSync(abs).size === 0) {
    fail(`Empty required distribution file: distribution/${rel}`);
  } else {
    pass(`distribution/${rel} exists (${fs.statSync(abs).size} bytes)`);
  }
}

// 2. Parse and validate all HTML pages in site/
console.log("\n2. Checking HTML SEO, OpenGraph, JSON-LD, internal links, and affiliate links...");
const allSiteFiles = walkFiles(SITE_DIR);
const htmlFiles = allSiteFiles.filter((f) => f.endsWith(".html"));
const htmlIdCache = new Map();
for (const f of htmlFiles) {
  htmlIdCache.set(f, extractIds(fs.readFileSync(f, "utf8")));
}

const observedSrcTags = new Set();

for (const abs of htmlFiles) {
  const rel = path.relative(SITE_DIR, abs).replace(/\\/g, "/");
  const html = fs.readFileSync(abs, "utf8");
  const expectedCanonical = `${BASE_URL}${toCanonicalPath(rel)}`;

  // <title>
  const titleMatch = html.match(/<title>([^<]+)<\/title>/i);
  if (!titleMatch || !titleMatch[1].trim()) {
    fail(`site/${rel}: missing or empty <title>`);
  } else {
    pass(`site/${rel}: <title> present`);
  }

  // meta description
  const descMatch = html.match(
    /<meta\s+name=["']description["']\s+content=["']([^"']+)["'][^>]*>/i
  );
  if (!descMatch || descMatch[1].trim().length < 25) {
    fail(`site/${rel}: missing or too short <meta name="description">`);
  } else {
    pass(`site/${rel}: <meta name="description"> present`);
  }

  // canonical link
  const canonicalMatch = html.match(
    /<link\s+rel=["']canonical["']\s+href=["']([^"']+)["'][^>]*>/i
  );
  if (!canonicalMatch) {
    fail(`site/${rel}: missing <link rel="canonical">`);
  } else if (canonicalMatch[1] !== expectedCanonical) {
    fail(
      `site/${rel}: canonical mismatch (got "${canonicalMatch[1]}", expected "${expectedCanonical}")`
    );
  } else {
    pass(`site/${rel}: canonical matches ${expectedCanonical}`);
  }

  // OpenGraph tags
  for (const ogProp of ["og:type", "og:title", "og:description", "og:url"]) {
    const ogRe = new RegExp(
      `<meta\\s+property=["']${ogProp}["']\\s+content=["']([^"']+)["'][^>]*>`,
      "i"
    );
    if (!ogRe.test(html)) {
      fail(`site/${rel}: missing OpenGraph tag ${ogProp}`);
    }
  }
  pass(`site/${rel}: OpenGraph tags checked`);

  // JSON-LD validation
  const ldMatches = [
    ...html.matchAll(
      /<script\s+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi
    ),
  ];
  if (ldMatches.length === 0) {
    fail(`site/${rel}: missing JSON-LD <script type="application/ld+json">`);
  } else {
    for (let i = 0; i < ldMatches.length; i++) {
      try {
        const parsed = JSON.parse(ldMatches[i][1]);
        const hasContext = Boolean(parsed["@context"]);
        const hasType =
          Boolean(parsed["@type"]) ||
          (Array.isArray(parsed["@graph"]) &&
            parsed["@graph"].length > 0 &&
            parsed["@graph"].every((node) => Boolean(node["@type"])));
        if (!hasContext || !hasType) {
          fail(`site/${rel}: JSON-LD block #${i + 1} missing @context or @type`);
        } else {
          pass(`site/${rel}: JSON-LD block #${i + 1} valid JSON`);
        }
      } catch (err) {
        fail(`site/${rel}: JSON-LD block #${i + 1} parse error: ${err.message}`);
      }
    }
  }

  // Extract href and src attributes
  const attrMatches = [...html.matchAll(/\b(?:href|src)=["']([^"']+)["']/gi)];
  let pageHasAffiliateLinks = false;
  let pageHasFtcLink = false;

  for (const m of attrMatches) {
    const raw = m[1].trim();
    if (
      !raw ||
      raw.startsWith("mailto:") ||
      raw.startsWith("tel:") ||
      raw.startsWith("data:")
    ) {
      continue;
    }

    if (raw.startsWith("#")) {
      const targetId = raw.slice(1);
      if (!htmlIdCache.get(abs).has(targetId)) {
        fail(`site/${rel}: broken in-page anchor "${raw}"`);
      }
      continue;
    }

    if (/^https?:\/\//i.test(raw)) {
      let url;
      try {
        url = new URL(raw);
      } catch {
        fail(`site/${rel}: malformed URL "${raw}"`);
        continue;
      }

      if (url.hostname === "go.shopintel.dev") {
        pageHasAffiliateLinks = true;
        if (!AFFILIATE_URL_RE.test(raw)) {
          fail(
            `site/${rel}: affiliate URL does not match strict pattern: "${raw}"`
          );
        } else {
          observedSrcTags.add(url.searchParams.get("src"));
        }
      } else if (
        DISALLOWED_DIRECT_PARTNER_HOSTS.some(
          (host) => url.hostname === host || url.hostname.endsWith(`.${host}`)
        )
      ) {
        fail(
          `site/${rel}: direct unattributed partner link found (must route through go.shopintel.dev): "${raw}"`
        );
      }
      continue;
    }

    // Internal relative or root-relative link
    const [pathPart, hashPart] = raw.split("#");
    if (pathPart === "/ftc-disclosure") {
      pageHasFtcLink = true;
    }
    const targetAbs = resolveSiteTarget(abs, pathPart);
    if (!targetAbs) {
      fail(`site/${rel}: broken internal link "${raw}"`);
    } else if (hashPart && targetAbs.endsWith(".html")) {
      const targetIds = htmlIdCache.get(targetAbs) || new Set();
      if (!targetIds.has(hashPart)) {
        fail(`site/${rel}: broken internal link fragment "${raw}"`);
      }
    }
  }

  if (pageHasAffiliateLinks && !pageHasFtcLink && rel !== "ftc-disclosure.html") {
    fail(
      `site/${rel}: contains affiliate links but does not link to /ftc-disclosure`
    );
  }
  pass(`site/${rel}: internal links and affiliate links verified`);
}

// 3. Check sitemap.xml coverage
console.log("\n3. Checking sitemap.xml coverage...");
const sitemapXml = fs.readFileSync(path.join(SITE_DIR, "sitemap.xml"), "utf8");
for (const abs of htmlFiles) {
  const rel = path.relative(SITE_DIR, abs).replace(/\\/g, "/");
  const expectedLoc = `${BASE_URL}${toCanonicalPath(rel)}`;
  if (!sitemapXml.includes(`<loc>${expectedLoc}</loc>`)) {
    fail(`site/sitemap.xml missing <loc>${expectedLoc}</loc>`);
  } else {
    pass(`site/sitemap.xml includes ${expectedLoc}`);
  }
}

// 4. Check attribution tags & syndication article
console.log("\n4. Checking attribution ?src= tags and syndication article...");
const syndicationMd = fs.readFileSync(
  path.join(DIST_DIR, "syndication-article-1.md"),
  "utf8"
);
for (const m of syndicationMd.matchAll(/https:\/\/go\.shopintel\.dev\/[^\s)]+/g)) {
  const raw = m[0];
  if (!AFFILIATE_URL_RE.test(raw)) {
    fail(`distribution/syndication-article-1.md: invalid affiliate link "${raw}"`);
  } else {
    const u = new URL(raw);
    observedSrcTags.add(u.searchParams.get("src"));
  }
}

const requiredSrcTags = [
  "diffbeacon-home",
  "diffbeacon-providers",
  "diffbeacon-guide-visualping",
  "diffbeacon-guide-scraping",
  "diffbeacon-syndicate-visualping",
];
for (const tag of requiredSrcTags) {
  if (!observedSrcTags.has(tag)) {
    fail(`Missing required attribution tag ?src=${tag}`);
  } else {
    pass(`Attribution tag ?src=${tag} verified`);
  }
}

// Check railway-template.md live 1-click deploy URL
const railwayTemplateMd = fs.readFileSync(
  path.join(DIST_DIR, "railway-template.md"),
  "utf8"
);
if (
  !railwayTemplateMd.includes(
    "https://railway.com/deploy/yw0h4Z?referralCode=fIWl4k&utm_medium=integration&utm_source=template&utm_campaign=generic"
  )
) {
  fail(
    "distribution/railway-template.md missing live Railway 1-click deploy URL (yw0h4Z)"
  );
} else {
  pass("distribution/railway-template.md contains live Railway 1-click deploy URL (yw0h4Z)");
}

// 5. Check all 16 DiffBeacon v0.1 env vars are documented
console.log("\n5. Checking DiffBeacon v0.1 env var completeness...");
const envDocFiles = [
  path.join(ROOT, "README.md"),
  path.join(SITE_DIR, "providers.html"),
  path.join(SITE_DIR, "llms-full.txt"),
  path.join(DIST_DIR, "railway-template.md"),
];
for (const docPath of envDocFiles) {
  const rel = path.relative(ROOT, docPath).replace(/\\/g, "/");
  const text = fs.readFileSync(docPath, "utf8");
  const missing = EXPECTED_ENV_VARS.filter((v) => !text.includes(v));
  if (missing.length > 0) {
    fail(`${rel}: missing env vars: ${missing.join(", ")}`);
  } else {
    pass(`${rel}: documents all ${EXPECTED_ENV_VARS.length} env vars`);
  }
}

// 6. Check public founder attribution on compliance pages
console.log("\n6. Checking public founder attribution...");
for (const complianceFile of ["ftc-disclosure.html", "privacy.html"]) {
  const content = fs.readFileSync(path.join(SITE_DIR, complianceFile), "utf8");
  const hasName = content.includes("Suberis Diash");
  const hasEmail = content.includes("founder@shopintel.dev");
  const hasGithub = content.includes("https://github.com/SuberisDiash");
  if (!hasName || !hasEmail || !hasGithub) {
    fail(
      `site/${complianceFile}: missing founder attribution (Suberis Diash / founder@shopintel.dev / GitHub)`
    );
  } else {
    pass(`site/${complianceFile}: public founder attribution verified`);
  }
}

// 7. Privacy & secret scan across site/ and distribution/
console.log("\n7. Running privacy & secret scan...");
const scanFiles = [...walkFiles(SITE_DIR), ...walkFiles(DIST_DIR)].filter(
  (f) => path.resolve(f) !== path.resolve(__filename)
);
const ALLOWED_EMAILS = new Set(["founder@shopintel.dev"]);
const EMAIL_RE = /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g;

for (const abs of scanFiles) {
  const rel = path.relative(ROOT, abs).replace(/\\/g, "/");
  const content = fs.readFileSync(abs, "utf8");

  for (const { name, re } of SECRET_PATTERNS) {
    if (re.test(content)) {
      fail(`${rel}: privacy/secret scan matched "${name}"`);
    }
  }

  for (const m of content.matchAll(EMAIL_RE)) {
    const email = m[0].toLowerCase();
    if (!ALLOWED_EMAILS.has(email)) {
      fail(`${rel}: unexpected email address found "${email}"`);
    }
  }
}
pass(`Scanned ${scanFiles.length} files for secrets, paths, and non-public emails`);

console.log("\n=== Verification Summary ===");
console.log(`Checks passed: ${checksPassed}`);
console.log(`Errors found:  ${errors.length}`);

if (errors.length > 0) {
  console.error("\nVerification FAILED:");
  for (const err of errors) {
    console.error(` - ${err}`);
  }
  process.exit(1);
}

console.log("\n100% PASS — DiffBeacon site & distribution kit verified.");
