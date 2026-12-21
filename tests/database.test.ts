import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { loadConfig } from '../src/config.js';
import { DiffBeaconDatabase } from '../src/db/database.js';

describe('DiffBeaconDatabase', () => {
  it('supports watches CRUD, snapshot history, pruning, and due-watch selection', () => {
    const db = new DiffBeaconDatabase(':memory:');
    try {
      assert.equal(db.ping(), true);
      assert.equal(db.countWatches(), 0);

      const created = db.createWatch({
        name: 'Acme Pricing',
        url: 'https://example.com/pricing',
        category: 'pricing',
        mode: 'price_stock',
        provider: 'auto',
        intervalMinutes: 60,
        ruleType: 'price_drop_pct',
        ruleValue: '10',
      });

      assert.ok(created.id.startsWith('w_'));
      assert.equal(created.name, 'Acme Pricing');
      assert.equal(created.enabled, true);
      assert.equal(db.countWatches(), 1);

      // Brand-new watch with null lastCheckedAt is immediately due
      assert.equal(db.getDueWatches().length, 1);

      const updated = db.updateWatch(created.id, {
        name: 'Acme Pro Pricing',
        intervalMinutes: 15,
      });
      assert.equal(updated?.name, 'Acme Pro Pricing');
      assert.equal(updated?.intervalMinutes, 15);

      // Record snapshots and verify pruning
      const t1 = new Date(Date.now() - 2 * 60 * 60_000).toISOString();
      const t2 = new Date(Date.now() - 30 * 60_000).toISOString();
      const t3 = new Date().toISOString();

      db.createSnapshot({
        watchId: created.id,
        checkedAt: t1,
        providerUsed: 'direct',
        httpStatus: 200,
        status: 'ok',
        extractedText: 'Pro $99.00',
        extractedPrice: 99,
        currency: 'USD',
        stockStatus: 'in_stock',
        contentHash: 'h1',
        diffSummary: 'Initial baseline captured',
        diffJson: null,
        blockReason: null,
        latencyMs: 120,
      });

      db.createSnapshot({
        watchId: created.id,
        checkedAt: t2,
        providerUsed: 'direct',
        httpStatus: 200,
        status: 'changed',
        extractedText: 'Pro $79.00',
        extractedPrice: 79,
        currency: 'USD',
        stockStatus: 'in_stock',
        contentHash: 'h2',
        diffSummary: 'Price dropped from $99.00 to $79.00 (-20.2%)',
        diffJson: { addedLines: 1, removedLines: 1, hunks: [] },
        blockReason: null,
        latencyMs: 110,
      });

      db.createSnapshot({
        watchId: created.id,
        checkedAt: t3,
        providerUsed: 'direct',
        httpStatus: 403,
        status: 'blocked',
        extractedText: null,
        extractedPrice: null,
        currency: null,
        stockStatus: null,
        contentHash: null,
        diffSummary: null,
        diffJson: null,
        blockReason: 'HTTP 403',
        latencyMs: 95,
      });

      // Latest successful snapshot ignores blocked snapshot
      const latestOk = db.getLatestSuccessfulSnapshot(created.id);
      assert.equal(latestOk?.extractedPrice, 79);

      db.recordWatchCheckOutcome({
        watchId: created.id,
        checkedAt: t3,
        status: 'blocked',
        changed: false,
        error: 'HTTP 403',
        price: null,
        currency: null,
        stockStatus: null,
        providerUsed: 'direct',
        upgradeHint: null,
      });

      const kpis = db.getDashboardKpis(loadConfig({}));
      assert.equal(kpis.totalWatches, 1);
      assert.equal(kpis.activeWatches, 1);
      assert.equal(kpis.changes24h, 1);
      assert.equal(kpis.blockedWatches, 1);

      // Recently checked watch is NOT due yet
      assert.equal(db.getDueWatches(Date.now()).length, 0);
      // After interval elapses, watch IS due
      assert.equal(db.getDueWatches(Date.now() + 20 * 60_000).length, 1);

      // Prune to 2 snapshots
      db.pruneSnapshots(created.id, 2);
      assert.equal(db.listSnapshots(created.id).length, 2);

      // Cascade delete watch
      assert.equal(db.deleteWatch(created.id), true);
      assert.equal(db.getWatch(created.id), null);
      assert.equal(db.listSnapshots(created.id).length, 0);
    } finally {
      db.close();
    }
  });

  it('merges alert settings from env and SQLite and masks secrets in view', () => {
    const db = new DiffBeaconDatabase(':memory:');
    try {
      const config = loadConfig({
        DISCORD_WEBHOOK_URL: 'https://discord.com/api/webhooks/123456/secret-token-xyz',
      });

      let view = db.getAlertSettingsView(config);
      assert.equal(view.discordConfigured, true);
      assert.equal(view.sources.discord, 'env');
      assert.ok(!view.discordWebhookUrlMasked.includes('secret-token-xyz'));
      assert.equal(view.telegramConfigured, false);

      db.updateAlertSettings({
        telegramBotToken: '987654321:ABCDEFGHIJKLMNOP',
        telegramChatId: '-100555666',
        alertWebhookUrl: 'https://hooks.example.com/diffbeacon',
        alertWebhookSecret: 'super-hmac-secret',
      });

      view = db.getAlertSettingsView(config);
      assert.equal(view.telegramConfigured, true);
      assert.equal(view.sources.telegram, 'db');
      assert.equal(view.telegramChatId, '-100555666');
      assert.ok(!view.telegramBotTokenMasked.includes('ABCDEFGHIJKLMNOP'));
      assert.equal(view.webhookConfigured, true);
      assert.equal(view.alertWebhookSecretConfigured, true);

      const effective = db.getEffectiveAlertSettings(config);
      assert.equal(effective.telegramBotToken, '987654321:ABCDEFGHIJKLMNOP');
      assert.equal(effective.discordWebhookUrl, config.discordWebhookUrl);
    } finally {
      db.close();
    }
  });
});
