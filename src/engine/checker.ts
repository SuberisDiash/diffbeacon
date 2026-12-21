import {
  buildChangeAlertPayload,
  dispatchAlerts,
} from '../alerts/index.js';
import type { AppConfig } from '../config.js';
import type { DiffBeaconDatabase } from '../db/database.js';
import { computeDiff, evaluateRule } from '../diff/index.js';
import { extractContent } from '../extractor/index.js';
import { fetchWithProvider } from '../providers/index.js';
import type {
  AlertChannelResult,
  CheckExecutionResult,
  FetchLike,
  WatchStatus,
} from '../types.js';

export interface CheckerDeps {
  db: DiffBeaconDatabase;
  config: AppConfig;
  fetchImpl?: FetchLike;
}

export async function runWatchCheck(
  watchId: string,
  deps: CheckerDeps
): Promise<CheckExecutionResult> {
  const watch = deps.db.getWatch(watchId);
  if (!watch) {
    throw new Error(`Watch "${watchId}" not found.`);
  }

  const checkedAt = new Date().toISOString();
  const previousSnapshot = deps.db.getLatestSuccessfulSnapshot(watch.id);

  const fetchResult = await fetchWithProvider({
    watch,
    config: deps.config,
    fetchImpl: deps.fetchImpl,
  });

  // Handle blocked or error fetch
  if (!fetchResult.ok) {
    const status: WatchStatus = fetchResult.blocked ? 'blocked' : 'error';
    const snapshot = deps.db.createSnapshot({
      watchId: watch.id,
      checkedAt,
      providerUsed: fetchResult.providerUsed,
      httpStatus: fetchResult.httpStatus,
      status,
      extractedText: null,
      extractedPrice: null,
      currency: null,
      stockStatus: null,
      contentHash: null,
      diffSummary: null,
      diffJson: null,
      blockReason: fetchResult.blockReason ?? fetchResult.error,
      latencyMs: fetchResult.latencyMs,
    });

    const updatedWatch = deps.db.recordWatchCheckOutcome({
      watchId: watch.id,
      checkedAt,
      status,
      changed: false,
      error: fetchResult.error ?? fetchResult.blockReason,
      price: null,
      currency: null,
      stockStatus: null,
      providerUsed: fetchResult.providerUsed,
      upgradeHint: fetchResult.upgradeHint,
    })!;

    deps.db.pruneSnapshots(watch.id, deps.config.maxSnapshotsPerWatch);

    return {
      watch: updatedWatch,
      snapshot,
      changed: false,
      ruleMatched: false,
      alertsSent: [],
      upgradeHint: fetchResult.upgradeHint,
    };
  }

  // Extract content, price, currency, and stock status
  const extracted = extractContent({
    html: fetchResult.html,
    markdown: fetchResult.markdown,
    mode: watch.mode,
    selector: watch.selector,
  });

  // Baseline check vs. subsequent comparison
  let changed = false;
  let ruleMatched = false;
  let ruleReason = 'Initial baseline snapshot captured';
  let diffSummary: string | null = 'Initial baseline captured';
  let diffJson = null;

  if (previousSnapshot) {
    const diff = computeDiff({
      previousText: previousSnapshot.extractedText || '',
      currentText: extracted.text,
      previousPrice: previousSnapshot.extractedPrice,
      currentPrice: extracted.price,
      previousCurrency: previousSnapshot.currency,
      currentCurrency: extracted.currency,
      previousStock: previousSnapshot.stockStatus,
      currentStock: extracted.stockStatus,
    });

    const hashChanged = previousSnapshot.contentHash !== extracted.contentHash;
    changed = diff.hasChanges || hashChanged;

    if (changed) {
      diffSummary = diff.summary;
      diffJson = diff.payload;

      const ruleResult = evaluateRule({
        ruleType: watch.ruleType,
        ruleValue: watch.ruleValue,
        hasChanges: changed,
        previousPrice: previousSnapshot.extractedPrice,
        currentPrice: extracted.price,
        previousCurrency: previousSnapshot.currency,
        currentCurrency: extracted.currency,
        previousStock: previousSnapshot.stockStatus,
        currentStock: extracted.stockStatus,
        previousText: previousSnapshot.extractedText || '',
        currentText: extracted.text,
      });

      ruleMatched = ruleResult.matched;
      ruleReason = ruleResult.reason;
    } else {
      diffSummary = null;
      diffJson = null;
    }
  }

  const finalStatus: WatchStatus = changed ? 'changed' : 'ok';

  const snapshot = deps.db.createSnapshot({
    watchId: watch.id,
    checkedAt,
    providerUsed: fetchResult.providerUsed,
    httpStatus: fetchResult.httpStatus,
    status: finalStatus,
    extractedText: extracted.text,
    extractedPrice: extracted.price,
    currency: extracted.currency,
    stockStatus: extracted.stockStatus,
    contentHash: extracted.contentHash,
    diffSummary,
    diffJson,
    blockReason: null,
    latencyMs: fetchResult.latencyMs,
  });

  const updatedWatch = deps.db.recordWatchCheckOutcome({
    watchId: watch.id,
    checkedAt,
    status: finalStatus,
    changed,
    error: null,
    price: extracted.price,
    currency: extracted.currency,
    stockStatus: extracted.stockStatus,
    providerUsed: fetchResult.providerUsed,
    upgradeHint: null,
  })!;

  deps.db.pruneSnapshots(watch.id, deps.config.maxSnapshotsPerWatch);

  let alertsSent: AlertChannelResult[] = [];
  if (changed && ruleMatched) {
    const alertSettings = deps.db.getEffectiveAlertSettings(deps.config);
    const alertPayload = buildChangeAlertPayload(updatedWatch, snapshot, ruleReason);
    alertsSent = await dispatchAlerts({
      settings: alertSettings,
      payload: alertPayload,
      fetchImpl: deps.fetchImpl,
    });

    for (const delivery of alertsSent) {
      if (delivery.configured) {
        deps.db.recordAlertDelivery({
          watchId: updatedWatch.id,
          channel: delivery.channel,
          eventType: 'watch.changed',
          ok: delivery.ok,
          error: delivery.error ?? null,
        });
      }
    }
  }

  return {
    watch: updatedWatch,
    snapshot,
    changed,
    ruleMatched,
    alertsSent,
    upgradeHint: null,
  };
}
