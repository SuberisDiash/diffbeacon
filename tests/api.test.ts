import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { loadConfig } from '../src/config.js';
import { DiffBeaconDatabase } from '../src/db/database.js';
import { createApp } from '../src/server.js';
import type { FetchLike } from '../src/types.js';

describe('REST API & End-to-End Check Flow', () => {
  it('handles /health, watches CRUD, price drop check, blocked check, alerts test, and UI HTML', async () => {
    const db = new DiffBeaconDatabase(':memory:');
    const config = loadConfig({
      ALLOW_PRIVATE_URLS: 'true',
      SCHEDULER_ENABLED: 'false',
    });

    let currentPrice = '99.00';
    let webhookHits = 0;

    const mockFetch: FetchLike = async (input) => {
      const url = String(input);
      if (url.includes('/product')) {
        return new Response(
          `<html><body><h1>SaaS Pro Plan</h1><div class="price">$${currentPrice}</div><p>In Stock</p></body></html>`,
          { status: 200, headers: { 'content-type': 'text/html' } }
        );
      }
      if (url.includes('/cloudflare')) {
        return new Response(
          '<html><head><title>Just a moment...</title></head><body>Checking your browser before accessing /cdn-cgi/challenge-platform</body></html>',
          { status: 403, headers: { server: 'cloudflare', 'content-type': 'text/html' } }
        );
      }
      if (url.includes('/alert-sink')) {
        webhookHits++;
        return new Response('{"ok":true}', { status: 200 });
      }
      return new Response('Not found', { status: 404 });
    };

    const { app } = createApp({ db, config, fetchImpl: mockFetch });

    try {
      // 1. Healthcheck
      const healthRes = await app.request('/health');
      assert.equal(healthRes.status, 200);
      const health = (await healthRes.json()) as { ok: boolean; version: string; db: string };
      assert.equal(health.ok, true);
      assert.equal(health.version, '0.1.0');
      assert.equal(health.db, 'ok');

      // 2. Dashboard HTML
      const uiRes = await app.request('/');
      assert.equal(uiRes.status, 200);
      const html = await uiRes.text();
      assert.ok(html.includes('DiffBeacon'));

      // 3. Configure alert webhook & test it
      const putAlertRes = await app.request('/api/alerts/settings', {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          alertWebhookUrl: 'http://127.0.0.1:9999/alert-sink',
          alertWebhookSecret: 'test-secret',
        }),
      });
      assert.equal(putAlertRes.status, 200);

      const testAlertRes = await app.request('/api/alerts/test', { method: 'POST' });
      assert.equal(testAlertRes.status, 200);
      const testAlertJson = (await testAlertRes.json()) as { ok: boolean; okCount: number };
      assert.equal(testAlertJson.ok, true);
      assert.equal(testAlertJson.okCount, 1);
      assert.equal(webhookHits, 1);

      // 4. Create price watch
      const createRes = await app.request('/api/watches', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          name: 'SaaS Pro Plan',
          url: 'http://127.0.0.1:9999/product',
          category: 'pricing',
          mode: 'price_stock',
          intervalMinutes: 60,
          ruleType: 'price_drop_pct',
          ruleValue: '10',
        }),
      });
      assert.equal(createRes.status, 201);
      const { watch } = (await createRes.json()) as { watch: { id: string } };

      // First check (baseline $99.00)
      const check1Res = await app.request(`/api/watches/${watch.id}/check`, { method: 'POST' });
      assert.equal(check1Res.status, 200);
      const check1 = (await check1Res.json()) as {
        changed: boolean;
        snapshot: { extractedPrice: number; status: string };
      };
      assert.equal(check1.changed, false);
      assert.equal(check1.snapshot.extractedPrice, 99);
      assert.equal(check1.snapshot.status, 'ok');

      // Second check ($79.00 -> -20.2% drop -> triggers alert webhook!)
      currentPrice = '79.00';
      const check2Res = await app.request(`/api/watches/${watch.id}/check`, { method: 'POST' });
      assert.equal(check2Res.status, 200);
      const check2 = (await check2Res.json()) as {
        changed: boolean;
        ruleMatched: boolean;
        snapshot: { extractedPrice: number; status: string; diffSummary: string };
      };
      assert.equal(check2.changed, true);
      assert.equal(check2.ruleMatched, true);
      assert.equal(check2.snapshot.extractedPrice, 79);
      assert.equal(check2.snapshot.status, 'changed');
      assert.ok(check2.snapshot.diffSummary.includes('-20.2%'));
      assert.equal(webhookHits, 2);

      // 5. Blocked watch flow
      const createBlockedRes = await app.request('/api/watches', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          name: 'Protected Competitor',
          url: 'http://127.0.0.1:9999/cloudflare',
          category: 'ecommerce',
          mode: 'price_stock',
          intervalMinutes: 60,
        }),
      });
      assert.equal(createBlockedRes.status, 201);
      const blockedWatch = ((await createBlockedRes.json()) as { watch: { id: string } }).watch;

      const checkBlockedRes = await app.request(`/api/watches/${blockedWatch.id}/check`, {
        method: 'POST',
      });
      assert.equal(checkBlockedRes.status, 200);
      const blockedJson = (await checkBlockedRes.json()) as {
        snapshot: { status: string };
        upgradeHint: { recommended: Array<{ provider: string }> } | null;
      };
      assert.equal(blockedJson.snapshot.status, 'blocked');
      assert.ok(blockedJson.upgradeHint);
      assert.equal(blockedJson.upgradeHint.recommended.length, 3);
    } finally {
      db.close();
    }
  });

  it('enforces ADMIN_PASSWORD on protected API routes while keeping /health public', async () => {
    const db = new DiffBeaconDatabase(':memory:');
    const config = loadConfig({
      ADMIN_PASSWORD: 'top-secret-password',
      SCHEDULER_ENABLED: 'false',
    });
    const { app } = createApp({ db, config });

    try {
      // /health stays public
      const healthRes = await app.request('/health');
      assert.equal(healthRes.status, 200);

      // Protected endpoints reject unauthenticated callers
      const unauthRes = await app.request('/api/watches');
      assert.equal(unauthRes.status, 401);

      // Basic auth succeeds
      const basicHeader =
        'Basic ' + Buffer.from('admin:top-secret-password').toString('base64');
      const authRes = await app.request('/api/watches', {
        headers: { authorization: basicHeader },
      });
      assert.equal(authRes.status, 200);

      // Login endpoint sets session cookie
      const loginRes = await app.request('/api/auth/login', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ password: 'top-secret-password' }),
      });
      assert.equal(loginRes.status, 200);
      const setCookie = loginRes.headers.get('set-cookie') || '';
      assert.ok(setCookie.includes('diffbeacon_session='));

      const cookieRes = await app.request('/api/watches', {
        headers: { cookie: setCookie.split(';')[0] || '' },
      });
      assert.equal(cookieRes.status, 200);
    } finally {
      db.close();
    }
  });
});
