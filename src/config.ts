import path from 'node:path';
import type { ConfiguredProviders } from './types.js';

export const APP_VERSION = '0.1.0';
export const MAINTAINER_NAME = 'Suberis Diash';
export const MAINTAINER_EMAIL = 'founder@shopintel.dev';
export const REPO_URL = 'https://github.com/SuberisDiash/diffbeacon';

export const AFFILIATE_DISCLOSURE =
  'Affiliate disclosure: DiffBeacon is 100% open-source (MIT) and Strict BYOK. Some links to hosting or scraping providers (Railway, Firecrawl, Bright Data, Apify) are affiliate links that help fund ongoing open-source maintenance at no extra cost to you. Your API keys never leave your own deployment.';

export const AFFILIATE_LINKS = {
  app: {
    railway: 'https://go.shopintel.dev/railway?src=diffbeacon-app',
    firecrawl: 'https://go.shopintel.dev/firecrawl?src=diffbeacon-app',
    brightdata: 'https://go.shopintel.dev/brightdata?src=diffbeacon-app',
    apify: 'https://go.shopintel.dev/apify?src=diffbeacon-app',
  },
  block: {
    firecrawl: 'https://go.shopintel.dev/firecrawl?src=diffbeacon-block',
    brightdata: 'https://go.shopintel.dev/brightdata?src=diffbeacon-block',
    apify: 'https://go.shopintel.dev/apify?src=diffbeacon-block',
  },
  readme: {
    railway: 'https://go.shopintel.dev/railway?src=diffbeacon-readme',
  },
} as const;

export interface AppConfig {
  port: number;
  host: string;
  dataDir: string;
  dbPath: string;
  adminPassword: string;
  allowPrivateUrls: boolean;
  schedulerEnabled: boolean;
  schedulerTickMs: number;
  schedulerConcurrency: number;
  requestTimeoutMs: number;
  maxSnapshotsPerWatch: number;
  firecrawlApiKey: string;
  firecrawlBaseUrl: string;
  brightdataApiKey: string;
  brightdataZone: string;
  brightdataBaseUrl: string;
  apifyApiToken: string;
  apifyActorId: string;
  apifyTimeoutSecs: number;
  apifyBaseUrl: string;
  telegramBotToken: string;
  telegramChatId: string;
  discordWebhookUrl: string;
  slackWebhookUrl: string;
  alertWebhookUrl: string;
  alertWebhookSecret: string;
}

function parseBool(value: string | undefined, fallback: boolean): boolean {
  if (value === undefined || value === '') return fallback;
  return ['1', 'true', 'yes', 'on'].includes(value.trim().toLowerCase());
}

function parseIntSafe(value: string | undefined, fallback: number, min = 1): number {
  if (!value) return fallback;
  const parsed = Number.parseInt(value, 10);
  if (!Number.isFinite(parsed) || parsed < min) return fallback;
  return parsed;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const dataDir = path.resolve(env.DATA_DIR?.trim() || './data');
  const dbPath =
    env.DB_PATH?.trim() || path.join(dataDir, 'diffbeacon.db');

  return {
    port: parseIntSafe(env.PORT, 3000, 1),
    host: env.HOST?.trim() || '0.0.0.0',
    dataDir,
    dbPath,
    adminPassword: env.ADMIN_PASSWORD?.trim() || '',
    allowPrivateUrls: parseBool(env.ALLOW_PRIVATE_URLS, false),
    schedulerEnabled: parseBool(env.SCHEDULER_ENABLED, true),
    schedulerTickMs: parseIntSafe(env.SCHEDULER_TICK_MS, 30_000, 1000),
    schedulerConcurrency: parseIntSafe(env.SCHEDULER_CONCURRENCY, 3, 1),
    requestTimeoutMs: parseIntSafe(env.REQUEST_TIMEOUT_MS, 20_000, 1000),
    maxSnapshotsPerWatch: parseIntSafe(env.MAX_SNAPSHOTS_PER_WATCH, 100, 10),
    firecrawlApiKey: env.FIRECRAWL_API_KEY?.trim() || '',
    firecrawlBaseUrl: (env.FIRECRAWL_BASE_URL?.trim() || 'https://api.firecrawl.dev').replace(/\/+$/, ''),
    brightdataApiKey: env.BRIGHTDATA_API_KEY?.trim() || '',
    brightdataZone: env.BRIGHTDATA_ZONE?.trim() || 'web_unlocker1',
    brightdataBaseUrl: (env.BRIGHTDATA_BASE_URL?.trim() || 'https://api.brightdata.com').replace(/\/+$/, ''),
    apifyApiToken: env.APIFY_API_TOKEN?.trim() || '',
    apifyActorId: env.APIFY_ACTOR_ID?.trim() || 'apify~web-scraper',
    apifyTimeoutSecs: parseIntSafe(env.APIFY_TIMEOUT_SECS, 45, 5),
    apifyBaseUrl: (env.APIFY_BASE_URL?.trim() || 'https://api.apify.com').replace(/\/+$/, ''),
    telegramBotToken: env.TELEGRAM_BOT_TOKEN?.trim() || '',
    telegramChatId: env.TELEGRAM_CHAT_ID?.trim() || '',
    discordWebhookUrl: env.DISCORD_WEBHOOK_URL?.trim() || '',
    slackWebhookUrl: env.SLACK_WEBHOOK_URL?.trim() || '',
    alertWebhookUrl: env.ALERT_WEBHOOK_URL?.trim() || '',
    alertWebhookSecret: env.ALERT_WEBHOOK_SECRET?.trim() || '',
  };
}

export function getConfiguredProviders(config: AppConfig): ConfiguredProviders {
  return {
    direct: true,
    firecrawl: Boolean(config.firecrawlApiKey),
    brightdata: Boolean(config.brightdataApiKey),
    apify: Boolean(config.apifyApiToken),
  };
}
