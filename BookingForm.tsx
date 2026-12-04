'use client';

/**
 * components/BookingForm.tsx
 * ---------------------------------------------------------------------------
 * The public, no-login co-broke booking form at /book/[slug].
 *
 * Security shape:
 *   - Reads come from two SECURITY DEFINER views (`public_listings`,
 *     `public_viewing_slots`) that expose availability only. A visiting agent
 *     can never see who booked the other slots, their CEA number or phone.
 *   - The write goes through the `book_viewing_slot` RPC, which re-validates
 *     every field server-side and takes a row lock, so two agents tapping the
 *     same slot cannot both win.
 *   - In demo mode (no Supabase keys) the same flow runs against in-memory data.
 * ---------------------------------------------------------------------------
 */

import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle, BadgeCheck, Check, Loader2, MapPin, ShieldCheck, ShieldQuestion,
} from 'lucide-react';
import { Button, Chip, Field, Notice, cx } from '@/components/ui/primitives';
import { createClient, isSupabaseConfigured } from '@/utils/supabase/client';
import {
  FINANCING_OPTIONS, formatSgDate, formatSgTime, formatSgd, isValidCea,
  normaliseCea, toSgDate,
} from '@/utils/sgRules';
import { normaliseSgMobile } from '@/utils/whatsapp';
import { CEA_REGISTER_URL, type CeaVerification } from '@/utils/cea';
import type {
  BookSlotResult, FinancingReadiness, PublicListing, PublicViewingSlot,
} from '@/types/database';

const RPC_ERRORS: Record<string, string> = {
  name_required: 'Please enter your name.',
  cea_invalid: 'That CEA registration number does not look right (e.g. R012345A).',
  phone_invalid: 'Enter a valid Singapore mobile — 8 digits starting with 8 or 9.',
  financing_invalid: 'Please select your buyer’s financing readiness.',
  slot_not_found: 'That slot no longer exists. Pick another time.',
  slot_taken: 'Someone just took that slot. Pick another time.',
  slot_past: 'That slot has already passed. Pick another time.',
  listing_closed: 'This listing is no longer accepting viewings.',
  cea_not_found:
    'That registration number is not in the CEA public register, so the booking was not taken. '
    + 'Check the number and try again, or contact the marketing agent directly.',
  cea_expired: 'That CEA registration has lapsed, so the booking was not taken.',
  cea_malformed: 'That is not a valid CEA registration number.',
  rate_limited: 'Too many attempts from this connection. Please try again shortly.',
  not_configured: 'Bookings are not fully configured on this deployment yet.',
  rpc_failed: 'Something went wrong saving the booking. Please try again.',
};

export default function BookingForm({
  listing, initialSlots, demo,
}: {
  listing: PublicListing;
  initialSlots: PublicViewingSlot[];
  demo: boolean;
}) {
  const [slots, setSlots] = useState(initialSlots);
  const [selected, setSelected] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [ceaInput, setCeaInput] = useState('');
  const [agency, setAgency] = useState('');
  const [phone, setPhone] = useState('');
  const [financing, setFinancing] = useState<FinancingReadiness | ''>('');
  const [notes, setNotes] = useState('');

  const [cea, setCeaVerification] = useState<CeaVerification | null>(null);
  const [ceaChecking, setCeaChecking] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmed, setConfirmed] = useState<{ startsAt: string; endsAt: string } | null>(null);

  const now = Date.now();

  // Group the available slots by day.
  const byDate = useMemo(() => {
    const map = new Map<string, PublicViewingSlot[]>();
    for (const s of slots) {
      if (new Date(s.starts_at).getTime() < now) continue;   // hide the past
      const d = toSgDate(s.starts_at);
      map.set(d, [...(map.get(d) ?? []), s]);
    }
    for (const list of map.values()) list.sort((a, b) => a.starts_at.localeCompare(b.starts_at));
    return [...map.entries()].sort(([a], [b]) => a.localeCompare(b));
  }, [slots, now]);

  const openCount = byDate.flatMap(([, s]) => s).filter((s) => !s.is_taken).length;
  const slotMinutes = useMemo(() => {
    const first = slots[0];
    if (!first) return 20;
    return Math.round(
      (new Date(first.ends_at).getTime() - new Date(first.starts_at).getTime()) / 60000,
    );
  }, [slots]);

  // Refresh availability periodically so a busy roadshow link stays accurate.
  useEffect(() => {
    if (demo || !isSupabaseConfigured() || confirmed) return;
    const interval = setInterval(() => {
      void createClient()
        .from('public_viewing_slots')
        .select('*')
        .eq('listing_id', listing.id)
        .then(({ data }) => { if (data) setSlots(data as PublicViewingSlot[]); });
    }, 30_000);
    return () => clearInterval(interval);
  }, [demo, listing.id, confirmed]);

  // Debounced lookup against the CEA public register. Runs as soon as the
  // number is the right shape, so the visiting agent sees the registered name
  // before they submit rather than after.
  const ceaAbort = useRef<AbortController | null>(null);
  useEffect(() => {
    const value = normaliseCea(ceaInput);
    if (!isValidCea(value)) { setCeaVerification(null); setCeaChecking(false); return; }

    const timer = setTimeout(async () => {
      ceaAbort.current?.abort();
      const controller = new AbortController();
      ceaAbort.current = controller;
      setCeaChecking(true);
      try {
        const res = await fetch(
          `/api/cea-verify?no=${encodeURIComponent(value)}&name=${encodeURIComponent(name)}`,
          { signal: controller.signal },
        );
        if (!res.ok) { setCeaVerification(null); return; }
        setCeaVerification((await res.json()) as CeaVerification);
      } catch {
        // Aborted or offline — leave it unverified rather than showing an error.
        setCeaVerification(null);
      } finally {
        setCeaChecking(false);
      }
    }, 500);

    return () => clearTimeout(timer);
  }, [ceaInput, name]);

  const phoneCheck = normaliseSgMobile(phone);
  const ceaOk = isValidCea(ceaInput);
  // A definitive register failure blocks, but only when the listing asks for
  // it. An unreachable register (`unavailable`) never blocks a real agent.
  const ceaBlocks =
    listing.require_cea_verification &&
    (cea?.status === 'not_found' || cea?.status === 'expired' || cea?.status === 'malformed');

  const canSubmit =
    Boolean(selected) && name.trim().length > 1 && ceaOk && phoneCheck.ok &&
    financing !== '' && !submitting && !ceaChecking && !ceaBlocks;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canSubmit || !selected) return;
    setSubmitting(true); setError(null);

    const slot = slots.find((s) => s.id === selected);

    // ---- demo mode: simulate the RPC against in-memory state -------------
    if (demo || !isSupabaseConfigured()) {
      await new Promise((r) => setTimeout(r, 450));
      if (!slot || slot.is_taken) {
        setError(RPC_ERRORS.slot_taken);
        setSubmitting(false);
        return;
      }
      setSlots((prev) => prev.map((s) => (s.id === selected ? { ...s, is_taken: true } : s)));
      setConfirmed({ startsAt: slot.starts_at, endsAt: slot.ends_at });
      setSubmitting(false);
      return;
    }

    try {
      // Always through the server: it re-checks the CEA register and calls the
      // booking RPC with the service role. The browser has no EXECUTE on that
      // RPC, so a forged "verified" flag is not possible.
      const res = await fetch('/api/book', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          slot_id: selected,
          agent_name: name.trim(),
          cea_no: normaliseCea(ceaInput),
          agency: agency.trim() || null,
          phone: phoneCheck.e164,
          financing,
          notes: notes.trim() || null,
        }),
      });
      const result = (await res.json()) as BookSlotResult & { message?: string };

      if (!result?.ok) {
        setError(
          RPC_ERRORS[result?.error ?? ''] ??
          result?.message ??
          'Could not book that slot. Please try again.',
        );
        // Re-read availability so the grid reflects reality after a race.
        const { data: fresh } = await createClient()
          .from('public_viewing_slots').select('*').eq('listing_id', listing.id);
        if (fresh) setSlots(fresh as PublicViewingSlot[]);
        return;
      }
      setConfirmed({ startsAt: result.starts_at, endsAt: result.ends_at });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Network error — please try again.');
    } finally {
      setSubmitting(false);
    }
  };

  // ======================================================= confirmation ===
  if (confirmed) {
    return (
      <div className="card p-6 text-center">
        <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-wa/15">
          <Check size={26} className="text-wa-dark" />
        </div>
        <h2 className="mt-3 text-base font-extrabold text-ink">Viewing confirmed</h2>
        <p className="mt-1 text-sm font-bold text-wa-ink">
          {formatSgDate(toSgDate(confirmed.startsAt))} ·{' '}
          {formatSgTime(confirmed.startsAt)} – {formatSgTime(confirmed.endsAt)}
        </p>
        <p className="mt-3 text-xs leading-relaxed text-ink-faint">
          {listing.project_name}
          {listing.block_street ? ` · ${listing.block_street}` : ''}
          <br />
          {listing.agent_name} will WhatsApp you a confirmation about two hours before, and follow
          up the next day for your buyer&rsquo;s feedback.
        </p>
        <p className="mt-4 text-[11px] text-ink-faint/80">
          Booked under {name.trim()} · CEA {normaliseCea(ceaInput)}
          {agency.trim() ? ` · ${agency.trim()}` : ''}
        </p>
      </div>
    );
  }

  // ============================================================== form ====
  return (
    <form onSubmit={handleSubmit} className="space-y-5">
      {/* ------------------------------------------- property summary --- */}
      <section className="card p-4">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h1 className="text-base font-extrabold tracking-tight text-ink">
              {listing.project_name}
            </h1>
            {listing.block_street && (
              <p className="mt-1 flex items-center gap-1 text-xs text-ink-faint">
                <MapPin size={12} className="shrink-0" /> {listing.block_street}
              </p>
            )}
            {listing.property_type && (
              <p className="mt-0.5 text-xs text-ink-faint">{listing.property_type}</p>
            )}
          </div>
          {listing.asking_price != null && (
            <p className="shrink-0 text-base font-extrabold text-ink">
              {formatSgd(listing.asking_price)}
            </p>
          )}
        </div>

        <div className="mt-3 flex flex-wrap gap-1.5">
          <Chip tone="mint">{listing.cobroke_note}</Chip>
          <Chip tone="neutral">{slotMinutes}-min slots</Chip>
          <Chip tone={openCount ? 'calm' : 'urgent'}>
            {openCount} slot{openCount === 1 ? '' : 's'} available
          </Chip>
        </div>

        <p className="mt-3 border-t border-paper-line pt-3 text-[11px] text-ink-faint">
          Marketing agent: <strong className="text-ink-soft">{listing.agent_name}</strong>
          {listing.agent_agency ? ` · ${listing.agent_agency}` : ''}
          {listing.agent_cea_no ? ` · CEA ${listing.agent_cea_no}` : ''}
        </p>
      </section>

      {/* ------------------------------------------------ slot picker --- */}
      <section>
        <h2 className="field-label">Select your {slotMinutes}-minute viewing slot *</h2>

        {byDate.length === 0 ? (
          <Notice tone="warn">
            No upcoming viewing slots are open for this listing. WhatsApp {listing.agent_name}{' '}
            directly to arrange a time.
          </Notice>
        ) : (
          <div className="space-y-4">
            {byDate.map(([date, daySlots]) => (
              <div key={date}>
                <p className="mb-2 text-xs font-bold text-ink-soft">{formatSgDate(date)}</p>
                <div className="grid grid-cols-3 gap-2 sm:grid-cols-4">
                  {daySlots.map((slot) => {
                    const isSelected = selected === slot.id;
                    return (
                      <button
                        key={slot.id}
                        type="button"
                        disabled={slot.is_taken}
                        aria-pressed={isSelected}
                        onClick={() => { setSelected(slot.id); setError(null); }}
                        className={cx(
                          'rounded-lg border px-2 py-2.5 text-xs font-bold transition',
                          slot.is_taken
                            ? 'cursor-not-allowed border-paper-line bg-paper text-ink-faint/50 line-through'
                            : isSelected
                              ? 'border-wa-dark bg-wa text-white shadow-sm'
                              : 'border-paper-line bg-white text-ink-soft hover:border-wa-dark hover:bg-wa/5',
                        )}
                      >
                        {formatSgTime(slot.starts_at)}
                        <span className="mt-0.5 block text-[9px] font-semibold uppercase tracking-wide opacity-70">
                          {slot.is_taken ? 'Taken' : 'Open'}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* ------------------------------------------- buyer agent fields --- */}
      <section className="card space-y-4 p-4">
        <h2 className="text-sm font-bold text-ink">Your details</h2>

        {listing.require_cea_verification && (
          <Notice tone="neutral">
            Your CEA registration number is checked against the{' '}
            <a
              href={CEA_REGISTER_URL} target="_blank" rel="noopener noreferrer"
              className="font-semibold underline underline-offset-2"
            >
              CEA public register
            </a>{' '}
            before the slot is held. This keeps the link usable by real agents only.
          </Notice>
        )}

        <Field label="Buyer agent name" required htmlFor="b-name">
          <input
            id="b-name" className="field-input" value={name} autoComplete="name"
            onChange={(e) => setName(e.target.value)} placeholder="Jasmine Toh"
          />
        </Field>

        <div className="grid gap-4 sm:grid-cols-2">
          <Field
            label="CEA registration number"
            required
            htmlFor="b-cea"
            error={ceaInput && !ceaOk ? 'Format: one letter, 6 digits, one letter (e.g. R012345A)' : null}
            hint={ceaOk ? undefined : 'e.g. R012345A or P015022G'}
          >
            <input
              id="b-cea" className="field-input uppercase" value={ceaInput} maxLength={10}
              onChange={(e) => setCeaInput(e.target.value.toUpperCase())} placeholder="R012345A"
            />
          </Field>

          {/* Live result from the CEA public register. */}
          <div className="sm:col-span-2 -mt-2">
            {ceaChecking ? (
              <p className="flex items-center gap-1.5 text-[11px] font-medium text-ink-faint">
                <Loader2 size={12} className="animate-spin" /> Checking the CEA public register…
              </p>
            ) : cea?.status === 'verified' ? (
              <div className={cx(
                'rounded-lg border px-3 py-2.5 text-[11px] leading-relaxed',
                cea.nameMatch === 'mismatch'
                  ? 'border-warn/30 bg-warn/5 text-warn'
                  : 'border-mint/30 bg-mint/5 text-mint',
              )}>
                <p className="flex items-center gap-1.5 font-bold">
                  {cea.nameMatch === 'mismatch'
                    ? <><AlertTriangle size={12} /> Registered to a different name</>
                    : <><BadgeCheck size={12} /> Verified against the CEA register</>}
                </p>
                <p className="mt-1 text-ink-soft">
                  <strong>{cea.registeredName}</strong>
                  {cea.registeredAgency ? ` · ${cea.registeredAgency}` : ''}
                </p>
                {cea.nameMatch === 'mismatch' && (
                  <p className="mt-1 text-ink-faint">
                    The marketing agent will see the registered name above, not the name typed here.
                  </p>
                )}
              </div>
            ) : cea?.status === 'not_found' || cea?.status === 'expired' ? (
              <div className="rounded-lg border border-urgent/30 bg-urgent/5 px-3 py-2.5 text-[11px] leading-relaxed text-urgent">
                <p className="flex items-center gap-1.5 font-bold">
                  <AlertTriangle size={12} />
                  {cea.status === 'expired' ? 'Registration lapsed' : 'Not in the CEA register'}
                </p>
                <p className="mt-1 text-ink-soft">{cea.message}</p>
                <a
                  href={CEA_REGISTER_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="mt-1 inline-block font-semibold underline underline-offset-2"
                >
                  Check the public register
                </a>
              </div>
            ) : cea?.status === 'unavailable' ? (
              <p className="flex items-start gap-1.5 text-[11px] leading-relaxed text-ink-faint">
                <ShieldQuestion size={12} className="mt-0.5 shrink-0" />
                The CEA register could not be reached, so this was not verified. You can still
                book — it will show as unverified to the marketing agent.
              </p>
            ) : null}
          </div>

          <Field label="Agency name" htmlFor="b-agency">
            <input
              id="b-agency" className="field-input" value={agency} list="sg-agencies"
              onChange={(e) => setAgency(e.target.value)} placeholder="PropNex"
            />
            <datalist id="sg-agencies">
              {['PropNex', 'ERA Realty', 'Huttons Asia', 'OrangeTee & Tie', 'SRI', 'Singapore Realtors Inc', 'Knight Frank', 'Savills', 'List Sotheby’s'].map((a) => (
                <option key={a} value={a} />
              ))}
            </datalist>
          </Field>
        </div>

        <Field
          label="Your WhatsApp number"
          required
          htmlFor="b-phone"
          error={phone && !phoneCheck.ok ? phoneCheck.error : null}
          hint={phoneCheck.ok ? `Confirmations go to ${phoneCheck.pretty}` : '8 digits starting 8 or 9'}
        >
          <div className="flex items-center gap-2">
            <span className="shrink-0 rounded-lg border border-paper-line bg-paper px-3 py-2.5 text-sm font-semibold text-ink-faint">
              +65
            </span>
            <input
              id="b-phone" className="field-input" inputMode="tel" autoComplete="tel"
              value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="9123 4567"
            />
          </div>
        </Field>

        <Field label="Buyer financing readiness" required>
          <div className="grid gap-2 sm:grid-cols-2">
            {FINANCING_OPTIONS.map((o) => (
              <button
                key={o.value}
                type="button"
                role="radio"
                aria-checked={financing === o.value}
                onClick={() => setFinancing(o.value)}
                className={cx(
                  'rounded-lg border px-3 py-2.5 text-xs font-semibold transition',
                  financing === o.value
                    ? 'border-wa-dark bg-wa/10 text-wa-ink'
                    : 'border-paper-line bg-white text-ink-faint hover:text-ink-soft',
                )}
              >
                {o.label}
              </button>
            ))}
          </div>
          <p className="field-hint">
            The marketing agent uses this to prioritise genuinely ready buyers.
          </p>
        </Field>

        <Field label="Buyer profile / notes" hint="Optional" htmlFor="b-notes">
          <textarea
            id="b-notes" className="field-input min-h-[70px] resize-y" value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="SC family of 4, no extension needed, looking to complete by April."
          />
        </Field>
      </section>

      {error && <Notice tone="urgent">{error}</Notice>}

      {!selected && byDate.length > 0 && (
        <Notice tone="neutral">Pick a time slot above to continue.</Notice>
      )}

      {ceaBlocks && (
        <Notice tone="urgent">
          This listing only accepts bookings from a registration number found in the CEA public
          register. If you believe this is wrong — a very recent registration, for instance — WhatsApp
          the marketing agent directly and they can add you manually.
        </Notice>
      )}

      <Button type="submit" variant="wa" size="lg" full disabled={!canSubmit}>
        {submitting
          ? <><Loader2 size={18} className="animate-spin" /> Booking your slot…</>
          : 'Confirm viewing slot'}
      </Button>

      <p className="flex items-start gap-1.5 text-[11px] leading-relaxed text-ink-faint">
        <ShieldCheck size={13} className="mt-0.5 shrink-0" />
        <span>
          Your details are shared with the marketing agent for this viewing only, and are used to
          confirm the appointment and follow up on your buyer&rsquo;s feedback. Other agents&rsquo;
          bookings are never visible on this page.
        </span>
      </p>
    </form>
  );
}
