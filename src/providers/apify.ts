import type { AppConfig } from '../config.js';
import type { FetchLike, ProviderFetchResult, WatchCategory } from '../types.js';
import { buildUpgradeHint } from './upgrade-hint.js';

type ApifyDatasetItem = Record<string, unknown>;

function extractContentFromItem(item: ApifyDatasetItem): {
  html: string;
  markdown?: string;
} {
  const htmlCandidate =
    item.html ?? item.rawHtml ?? item.bodyHtml ?? item.pageHtml ?? item.content;
  const textCandidate =
    item.markdown ?? item.text ?? item.bodyText ?? item.pageText;

  const html = typeof htmlCandidate === 'string' ? htmlCandidate : '';
  const markdown = typeof textCandidate === 'string' ? textCandidate : undefined;

  if (!html && !markdown) {
    // Fallback for structured e-commerce Actors (e.g. price/title/availability JSON)
    const parts: string[] = [];
    for (const key of ['title', 'name', 'price', 'currency', 'availability', 'inStock', 'description']) {
      if (item[key] !== undefined && item[key] !== null) {
        parts.push(`${key}: ${String(item[key])}`);
      }
    }
    if (parts.length > 0) {
      return { html: '', markdown: parts.join('\n') };
    }
    return { html: '', markdown: JSON.stringify(item, null, 2) };
  }

  return { html, markdown };
}

export async function fetchWithApify(params: {
  url: string;
  category: WatchCategory;
  config: AppConfig;
  fetchImpl?: FetchLike;
}): Promise<ProviderFetchResult> {
  const startedAt = Date.now();
  const fetchFn: FetchLike = params.fetchImpl ?? fetch;

  if (!params.config.apifyApiToken) {
    const reason = 'APIFY_API_TOKEN is not configured.';
    return {
      ok: false,
      blocked: true,
      providerUsed: 'apify',
      httpStatus: null,
      html: '',
      latencyMs: 0,
      blockCode: 'anti_bot',
      blockReason: reason,
      error: reason,
      upgradeHint: buildUpgradeHint({
        category: params.category,
        blockCode: 'http_403',
        blockReason: reason,
      }),
    };
  }

  try {
    const actorId = encodeURIComponent(params.config.apifyActorId);
    const timeoutSecs = params.config.apifyTimeoutSecs;
    const endpoint =
      `${params.config.apifyBaseUrl}/v2/acts/${actorId}/run-sync-get-dataset-items` +
      `?token=${encodeURIComponent(params.config.apifyApiToken)}&timeout=${timeoutSecs}`;

    const actorInput = {
      startUrls: [{ url: params.url }],
      maxRequestsPerCrawl: 1,
      pageFunction:
        'async function pageFunction(context) { const { request } = context; return { url: request.url, title: document.title, html: document.documentElement.outerHTML, text: document.body ? document.body.innerText : "" }; }',
    };

    const res = await fetchFn(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(actorInput),
      signal: AbortSignal.timeout((timeoutSecs + 15) * 1000),
    });

    const latencyMs = Date.now() - startedAt;
    const rawText = await res.text();

    if (!res.ok) {
      return {
        ok: false,
        blocked: res.status === 403 || res.status === 429,
        providerUsed: 'apify',
        httpStatus: res.status,
        html: '',
        latencyMs,
        blockCode: res.status === 429 ? 'http_429' : 'none',
        blockReason: res.status === 403 || res.status === 429 ? `Apify HTTP ${res.status}` : null,
        error: `Apify returned HTTP ${res.status}: ${rawText.slice(0, 200)}`,
        upgradeHint: null,
      };
    }

    let items: ApifyDatasetItem[] = [];
    try {
      const parsed = JSON.parse(rawText) as unknown;
      if (Array.isArray(parsed)) {
        items = parsed.filter(
          (item): item is ApifyDatasetItem =>
            typeof item === 'object' && item !== null
        );
      } else if (typeof parsed === 'object' && parsed !== null) {
        items = [parsed as ApifyDatasetItem];
      }
    } catch {
      return {
        ok: false,
        blocked: false,
        providerUsed: 'apify',
        httpStatus: res.status,
        html: '',
        latencyMs,
        blockCode: 'none',
        blockReason: null,
        error: 'Apify returned non-JSON dataset response.',
        upgradeHint: null,
      };
    }

    const first = items[0];
    if (!first) {
      return {
        ok: false,
        blocked: false,
        providerUsed: 'apify',
        httpStatus: res.status,
        html: '',
        latencyMs,
        blockCode: 'none',
        blockReason: null,
        error: 'Apify Actor returned 0 dataset items.',
        upgradeHint: null,
      };
    }

    const { html, markdown } = extractContentFromItem(first);
    return {
      ok: true,
      blocked: false,
      providerUsed: 'apify',
      httpStatus: 200,
      html,
      markdown,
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
      providerUsed: 'apify',
      httpStatus: null,
      html: '',
      latencyMs: Date.now() - startedAt,
      blockCode: 'none',
      blockReason: null,
      error: `Apify request failed: ${err instanceof Error ? err.message : String(err)}`,
      upgradeHint: null,
    };
  }
}
