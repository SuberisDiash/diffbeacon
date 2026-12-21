import crypto from 'node:crypto';
import type {
  AlertChannelResult,
  AlertSettings,
  FetchLike,
  Snapshot,
  Watch,
} from '../types.js';
import { formatMoney, formatStockLabel } from '../diff/index.js';

export interface AlertEventPayload {
  event: 'watch.changed' | 'alert.test';
  timestamp: string;
  title: string;
  summary: string;
  watch?: {
    id: string;
    name: string;
    url: string;
    category: string;
    mode: string;
    ruleType: string;
    ruleValue: string | null;
  };
  snapshot?: {
    id: string;
    providerUsed: string;
    extractedPrice: number | null;
    currency: string | null;
    stockStatus: string | null;
    diffSummary: string | null;
  };
}

export function buildChangeAlertPayload(
  watch: Watch,
  snapshot: Snapshot,
  ruleReason: string
): AlertEventPayload {
  const details: string[] = [];
  if (snapshot.diffSummary) {
    details.push(snapshot.diffSummary);
  }
  if (snapshot.extractedPrice !== null) {
    details.push(
      `Current price: ${formatMoney(snapshot.extractedPrice, snapshot.currency)}`
    );
  }
  if (snapshot.stockStatus && snapshot.stockStatus !== 'unknown') {
    details.push(`Stock: ${formatStockLabel(snapshot.stockStatus)}`);
  }
  details.push(`Rule: ${ruleReason}`);

  return {
    event: 'watch.changed',
    timestamp: snapshot.checkedAt,
    title: `DiffBeacon Alert: ${watch.name}`,
    summary: details.join(' • '),
    watch: {
      id: watch.id,
      name: watch.name,
      url: watch.url,
      category: watch.category,
      mode: watch.mode,
      ruleType: watch.ruleType,
      ruleValue: watch.ruleValue,
    },
    snapshot: {
      id: snapshot.id,
      providerUsed: snapshot.providerUsed,
      extractedPrice: snapshot.extractedPrice,
      currency: snapshot.currency,
      stockStatus: snapshot.stockStatus,
      diffSummary: snapshot.diffSummary,
    },
  };
}

export function buildTestAlertPayload(): AlertEventPayload {
  return {
    event: 'alert.test',
    timestamp: new Date().toISOString(),
    title: 'DiffBeacon Test Alert',
    summary:
      'Your DiffBeacon notification channel is connected and ready to deliver competitor price, stock, and page-change alerts.',
  };
}

export function signWebhookPayload(body: string, secret: string): string {
  const hmac = crypto.createHmac('sha256', secret).update(body, 'utf8').digest('hex');
  return `sha256=${hmac}`;
}

export function formatTelegramMessage(payload: AlertEventPayload): string {
  const lines = [`*${escapeTelegramMarkdown(payload.title)}*`, escapeTelegramMarkdown(payload.summary)];
  if (payload.watch) {
    lines.push(`URL: ${payload.watch.url}`);
    if (payload.snapshot?.providerUsed) {
      lines.push(`Provider: ${payload.snapshot.providerUsed}`);
    }
  }
  return lines.join('\n');
}

function escapeTelegramMarkdown(text: string): string {
  return text.replace(/([_*`\[])/g, '\\$1');
}

export function formatDiscordPayload(payload: AlertEventPayload): Record<string, unknown> {
  const isPriceDrop = payload.summary.toLowerCase().includes('dropped');
  const color = payload.event === 'alert.test' ? 0x6366f1 : isPriceDrop ? 0x10b981 : 0xf59e0b;

  const fields: Array<{ name: string; value: string; inline?: boolean }> = [];
  if (payload.watch) {
    fields.push({ name: 'Target', value: payload.watch.url, inline: false });
    fields.push({ name: 'Category', value: payload.watch.category, inline: true });
  }
  if (payload.snapshot?.providerUsed) {
    fields.push({ name: 'Provider', value: payload.snapshot.providerUsed, inline: true });
  }
  if (payload.snapshot?.extractedPrice !== null && payload.snapshot?.extractedPrice !== undefined) {
    fields.push({
      name: 'Price',
      value: formatMoney(payload.snapshot.extractedPrice, payload.snapshot.currency),
      inline: true,
    });
  }

  return {
    username: 'DiffBeacon',
    embeds: [
      {
        title: payload.title,
        description: payload.summary,
        color,
        fields,
        timestamp: payload.timestamp,
        footer: { text: 'DiffBeacon Self-Hosted Monitor' },
      },
    ],
  };
}

export function formatSlackPayload(payload: AlertEventPayload): Record<string, unknown> {
  const blocks: Array<Record<string, unknown>> = [
    {
      type: 'header',
      text: {
        type: 'plain_text',
        text: payload.title.slice(0, 150),
      },
    },
    {
      type: 'section',
      text: {
        type: 'mrkdwn',
        text: payload.summary,
      },
    },
  ];

  if (payload.watch) {
    blocks.push({
      type: 'context',
      elements: [
        {
          type: 'mrkdwn',
          text: `*URL:* <${payload.watch.url}|${payload.watch.url}>  |  *Provider:* \`${payload.snapshot?.providerUsed ?? 'direct'}\``,
        },
      ],
    });
  }

  return {
    text: `${payload.title} — ${payload.summary}`,
    blocks,
  };
}

async function sendJsonPost(
  url: string,
  body: string,
  headers: Record<string, string>,
  fetchImpl: FetchLike
): Promise<{ ok: boolean; statusCode?: number; error?: string }> {
  try {
    const res = await fetchImpl(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...headers,
      },
      body,
      signal: AbortSignal.timeout(12_000),
    });

    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      return {
        ok: false,
        statusCode: res.status,
        error: `HTTP ${res.status}: ${errText.slice(0, 160)}`,
      };
    }

    return { ok: true, statusCode: res.status };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

export async function dispatchAlerts(params: {
  settings: AlertSettings;
  payload: AlertEventPayload;
  fetchImpl?: FetchLike;
}): Promise<AlertChannelResult[]> {
  const { settings, payload } = params;
  const fetchFn: FetchLike = params.fetchImpl ?? fetch;
  const results: AlertChannelResult[] = [];

  // 1. Telegram
  if (settings.telegramBotToken && settings.telegramChatId) {
    const url = `https://api.telegram.org/bot${settings.telegramBotToken}/sendMessage`;
    const body = JSON.stringify({
      chat_id: settings.telegramChatId,
      text: formatTelegramMessage(payload),
      parse_mode: 'Markdown',
      disable_web_page_preview: true,
    });
    const res = await sendJsonPost(url, body, {}, fetchFn);
    results.push({ channel: 'telegram', configured: true, ...res });
  } else {
    results.push({ channel: 'telegram', configured: false, ok: false });
  }

  // 2. Discord
  if (settings.discordWebhookUrl) {
    const body = JSON.stringify(formatDiscordPayload(payload));
    const res = await sendJsonPost(settings.discordWebhookUrl, body, {}, fetchFn);
    results.push({ channel: 'discord', configured: true, ...res });
  } else {
    results.push({ channel: 'discord', configured: false, ok: false });
  }

  // 3. Slack
  if (settings.slackWebhookUrl) {
    const body = JSON.stringify(formatSlackPayload(payload));
    const res = await sendJsonPost(settings.slackWebhookUrl, body, {}, fetchFn);
    results.push({ channel: 'slack', configured: true, ...res });
  } else {
    results.push({ channel: 'slack', configured: false, ok: false });
  }

  // 4. Generic Webhook
  if (settings.alertWebhookUrl) {
    const body = JSON.stringify(payload);
    const headers: Record<string, string> = {
      'X-DiffBeacon-Event': payload.event,
    };
    if (settings.alertWebhookSecret) {
      headers['X-DiffBeacon-Signature'] = signWebhookPayload(
        body,
        settings.alertWebhookSecret
      );
    }
    const res = await sendJsonPost(settings.alertWebhookUrl, body, headers, fetchFn);
    results.push({ channel: 'webhook', configured: true, ...res });
  } else {
    results.push({ channel: 'webhook', configured: false, ok: false });
  }

  return results;
}
