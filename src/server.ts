import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Hono } from 'hono';
import {
  buildTestAlertPayload,
  dispatchAlerts,
} from './alerts/index.js';
import {
  AFFILIATE_DISCLOSURE,
  AFFILIATE_LINKS,
  APP_VERSION,
  MAINTAINER_EMAIL,
  MAINTAINER_NAME,
  REPO_URL,
  getConfiguredProviders,
  type AppConfig,
} from './config.js';
import type { DiffBeaconDatabase } from './db/database.js';
import { WatchScheduler } from './scheduler/index.js';
import {
  clearAuthCookie,
  createAuthMiddleware,
  isRequestAuthenticated,
  setAuthCookie,
  verifyPassword,
} from './security/auth.js';
import {
  UrlValidationError,
  validateUrlSyntax,
} from './security/url-validator.js';
import type {
  FetchLike,
  ProviderPreference,
  RuleType,
  WatchCategory,
  WatchCreateInput,
  WatchMode,
  WatchUpdateInput,
} from './types.js';

const VALID_CATEGORIES = new Set<WatchCategory>([
  'pricing',
  'ecommerce',
  'changelog',
  'general',
]);
const VALID_MODES = new Set<WatchMode>([
  'price_stock',
  'css_selector',
  'text_diff',
]);
const VALID_PROVIDERS = new Set<ProviderPreference>([
  'auto',
  'direct',
  'firecrawl',
  'brightdata',
  'apify',
]);
const VALID_RULES = new Set<RuleType>([
  'any_change',
  'price_drop_pct',
  'price_below',
  'back_in_stock',
  'keyword_match',
]);
const VALID_INTERVALS = new Set<number>([15, 60, 360, 1440]);

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};

function resolvePublicDir(): string {
  const __dirname = path.dirname(fileURLToPath(import.meta.url));
  return path.resolve(__dirname, '..', 'public');
}

function validateCreatePayload(
  body: Record<string, unknown>,
  allowPrivateUrls: boolean
): { data?: WatchCreateInput; error?: string } {
  const name = typeof body.name === 'string' ? body.name.trim() : '';
  const url = typeof body.url === 'string' ? body.url.trim() : '';

  if (!name || name.length > 140) {
    return { error: 'Watch name is required (1-140 characters).' };
  }
  if (!url) {
    return { error: 'Target URL is required.' };
  }

  try {
    validateUrlSyntax(url, allowPrivateUrls);
  } catch (err) {
    return {
      error:
        err instanceof UrlValidationError ? err.message : 'Invalid target URL.',
    };
  }

  const category = (body.category ?? 'general') as WatchCategory;
  if (!VALID_CATEGORIES.has(category)) {
    return { error: `Invalid category "${String(body.category)}".` };
  }

  const mode = (body.mode ?? 'text_diff') as WatchMode;
  if (!VALID_MODES.has(mode)) {
    return { error: `Invalid mode "${String(body.mode)}".` };
  }

  const provider = (body.provider ?? 'auto') as ProviderPreference;
  if (!VALID_PROVIDERS.has(provider)) {
    return { error: `Invalid provider "${String(body.provider)}".` };
  }

  const intervalRaw =
    body.intervalMinutes === undefined ? 60 : Number(body.intervalMinutes);
  if (!VALID_INTERVALS.has(intervalRaw)) {
    return {
      error: 'intervalMinutes must be one of 15, 60, 360, or 1440.',
    };
  }

  const ruleType = (body.ruleType ?? 'any_change') as RuleType;
  if (!VALID_RULES.has(ruleType)) {
    return { error: `Invalid ruleType "${String(body.ruleType)}".` };
  }

  const selector =
    typeof body.selector === 'string' && body.selector.trim()
      ? body.selector.trim().slice(0, 300)
      : null;

  const ruleValue =
    typeof body.ruleValue === 'string' && body.ruleValue.trim()
      ? body.ruleValue.trim().slice(0, 200)
      : body.ruleValue !== undefined && body.ruleValue !== null && String(body.ruleValue).trim()
        ? String(body.ruleValue).trim().slice(0, 200)
        : null;

  const enabled = body.enabled === undefined ? true : Boolean(body.enabled);

  return {
    data: {
      name,
      url,
      category,
      mode,
      selector,
      provider,
      intervalMinutes: intervalRaw,
      ruleType,
      ruleValue,
      enabled,
    },
  };
}

function validateUpdatePayload(
  body: Record<string, unknown>,
  allowPrivateUrls: boolean
): { data?: WatchUpdateInput; error?: string } {
  const patch: WatchUpdateInput = {};

  if (body.name !== undefined) {
    if (typeof body.name !== 'string' || !body.name.trim() || body.name.trim().length > 140) {
      return { error: 'Watch name must be 1-140 characters.' };
    }
    patch.name = body.name.trim();
  }

  if (body.url !== undefined) {
    if (typeof body.url !== 'string' || !body.url.trim()) {
      return { error: 'Target URL must be a non-empty string.' };
    }
    try {
      validateUrlSyntax(body.url.trim(), allowPrivateUrls);
    } catch (err) {
      return {
        error:
          err instanceof UrlValidationError ? err.message : 'Invalid target URL.',
      };
    }
    patch.url = body.url.trim();
  }

  if (body.category !== undefined) {
    if (!VALID_CATEGORIES.has(body.category as WatchCategory)) {
      return { error: `Invalid category "${String(body.category)}".` };
    }
    patch.category = body.category as WatchCategory;
  }

  if (body.mode !== undefined) {
    if (!VALID_MODES.has(body.mode as WatchMode)) {
      return { error: `Invalid mode "${String(body.mode)}".` };
    }
    patch.mode = body.mode as WatchMode;
  }

  if (body.provider !== undefined) {
    if (!VALID_PROVIDERS.has(body.provider as ProviderPreference)) {
      return { error: `Invalid provider "${String(body.provider)}".` };
    }
    patch.provider = body.provider as ProviderPreference;
  }

  if (body.intervalMinutes !== undefined) {
    const interval = Number(body.intervalMinutes);
    if (!VALID_INTERVALS.has(interval)) {
      return {
        error: 'intervalMinutes must be one of 15, 60, 360, or 1440.',
      };
    }
    patch.intervalMinutes = interval;
  }

  if (body.ruleType !== undefined) {
    if (!VALID_RULES.has(body.ruleType as RuleType)) {
      return { error: `Invalid ruleType "${String(body.ruleType)}".` };
    }
    patch.ruleType = body.ruleType as RuleType;
  }

  if (body.selector !== undefined) {
    patch.selector =
      typeof body.selector === 'string' && body.selector.trim()
        ? body.selector.trim().slice(0, 300)
        : null;
  }

  if (body.ruleValue !== undefined) {
    patch.ruleValue =
      body.ruleValue === null || String(body.ruleValue).trim() === ''
        ? null
        : String(body.ruleValue).trim().slice(0, 200);
  }

  if (body.enabled !== undefined) {
    patch.enabled = Boolean(body.enabled);
  }

  return { data: patch };
}

export interface CreateAppOptions {
  db: DiffBeaconDatabase;
  config: AppConfig;
  scheduler?: WatchScheduler;
  fetchImpl?: FetchLike;
  publicDir?: string;
}

export function createApp(options: CreateAppOptions): {
  app: Hono;
  scheduler: WatchScheduler;
} {
  const { db, config, fetchImpl } = options;
  const scheduler =
    options.scheduler ?? new WatchScheduler(db, config, fetchImpl);
  const publicDir = options.publicDir ?? resolvePublicDir();
  const startedAtMs = Date.now();

  const app = new Hono();

  // Security headers
  app.use('*', async (c, next) => {
    await next();
    c.header('X-Content-Type-Options', 'nosniff');
    c.header('X-Frame-Options', 'SAMEORIGIN');
    c.header('Referrer-Policy', 'strict-origin-when-cross-origin');
  });

  // Optional ADMIN_PASSWORD auth middleware
  app.use('/api/*', createAuthMiddleware(config.adminPassword));

  // Healthcheck (always public for Railway / Docker)
  app.get('/health', (c) => {
    let dbStatus: 'ok' | 'error' = 'ok';
    let watchesCount = 0;
    try {
      if (!db.ping()) dbStatus = 'error';
      watchesCount = db.countWatches();
    } catch {
      dbStatus = 'error';
    }

    const ok = dbStatus === 'ok';
    return c.json(
      {
        ok,
        version: APP_VERSION,
        uptimeSec: Math.floor((Date.now() - startedAtMs) / 1000),
        db: dbStatus,
        providers: getConfiguredProviders(config),
        watchesCount,
      },
      ok ? 200 : 503
    );
  });

  // Auth endpoints
  app.get('/api/auth/status', (c) => {
    const authEnabled = Boolean(config.adminPassword);
    const authenticated = isRequestAuthenticated(c, config.adminPassword);
    return c.json({
      authEnabled,
      authenticated,
    });
  });

  app.post('/api/auth/login', async (c) => {
    if (!config.adminPassword) {
      return c.json({ ok: true, authEnabled: false, authenticated: true });
    }
    const body = (await c.req.json().catch(() => ({}))) as { password?: string };
    const password = typeof body.password === 'string' ? body.password : '';
    if (!verifyPassword(password, config.adminPassword)) {
      return c.json({ error: 'Invalid admin password.' }, 401);
    }
    setAuthCookie(c, config.adminPassword);
    return c.json({ ok: true, authEnabled: true, authenticated: true });
  });

  app.post('/api/auth/logout', (c) => {
    clearAuthCookie(c);
    return c.json({ ok: true });
  });

  // Public metadata for UI (links, version, provider availability booleans — zero secrets)
  app.get('/api/meta', (c) => {
    return c.json({
      version: APP_VERSION,
      maintainer: {
        name: MAINTAINER_NAME,
        email: MAINTAINER_EMAIL,
        repoUrl: REPO_URL,
      },
      authEnabled: Boolean(config.adminPassword),
      authenticated: isRequestAuthenticated(c, config.adminPassword),
      providers: getConfiguredProviders(config),
      affiliateLinks: AFFILIATE_LINKS,
      affiliateDisclosure: AFFILIATE_DISCLOSURE,
    });
  });

  // Dashboard combined payload
  app.get('/api/dashboard', (c) => {
    return c.json({
      kpis: db.getDashboardKpis(config),
      watches: db.listWatches(),
    });
  });

  // Watches CRUD
  app.get('/api/watches', (c) => {
    return c.json({ watches: db.listWatches() });
  });

  app.post('/api/watches', async (c) => {
    const body = (await c.req.json().catch(() => null)) as Record<string, unknown> | null;
    if (!body || typeof body !== 'object') {
      return c.json({ error: 'Invalid JSON request body.' }, 400);
    }
    const { data, error } = validateCreatePayload(body, config.allowPrivateUrls);
    if (error || !data) {
      return c.json({ error: error || 'Validation failed.' }, 400);
    }
    const watch = db.createWatch(data);
    return c.json({ watch }, 201);
  });

  app.get('/api/watches/:id', (c) => {
    const watch = db.getWatch(c.req.param('id'));
    if (!watch) return c.json({ error: 'Watch not found.' }, 404);
    const snapshots = db.listSnapshots(watch.id, 50);
    return c.json({ watch, snapshots });
  });

  app.patch('/api/watches/:id', async (c) => {
    const id = c.req.param('id');
    const body = (await c.req.json().catch(() => null)) as Record<string, unknown> | null;
    if (!body || typeof body !== 'object') {
      return c.json({ error: 'Invalid JSON request body.' }, 400);
    }
    const { data, error } = validateUpdatePayload(body, config.allowPrivateUrls);
    if (error || !data) {
      return c.json({ error: error || 'Validation failed.' }, 400);
    }
    const watch = db.updateWatch(id, data);
    if (!watch) return c.json({ error: 'Watch not found.' }, 404);
    return c.json({ watch });
  });

  app.delete('/api/watches/:id', (c) => {
    const deleted = db.deleteWatch(c.req.param('id'));
    if (!deleted) return c.json({ error: 'Watch not found.' }, 404);
    return c.json({ ok: true });
  });

  // Manual "Check Now"
  app.post('/api/watches/:id/check', async (c) => {
    const id = c.req.param('id');
    const existing = db.getWatch(id);
    if (!existing) return c.json({ error: 'Watch not found.' }, 404);

    try {
      const result = await scheduler.runManualCheck(id);
      return c.json(result);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      const status = message.includes('already running') ? 409 : 500;
      return c.json({ error: message }, status);
    }
  });

  // Snapshots history
  app.get('/api/watches/:id/snapshots', (c) => {
    const id = c.req.param('id');
    const existing = db.getWatch(id);
    if (!existing) return c.json({ error: 'Watch not found.' }, 404);

    const limitParam = Number.parseInt(c.req.query('limit') || '50', 10);
    const limit = Number.isFinite(limitParam)
      ? Math.max(1, Math.min(200, limitParam))
      : 50;

    return c.json({ snapshots: db.listSnapshots(id, limit) });
  });

  // Alert settings & test
  app.get('/api/alerts/settings', (c) => {
    return c.json({
      settings: db.getAlertSettingsView(config),
      deliveries: db.listAlertDeliveries(20),
    });
  });

  app.put('/api/alerts/settings', async (c) => {
    const body = (await c.req.json().catch(() => null)) as Record<string, unknown> | null;
    if (!body || typeof body !== 'object') {
      return c.json({ error: 'Invalid JSON request body.' }, 400);
    }

    const webhookFields = [
      'discordWebhookUrl',
      'slackWebhookUrl',
      'alertWebhookUrl',
    ] as const;

    for (const field of webhookFields) {
      const val = body[field];
      if (typeof val === 'string' && val.trim() !== '') {
        try {
          validateUrlSyntax(val.trim(), config.allowPrivateUrls);
        } catch (err) {
          return c.json(
            {
              error: `Invalid ${field}: ${err instanceof Error ? err.message : String(err)}`,
            },
            400
          );
        }
      }
    }

    const toOptionalPatch = (val: unknown): string | null | undefined => {
      if (val === undefined) return undefined;
      if (val === null) return null;
      return String(val);
    };

    db.updateAlertSettings({
      telegramBotToken: toOptionalPatch(body.telegramBotToken),
      telegramChatId: toOptionalPatch(body.telegramChatId),
      discordWebhookUrl: toOptionalPatch(body.discordWebhookUrl),
      slackWebhookUrl: toOptionalPatch(body.slackWebhookUrl),
      alertWebhookUrl: toOptionalPatch(body.alertWebhookUrl),
      alertWebhookSecret: toOptionalPatch(body.alertWebhookSecret),
    });

    return c.json({
      ok: true,
      settings: db.getAlertSettingsView(config),
    });
  });

  app.post('/api/alerts/test', async (c) => {
    const settings = db.getEffectiveAlertSettings(config);
    const payload = buildTestAlertPayload();
    const results = await dispatchAlerts({
      settings,
      payload,
      fetchImpl,
    });

    for (const r of results) {
      if (r.configured) {
        db.recordAlertDelivery({
          watchId: null,
          channel: r.channel,
          eventType: 'alert.test',
          ok: r.ok,
          error: r.error ?? null,
        });
      }
    }

    const configuredCount = results.filter((r) => r.configured).length;
    const okCount = results.filter((r) => r.configured && r.ok).length;

    return c.json({
      ok: configuredCount > 0 && okCount === configuredCount,
      configuredCount,
      okCount,
      results,
      deliveries: db.listAlertDeliveries(20),
    });
  });

  app.get('/api/alerts/deliveries', (c) => {
    return c.json({ deliveries: db.listAlertDeliveries(30) });
  });

  // Safe static asset serving from public/
  app.get('*', async (c) => {
    const reqPath = c.req.path;
    if (reqPath.startsWith('/api/')) {
      return c.json({ error: 'Not found.' }, 404);
    }

    const relPath = reqPath === '/' ? 'index.html' : reqPath.replace(/^\/+/, '');
    const resolved = path.resolve(publicDir, relPath);

    // Block path traversal outside publicDir
    if (!resolved.startsWith(publicDir + path.sep) && resolved !== path.join(publicDir, 'index.html')) {
      return c.text('Forbidden', 403);
    }

    try {
      const stat = await fs.stat(resolved);
      const targetFile = stat.isDirectory()
        ? path.join(resolved, 'index.html')
        : resolved;
      const content = await fs.readFile(targetFile);
      const ext = path.extname(targetFile).toLowerCase();
      c.header('Content-Type', MIME_TYPES[ext] || 'application/octet-stream');
      c.header(
        'Cache-Control',
        ext === '.html' ? 'no-cache' : 'public, max-age=3600'
      );
      return c.body(content);
    } catch {
      // Fallback to index.html for unknown UI routes without file extensions
      if (!path.extname(relPath)) {
        try {
          const indexContent = await fs.readFile(path.join(publicDir, 'index.html'));
          c.header('Content-Type', 'text/html; charset=utf-8');
          return c.body(indexContent);
        } catch {
          return c.text('DiffBeacon UI not found', 404);
        }
      }
      return c.text('Not found', 404);
    }
  });

  return { app, scheduler };
}
