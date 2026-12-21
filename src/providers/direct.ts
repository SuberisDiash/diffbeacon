import type { AppConfig } from '../config.js';
import { validateUrlForFetch } from '../security/url-validator.js';
import type { FetchLike, ProviderFetchResult, WatchCategory } from '../types.js';
import { detectBlockOrJsShell } from './block-detector.js';
import { buildUpgradeHint } from './upgrade-hint.js';

const MAX_BODY_BYTES = 5 * 1024 * 1024; // 5MB safety limit
const MAX_REDIRECTS = 5;

const DIRECT_HEADERS: Record<string, string> = {
  'User-Agent':
    'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 DiffBeacon/0.1',
  Accept:
    'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
  'Accept-Language': 'en-US,en;q=0.9',
  'Cache-Control': 'no-cache',
};

async function readTextWithLimit(response: Response, limitBytes: number): Promise<string> {
  const buf = await response.arrayBuffer();
  if (buf.byteLength > limitBytes) {
    return new TextDecoder('utf-8', { fatal: false }).decode(
      buf.slice(0, limitBytes)
    );
  }
  return new TextDecoder('utf-8', { fatal: false }).decode(buf);
}

export async function fetchDirect(params: {
  url: string;
  category: WatchCategory;
  config: AppConfig;
  fetchImpl?: FetchLike;
}): Promise<ProviderFetchResult> {
  const startedAt = Date.now();
  const fetchFn: FetchLike = params.fetchImpl ?? fetch;

  try {
    let currentUrl = params.url;
    let response: Response | null = null;

    for (let redirectCount = 0; redirectCount <= MAX_REDIRECTS; redirectCount++) {
      await validateUrlForFetch(currentUrl, params.config.allowPrivateUrls);

      const res = await fetchFn(currentUrl, {
        method: 'GET',
        headers: DIRECT_HEADERS,
        redirect: 'manual',
        signal: AbortSignal.timeout(params.config.requestTimeoutMs),
      });

      if (res.status >= 300 && res.status < 400) {
        const location = res.headers.get('location');
        if (!location) {
          response = res;
          break;
        }
        if (redirectCount === MAX_REDIRECTS) {
          throw new Error(`Too many redirects (>${MAX_REDIRECTS}).`);
        }
        currentUrl = new URL(location, currentUrl).toString();
        continue;
      }

      response = res;
      break;
    }

    if (!response) {
      throw new Error('No HTTP response received.');
    }

    const html = await readTextWithLimit(response, MAX_BODY_BYTES);
    const latencyMs = Date.now() - startedAt;

    const detection = detectBlockOrJsShell({
      status: response.status,
      headers: response.headers,
      html,
    });

    if (detection.blocked) {
      const reason = detection.reason || `Blocked with HTTP ${response.status}`;
      return {
        ok: false,
        blocked: true,
        providerUsed: 'direct',
        httpStatus: response.status,
        html,
        latencyMs,
        blockCode: detection.code,
        blockReason: reason,
        error: reason,
        upgradeHint: buildUpgradeHint({
          category: params.category,
          blockCode: detection.code,
          blockReason: reason,
        }),
      };
    }

    if (!response.ok) {
      return {
        ok: false,
        blocked: false,
        providerUsed: 'direct',
        httpStatus: response.status,
        html,
        latencyMs,
        blockCode: 'none',
        blockReason: null,
        error: `HTTP ${response.status} ${response.statusText}`.trim(),
        upgradeHint: null,
      };
    }

    return {
      ok: true,
      blocked: false,
      providerUsed: 'direct',
      httpStatus: response.status,
      html,
      latencyMs,
      blockCode: 'none',
      blockReason: null,
      error: null,
      upgradeHint: null,
    };
  } catch (err) {
    const latencyMs = Date.now() - startedAt;
    const message = err instanceof Error ? err.message : String(err);
    return {
      ok: false,
      blocked: false,
      providerUsed: 'direct',
      httpStatus: null,
      html: '',
      latencyMs,
      blockCode: 'none',
      blockReason: null,
      error: message,
      upgradeHint: null,
    };
  }
}
