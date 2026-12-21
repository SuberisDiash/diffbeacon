import * as cheerio from 'cheerio';
import type { BlockDetectionResult } from '../types.js';

const CLOUDFLARE_MARKERS = [
  'just a moment...',
  'attention required! | cloudflare',
  'checking your browser before accessing',
  '/cdn-cgi/challenge-platform',
  'cf-turnstile',
  'cf-chl-bypass',
  'enable javascript and cookies to continue',
  'ray id:',
];

const AMAZON_ROBOT_MARKERS = [
  'api-services-support@amazon.com',
  'type the characters you see in this image',
  'sorry, we just need to make sure you\'re not a robot',
  'to discuss automated access to amazon data',
  '<title>robot check</title>',
];

const CAPTCHA_MARKERS = [
  'g-recaptcha',
  'h-captcha',
  'hcaptcha.com/1/api.js',
  'recaptcha/api.js',
  'please verify you are a human',
  'verify you are human',
  'are you a robot',
  'bot protection',
  'access denied',
  'pardon our interruption',
  '_pxhc',
  'perimeterx',
  'datadome',
  'incapsula incident',
];

const SPA_ROOT_PATTERNS = [
  /<div[^>]+id=["'](root|app|__next|__nuxt|svelte)["'][^>]*>\s*<\/div>/i,
  /<noscript[^>]*>[^<]*(enable javascript|requires javascript|javascript to run)[^<]*<\/noscript>/i,
];

function extractVisibleTextLength(html: string): number {
  try {
    const $ = cheerio.load(html);
    $('script, style, noscript, svg, template, head').remove();
    const text = $('body').text().replace(/\s+/g, ' ').trim();
    return text.length;
  } catch {
    return html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().length;
  }
}

export function detectBlockOrJsShell(params: {
  status: number;
  headers?: Headers | Record<string, string>;
  html: string;
}): BlockDetectionResult {
  const { status, html } = params;
  const lowerHtml = html.toLowerCase();

  const getHeader = (name: string): string => {
    if (!params.headers) return '';
    if (params.headers instanceof Headers) {
      return (params.headers.get(name) || '').toLowerCase();
    }
    const key = Object.keys(params.headers).find(
      (k) => k.toLowerCase() === name.toLowerCase()
    );
    return key ? (params.headers[key] || '').toLowerCase() : '';
  };

  const cfMitigated = getHeader('cf-mitigated');
  const serverHeader = getHeader('server');
  const contentType = getHeader('content-type');

  // 1. Cloudflare challenge detection (header or HTML markers)
  if (cfMitigated.includes('challenge')) {
    return {
      blocked: true,
      code: 'cloudflare',
      reason: `Cloudflare challenge detected (HTTP ${status}, cf-mitigated: ${cfMitigated}).`,
    };
  }

  const cfMatches = CLOUDFLARE_MARKERS.filter((m) => lowerHtml.includes(m));
  if (
    (cfMatches.length >= 2) ||
    (cfMatches.length >= 1 && (status === 403 || status === 503 || serverHeader.includes('cloudflare')))
  ) {
    return {
      blocked: true,
      code: 'cloudflare',
      reason: `Cloudflare anti-bot challenge detected (HTTP ${status}).`,
    };
  }

  // 2. Amazon / e-commerce robot-check detection
  if (AMAZON_ROBOT_MARKERS.some((m) => lowerHtml.includes(m))) {
    return {
      blocked: true,
      code: 'amazon_robot',
      reason: 'E-commerce robot-check / CAPTCHA wall detected.',
    };
  }

  // 3. Generic CAPTCHA / WAF / anti-bot markers
  const captchaMatch = CAPTCHA_MARKERS.find((m) => lowerHtml.includes(m));
  if (captchaMatch && (status === 403 || status === 429 || status === 503 || extractVisibleTextLength(html) < 500)) {
    return {
      blocked: true,
      code: 'captcha',
      reason: `Anti-bot / CAPTCHA challenge detected ("${captchaMatch}", HTTP ${status}).`,
    };
  }

  // 4. Hard HTTP block statuses
  if (status === 403) {
    return {
      blocked: true,
      code: 'http_403',
      reason: 'Target returned HTTP 403 Forbidden (datacenter IP or bot protection block).',
    };
  }
  if (status === 429) {
    return {
      blocked: true,
      code: 'http_429',
      reason: 'Target returned HTTP 429 Too Many Requests (rate limited).',
    };
  }
  if (status === 503) {
    return {
      blocked: true,
      code: 'http_503',
      reason: 'Target returned HTTP 503 Service Unavailable (likely anti-bot gate or challenge).',
    };
  }

  // 5. Empty JavaScript / SPA shell detection (only for HTML pages)
  const looksLikeHtml =
    !contentType || contentType.includes('text/html') || contentType.includes('application/xhtml');
  if (status >= 200 && status < 300 && looksLikeHtml && html.trim().length > 0) {
    const visibleLen = extractVisibleTextLength(html);
    const hasScriptTags = /<script[\s>]/i.test(html);
    const hasSpaRoot = SPA_ROOT_PATTERNS.some((pattern) => pattern.test(html));

    if (visibleLen < 40 && (hasSpaRoot || (hasScriptTags && html.length > 250))) {
      return {
        blocked: true,
        code: 'js_shell',
        reason:
          'Page returned an empty JavaScript/SPA shell with minimal server-rendered text. Use a JS-rendering BYOK provider like Firecrawl.',
      };
    }
  }

  return {
    blocked: false,
    code: 'none',
    reason: null,
  };
}
