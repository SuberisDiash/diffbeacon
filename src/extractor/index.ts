import crypto from 'node:crypto';
import * as cheerio from 'cheerio';
import type { ExtractedData, StockStatus, WatchMode } from '../types.js';

const BLOCK_TAGS = new Set([
  'address',
  'article',
  'aside',
  'blockquote',
  'br',
  'dd',
  'div',
  'dl',
  'dt',
  'fieldset',
  'figcaption',
  'figure',
  'footer',
  'form',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'header',
  'hr',
  'li',
  'main',
  'nav',
  'ol',
  'p',
  'pre',
  'section',
  'table',
  'tbody',
  'td',
  'th',
  'thead',
  'tr',
  'ul',
]);

const SYMBOL_TO_CURRENCY: Record<string, string> = {
  $: 'USD',
  'US$': 'USD',
  'S$': 'SGD',
  'C$': 'CAD',
  'A$': 'AUD',
  '€': 'EUR',
  '£': 'GBP',
  '¥': 'JPY',
  '₹': 'INR',
};

const PRICE_SELECTORS = [
  '[itemprop="price"]',
  '[data-price]',
  '[data-product-price]',
  '.a-price .a-offscreen',
  '.product-price',
  '.price-current',
  '.sale-price',
  '.current-price',
  '.offer-price',
  '.price',
  '[class*="price" i]',
];

export function parseNumericPrice(raw: string | number | null | undefined): number | null {
  if (typeof raw === 'number') {
    return Number.isFinite(raw) && raw >= 0 ? Math.round(raw * 100) / 100 : null;
  }
  if (!raw || typeof raw !== 'string') return null;

  const cleaned = raw.replace(/[^\d.,]/g, '').trim();
  if (!cleaned) return null;

  let normalized = cleaned;
  const lastDot = cleaned.lastIndexOf('.');
  const lastComma = cleaned.lastIndexOf(',');

  if (lastComma > lastDot) {
    // Likely European format: 1.299,50 or 79,99
    const decimals = cleaned.length - lastComma - 1;
    if (decimals === 2 || decimals === 1) {
      normalized = cleaned.replace(/\./g, '').replace(',', '.');
    } else {
      normalized = cleaned.replace(/,/g, '');
    }
  } else if (lastComma >= 0 && lastDot > lastComma) {
    // Standard format: 1,299.50
    normalized = cleaned.replace(/,/g, '');
  } else if (lastComma >= 0 && lastDot === -1) {
    // Ambiguous comma only: 1,299 vs 79,50
    const decimals = cleaned.length - lastComma - 1;
    if (decimals === 2) {
      normalized = cleaned.replace(',', '.');
    } else {
      normalized = cleaned.replace(/,/g, '');
    }
  }

  const num = Number.parseFloat(normalized);
  if (!Number.isFinite(num) || num < 0 || num > 10_000_000) return null;
  return Math.round(num * 100) / 100;
}

export function extractPriceFromText(
  text: string
): { price: number; currency: string } | null {
  if (!text) return null;

  // Pattern 1: Symbol before number: US$99.00, S$149.50, $99.00, €79,50, £49, ¥12,800
  const symbolFirst =
    /(US\$|S\$|C\$|A\$|\$|€|£|¥|₹)\s*(\d{1,3}(?:[.,]\d{3})*(?:[.,]\d{1,2})?|\d+(?:[.,]\d{1,2})?)/i;
  const m1 = text.match(symbolFirst);
  if (m1 && m1[1] && m1[2]) {
    const price = parseNumericPrice(m1[2]);
    if (price !== null) {
      const symbolKey = m1[1].toUpperCase();
      return {
        price,
        currency: SYMBOL_TO_CURRENCY[symbolKey] ?? SYMBOL_TO_CURRENCY[m1[1]] ?? 'USD',
      };
    }
  }

  // Pattern 2: ISO currency code before number: USD 99.00, SGD 149.00, EUR 79.50
  const codeFirst =
    /\b(USD|EUR|GBP|SGD|CAD|AUD|JPY|INR|CHF)\s*\$?\s*(\d{1,3}(?:[.,]\d{3})*(?:[.,]\d{1,2})?|\d+(?:[.,]\d{1,2})?)\b/i;
  const m2 = text.match(codeFirst);
  if (m2 && m2[1] && m2[2]) {
    const price = parseNumericPrice(m2[2]);
    if (price !== null) {
      return { price, currency: m2[1].toUpperCase() };
    }
  }

  // Pattern 3: Number followed by currency symbol or code: 79,50 € or 99.00 USD
  const codeAfter =
    /\b(\d{1,3}(?:[.,]\d{3})*(?:[.,]\d{1,2})?|\d+(?:[.,]\d{1,2})?)\s*(€|£|USD|EUR|GBP|SGD|CAD|AUD|JPY)\b/i;
  const m3 = text.match(codeAfter);
  if (m3 && m3[1] && m3[2]) {
    const price = parseNumericPrice(m3[1]);
    if (price !== null) {
      const unit = m3[2].toUpperCase();
      return {
        price,
        currency: SYMBOL_TO_CURRENCY[m3[2]] ?? unit,
      };
    }
  }

  return null;
}

function normalizeAvailability(raw: string | null | undefined): StockStatus {
  if (!raw) return 'unknown';
  const lower = raw.toLowerCase();
  if (
    lower.includes('outofstock') ||
    lower.includes('out of stock') ||
    lower.includes('soldout') ||
    lower.includes('sold out') ||
    lower.includes('discontinued') ||
    lower.includes('currently unavailable') ||
    lower.includes('temporarily unavailable')
  ) {
    return 'out_of_stock';
  }
  if (lower.includes('preorder') || lower.includes('pre-order') || lower.includes('backorder')) {
    return 'preorder';
  }
  if (lower.includes('limitedavailability') || lower.includes('limited stock') || lower.includes('low stock')) {
    return 'limited';
  }
  if (
    lower.includes('instock') ||
    lower.includes('in stock') ||
    lower.includes('available now') ||
    lower.includes('ships within') ||
    lower.includes('ready to ship')
  ) {
    return 'in_stock';
  }
  return 'unknown';
}

interface JsonLdExtraction {
  price: number | null;
  currency: string | null;
  stockStatus: StockStatus;
}

function scanJsonLdNode(node: unknown, acc: JsonLdExtraction): void {
  if (!node || typeof node !== 'object') return;
  if (Array.isArray(node)) {
    for (const item of node) scanJsonLdNode(item, acc);
    return;
  }

  const obj = node as Record<string, unknown>;
  const rawType = obj['@type'];
  const types = Array.isArray(rawType)
    ? rawType.map(String)
    : typeof rawType === 'string'
      ? [rawType]
      : [];
  const lowerTypes = types.map((t) => t.toLowerCase());

  if (
    lowerTypes.includes('offer') ||
    lowerTypes.includes('aggregateoffer') ||
    lowerTypes.includes('product')
  ) {
    if (acc.price === null) {
      const candidate = obj.price ?? obj.lowPrice;
      const parsed =
        typeof candidate === 'number' || typeof candidate === 'string'
          ? parseNumericPrice(candidate)
          : null;
      if (parsed !== null) {
        acc.price = parsed;
      }
    }
    if (!acc.currency && typeof obj.priceCurrency === 'string' && obj.priceCurrency.trim()) {
      acc.currency = obj.priceCurrency.trim().toUpperCase();
    }
    if (acc.stockStatus === 'unknown' && typeof obj.availability === 'string') {
      acc.stockStatus = normalizeAvailability(obj.availability);
    }
  }

  if (obj.offers) {
    scanJsonLdNode(obj.offers, acc);
  }
  if (obj['@graph']) {
    scanJsonLdNode(obj['@graph'], acc);
  }
  if (obj.mainEntity) {
    scanJsonLdNode(obj.mainEntity, acc);
  }
}

function extractFromJsonLd($: cheerio.CheerioAPI): JsonLdExtraction {
  const acc: JsonLdExtraction = {
    price: null,
    currency: null,
    stockStatus: 'unknown',
  };

  $('script[type="application/ld+json"]').each((_, el) => {
    const raw = $(el).text().trim();
    if (!raw) return;
    try {
      const parsed = JSON.parse(raw) as unknown;
      scanJsonLdNode(parsed, acc);
    } catch {
      // Ignore malformed JSON-LD blocks
    }
  });

  return acc;
}

function extractFromMeta($: cheerio.CheerioAPI): JsonLdExtraction {
  let price: number | null = null;
  let currency: string | null = null;
  let stockStatus: StockStatus = 'unknown';

  const priceMetaSelectors = [
    'meta[property="product:price:amount"]',
    'meta[property="og:price:amount"]',
    'meta[name="twitter:data1"]',
    'meta[itemprop="price"]',
  ];
  for (const sel of priceMetaSelectors) {
    const content = $(sel).attr('content');
    if (content) {
      const fromText = extractPriceFromText(content);
      if (fromText) {
        price = fromText.price;
        currency = currency ?? fromText.currency;
        break;
      }
      const parsed = parseNumericPrice(content);
      if (parsed !== null) {
        price = parsed;
        break;
      }
    }
  }

  const currencyMetaSelectors = [
    'meta[property="product:price:currency"]',
    'meta[property="og:price:currency"]',
    'meta[itemprop="priceCurrency"]',
  ];
  for (const sel of currencyMetaSelectors) {
    const content = $(sel).attr('content')?.trim();
    if (content) {
      currency = content.toUpperCase();
      break;
    }
  }

  const availMeta =
    $('meta[property="product:availability"]').attr('content') ||
    $('meta[property="og:availability"]').attr('content') ||
    $('[itemprop="availability"]').attr('href') ||
    $('[itemprop="availability"]').attr('content') ||
    $('[itemprop="availability"]').text();
  if (availMeta) {
    stockStatus = normalizeAvailability(availMeta);
  }

  return { price, currency, stockStatus };
}

function detectStockFromText(text: string): StockStatus {
  const lower = text.toLowerCase();
  if (
    /\b(out of stock|sold out|currently unavailable|temporarily unavailable|no longer available)\b/.test(
      lower
    )
  ) {
    return 'out_of_stock';
  }
  if (/\b(pre-?order|back-?order)\b/.test(lower)) {
    return 'preorder';
  }
  if (/\b(only \d+ left|low stock|limited stock)\b/.test(lower)) {
    return 'limited';
  }
  if (/\b(in stock|available now|ready to ship|add to cart)\b/.test(lower)) {
    return 'in_stock';
  }
  return 'unknown';
}

function extractCleanTextFromRoot(
  $: cheerio.CheerioAPI,
  root: cheerio.Cheerio<any>
): string {
  const lines: string[] = [];
  let buffer = '';

  const flush = (): void => {
    const cleaned = buffer.replace(/[ \t\r\f\v]+/g, ' ').trim();
    if (cleaned) {
      lines.push(cleaned);
    }
    buffer = '';
  };

  const walk = (node: any): void => {
    if (!node) return;
    if (node.type === 'text') {
      const data = typeof node.data === 'string' ? node.data : '';
      if (data) {
        buffer += data.replace(/\n+/g, ' ');
      }
      return;
    }

    if (node.type === 'tag') {
      const tag = String(node.name || '').toLowerCase();
      if (
        tag === 'script' ||
        tag === 'style' ||
        tag === 'noscript' ||
        tag === 'svg' ||
        tag === 'iframe' ||
        tag === 'template' ||
        tag === 'head'
      ) {
        return;
      }

      const isBlock = BLOCK_TAGS.has(tag);
      if (isBlock) flush();

      if (Array.isArray(node.children)) {
        for (const child of node.children) {
          walk(child);
        }
      }

      if (isBlock) flush();
    }
  };

  root.each((_, el) => {
    walk(el);
    flush();
  });

  // Deduplicate consecutive identical blank lines and cap huge pages gracefully
  return lines.join('\n').slice(0, 120_000);
}

export function normalizeMarkdownText(markdown: string): string {
  return markdown
    .split(/\r?\n/)
    .map((line) => line.replace(/[ \t]+/g, ' ').trim())
    .filter((line) => line.length > 0)
    .join('\n')
    .slice(0, 120_000);
}

export function hashContent(text: string): string {
  return crypto.createHash('sha256').update(text, 'utf8').digest('hex');
}

export function extractContent(params: {
  html: string;
  markdown?: string;
  mode: WatchMode;
  selector?: string | null;
}): ExtractedData {
  const { html, markdown, mode, selector } = params;
  let text = '';
  let price: number | null = null;
  let currency: string | null = null;
  let stockStatus: StockStatus = 'unknown';

  const hasHtml = Boolean(html && html.trim().length > 0);

  if (hasHtml) {
    const $ = cheerio.load(html);

    // 1. Extract structured price/stock from JSON-LD & Meta before stripping scripts
    const jsonLd = extractFromJsonLd($);
    const meta = extractFromMeta($);

    price = jsonLd.price ?? meta.price;
    currency = jsonLd.currency ?? meta.currency;
    stockStatus =
      jsonLd.stockStatus !== 'unknown' ? jsonLd.stockStatus : meta.stockStatus;

    // 2. Scope text extraction if CSS selector is provided
    if (selector && selector.trim()) {
      const selected = $(selector.trim());
      if (selected.length > 0) {
        text = extractCleanTextFromRoot($, selected);
        // When user explicitly selected a price/section element, prefer its price if found
        const scopedPrice = extractPriceFromText(text);
        if (scopedPrice) {
          price = scopedPrice.price;
          currency = scopedPrice.currency;
        }
        const scopedStock = detectStockFromText(text);
        if (scopedStock !== 'unknown') {
          stockStatus = scopedStock;
        }
      } else {
        text = '';
      }
    } else if (markdown && mode === 'text_diff') {
      text = normalizeMarkdownText(markdown);
    } else {
      const body = $('body');
      text = extractCleanTextFromRoot($, body.length > 0 ? body : $.root());
    }

    // 3. Fallback CSS price selectors when structured data didn't find a price
    if (price === null) {
      for (const sel of PRICE_SELECTORS) {
        const el = $(sel).first();
        if (el.length === 0) continue;
        const attrPrice =
          el.attr('content') || el.attr('data-price') || el.attr('data-product-price');
        if (attrPrice) {
          const fromAttr = extractPriceFromText(attrPrice);
          if (fromAttr) {
            price = fromAttr.price;
            currency = currency ?? fromAttr.currency;
            break;
          }
          const numAttr = parseNumericPrice(attrPrice);
          if (numAttr !== null) {
            price = numAttr;
            break;
          }
        }
        const elText = el.text().replace(/\s+/g, ' ').trim();
        const found = extractPriceFromText(elText);
        if (found) {
          price = found.price;
          currency = currency ?? found.currency;
          break;
        }
      }
    }

    // 4. Final fallback: regex price & stock scan from clean extracted text
    if (price === null && text) {
      const found = extractPriceFromText(text);
      if (found) {
        price = found.price;
        currency = currency ?? found.currency;
      }
    }

    if (stockStatus === 'unknown' && text) {
      stockStatus = detectStockFromText(text);
    }
  } else if (markdown) {
    text = normalizeMarkdownText(markdown);
    const found = extractPriceFromText(text);
    if (found) {
      price = found.price;
      currency = found.currency;
    }
    stockStatus = detectStockFromText(text);
  }

  if (price !== null && !currency) {
    currency = 'USD';
  }

  // Ensure deterministic hash across whitespace-normalized text + price/stock for price_stock mode
  const hashInput =
    mode === 'price_stock'
      ? `${price ?? 'null'}|${currency ?? 'null'}|${stockStatus}\n${text}`
      : text;

  return {
    text,
    price,
    currency,
    stockStatus,
    contentHash: hashContent(hashInput),
  };
}
