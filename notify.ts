/**
 * lib/notify.ts
 * ---------------------------------------------------------------------------
 * Delivery channels for the reminder cron. Every channel is optional and each
 * one reports its own outcome, so a missing Telegram token never stops the
 * email going out — the digest degrades channel by channel instead of failing
 * as a whole.
 *
 * Server-only: imports node crypto via web-push and reads secrets from env.
 * ---------------------------------------------------------------------------
 */

import webpush from 'web-push';
import type { PushSubscriptionRow } from '@/types/database';

export interface DeliveryResult {
  channel: 'telegram' | 'email' | 'push';
  ok: boolean;
  detail: string;
  /** Endpoints that returned 404/410 and should be pruned. */
  staleEndpoints?: string[];
}

// -------------------------------------------------------------------- Telegram
export async function sendTelegram(chatId: string, markdown: string): Promise<DeliveryResult> {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  if (!token) return { channel: 'telegram', ok: false, detail: 'TELEGRAM_BOT_TOKEN not set' };
  if (!chatId) return { channel: 'telegram', ok: false, detail: 'No telegram_chat_id on profile' };

  try {
    const res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        chat_id: chatId,
        text: markdown,
        parse_mode: 'Markdown',
        disable_web_page_preview: true,
      }),
    });
    if (!res.ok) {
      return { channel: 'telegram', ok: false, detail: `${res.status}: ${(await res.text()).slice(0, 160)}` };
    }
    return { channel: 'telegram', ok: true, detail: 'sent' };
  } catch (err) {
    return {
      channel: 'telegram', ok: false,
      detail: err instanceof Error ? err.message : 'unknown error',
    };
  }
}

// ----------------------------------------------------------------------- Resend
export async function sendEmail(
  to: string, subject: string, html: string, text: string,
): Promise<DeliveryResult> {
  const key = process.env.RESEND_API_KEY;
  const from = process.env.RESEND_FROM;
  if (!key) return { channel: 'email', ok: false, detail: 'RESEND_API_KEY not set' };
  if (!from) return { channel: 'email', ok: false, detail: 'RESEND_FROM not set' };
  if (!to) return { channel: 'email', ok: false, detail: 'No digest_email on profile' };

  try {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from, to, subject, html, text }),
    });
    if (!res.ok) {
      return { channel: 'email', ok: false, detail: `${res.status}: ${(await res.text()).slice(0, 160)}` };
    }
    return { channel: 'email', ok: true, detail: 'sent' };
  } catch (err) {
    return { channel: 'email', ok: false, detail: err instanceof Error ? err.message : 'unknown error' };
  }
}

// --------------------------------------------------------------------- Web push
let vapidConfigured: boolean | null = null;

function configureVapid(): boolean {
  if (vapidConfigured !== null) return vapidConfigured;
  const publicKey = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY;
  const privateKey = process.env.VAPID_PRIVATE_KEY;
  const subject = process.env.VAPID_SUBJECT || 'mailto:alerts@example.com';
  if (!publicKey || !privateKey) { vapidConfigured = false; return false; }
  webpush.setVapidDetails(subject, publicKey, privateKey);
  vapidConfigured = true;
  return true;
}

export async function sendPush(
  subscriptions: PushSubscriptionRow[],
  payload: { title: string; body: string; url?: string; tag?: string },
): Promise<DeliveryResult> {
  if (!configureVapid()) {
    return { channel: 'push', ok: false, detail: 'VAPID keys not set' };
  }
  if (!subscriptions.length) {
    return { channel: 'push', ok: false, detail: 'No push subscriptions for this agent' };
  }

  const stale: string[] = [];
  let sent = 0;

  await Promise.all(subscriptions.map(async (sub) => {
    try {
      await webpush.sendNotification(
        { endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } },
        JSON.stringify(payload),
      );
      sent += 1;
    } catch (err) {
      const status = (err as { statusCode?: number }).statusCode;
      // 404 / 410 mean the browser dropped the subscription — prune it.
      if (status === 404 || status === 410) stale.push(sub.endpoint);
    }
  }));

  return {
    channel: 'push',
    ok: sent > 0,
    detail: `${sent}/${subscriptions.length} delivered${stale.length ? `, ${stale.length} stale` : ''}`,
    staleEndpoints: stale,
  };
}

/** Telegram Markdown (legacy) treats these as formatting characters. */
export function escapeMarkdown(text: string): string {
  return (text ?? '').replace(/([_*`\[])/g, '\\$1');
}
