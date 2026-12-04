'use client';

/**
 * components/AppShell.tsx
 * Responsive chrome: persistent left sidebar on desktop, bottom tab bar +
 * centre floating hold-to-speak button on mobile. One component, no duplicated
 * nav definitions.
 */

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useState } from 'react';
import {
  CalendarClock, Gauge, HeartPulse, LogOut, MessageSquareText, Mic, Users,
} from 'lucide-react';
import { cx } from '@/components/ui/primitives';
import { useStore } from '@/lib/store';
import VoiceLoggerDrawer from '@/components/VoiceLoggerDrawer';

const NAV = [
  { href: '/dashboard', label: 'Today', sub: 'Action Radar', icon: Gauge },
  { href: '/leads', label: 'Leads', sub: 'Pipeline', icon: Users },
  { href: '/listings', label: 'Viewings', sub: 'Co-Broke', icon: CalendarClock },
  { href: '/radar', label: 'FA Radar', sub: 'Life & Policy', icon: HeartPulse },
  { href: '/templates', label: 'Templates', sub: 'Settings', icon: MessageSquareText },
] as const;

export default function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const { profile, mode, signOut } = useStore();
  const [voiceOpen, setVoiceOpen] = useState(false);

  const isActive = (href: string) => pathname === href || pathname.startsWith(`${href}/`);

  return (
    <div className="min-h-dvh md:flex">
      {/* ---------------------------------------------- desktop sidebar --- */}
      <aside className="sticky top-0 hidden h-dvh w-60 shrink-0 flex-col border-r border-paper-line bg-white md:flex">
        <div className="px-5 py-5">
          <p className="text-base font-extrabold tracking-tight text-wa-ink">KakiFlow SG</p>
          <p className="mt-0.5 text-[11px] font-medium text-ink-faint">Agent Command Centre</p>
        </div>

        <nav className="flex-1 space-y-1 px-3">
          {NAV.map(({ href, label, sub, icon: Icon }) => (
            <Link
              key={href}
              href={href}
              className={cx(
                'flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm transition',
                isActive(href)
                  ? 'bg-wa/10 font-bold text-wa-ink'
                  : 'font-medium text-ink-faint hover:bg-paper hover:text-ink-soft',
              )}
            >
              <Icon size={18} className="shrink-0" />
              <span className="min-w-0">
                <span className="block truncate leading-tight">{label}</span>
                <span className="block truncate text-[11px] font-normal opacity-70">{sub}</span>
              </span>
            </Link>
          ))}
        </nav>

        <div className="space-y-3 border-t border-paper-line p-3">
          <button
            type="button"
            onClick={() => setVoiceOpen(true)}
            className="flex w-full items-center justify-center gap-2 rounded-lg bg-wa px-3 py-2.5 text-sm font-bold text-white transition hover:bg-wa-dark"
          >
            <Mic size={16} /> Voice Log (15s)
          </button>

          <div className="flex items-center gap-2 rounded-lg bg-paper px-3 py-2.5">
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-wa-ink text-xs font-bold text-white">
              {(profile?.full_name || 'A').slice(0, 1).toUpperCase()}
            </div>
            <div className="min-w-0 flex-1">
              <p className="truncate text-xs font-bold text-ink">{profile?.full_name || 'Agent'}</p>
              <p className="truncate text-[11px] text-ink-faint">
                {profile?.cea_no ? `CEA ${profile.cea_no}` : 'CEA no. not set'}
              </p>
            </div>
            {mode === 'live' && (
              <button
                type="button"
                onClick={() => void signOut()}
                aria-label="Sign out"
                className="shrink-0 rounded p-1 text-ink-faint hover:bg-white hover:text-ink"
              >
                <LogOut size={14} />
              </button>
            )}
          </div>
        </div>
      </aside>

      {/* ------------------------------------------------- main column --- */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* mobile top bar */}
        <header className="sticky top-0 z-30 flex items-center justify-between border-b border-paper-line bg-white/95 px-4 py-3 backdrop-blur md:hidden">
          <div>
            <p className="text-sm font-extrabold tracking-tight text-wa-ink">KakiFlow SG</p>
            <p className="text-[11px] text-ink-faint">
              {NAV.find((n) => isActive(n.href))?.sub ?? 'Agent Command Centre'}
            </p>
          </div>
          <div className="flex h-8 w-8 items-center justify-center rounded-full bg-wa-ink text-xs font-bold text-white">
            {(profile?.full_name || 'A').slice(0, 1).toUpperCase()}
          </div>
        </header>

        {mode === 'demo' && (
          <div className="border-b border-warn/25 bg-warn/5 px-4 py-2 text-[11px] leading-relaxed text-warn no-print">
            <strong>Demo mode</strong> — Supabase is not configured, so this is seeded sample data
            held in memory. Edits reset on reload. Add your keys to <code>.env.local</code> to go live.
          </div>
        )}

        <main className="min-w-0 flex-1 px-4 pb-28 pt-4 md:px-8 md:pb-10 md:pt-6">
          <div className="mx-auto w-full max-w-5xl">{children}</div>
        </main>
      </div>

      {/* --------------------------------------- mobile bottom tab bar --- */}
      <nav className="fixed inset-x-0 bottom-0 z-40 border-t border-paper-line bg-white/95 pb-safe backdrop-blur md:hidden no-print">
        <div className="relative mx-auto grid max-w-lg grid-cols-5 items-end px-1 pt-1.5">
          {NAV.map(({ href, label, icon: Icon }, i) => {
            // Leave the centre cell free for the floating mic button.
            const isCentre = i === 2;
            return (
              <div key={href} className={cx('flex justify-center', isCentre && 'pt-6')}>
                {isCentre && (
                  <button
                    type="button"
                    onClick={() => setVoiceOpen(true)}
                    aria-label="Hold to speak — 15 second voice logger"
                    className="absolute -top-6 left-1/2 flex h-14 w-14 -translate-x-1/2 items-center justify-center rounded-full bg-wa text-white shadow-fab transition active:scale-95"
                  >
                    <Mic size={24} />
                  </button>
                )}
                <Link
                  href={href}
                  className={cx(
                    'flex w-full flex-col items-center gap-0.5 rounded-lg py-1.5 text-[10px] font-semibold transition',
                    isActive(href) ? 'text-wa-ink' : 'text-ink-faint',
                  )}
                >
                  <Icon size={19} />
                  <span>{label}</span>
                </Link>
              </div>
            );
          })}
        </div>
      </nav>

      <VoiceLoggerDrawer open={voiceOpen} onClose={() => setVoiceOpen(false)} />
    </div>
  );
}
