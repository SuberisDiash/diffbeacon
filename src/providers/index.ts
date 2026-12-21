import type { AppConfig } from '../config.js';
import { getConfiguredProviders } from '../config.js';
import { validateUrlSyntax } from '../security/url-validator.js';
import type {
  FetchLike,
  ProviderFetchResult,
  ProviderName,
  Watch,
} from '../types.js';
import { fetchWithApify } from './apify.js';
import { fetchWithBrightData } from './brightdata.js';
import { fetchDirect } from './direct.js';
import { fetchWithFirecrawl } from './firecrawl.js';
import { buildUpgradeHint, getFallbackPriority } from './upgrade-hint.js';

async function runSingleProvider(
  provider: ProviderName,
  watch: Pick<Watch, 'url' | 'category'>,
  config: AppConfig,
  fetchImpl?: FetchLike
): Promise<ProviderFetchResult> {
  switch (provider) {
    case 'direct':
      return fetchDirect({
        url: watch.url,
        category: watch.category,
        config,
        fetchImpl,
      });
    case 'firecrawl':
      return fetchWithFirecrawl({
        url: watch.url,
        category: watch.category,
        config,
        fetchImpl,
      });
    case 'brightdata':
      return fetchWithBrightData({
        url: watch.url,
        category: watch.category,
        config,
        fetchImpl,
      });
    case 'apify':
      return fetchWithApify({
        url: watch.url,
        category: watch.category,
        config,
        fetchImpl,
      });
  }
}

export async function fetchWithProvider(params: {
  watch: Pick<Watch, 'url' | 'category' | 'provider'>;
  config: AppConfig;
  fetchImpl?: FetchLike;
}): Promise<ProviderFetchResult> {
  const { watch, config, fetchImpl } = params;

  // Validate URL syntax & SSRF policy before contacting any provider
  try {
    validateUrlSyntax(watch.url, config.allowPrivateUrls);
  } catch (err) {
    return {
      ok: false,
      blocked: false,
      providerUsed: watch.provider === 'auto' ? 'direct' : watch.provider,
      httpStatus: null,
      html: '',
      latencyMs: 0,
      blockCode: 'none',
      blockReason: null,
      error: err instanceof Error ? err.message : String(err),
      upgradeHint: null,
    };
  }

  // Explicit single provider chosen by user
  if (watch.provider !== 'auto') {
    return runSingleProvider(watch.provider, watch, config, fetchImpl);
  }

  // Auto mode: always try free `direct` first
  const directResult = await fetchDirect({
    url: watch.url,
    category: watch.category,
    config,
    fetchImpl,
  });

  if (directResult.ok || !directResult.blocked) {
    return directResult;
  }

  // Direct fetch was blocked (or returned empty JS shell). Check configured BYOK fallbacks.
  const configured = getConfiguredProviders(config);
  const priority = getFallbackPriority(watch.category, directResult.blockCode);
  const availableFallbacks = priority.filter((p) => configured[p]);

  if (availableFallbacks.length === 0) {
    return {
      ...directResult,
      upgradeHint:
        directResult.upgradeHint ??
        buildUpgradeHint({
          category: watch.category,
          blockCode: directResult.blockCode,
          blockReason: directResult.blockReason || 'Direct fetch blocked.',
        }),
    };
  }

  const fallbackErrors: string[] = [];
  for (const fallback of availableFallbacks) {
    const attempt = await runSingleProvider(fallback, watch, config, fetchImpl);
    if (attempt.ok) {
      return {
        ...attempt,
        fallbackNote: `Direct fetch blocked (${directResult.blockCode}); automatically succeeded via ${fallback}.`,
      };
    }
    fallbackErrors.push(`${fallback}: ${attempt.error || 'failed'}`);
  }

  // All configured fallbacks failed
  return {
    ...directResult,
    error: `${directResult.blockReason || 'Direct fetch blocked'} (fallbacks failed: ${fallbackErrors.join('; ')})`,
    upgradeHint: buildUpgradeHint({
      category: watch.category,
      blockCode: directResult.blockCode,
      blockReason: directResult.blockReason || 'Blocked across configured providers.',
    }),
  };
}
