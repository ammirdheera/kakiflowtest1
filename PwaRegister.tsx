'use client';

/**
 * Registers the service worker and, on request, subscribes the device to web
 * push. Push is strictly opt-in behind a button — a CRM that asks for
 * notification permission on first load gets denied and can never ask again.
 */

import { useCallback, useEffect, useState } from 'react';
import { Bell, BellOff, Check } from 'lucide-react';
import { Button, Notice } from '@/components/ui/primitives';
import { createClient, isSupabaseConfigured } from '@/utils/supabase/client';

function urlBase64ToUint8Array(base64: string): Uint8Array {
  const padding = '='.repeat((4 - (base64.length % 4)) % 4);
  const normalised = (base64 + padding).replace(/-/g, '+').replace(/_/g, '/');
  const raw = atob(normalised);
  return Uint8Array.from([...raw].map((c) => c.charCodeAt(0)));
}

export default function PwaRegister({ showPushButton = false }: { showPushButton?: boolean }) {
  const [state, setState] = useState<'idle' | 'busy' | 'subscribed' | 'denied' | 'unsupported'>('idle');
  const [message, setMessage] = useState<string | null>(null);

  // Register the service worker once, in production only — in dev it caches
  // stale chunks and makes hot reload confusing.
  useEffect(() => {
    if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return;
    if (process.env.NODE_ENV !== 'production') return;
    void navigator.serviceWorker.register('/sw.js').catch(() => {});
  }, []);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    if (!('serviceWorker' in navigator) || !('PushManager' in window)) {
      setState('unsupported');
      return;
    }
    if (Notification.permission === 'denied') setState('denied');
    void navigator.serviceWorker.getRegistration()
      .then((reg) => reg?.pushManager.getSubscription())
      .then((sub) => { if (sub) setState('subscribed'); })
      .catch(() => {});
  }, []);

  const subscribe = useCallback(async () => {
    const vapid = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY;
    if (!vapid) {
      setMessage('No VAPID public key configured — run `npx web-push generate-vapid-keys` and add it to .env.local.');
      return;
    }
    setState('busy'); setMessage(null);
    try {
      const permission = await Notification.requestPermission();
      if (permission !== 'granted') { setState('denied'); return; }

      const reg = await navigator.serviceWorker.register('/sw.js');
      await navigator.serviceWorker.ready;
      const sub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(vapid) as BufferSource,
      });

      if (isSupabaseConfigured()) {
        const sb = createClient();
        const { data: { user } } = await sb.auth.getUser();
        const json = sub.toJSON();
        if (user && json.keys) {
          await sb.from('push_subscriptions').upsert(
            {
              agent_id: user.id,
              endpoint: sub.endpoint,
              p256dh: json.keys.p256dh,
              auth: json.keys.auth,
              user_agent: navigator.userAgent.slice(0, 300),
            },
            { onConflict: 'endpoint' },
          );
        }
      }
      setState('subscribed');
    } catch (err) {
      setState('idle');
      setMessage(err instanceof Error ? err.message : 'Could not enable push notifications.');
    }
  }, []);

  if (!showPushButton) return null;

  return (
    <div className="space-y-2">
      {state === 'subscribed' ? (
        <Button variant="secondary" size="sm" disabled>
          <Check size={14} /> Push notifications on
        </Button>
      ) : state === 'denied' ? (
        <Button variant="secondary" size="sm" disabled>
          <BellOff size={14} /> Blocked in browser settings
        </Button>
      ) : state === 'unsupported' ? (
        <Button variant="secondary" size="sm" disabled>
          <BellOff size={14} /> Not supported on this device
        </Button>
      ) : (
        <Button variant="secondary" size="sm" disabled={state === 'busy'} onClick={() => void subscribe()}>
          <Bell size={14} /> {state === 'busy' ? 'Enabling…' : 'Enable push reminders'}
        </Button>
      )}
      {message && <Notice tone="warn">{message}</Notice>}
    </div>
  );
}
