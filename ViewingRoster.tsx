'use client';

/**
 * The viewing roster: booked 20-minute slots in chronological order with the
 * buyer agent, their CEA number, their buyer's financing readiness, and the
 * two co-broke follow-up actions (2-hour pre-viewing summary, 24-hour
 * post-viewing chase).
 */

import { useMemo, useState } from 'react';
import { AlertTriangle, BadgeCheck, BellRing, MessageCircle, Printer, ShieldQuestion } from 'lucide-react';
import WhatsAppModal, { type WhatsAppTarget } from '@/components/WhatsAppModal';
import { Button, Chip, Notice, type ChipTone } from '@/components/ui/primitives';
import { useStore, type SlotWithListing } from '@/lib/store';
import {
  FINANCING_OPTIONS, formatSgDate, formatSgTime, formatSgd, toSgDate, todaySg,
} from '@/utils/sgRules';
import {
  buildWaShareLink, prettyPhone, renderTemplate, varsFromSlot,
} from '@/utils/whatsapp';
import type { CeaStatusDb, FinancingReadiness, Listing } from '@/types/database';

const FINANCING_TONE: Record<FinancingReadiness, ChipTone> = {
  hfe_approved: 'mint',
  bank_ipa: 'calm',
  cash_no_loan: 'ink',
  not_assessed: 'warn',
};

function financingLabel(f: FinancingReadiness | null): string {
  return FINANCING_OPTIONS.find((o) => o.value === f)?.short ?? 'Unknown';
}

/**
 * How the CEA check came out, as the agent needs to read it at a glance.
 * A name MISMATCH is the important one: the number is real and current, but it
 * belongs to someone else — which is exactly what a nuisance booking using a
 * number copied off a listing looks like.
 */
function ceaBadge(
  status: CeaStatusDb | null, nameMatch: string | null,
): { tone: ChipTone; label: string; icon: React.ReactNode } {
  if (status === 'verified' && nameMatch === 'mismatch') {
    return { tone: 'urgent', label: 'CEA name mismatch', icon: <AlertTriangle size={10} /> };
  }
  if (status === 'verified') {
    return { tone: 'mint', label: 'CEA verified', icon: <BadgeCheck size={10} /> };
  }
  if (status === 'not_found') {
    return { tone: 'urgent', label: 'Not in register', icon: <AlertTriangle size={10} /> };
  }
  if (status === 'expired') {
    return { tone: 'urgent', label: 'CEA lapsed', icon: <AlertTriangle size={10} /> };
  }
  return { tone: 'neutral', label: 'CEA unverified', icon: <ShieldQuestion size={10} /> };
}

export default function ViewingRoster({
  listing, slots,
}: { listing: Listing; slots: SlotWithListing[] }) {
  const { profile, templates } = useStore();
  const [waTarget, setWaTarget] = useState<WhatsAppTarget | null>(null);
  const today = todaySg();
  const now = new Date();

  const booked = useMemo(
    () => slots
      .filter((s) => s.status === 'booked')
      .sort((a, b) => a.starts_at.localeCompare(b.starts_at)),
    [slots],
  );

  const byDate = useMemo(() => {
    const map = new Map<string, SlotWithListing[]>();
    for (const s of booked) {
      const d = toSgDate(s.starts_at);
      map.set(d, [...(map.get(d) ?? []), s]);
    }
    return [...map.entries()].sort(([a], [b]) => a.localeCompare(b));
  }, [booked]);

  /**
   * The 2-hour pre-viewing summary: one message listing every slot on that day,
   * which the agent forwards to the seller or their own group. Built as a
   * recipient-less wa.me share link so they pick the chat.
   */
  const buildDaySummary = (date: string, daySlots: SlotWithListing[]): string => {
    const lines = [
      `*VIEWING ROSTER — ${listing.project_name}*`,
      `${formatSgDate(date)}${listing.block_street ? ` · ${listing.block_street}` : ''}`,
      listing.asking_price != null ? `Asking ${formatSgd(listing.asking_price)}` : null,
      '',
      ...daySlots.map((s, i) =>
        `${i + 1}. ${formatSgTime(s.starts_at)} — ${s.buyer_agent_name}` +
        `${s.agency_name ? ` (${s.agency_name})` : ''}` +
        ` · CEA ${s.cea_no} · ${financingLabel(s.financing)}` +
        `${s.cea_status === 'verified' && s.cea_name_match !== 'mismatch' ? ' ✓'
          : s.cea_status === 'verified' ? ` ⚠ registered to ${s.cea_registered_name}`
          : ' ⚠ CEA unverified'}`,
      ),
      '',
      `${daySlots.length} viewing${daySlots.length === 1 ? '' : 's'} confirmed.`,
    ].filter(Boolean);
    return lines.join('\n');
  };

  const openFollowUp = (slot: SlotWithListing, templateKey: 'pre_viewing_2h' | 'post_viewing_24h') => {
    setWaTarget({
      name: slot.buyer_agent_name ?? 'Buyer agent',
      phone: slot.buyer_agent_phone,
      templateKey,
      vars: varsFromSlot(slot, listing, { myName: profile?.full_name }),
      context: `${listing.project_name} · ${formatSgTime(slot.starts_at)}`,
      pdpaVerified: true,
      slotId: slot.id,
    });
  };

  if (booked.length === 0) {
    return (
      <Notice tone="neutral">
        No slots booked yet. Share the co-broke link above in your agent WhatsApp groups — buyer
        agents book themselves, no login needed, and each booking locks that time.
      </Notice>
    );
  }

  return (
    <div className="space-y-5">
      {byDate.map(([date, daySlots]) => {
        const summary = buildDaySummary(date, daySlots);
        const isPast = daySlots.every((s) => new Date(s.ends_at) < now);
        return (
          <section key={date}>
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <h3 className="text-xs font-extrabold uppercase tracking-wider text-ink-soft">
                  {formatSgDate(date)}
                </h3>
                <Chip tone={date === today ? 'warn' : isPast ? 'neutral' : 'calm'}>
                  {daySlots.length} booked{date === today ? ' · today' : ''}
                </Chip>
              </div>
              <div className="flex gap-2 no-print">
                <a
                  href={buildWaShareLink(summary)}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  <Button variant="secondary" size="sm">
                    <BellRing size={13} /> Send 2-hr reminder summary
                  </Button>
                </a>
                <Button
                  variant="ghost" size="sm"
                  onClick={() => window.print()}
                  aria-label="Print roster"
                >
                  <Printer size={13} />
                </Button>
              </div>
            </div>

            <ol className="space-y-2">
              {daySlots.map((slot) => {
                const ended = new Date(slot.ends_at) < now;
                const dueFollowUp =
                  ended && new Date(slot.ends_at).getTime() + 24 * 3600_000 <= now.getTime();
                return (
                  <li key={slot.id} className="card p-3.5">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="rounded bg-ink px-2 py-0.5 text-[11px] font-bold text-white">
                            {formatSgTime(slot.starts_at)}
                          </span>
                          <h4 className="truncate text-sm font-bold text-ink">
                            {slot.buyer_agent_name}
                          </h4>
                        </div>
                        <p className="mt-1 text-[11px] text-ink-faint">
                          {[slot.agency_name, slot.cea_no && `CEA ${slot.cea_no}`]
                            .filter(Boolean).join(' · ')}
                        </p>
                        {(() => {
                          const badge = ceaBadge(slot.cea_status, slot.cea_name_match);
                          return (
                            <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                              <Chip tone={badge.tone}>{badge.icon} {badge.label}</Chip>
                              {slot.cea_registered_name && slot.cea_name_match === 'mismatch' && (
                                <span className="text-[11px] font-semibold text-urgent">
                                  Register says: {slot.cea_registered_name}
                                </span>
                              )}
                            </div>
                          );
                        })()}
                        <p className="mt-0.5 text-[11px] text-ink-faint">
                          {prettyPhone(slot.buyer_agent_phone)}
                        </p>
                        {slot.buyer_notes && (
                          <p className="mt-1.5 text-[11px] italic leading-relaxed text-ink-soft">
                            &ldquo;{slot.buyer_notes}&rdquo;
                          </p>
                        )}
                      </div>
                      <Chip tone={slot.financing ? FINANCING_TONE[slot.financing] : 'neutral'}>
                        {financingLabel(slot.financing)}
                      </Chip>
                    </div>

                    <div className="mt-3 flex flex-wrap gap-2 no-print">
                      {!ended && (
                        <Button
                          variant="secondary" size="sm"
                          onClick={() => openFollowUp(slot, 'pre_viewing_2h')}
                        >
                          <MessageCircle size={13} /> Confirm 2h before
                        </Button>
                      )}
                      <Button
                        variant={dueFollowUp ? 'wa' : 'secondary'}
                        size="sm"
                        onClick={() => openFollowUp(slot, 'post_viewing_24h')}
                      >
                        <MessageCircle size={13} /> 24-hr follow-up
                      </Button>
                    </div>
                  </li>
                );
              })}
            </ol>
          </section>
        );
      })}

      {templates.length === 0 && (
        <Notice tone="warn">
          No WhatsApp templates found — the follow-up buttons will open with an empty message.
        </Notice>
      )}

      <WhatsAppModal target={waTarget} onClose={() => setWaTarget(null)} />
    </div>
  );
}
