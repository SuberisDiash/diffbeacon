import type { AppConfig } from '../config.js';
import type { FetchLike, ProviderFetchResult, WatchCategory } from '../types.js';
import { detectBlockOrJsShell } from './block-detector.js';
import { buildUpgradeHint } from './upgrade-hint.js';

interface FirecrawlScrapeResponse {
  success?: boolean;
  error?: string;
  data?: {
    markdown?: string;
    html?: string;
    rawHtml?: string;
    metadata?: {
      statusCode?: number;
      sourceURL?: string;
      title?: string;
    };
  };
}

export async function fetchWithFirecrawl(params: {
  url: string;
  category: WatchCategory;
  config: AppConfig;
  fetchImpl?: FetchLike;
}): Promise<ProviderFetchResult> {
  const startedAt = Date.now();
  const fetchFn: FetchLike = params.fetchImpl ?? fetch;

  if (!params.config.firecrawlApiKey) {
    const reason = 'FIRECRAWL_API_KEY is not configured.';
    return {
      ok: false,
      blocked: true,
      providerUsed: 'firecrawl',
      httpStatus: null,
      html: '',
      latencyMs: 0,
      blockCode: 'anti_bot',
      blockReason: reason,
      error: reason,
      upgradeHint: buildUpgradeHint({
        category: params.category,
        blockCode: 'js_shell',
        blockReason: reason,
      }),
    };
  }

  try {
    const endpoint = `${params.config.firecrawlBaseUrl}/v1/scrape`;
    const res = await fetchFn(endpoint, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${params.config.firecrawlApiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        url: params.url,
        formats: ['markdown', 'html'],
        onlyMainContent: false,
      }),
      signal: AbortSignal.timeout(Math.max(params.config.requestTimeoutMs, 35_000)),
    });

    const latencyMs = Date.now() - startedAt;
    const rawText = await res.text();
    let payload: FirecrawlScrapeResponse = {};
    try {
      payload = JSON.parse(rawText) as FirecrawlScrapeResponse;
    } catch {
      payload = {};
    }

    if (!res.ok || payload.success === false) {
      const errMsg =
        payload.error || `Firecrawl returned HTTP ${res.status}: ${rawText.slice(0, 200)}`;
      return {
        ok: false,
        blocked: res.status === 403 || res.status === 429,
        providerUsed: 'firecrawl',
        httpStatus: res.status,
        html: '',
        latencyMs,
        blockCode: res.status === 429 ? 'http_429' : 'none',
        blockReason: res.status === 403 || res.status === 429 ? errMsg : null,
        error: errMsg,
        upgradeHint: null,
      };
    }

    const html = payload.data?.html || payload.data?.rawHtml || '';
    const markdown = payload.data?.markdown || '';
    const sourceStatus = payload.data?.metadata?.statusCode ?? 200;

    if (!html && !markdown) {
      return {
        ok: false,
        blocked: false,
        providerUsed: 'firecrawl',
        httpStatus: sourceStatus,
        html: '',
        latencyMs,
        blockCode: 'none',
        blockReason: null,
        error: 'Firecrawl returned empty content.',
        upgradeHint: null,
      };
    }

    if (html && !markdown) {
      const check = detectBlockOrJsShell({ status: sourceStatus, html });
      if (check.blocked) {
        return {
          ok: false,
          blocked: true,
          providerUsed: 'firecrawl',
          httpStatus: sourceStatus,
          html,
          latencyMs,
          blockCode: check.code,
          blockReason: check.reason,
          error: check.reason,
          upgradeHint: buildUpgradeHint({
            category: params.category,
            blockCode: check.code,
            blockReason: check.reason || 'Blocked even after Firecrawl render.',
          }),
        };
      }
    }

    return {
      ok: true,
      blocked: false,
      providerUsed: 'firecrawl',
      httpStatus: sourceStatus,
      html,
      markdown: markdown || undefined,
      latencyMs,
      blockCode: 'none',
      blockReason: null,
      error: null,
      upgradeHint: null,
    };
  } catch (err) {
    return {
      ok: false,
      blocked: false,
      providerUsed: 'firecrawl',
      httpStatus: null,
      html: '',
      latencyMs: Date.now() - startedAt,
      blockCode: 'none',
      blockReason: null,
      error: `Firecrawl request failed: ${err instanceof Error ? err.message : String(err)}`,
      upgradeHint: null,
    };
  }
}
