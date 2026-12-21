import { AFFILIATE_DISCLOSURE, AFFILIATE_LINKS } from '../config.js';
import type {
  BlockDetectionResult,
  UpgradeHint,
  UpgradeProviderOption,
  WatchCategory,
} from '../types.js';

const PROVIDER_CATALOG: Record<'firecrawl' | 'brightdata' | 'apify', UpgradeProviderOption> = {
  firecrawl: {
    provider: 'firecrawl',
    label: 'Firecrawl',
    badge: 'Best for JS SaaS pricing pages',
    bestFor: 'JavaScript-rendered SaaS pricing tables, changelogs, and clean Markdown extraction',
    envVars: ['FIRECRAWL_API_KEY'],
    setupNote: 'Add FIRECRAWL_API_KEY to your Railway Variables or local .env and re-check.',
    url: AFFILIATE_LINKS.block.firecrawl,
  },
  brightdata: {
    provider: 'brightdata',
    label: 'Bright Data Web Unlocker',
    badge: 'Best for anti-bot / Cloudflare / e-commerce',
    bestFor: 'Cloudflare challenges, HTTP 403/429 blocks, and protected retail/e-commerce sites',
    envVars: ['BRIGHTDATA_API_KEY', 'BRIGHTDATA_ZONE (optional)'],
    setupNote: 'Add BRIGHTDATA_API_KEY (and optional BRIGHTDATA_ZONE) to your Railway Variables or local .env.',
    url: AFFILIATE_LINKS.block.brightdata,
  },
  apify: {
    provider: 'apify',
    label: 'Apify Actors',
    badge: 'Best for e-commerce Actors',
    bestFor: 'Browser-rendered stores and pre-built e-commerce Actors via APIFY_ACTOR_ID',
    envVars: ['APIFY_API_TOKEN', 'APIFY_ACTOR_ID (optional)'],
    setupNote: 'Add APIFY_API_TOKEN to your Railway Variables or local .env to unlock Actor-based scraping.',
    url: AFFILIATE_LINKS.block.apify,
  },
};

export function getFallbackPriority(
  category: WatchCategory,
  blockCode: BlockDetectionResult['code']
): Array<'firecrawl' | 'brightdata' | 'apify'> {
  if (blockCode === 'js_shell') {
    return ['firecrawl', 'brightdata', 'apify'];
  }
  if (
    category === 'ecommerce' ||
    blockCode === 'cloudflare' ||
    blockCode === 'amazon_robot' ||
    blockCode === 'captcha' ||
    blockCode === 'http_403' ||
    blockCode === 'http_429'
  ) {
    return ['brightdata', 'firecrawl', 'apify'];
  }
  if (category === 'pricing' || category === 'changelog') {
    return ['firecrawl', 'brightdata', 'apify'];
  }
  return ['firecrawl', 'brightdata', 'apify'];
}

export function buildUpgradeHint(params: {
  category: WatchCategory;
  blockCode: BlockDetectionResult['code'];
  blockReason: string;
}): UpgradeHint {
  const order = getFallbackPriority(params.category, params.blockCode);
  const recommended = order.map((key) => PROVIDER_CATALOG[key]);

  const isJsShell = params.blockCode === 'js_shell';
  const summary = isJsShell
    ? 'JavaScript rendering required — bring your own Firecrawl, Bright Data, or Apify key'
    : 'Protected site blocked direct fetch — unlock with a Strict BYOK provider key';

  const whyBlocked = isJsShell
    ? 'This page loads prices or content dynamically in a browser via JavaScript. Direct HTTP fetches only see the empty HTML shell. Configure a Strict BYOK provider key (like Firecrawl) in your own deployment to render it cleanly.'
    : 'Cloud/datacenter IPs (such as Railway or Docker hosts) are routinely challenged with HTTP 403/429, Cloudflare interstitials, or CAPTCHAs on competitor and retail sites. Add your own Bright Data, Firecrawl, or Apify key in env vars and DiffBeacon will automatically route blocked checks through it.';

  return {
    reason: params.blockReason,
    code: params.blockCode,
    summary,
    whyBlocked,
    recommended,
    disclosure: AFFILIATE_DISCLOSURE,
  };
}
