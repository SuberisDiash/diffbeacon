import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  buildTestAlertPayload,
  dispatchAlerts,
  formatDiscordPayload,
  formatSlackPayload,
  formatTelegramMessage,
  signWebhookPayload,
} from '../src/alerts/index.js';
import { AFFILIATE_LINKS, loadConfig } from '../src/config.js';
import { detectBlockOrJsShell } from '../src/providers/block-detector.js';
import { fetchWithProvider } from '../src/providers/index.js';
import { isPrivateIp, validateUrlSyntax } from '../src/security/url-validator.js';
import type { FetchLike } from '../src/types.js';

describe('SSRF URL Validator', () => {
  it('blocks private, loopback, and metadata IPs by default', () => {
    assert.equal(isPrivateIp('127.0.0.1'), true);
    assert.equal(isPrivateIp('10.0.0.5'), true);
    assert.equal(isPrivateIp('169.254.169.254'), true);
    assert.equal(isPrivateIp('192.168.1.1'), true);
    assert.equal(isPrivateIp('::1'), true);
    assert.equal(isPrivateIp('93.184.216.34'), false);

    assert.throws(() => validateUrlSyntax('http://127.0.0.1:3000/test', false));
    assert.throws(() => validateUrlSyntax('http://localhost/admin', false));
    assert.throws(() => validateUrlSyntax('http://169.254.169.254/latest/meta-data', false));
    assert.throws(() => validateUrlSyntax('file:///etc/passwd', false));

    // Allowed when allowPrivateUrls = true
    assert.equal(
      validateUrlSyntax('http://127.0.0.1:4555/mock', true).hostname,
      '127.0.0.1'
    );
  });
});

describe('Block & JS-Shell Detector', () => {
  it('detects Cloudflare, 403, 429, Amazon robot-check, and empty SPA shells', () => {
    const cf = detectBlockOrJsShell({
      status: 403,
      headers: { 'cf-mitigated': 'challenge', server: 'cloudflare' },
      html: '<html><head><title>Just a moment...</title></head><body>Checking your browser</body></html>',
    });
    assert.equal(cf.blocked, true);
    assert.equal(cf.code, 'cloudflare');

    const rateLimited = detectBlockOrJsShell({
      status: 429,
      html: 'Too Many Requests',
    });
    assert.equal(rateLimited.blocked, true);
    assert.equal(rateLimited.code, 'http_429');

    const amazon = detectBlockOrJsShell({
      status: 200,
      html: '<html><title>Robot Check</title><body>Type the characters you see in this image</body></html>',
    });
    assert.equal(amazon.blocked, true);
    assert.equal(amazon.code, 'amazon_robot');

    const spa = detectBlockOrJsShell({
      status: 200,
      headers: { 'content-type': 'text/html' },
      html: '<!doctype html><html><body><noscript>You need to enable JavaScript to run this app.</noscript><div id="root"></div><script src="/bundle.js"></script></body></html>',
    });
    assert.equal(spa.blocked, true);
    assert.equal(spa.code, 'js_shell');

    const normal = detectBlockOrJsShell({
      status: 200,
      headers: { 'content-type': 'text/html' },
      html: '<html><body><h1>Pricing</h1><p>Starter $29/mo — Pro $79/mo — Enterprise custom pricing for growing teams.</p></body></html>',
    });
    assert.equal(normal.blocked, false);
  });
});

describe('Provider Adapters & Auto Fallback', () => {
  it('returns structured BYOK upgradeHint with affiliate links when direct is blocked and no keys exist', async () => {
    const config = loadConfig({ ALLOW_PRIVATE_URLS: 'true' });
    const mockFetch: FetchLike = async () =>
      new Response('<html><title>Just a moment...</title><body>Attention Required! | Cloudflare</body></html>', {
        status: 403,
        headers: { server: 'cloudflare', 'content-type': 'text/html' },
      });

    const result = await fetchWithProvider({
      watch: {
        url: 'http://127.0.0.1:9999/protected',
        category: 'ecommerce',
        provider: 'auto',
      },
      config,
      fetchImpl: mockFetch,
    });

    assert.equal(result.ok, false);
    assert.equal(result.blocked, true);
    assert.equal(result.providerUsed, 'direct');
    assert.ok(result.upgradeHint);
    assert.equal(result.upgradeHint.recommended[0]?.provider, 'brightdata');
    const urls = result.upgradeHint.recommended.map((r) => r.url);
    assert.ok(urls.includes(AFFILIATE_LINKS.block.firecrawl));
    assert.ok(urls.includes(AFFILIATE_LINKS.block.brightdata));
    assert.ok(urls.includes(AFFILIATE_LINKS.block.apify));
    assert.ok(result.upgradeHint.disclosure.toLowerCase().includes('affiliate'));
  });

  it('automatically falls back to Firecrawl on empty JS shell for SaaS pricing', async () => {
    const config = loadConfig({
      ALLOW_PRIVATE_URLS: 'true',
      FIRECRAWL_API_KEY: 'fc-test-key',
    });

    const calls: string[] = [];
    const mockFetch: FetchLike = async (input) => {
      const url = String(input);
      calls.push(url);
      if (url.includes('/v1/scrape')) {
        return new Response(
          JSON.stringify({
            success: true,
            data: {
              markdown: '# Pricing\nPro Plan $79.00/mo',
              html: '<html><body><h1>Pricing</h1><p>Pro Plan $79.00/mo</p></body></html>',
              metadata: { statusCode: 200 },
            },
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }
      return new Response(
        '<html><body><div id="root"></div><script src="/app.js"></script></body></html>',
        { status: 200, headers: { 'content-type': 'text/html' } }
      );
    };

    const result = await fetchWithProvider({
      watch: {
        url: 'http://127.0.0.1:9999/spa-pricing',
        category: 'pricing',
        provider: 'auto',
      },
      config,
      fetchImpl: mockFetch,
    });

    assert.equal(result.ok, true);
    assert.equal(result.providerUsed, 'firecrawl');
    assert.ok(result.markdown?.includes('$79.00'));
    assert.equal(calls.length, 2);
  });

  it('supports Bright Data and Apify adapters directly', async () => {
    const config = loadConfig({
      ALLOW_PRIVATE_URLS: 'true',
      BRIGHTDATA_API_KEY: 'bd-key',
      APIFY_API_TOKEN: 'apify-tok',
    });

    const mockFetch: FetchLike = async (input, init) => {
      const url = String(input);
      if (url.includes('api.brightdata.com/request')) {
        const body = JSON.parse(String(init?.body)) as { zone: string; url: string };
        assert.equal(body.zone, 'web_unlocker1');
        return new Response('<html><body><h1>Unlocked Store</h1><p>$49.00 In Stock</p></body></html>', {
          status: 200,
          headers: { 'content-type': 'text/html' },
        });
      }
      if (url.includes('api.apify.com/v2/acts/')) {
        return new Response(
          JSON.stringify([
            {
              title: 'Sneakers',
              html: '<html><body><h1>Sneakers</h1><div class="price">$120.00</div></body></html>',
            },
          ]),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }
      return new Response('unexpected', { status: 500 });
    };

    const bd = await fetchWithProvider({
      watch: { url: 'http://127.0.0.1:9999/shop', category: 'ecommerce', provider: 'brightdata' },
      config,
      fetchImpl: mockFetch,
    });
    assert.equal(bd.ok, true);
    assert.equal(bd.providerUsed, 'brightdata');
    assert.ok(bd.html.includes('$49.00'));

    const apify = await fetchWithProvider({
      watch: { url: 'http://127.0.0.1:9999/shop', category: 'ecommerce', provider: 'apify' },
      config,
      fetchImpl: mockFetch,
    });
    assert.equal(apify.ok, true);
    assert.equal(apify.providerUsed, 'apify');
    assert.ok(apify.html.includes('$120.00'));
  });
});

describe('Alert Formatters & Dispatch', () => {
  it('formats Telegram, Discord, Slack payloads and signs Webhook with HMAC-SHA256', async () => {
    const payload = buildTestAlertPayload();
    assert.ok(formatTelegramMessage(payload).includes('DiffBeacon Test Alert'));
    const discord = formatDiscordPayload(payload) as { embeds: Array<{ title: string }> };
    assert.equal(discord.embeds[0]?.title, 'DiffBeacon Test Alert');
    const slack = formatSlackPayload(payload) as { text: string; blocks: unknown[] };
    assert.ok(slack.text.includes('DiffBeacon Test Alert'));
    assert.ok(slack.blocks.length >= 2);

    let capturedSig = '';
    let capturedBody = '';
    const mockFetch: FetchLike = async (input, init) => {
      const url = String(input);
      if (url === 'https://hooks.example.com/diffbeacon') {
        const headers = (init?.headers || {}) as Record<string, string>;
        capturedSig = headers['X-DiffBeacon-Signature'] || '';
        capturedBody = String(init?.body || '');
      }
      return new Response('ok', { status: 200 });
    };

    const results = await dispatchAlerts({
      settings: {
        telegramBotToken: '123:abc',
        telegramChatId: '999',
        discordWebhookUrl: 'https://discord.com/api/webhooks/1/2',
        slackWebhookUrl: 'https://hooks.slack.com/services/A/B/C',
        alertWebhookUrl: 'https://hooks.example.com/diffbeacon',
        alertWebhookSecret: 'my-secret',
      },
      payload,
      fetchImpl: mockFetch,
    });

    assert.equal(results.length, 4);
    assert.ok(results.every((r) => r.configured && r.ok));
    assert.equal(capturedSig, signWebhookPayload(capturedBody, 'my-secret'));
  });
});
