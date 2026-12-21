import type { AppConfig } from '../config.js';
import type { FetchLike, ProviderFetchResult, WatchCategory } from '../types.js';
import { detectBlockOrJsShell } from './block-detector.js';
import { buildUpgradeHint } from './upgrade-hint.js';

export async function fetchWithBrightData(params: {
  url: string;
  category: WatchCategory;
  config: AppConfig;
  fetchImpl?: FetchLike;
}): Promise<ProviderFetchResult> {
  const startedAt = Date.now();
  const fetchFn: FetchLike = params.fetchImpl ?? fetch;

  if (!params.config.brightdataApiKey) {
    const reason = 'BRIGHTDATA_API_KEY is not configured.';
    return {
      ok: false,
      blocked: true,
      providerUsed: 'brightdata',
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
    const endpoint = `${params.config.brightdataBaseUrl}/request`;
    const res = await fetchFn(endpoint, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${params.config.brightdataApiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        zone: params.config.brightdataZone,
        url: params.url,
        format: 'raw',
      }),
      signal: AbortSignal.timeout(Math.max(params.config.requestTimeoutMs, 45_000)),
    });

    const latencyMs = Date.now() - startedAt;
    const body = await res.text();

    if (!res.ok) {
      return {
        ok: false,
        blocked: res.status === 403 || res.status === 429,
        providerUsed: 'brightdata',
        httpStatus: res.status,
        html: '',
        latencyMs,
        blockCode: res.status === 429 ? 'http_429' : 'none',
        blockReason: res.status === 403 || res.status === 429 ? `Bright Data HTTP ${res.status}` : null,
        error: `Bright Data returned HTTP ${res.status}: ${body.slice(0, 200)}`,
        upgradeHint: null,
      };
    }

    const detection = detectBlockOrJsShell({
      status: res.status,
      headers: res.headers,
      html: body,
    });

    if (detection.blocked) {
      return {
        ok: false,
        blocked: true,
        providerUsed: 'brightdata',
        httpStatus: res.status,
        html: body,
        latencyMs,
        blockCode: detection.code,
        blockReason: detection.reason,
        error: detection.reason,
        upgradeHint: buildUpgradeHint({
          category: params.category,
          blockCode: detection.code,
          blockReason: detection.reason || 'Target remained blocked via Bright Data.',
        }),
      };
    }

    return {
      ok: true,
      blocked: false,
      providerUsed: 'brightdata',
      httpStatus: res.status,
      html: body,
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
      providerUsed: 'brightdata',
      httpStatus: null,
      html: '',
      latencyMs: Date.now() - startedAt,
      blockCode: 'none',
      blockReason: null,
      error: `Bright Data request failed: ${err instanceof Error ? err.message : String(err)}`,
      upgradeHint: null,
    };
  }
}
