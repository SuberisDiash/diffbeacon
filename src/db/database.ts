import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { AppConfig } from '../config.js';
import { getConfiguredProviders } from '../config.js';
import type {
  AlertDelivery,
  AlertSettings,
  AlertSettingsView,
  DashboardKpis,
  DiffPayload,
  ProviderName,
  ProviderPreference,
  RuleType,
  Snapshot,
  StockStatus,
  UpgradeHint,
  Watch,
  WatchCategory,
  WatchCreateInput,
  WatchMode,
  WatchStatus,
  WatchUpdateInput,
} from '../types.js';

interface WatchRow {
  id: string;
  name: string;
  url: string;
  category: string;
  mode: string;
  selector: string | null;
  provider: string;
  interval_minutes: number;
  rule_type: string;
  rule_value: string | null;
  enabled: number;
  last_checked_at: string | null;
  last_changed_at: string | null;
  last_status: string | null;
  last_error: string | null;
  last_price: number | null;
  last_currency: string | null;
  last_stock_status: string | null;
  last_provider_used: string | null;
  last_upgrade_hint_json: string | null;
  created_at: string;
  updated_at: string;
}

interface SnapshotRow {
  id: string;
  watch_id: string;
  checked_at: string;
  provider_used: string;
  http_status: number | null;
  status: string;
  extracted_text: string | null;
  extracted_price: number | null;
  currency: string | null;
  stock_status: string | null;
  content_hash: string | null;
  diff_summary: string | null;
  diff_json: string | null;
  block_reason: string | null;
  latency_ms: number;
}

interface AlertSettingsRow {
  id: number;
  telegram_bot_token: string | null;
  telegram_chat_id: string | null;
  discord_webhook_url: string | null;
  slack_webhook_url: string | null;
  alert_webhook_url: string | null;
  alert_webhook_secret: string | null;
  updated_at: string | null;
}

interface AlertDeliveryRow {
  id: string;
  watch_id: string | null;
  channel: string;
  event_type: string;
  ok: number;
  error: string | null;
  created_at: string;
}

function parseJsonSafe<T>(raw: string | null): T | null {
  if (!raw) return null;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

function mapWatch(row: WatchRow): Watch {
  return {
    id: row.id,
    name: row.name,
    url: row.url,
    category: row.category as WatchCategory,
    mode: row.mode as WatchMode,
    selector: row.selector,
    provider: row.provider as ProviderPreference,
    intervalMinutes: row.interval_minutes,
    ruleType: row.rule_type as RuleType,
    ruleValue: row.rule_value,
    enabled: Boolean(row.enabled),
    lastCheckedAt: row.last_checked_at,
    lastChangedAt: row.last_changed_at,
    lastStatus: (row.last_status as WatchStatus | null) ?? null,
    lastError: row.last_error,
    lastPrice: row.last_price,
    lastCurrency: row.last_currency,
    lastStockStatus: (row.last_stock_status as StockStatus | null) ?? null,
    lastProviderUsed: (row.last_provider_used as ProviderName | null) ?? null,
    lastUpgradeHint: parseJsonSafe<UpgradeHint>(row.last_upgrade_hint_json),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapSnapshot(row: SnapshotRow): Snapshot {
  return {
    id: row.id,
    watchId: row.watch_id,
    checkedAt: row.checked_at,
    providerUsed: row.provider_used as ProviderName,
    httpStatus: row.http_status,
    status: row.status as WatchStatus,
    extractedText: row.extracted_text,
    extractedPrice: row.extracted_price,
    currency: row.currency,
    stockStatus: (row.stock_status as StockStatus | null) ?? null,
    contentHash: row.content_hash,
    diffSummary: row.diff_summary,
    diffJson: parseJsonSafe<DiffPayload>(row.diff_json),
    blockReason: row.block_reason,
    latencyMs: row.latency_ms,
  };
}

function maskSecret(secret: string): string {
  if (!secret) return '';
  if (secret.length <= 8) return '••••••••';
  return `${secret.slice(0, 4)}••••${secret.slice(-4)}`;
}

function maskWebhookUrl(url: string): string {
  if (!url) return '';
  try {
    const parsed = new URL(url);
    const parts = parsed.pathname.split('/').filter(Boolean);
    const tail = parts.length > 0 ? parts[parts.length - 1] : '';
    const maskedTail = tail ? `${tail.slice(0, 4)}••••` : '••••';
    return `${parsed.origin}/.../${maskedTail}`;
  } catch {
    return maskSecret(url);
  }
}

export class DiffBeaconDatabase {
  private readonly db: DatabaseSync;

  constructor(dbPath: string) {
    if (dbPath !== ':memory:') {
      const dir = path.dirname(dbPath);
      fs.mkdirSync(dir, { recursive: true });
    }
    this.db = new DatabaseSync(dbPath);
    this.db.exec('PRAGMA journal_mode = WAL;');
    this.db.exec('PRAGMA foreign_keys = ON;');
    this.db.exec('PRAGMA busy_timeout = 5000;');
    this.migrate();
  }

  private migrate(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS watches (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        url TEXT NOT NULL,
        category TEXT NOT NULL DEFAULT 'general',
        mode TEXT NOT NULL DEFAULT 'text_diff',
        selector TEXT,
        provider TEXT NOT NULL DEFAULT 'auto',
        interval_minutes INTEGER NOT NULL DEFAULT 60,
        rule_type TEXT NOT NULL DEFAULT 'any_change',
        rule_value TEXT,
        enabled INTEGER NOT NULL DEFAULT 1,
        last_checked_at TEXT,
        last_changed_at TEXT,
        last_status TEXT,
        last_error TEXT,
        last_price REAL,
        last_currency TEXT,
        last_stock_status TEXT,
        last_provider_used TEXT,
        last_upgrade_hint_json TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS snapshots (
        id TEXT PRIMARY KEY,
        watch_id TEXT NOT NULL REFERENCES watches(id) ON DELETE CASCADE,
        checked_at TEXT NOT NULL,
        provider_used TEXT NOT NULL,
        http_status INTEGER,
        status TEXT NOT NULL,
        extracted_text TEXT,
        extracted_price REAL,
        currency TEXT,
        stock_status TEXT,
        content_hash TEXT,
        diff_summary TEXT,
        diff_json TEXT,
        block_reason TEXT,
        latency_ms INTEGER NOT NULL DEFAULT 0
      );

      CREATE INDEX IF NOT EXISTS idx_snapshots_watch_checked
        ON snapshots(watch_id, checked_at DESC);

      CREATE INDEX IF NOT EXISTS idx_snapshots_status_checked
        ON snapshots(status, checked_at DESC);

      CREATE TABLE IF NOT EXISTS alert_settings (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        telegram_bot_token TEXT,
        telegram_chat_id TEXT,
        discord_webhook_url TEXT,
        slack_webhook_url TEXT,
        alert_webhook_url TEXT,
        alert_webhook_secret TEXT,
        updated_at TEXT
      );

      INSERT OR IGNORE INTO alert_settings (id) VALUES (1);

      CREATE TABLE IF NOT EXISTS alert_deliveries (
        id TEXT PRIMARY KEY,
        watch_id TEXT REFERENCES watches(id) ON DELETE SET NULL,
        channel TEXT NOT NULL,
        event_type TEXT NOT NULL,
        ok INTEGER NOT NULL,
        error TEXT,
        created_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_alert_deliveries_created
        ON alert_deliveries(created_at DESC);
    `);
  }

  close(): void {
    this.db.close();
  }

  ping(): boolean {
    const row = this.db.prepare('SELECT 1 AS ok').get() as { ok: number } | undefined;
    return row?.ok === 1;
  }

  listWatches(): Watch[] {
    const rows = this.db
      .prepare('SELECT * FROM watches ORDER BY created_at DESC')
      .all() as unknown as WatchRow[];
    return rows.map(mapWatch);
  }

  getWatch(id: string): Watch | null {
    const row = this.db
      .prepare('SELECT * FROM watches WHERE id = ?')
      .get(id) as unknown as WatchRow | undefined;
    return row ? mapWatch(row) : null;
  }

  createWatch(input: WatchCreateInput): Watch {
    const now = new Date().toISOString();
    const id = `w_${crypto.randomBytes(6).toString('hex')}`;
    this.db
      .prepare(
        `INSERT INTO watches (
          id, name, url, category, mode, selector, provider, interval_minutes,
          rule_type, rule_value, enabled, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        id,
        input.name.trim(),
        input.url.trim(),
        input.category ?? 'general',
        input.mode ?? 'text_diff',
        input.selector?.trim() || null,
        input.provider ?? 'auto',
        input.intervalMinutes ?? 60,
        input.ruleType ?? 'any_change',
        input.ruleValue?.trim() || null,
        input.enabled === false ? 0 : 1,
        now,
        now
      );

    return this.getWatch(id)!;
  }

  updateWatch(id: string, input: WatchUpdateInput): Watch | null {
    const existing = this.getWatch(id);
    if (!existing) return null;

    const now = new Date().toISOString();
    const next = {
      name: input.name !== undefined ? input.name.trim() : existing.name,
      url: input.url !== undefined ? input.url.trim() : existing.url,
      category: input.category ?? existing.category,
      mode: input.mode ?? existing.mode,
      selector:
        input.selector !== undefined
          ? input.selector?.trim() || null
          : existing.selector,
      provider: input.provider ?? existing.provider,
      intervalMinutes: input.intervalMinutes ?? existing.intervalMinutes,
      ruleType: input.ruleType ?? existing.ruleType,
      ruleValue:
        input.ruleValue !== undefined
          ? input.ruleValue?.trim() || null
          : existing.ruleValue,
      enabled: input.enabled !== undefined ? input.enabled : existing.enabled,
    };

    this.db
      .prepare(
        `UPDATE watches SET
          name = ?, url = ?, category = ?, mode = ?, selector = ?,
          provider = ?, interval_minutes = ?, rule_type = ?, rule_value = ?,
          enabled = ?, updated_at = ?
        WHERE id = ?`
      )
      .run(
        next.name,
        next.url,
        next.category,
        next.mode,
        next.selector,
        next.provider,
        next.intervalMinutes,
        next.ruleType,
        next.ruleValue,
        next.enabled ? 1 : 0,
        now,
        id
      );

    return this.getWatch(id);
  }

  deleteWatch(id: string): boolean {
    const result = this.db.prepare('DELETE FROM watches WHERE id = ?').run(id);
    return Number(result.changes) > 0;
  }

  recordWatchCheckOutcome(params: {
    watchId: string;
    checkedAt: string;
    status: WatchStatus;
    changed: boolean;
    error: string | null;
    price: number | null;
    currency: string | null;
    stockStatus: StockStatus | null;
    providerUsed: ProviderName;
    upgradeHint: UpgradeHint | null;
  }): Watch | null {
    const existing = this.getWatch(params.watchId);
    if (!existing) return null;

    const lastChangedAt = params.changed
      ? params.checkedAt
      : existing.lastChangedAt;

    const preservePreviousExtraction =
      params.status === 'blocked' || params.status === 'error';

    this.db
      .prepare(
        `UPDATE watches SET
          last_checked_at = ?,
          last_changed_at = ?,
          last_status = ?,
          last_error = ?,
          last_price = ?,
          last_currency = ?,
          last_stock_status = ?,
          last_provider_used = ?,
          last_upgrade_hint_json = ?,
          updated_at = ?
        WHERE id = ?`
      )
      .run(
        params.checkedAt,
        lastChangedAt,
        params.status,
        params.error,
        preservePreviousExtraction ? existing.lastPrice : params.price,
        preservePreviousExtraction ? existing.lastCurrency : params.currency,
        preservePreviousExtraction ? existing.lastStockStatus : params.stockStatus,
        params.providerUsed,
        params.upgradeHint ? JSON.stringify(params.upgradeHint) : null,
        params.checkedAt,
        params.watchId
      );

    return this.getWatch(params.watchId);
  }

  createSnapshot(input: Omit<Snapshot, 'id'>): Snapshot {
    const id = `s_${crypto.randomBytes(6).toString('hex')}`;
    this.db
      .prepare(
        `INSERT INTO snapshots (
          id, watch_id, checked_at, provider_used, http_status, status,
          extracted_text, extracted_price, currency, stock_status,
          content_hash, diff_summary, diff_json, block_reason, latency_ms
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        id,
        input.watchId,
        input.checkedAt,
        input.providerUsed,
        input.httpStatus,
        input.status,
        input.extractedText,
        input.extractedPrice,
        input.currency,
        input.stockStatus,
        input.contentHash,
        input.diffSummary,
        input.diffJson ? JSON.stringify(input.diffJson) : null,
        input.blockReason,
        input.latencyMs
      );

    const row = this.db
      .prepare('SELECT * FROM snapshots WHERE id = ?')
      .get(id) as unknown as SnapshotRow;
    return mapSnapshot(row);
  }

  listSnapshots(watchId: string, limit = 50): Snapshot[] {
    const rows = this.db
      .prepare(
        'SELECT * FROM snapshots WHERE watch_id = ? ORDER BY checked_at DESC LIMIT ?'
      )
      .all(watchId, limit) as unknown as SnapshotRow[];
    return rows.map(mapSnapshot);
  }

  getLatestSuccessfulSnapshot(watchId: string): Snapshot | null {
    const row = this.db
      .prepare(
        `SELECT * FROM snapshots
         WHERE watch_id = ? AND status IN ('ok', 'changed')
         ORDER BY checked_at DESC
         LIMIT 1`
      )
      .get(watchId) as unknown as SnapshotRow | undefined;
    return row ? mapSnapshot(row) : null;
  }

  pruneSnapshots(watchId: string, keepCount: number): void {
    this.db
      .prepare(
        `DELETE FROM snapshots
         WHERE watch_id = ? AND id NOT IN (
           SELECT id FROM snapshots WHERE watch_id = ? ORDER BY checked_at DESC LIMIT ?
         )`
      )
      .run(watchId, watchId, keepCount);
  }

  getDueWatches(nowMs: number = Date.now()): Watch[] {
    const enabled = this.db
      .prepare('SELECT * FROM watches WHERE enabled = 1 ORDER BY last_checked_at ASC')
      .all() as unknown as WatchRow[];

    return enabled
      .map(mapWatch)
      .filter((watch) => {
        if (!watch.lastCheckedAt) return true;
        const lastMs = Date.parse(watch.lastCheckedAt);
        if (!Number.isFinite(lastMs)) return true;
        return nowMs - lastMs >= watch.intervalMinutes * 60_000;
      });
  }

  countWatches(): number {
    const row = this.db
      .prepare('SELECT COUNT(*) AS count FROM watches')
      .get() as { count: number };
    return Number(row.count);
  }

  getDashboardKpis(config: AppConfig): DashboardKpis {
    const watches = this.listWatches();
    const sinceIso = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
    const changesRow = this.db
      .prepare(
        `SELECT COUNT(*) AS count FROM snapshots
         WHERE status = 'changed' AND checked_at >= ?`
      )
      .get(sinceIso) as { count: number };

    return {
      totalWatches: watches.length,
      activeWatches: watches.filter((w) => w.enabled).length,
      changes24h: Number(changesRow.count),
      blockedWatches: watches.filter((w) => w.lastStatus === 'blocked').length,
      errorWatches: watches.filter((w) => w.lastStatus === 'error').length,
      providers: getConfiguredProviders(config),
    };
  }

  getRawAlertSettingsRow(): AlertSettingsRow {
    const row = this.db
      .prepare('SELECT * FROM alert_settings WHERE id = 1')
      .get() as unknown as AlertSettingsRow | undefined;
    return (
      row ?? {
        id: 1,
        telegram_bot_token: null,
        telegram_chat_id: null,
        discord_webhook_url: null,
        slack_webhook_url: null,
        alert_webhook_url: null,
        alert_webhook_secret: null,
        updated_at: null,
      }
    );
  }

  getEffectiveAlertSettings(config: AppConfig): AlertSettings {
    const row = this.getRawAlertSettingsRow();
    return {
      telegramBotToken: row.telegram_bot_token || config.telegramBotToken || '',
      telegramChatId: row.telegram_chat_id || config.telegramChatId || '',
      discordWebhookUrl: row.discord_webhook_url || config.discordWebhookUrl || '',
      slackWebhookUrl: row.slack_webhook_url || config.slackWebhookUrl || '',
      alertWebhookUrl: row.alert_webhook_url || config.alertWebhookUrl || '',
      alertWebhookSecret:
        row.alert_webhook_secret || config.alertWebhookSecret || '',
    };
  }

  getAlertSettingsView(config: AppConfig): AlertSettingsView {
    const row = this.getRawAlertSettingsRow();
    const effective = this.getEffectiveAlertSettings(config);

    const telegramSource: 'db' | 'env' | 'none' =
      row.telegram_bot_token || row.telegram_chat_id
        ? 'db'
        : config.telegramBotToken && config.telegramChatId
          ? 'env'
          : 'none';
    const discordSource: 'db' | 'env' | 'none' = row.discord_webhook_url
      ? 'db'
      : config.discordWebhookUrl
        ? 'env'
        : 'none';
    const slackSource: 'db' | 'env' | 'none' = row.slack_webhook_url
      ? 'db'
      : config.slackWebhookUrl
        ? 'env'
        : 'none';
    const webhookSource: 'db' | 'env' | 'none' = row.alert_webhook_url
      ? 'db'
      : config.alertWebhookUrl
        ? 'env'
        : 'none';

    return {
      telegramConfigured: Boolean(
        effective.telegramBotToken && effective.telegramChatId
      ),
      telegramChatId: effective.telegramChatId,
      telegramBotTokenMasked: maskSecret(effective.telegramBotToken),
      discordConfigured: Boolean(effective.discordWebhookUrl),
      discordWebhookUrlMasked: maskWebhookUrl(effective.discordWebhookUrl),
      slackConfigured: Boolean(effective.slackWebhookUrl),
      slackWebhookUrlMasked: maskWebhookUrl(effective.slackWebhookUrl),
      webhookConfigured: Boolean(effective.alertWebhookUrl),
      alertWebhookUrl: effective.alertWebhookUrl,
      alertWebhookSecretConfigured: Boolean(effective.alertWebhookSecret),
      sources: {
        telegram: telegramSource,
        discord: discordSource,
        slack: slackSource,
        webhook: webhookSource,
      },
    };
  }

  updateAlertSettings(
    patch: Partial<{
      telegramBotToken: string | null;
      telegramChatId: string | null;
      discordWebhookUrl: string | null;
      slackWebhookUrl: string | null;
      alertWebhookUrl: string | null;
      alertWebhookSecret: string | null;
    }>
  ): void {
    const current = this.getRawAlertSettingsRow();
    const resolveField = (
      nextVal: string | null | undefined,
      prevVal: string | null
    ): string | null => {
      if (nextVal === undefined) return prevVal;
      if (nextVal === null) return null;
      const trimmed = nextVal.trim();
      return trimmed === '' ? null : trimmed;
    };

    const now = new Date().toISOString();
    this.db
      .prepare(
        `UPDATE alert_settings SET
          telegram_bot_token = ?,
          telegram_chat_id = ?,
          discord_webhook_url = ?,
          slack_webhook_url = ?,
          alert_webhook_url = ?,
          alert_webhook_secret = ?,
          updated_at = ?
        WHERE id = 1`
      )
      .run(
        resolveField(patch.telegramBotToken, current.telegram_bot_token),
        resolveField(patch.telegramChatId, current.telegram_chat_id),
        resolveField(patch.discordWebhookUrl, current.discord_webhook_url),
        resolveField(patch.slackWebhookUrl, current.slack_webhook_url),
        resolveField(patch.alertWebhookUrl, current.alert_webhook_url),
        resolveField(patch.alertWebhookSecret, current.alert_webhook_secret),
        now
      );
  }

  recordAlertDelivery(input: {
    watchId: string | null;
    channel: string;
    eventType: string;
    ok: boolean;
    error?: string | null;
  }): AlertDelivery {
    const id = `a_${crypto.randomBytes(6).toString('hex')}`;
    const createdAt = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO alert_deliveries (id, watch_id, channel, event_type, ok, error, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        id,
        input.watchId,
        input.channel,
        input.eventType,
        input.ok ? 1 : 0,
        input.error ?? null,
        createdAt
      );

    return {
      id,
      watchId: input.watchId,
      channel: input.channel,
      eventType: input.eventType,
      ok: input.ok,
      error: input.error ?? null,
      createdAt,
    };
  }

  listAlertDeliveries(limit = 25): AlertDelivery[] {
    const rows = this.db
      .prepare('SELECT * FROM alert_deliveries ORDER BY created_at DESC LIMIT ?')
      .all(limit) as unknown as AlertDeliveryRow[];

    return rows.map((row) => ({
      id: row.id,
      watchId: row.watch_id,
      channel: row.channel,
      eventType: row.event_type,
      ok: Boolean(row.ok),
      error: row.error,
      createdAt: row.created_at,
    }));
  }
}
