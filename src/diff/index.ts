import { diffLines } from 'diff';
import type {
  DiffHunk,
  DiffLine,
  DiffPayload,
  RuleEvaluationResult,
  RuleType,
  StockStatus,
} from '../types.js';

const MAX_HUNK_LINES = 160;
const CONTEXT_LINES = 2;

export function formatMoney(price: number, currency: string | null): string {
  const code = (currency || 'USD').toUpperCase();
  const formatted = price.toFixed(2);
  switch (code) {
    case 'USD':
      return `$${formatted}`;
    case 'EUR':
      return `€${formatted}`;
    case 'GBP':
      return `£${formatted}`;
    case 'JPY':
      return `¥${Math.round(price).toLocaleString('en-US')}`;
    default:
      return `${code} ${formatted}`;
  }
}

export function formatStockLabel(stock: StockStatus | null): string {
  switch (stock) {
    case 'in_stock':
      return 'in stock';
    case 'out_of_stock':
      return 'out of stock';
    case 'limited':
      return 'limited stock';
    case 'preorder':
      return 'pre-order';
    default:
      return 'unknown';
  }
}

export function computeDiff(params: {
  previousText: string;
  currentText: string;
  previousPrice: number | null;
  currentPrice: number | null;
  previousCurrency: string | null;
  currentCurrency: string | null;
  previousStock: StockStatus | null;
  currentStock: StockStatus | null;
}): {
  hasChanges: boolean;
  summary: string;
  payload: DiffPayload;
} {
  const changes = diffLines(params.previousText || '', params.currentText || '');

  let addedLines = 0;
  let removedLines = 0;
  const rawLines: DiffLine[] = [];

  for (const part of changes) {
    const split = part.value.split('\n');
    // diffLines appends trailing newline on chunks; drop trailing empty sentinel
    if (split.length > 0 && split[split.length - 1] === '') {
      split.pop();
    }

    for (const line of split) {
      if (part.added) {
        addedLines++;
        rawLines.push({ type: 'add', text: line });
      } else if (part.removed) {
        removedLines++;
        rawLines.push({ type: 'remove', text: line });
      } else {
        rawLines.push({ type: 'context', text: line });
      }
    }
  }

  // Group into compact hunks with surrounding context lines
  const hunks: DiffHunk[] = [];
  const changedIndices: number[] = [];
  rawLines.forEach((line, idx) => {
    if (line.type !== 'context') changedIndices.push(idx);
  });

  if (changedIndices.length > 0) {
    let totalEmitted = 0;
    let rangeStart = Math.max(0, changedIndices[0]! - CONTEXT_LINES);
    let rangeEnd = Math.min(rawLines.length - 1, changedIndices[0]! + CONTEXT_LINES);

    const flushHunk = (start: number, end: number): void => {
      if (totalEmitted >= MAX_HUNK_LINES) return;
      const slice = rawLines.slice(start, end + 1);
      const allowed = slice.slice(0, MAX_HUNK_LINES - totalEmitted);
      if (allowed.length > 0) {
        hunks.push({ lines: allowed });
        totalEmitted += allowed.length;
      }
    };

    for (let i = 1; i < changedIndices.length; i++) {
      const idx = changedIndices[i]!;
      const nextStart = Math.max(0, idx - CONTEXT_LINES);
      const nextEnd = Math.min(rawLines.length - 1, idx + CONTEXT_LINES);
      if (nextStart <= rangeEnd + 1) {
        rangeEnd = Math.max(rangeEnd, nextEnd);
      } else {
        flushHunk(rangeStart, rangeEnd);
        rangeStart = nextStart;
        rangeEnd = nextEnd;
      }
    }
    flushHunk(rangeStart, rangeEnd);
  }

  const payload: DiffPayload = {
    addedLines,
    removedLines,
    hunks,
  };

  const summaryParts: string[] = [];

  // Price delta
  const priceChanged =
    params.previousPrice !== null &&
    params.currentPrice !== null &&
    Math.abs(params.currentPrice - params.previousPrice) >= 0.005;

  if (priceChanged && params.previousPrice !== null && params.currentPrice !== null) {
    const delta = Math.round((params.currentPrice - params.previousPrice) * 100) / 100;
    const percent =
      params.previousPrice > 0
        ? Math.round((delta / params.previousPrice) * 1000) / 10
        : 0;
    const currency = params.currentCurrency ?? params.previousCurrency ?? 'USD';

    payload.priceChange = {
      previous: params.previousPrice,
      current: params.currentPrice,
      currency,
      delta,
      percent,
    };

    const prevStr = formatMoney(params.previousPrice, currency);
    const currStr = formatMoney(params.currentPrice, currency);
    if (delta < 0) {
      summaryParts.push(
        `Price dropped from ${prevStr} to ${currStr} (${percent.toFixed(1)}%)`
      );
    } else {
      summaryParts.push(
        `Price increased from ${prevStr} to ${currStr} (+${percent.toFixed(1)}%)`
      );
    }
  } else if (params.previousPrice === null && params.currentPrice !== null) {
    summaryParts.push(
      `Price detected: ${formatMoney(params.currentPrice, params.currentCurrency)}`
    );
  }

  // Stock transition
  const prevStock = params.previousStock ?? 'unknown';
  const currStock = params.currentStock ?? 'unknown';
  const stockChanged =
    prevStock !== currStock && (prevStock !== 'unknown' || currStock !== 'unknown');

  if (stockChanged) {
    payload.stockChange = {
      previous: prevStock,
      current: currStock,
    };
    if (currStock === 'in_stock' && prevStock === 'out_of_stock') {
      summaryParts.push('Back in stock (was out of stock)');
    } else if (currStock === 'out_of_stock') {
      summaryParts.push(`Went out of stock (was ${formatStockLabel(prevStock)})`);
    } else {
      summaryParts.push(
        `Stock changed from ${formatStockLabel(prevStock)} to ${formatStockLabel(currStock)}`
      );
    }
  }

  // Text summary
  if (addedLines > 0 || removedLines > 0) {
    const textParts: string[] = [];
    if (addedLines > 0) {
      textParts.push(`${addedLines} ${addedLines === 1 ? 'line' : 'lines'} added`);
    }
    if (removedLines > 0) {
      textParts.push(`${removedLines} ${removedLines === 1 ? 'line' : 'lines'} removed`);
    }
    if (summaryParts.length === 0) {
      summaryParts.push(textParts.join(', '));
    } else {
      summaryParts.push(`(${textParts.join(', ')})`);
    }
  }

  const hasChanges = priceChanged || stockChanged || addedLines > 0 || removedLines > 0;
  const summary = hasChanges ? summaryParts.join(' ') : 'No changes detected';

  return { hasChanges, summary, payload };
}

export function evaluateRule(params: {
  ruleType: RuleType;
  ruleValue: string | null;
  hasChanges: boolean;
  previousPrice: number | null;
  currentPrice: number | null;
  previousCurrency: string | null;
  currentCurrency: string | null;
  previousStock: StockStatus | null;
  currentStock: StockStatus | null;
  previousText: string;
  currentText: string;
}): RuleEvaluationResult {
  const { ruleType, ruleValue } = params;

  switch (ruleType) {
    case 'any_change':
      return {
        matched: params.hasChanges,
        reason: params.hasChanges ? 'Content, price, or stock changed' : 'No change detected',
      };

    case 'price_drop_pct': {
      const thresholdPct = ruleValue ? Number.parseFloat(ruleValue) : 5;
      const minDrop = Number.isFinite(thresholdPct) && thresholdPct > 0 ? thresholdPct : 5;
      if (
        params.previousPrice === null ||
        params.currentPrice === null ||
        params.previousPrice <= 0
      ) {
        return { matched: false, reason: 'Price unavailable for percentage drop comparison' };
      }
      const dropPct =
        ((params.previousPrice - params.currentPrice) / params.previousPrice) * 100;
      if (dropPct >= minDrop) {
        return {
          matched: true,
          reason: `Price dropped by ${dropPct.toFixed(1)}% (threshold >= ${minDrop}%)`,
        };
      }
      return {
        matched: false,
        reason: `Price drop ${dropPct.toFixed(1)}% did not meet ${minDrop}% threshold`,
      };
    }

    case 'price_below': {
      const target = ruleValue ? Number.parseFloat(ruleValue) : Number.NaN;
      if (!Number.isFinite(target)) {
        return { matched: false, reason: 'No numeric price_below threshold configured' };
      }
      if (params.currentPrice === null) {
        return { matched: false, reason: 'Current price unavailable' };
      }
      const crossedBelow =
        params.currentPrice <= target &&
        (params.previousPrice === null ||
          params.previousPrice > target ||
          params.currentPrice !== params.previousPrice);
      if (crossedBelow) {
        return {
          matched: true,
          reason: `Price ${formatMoney(params.currentPrice, params.currentCurrency)} is at or below ${formatMoney(target, params.currentCurrency)}`,
        };
      }
      return {
        matched: false,
        reason: `Price ${formatMoney(params.currentPrice, params.currentCurrency)} above threshold ${formatMoney(target, params.currentCurrency)}`,
      };
    }

    case 'back_in_stock': {
      const matched =
        params.currentStock === 'in_stock' &&
        params.previousStock !== null &&
        params.previousStock !== 'in_stock';
      return {
        matched,
        reason: matched
          ? `Item is back in stock (was ${formatStockLabel(params.previousStock)})`
          : `Stock is ${formatStockLabel(params.currentStock)} (no restock transition)`,
      };
    }

    case 'keyword_match': {
      const keywords = (ruleValue || '')
        .split(',')
        .map((k) => k.trim().toLowerCase())
        .filter(Boolean);
      if (keywords.length === 0) {
        return { matched: false, reason: 'No keyword configured' };
      }
      const currLower = params.currentText.toLowerCase();
      const prevLower = params.previousText.toLowerCase();
      const newlyMatched = keywords.filter(
        (kw) => currLower.includes(kw) && (!prevLower.includes(kw) || params.hasChanges)
      );
      if (newlyMatched.length > 0 && params.hasChanges) {
        return {
          matched: true,
          reason: `Matched keyword(s): ${newlyMatched.join(', ')}`,
        };
      }
      return {
        matched: false,
        reason: 'Keywords not newly matched in changed content',
      };
    }
  }
}
