export type WatchCategory = 'pricing' | 'ecommerce' | 'changelog' | 'general';
export type WatchMode = 'price_stock' | 'css_selector' | 'text_diff';
export type ProviderPreference = 'auto' | 'direct' | 'firecrawl' | 'brightdata' | 'apify';
export type ProviderName = 'direct' | 'firecrawl' | 'brightdata' | 'apify';
export type RuleType =
  | 'any_change'
  | 'price_drop_pct'
  | 'price_below'
  | 'back_in_stock'
  | 'keyword_match';
export type WatchStatus = 'ok' | 'changed' | 'blocked' | 'error';
export type StockStatus = 'in_stock' | 'out_of_stock' | 'limited' | 'preorder' | 'unknown';
export type AllowedIntervalMinutes = 15 | 60 | 360 | 1440;

export interface UpgradeProviderOption {
  provider: 'firecrawl' | 'brightdata' | 'apify';
  label: string;
  badge: string;
  bestFor: string;
  envVars: string[];
  setupNote: string;
  url: string;
}

export interface UpgradeHint {
  reason: string;
  code: string;
  summary: string;
  whyBlocked: string;
  recommended: UpgradeProviderOption[];
  disclosure: string;
}

export interface Watch {
  id: string;
  name: string;
  url: string;
  category: WatchCategory;
  mode: WatchMode;
  selector: string | null;
  provider: ProviderPreference;
  intervalMinutes: number;
  ruleType: RuleType;
  ruleValue: string | null;
  enabled: boolean;
  lastCheckedAt: string | null;
  lastChangedAt: string | null;
  lastStatus: WatchStatus | null;
  lastError: string | null;
  lastPrice: number | null;
  lastCurrency: string | null;
  lastStockStatus: StockStatus | null;
  lastProviderUsed: ProviderName | null;
  lastUpgradeHint: UpgradeHint | null;
  createdAt: string;
  updatedAt: string;
}

export interface WatchCreateInput {
  name: string;
  url: string;
  category?: WatchCategory;
  mode?: WatchMode;
  selector?: string | null;
  provider?: ProviderPreference;
  intervalMinutes?: number;
  ruleType?: RuleType;
  ruleValue?: string | null;
  enabled?: boolean;
}

export interface WatchUpdateInput {
  name?: string;
  url?: string;
  category?: WatchCategory;
  mode?: WatchMode;
  selector?: string | null;
  provider?: ProviderPreference;
  intervalMinutes?: number;
  ruleType?: RuleType;
  ruleValue?: string | null;
  enabled?: boolean;
}

export interface DiffLine {
  type: 'context' | 'add' | 'remove';
  text: string;
}

export interface DiffHunk {
  lines: DiffLine[];
}

export interface DiffPayload {
  addedLines: number;
  removedLines: number;
  hunks: DiffHunk[];
  priceChange?: {
    previous: number;
    current: number;
    currency: string | null;
    delta: number;
    percent: number;
  };
  stockChange?: {
    previous: StockStatus;
    current: StockStatus;
  };
}

export interface Snapshot {
  id: string;
  watchId: string;
  checkedAt: string;
  providerUsed: ProviderName;
  httpStatus: number | null;
  status: WatchStatus;
  extractedText: string | null;
  extractedPrice: number | null;
  currency: string | null;
  stockStatus: StockStatus | null;
  contentHash: string | null;
  diffSummary: string | null;
  diffJson: DiffPayload | null;
  blockReason: string | null;
  latencyMs: number;
}

export interface BlockDetectionResult {
  blocked: boolean;
  code:
    | 'none'
    | 'http_403'
    | 'http_429'
    | 'http_503'
    | 'cloudflare'
    | 'captcha'
    | 'amazon_robot'
    | 'js_shell'
    | 'anti_bot';
  reason: string | null;
}

export interface ProviderFetchResult {
  ok: boolean;
  blocked: boolean;
  providerUsed: ProviderName;
  httpStatus: number | null;
  html: string;
  markdown?: string;
  latencyMs: number;
  blockCode: BlockDetectionResult['code'];
  blockReason: string | null;
  error: string | null;
  upgradeHint: UpgradeHint | null;
  fallbackNote?: string;
}

export interface ExtractedData {
  text: string;
  price: number | null;
  currency: string | null;
  stockStatus: StockStatus;
  contentHash: string;
}

export interface RuleEvaluationResult {
  matched: boolean;
  reason: string;
}

export interface AlertSettings {
  telegramBotToken: string;
  telegramChatId: string;
  discordWebhookUrl: string;
  slackWebhookUrl: string;
  alertWebhookUrl: string;
  alertWebhookSecret: string;
}

export interface AlertSettingsView {
  telegramConfigured: boolean;
  telegramChatId: string;
  telegramBotTokenMasked: string;
  discordConfigured: boolean;
  discordWebhookUrlMasked: string;
  slackConfigured: boolean;
  slackWebhookUrlMasked: string;
  webhookConfigured: boolean;
  alertWebhookUrl: string;
  alertWebhookSecretConfigured: boolean;
  sources: {
    telegram: 'db' | 'env' | 'none';
    discord: 'db' | 'env' | 'none';
    slack: 'db' | 'env' | 'none';
    webhook: 'db' | 'env' | 'none';
  };
}

export interface AlertChannelResult {
  channel: 'telegram' | 'discord' | 'slack' | 'webhook';
  configured: boolean;
  ok: boolean;
  statusCode?: number;
  error?: string;
}

export interface AlertDelivery {
  id: string;
  watchId: string | null;
  channel: string;
  eventType: string;
  ok: boolean;
  error: string | null;
  createdAt: string;
}

export interface ConfiguredProviders {
  direct: true;
  firecrawl: boolean;
  brightdata: boolean;
  apify: boolean;
}

export interface DashboardKpis {
  totalWatches: number;
  activeWatches: number;
  changes24h: number;
  blockedWatches: number;
  errorWatches: number;
  providers: ConfiguredProviders;
}

export interface CheckExecutionResult {
  watch: Watch;
  snapshot: Snapshot;
  changed: boolean;
  ruleMatched: boolean;
  alertsSent: AlertChannelResult[];
  upgradeHint: UpgradeHint | null;
}

export type FetchLike = (
  input: string | URL,
  init?: RequestInit
) => Promise<Response>;
