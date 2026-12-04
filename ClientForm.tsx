'use client';

/**
 * components/ClientForm.tsx
 * ---------------------------------------------------------------------------
 * Screen 3 — the full structured Add / Edit Client form, in three collapsible
 * sections:
 *   1. Basic & PDPA details
 *   2. Property & MOP / SSD  (with a live exit-date + 9/6/3m preview)
 *   3. Insurance & family milestones (ANB, SRS, policies, dependants)
 *
 * The preview box is the point of the whole screen: the agent sees the exact
 * calculated exit date and the three alert dates the moment they enter a key
 * collection date, so a wrong date is caught before it becomes a wrong
 * follow-up twelve months later.
 * ---------------------------------------------------------------------------
 */

import { useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { CalendarCheck2, Loader2, ShieldCheck, Trash2 } from 'lucide-react';
import {
  Button, Chip, Collapsible, Field, Notice, PillGroup, Segmented,
} from '@/components/ui/primitives';
import FamilyRepeater, { type FamilyRow } from '@/components/FamilyRepeater';
import { useStore } from '@/lib/store';
import {
  LEAD_SOURCES, LIFE_STAGE_TAGS, POLICY_TYPES, PROPERTY_CATEGORY_OPTIONS,
  REGULATORY_DISCLAIMER, SSD_4YR_EFFECTIVE_FROM,
  ageNextBirthday, computeExitDate, formatSgDate, formatSgStamp, isIsoDate,
  isSrsWindow, propertyMilestones, srsDeadline, suggestSsdRegime, todaySg,
} from '@/utils/sgRules';
import { normaliseSgMobile } from '@/utils/whatsapp';
import type {
  ClientTrack, FamilyMember, Lead, LeadSourceDb, PropertyCategoryDb, SsdRegimeDb,
} from '@/types/database';

interface FormState {
  full_name: string;
  phone: string;
  email: string;
  client_track: ClientTrack;
  pdpa_consent: boolean;
  source: LeadSourceDb | '';
  event_tag: string;
  life_stage_tags: string[];
  notes: string;
  next_follow_up: string;

  property_category: PropertyCategoryDb;
  estate_name: string;
  block_unit: string;
  key_or_otp_date: string;
  ssd_regime_sel: SsdRegimeDb;
  manual_exit_date: string;

  dob: string;
  srs_eligible: boolean;
  policies_held: string[];
}

function toForm(lead: Lead | null): FormState {
  if (!lead) {
    return {
      full_name: '', phone: '', email: '', client_track: 'property',
      pdpa_consent: false, source: '', event_tag: '', life_stage_tags: [],
      notes: '', next_follow_up: '',
      property_category: 'none', estate_name: '', block_unit: '',
      key_or_otp_date: '', ssd_regime_sel: 'none', manual_exit_date: '',
      dob: '', srs_eligible: false, policies_held: [],
    };
  }
  return {
    full_name: lead.full_name,
    phone: lead.phone_e164 ? normaliseSgMobile(lead.phone_e164).pretty ?? '' : '',
    email: lead.email ?? '',
    client_track: lead.client_track,
    pdpa_consent: lead.pdpa_consent,
    source: lead.source ?? '',
    event_tag: lead.event_tag ?? '',
    life_stage_tags: lead.life_stage_tags,
    notes: lead.notes,
    next_follow_up: lead.next_follow_up ?? '',
    property_category: lead.property_category,
    estate_name: lead.estate_name ?? '',
    block_unit: lead.block_unit ?? '',
    key_or_otp_date: lead.key_or_otp_date ?? '',
    ssd_regime_sel: lead.ssd_regime_sel,
    manual_exit_date: lead.manual_exit_date ?? '',
    dob: lead.dob ?? '',
    srs_eligible: lead.srs_eligible,
    policies_held: lead.policies_held,
  };
}

export default function ClientForm({
  lead, familyMembers,
}: { lead?: Lead | null; familyMembers?: FamilyMember[] }) {
  const router = useRouter();
  const { saveLead, archiveLead, writePdpaLog } = useStore();
  const today = todaySg();

  const [form, setForm] = useState<FormState>(() => toForm(lead ?? null));
  const [family, setFamily] = useState<FamilyRow[]>(
    () => (familyMembers ?? []).map((f) => ({
      id: f.id, relationship: f.relationship, name: f.name, dob: f.dob ?? '',
    })),
  );
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const set = <K extends keyof FormState>(key: K, value: FormState[K]) =>
    setForm((f) => ({ ...f, [key]: value }));

  const isPrivate = form.property_category === 'private_residential';
  const hasProperty = form.property_category !== 'none';
  const showInsurance = form.client_track !== 'property';

  const phoneCheck = useMemo(() => normaliseSgMobile(form.phone), [form.phone]);

  // ------------------------------------------------- live exit-date preview
  const exit = useMemo(
    () => computeExitDate({
      propertyCategory: form.property_category,
      keyOrOtpDate: form.key_or_otp_date || null,
      ssdRegime: form.ssd_regime_sel,
      manualExitDate: form.manual_exit_date || null,
    }),
    [form.property_category, form.key_or_otp_date, form.ssd_regime_sel, form.manual_exit_date],
  );
  const alerts = useMemo(
    () => propertyMilestones(exit, { estate: form.estate_name, block: form.block_unit }),
    [exit, form.estate_name, form.block_unit],
  );

  const anb = useMemo(
    () => (isIsoDate(form.dob) ? ageNextBirthday(form.dob, today) : null),
    [form.dob, today],
  );

  /** Suggest the SSD regime from the purchase date, but let the agent override. */
  const suggestedRegime = suggestSsdRegime(form.key_or_otp_date || null);
  const regimeMismatch =
    isPrivate && form.ssd_regime_sel !== 'none' && suggestedRegime !== 'none' &&
    form.ssd_regime_sel !== suggestedRegime;

  const nameOk = form.full_name.trim().length > 1;
  const phoneOk = form.phone.trim() === '' || phoneCheck.ok;
  const canSave = nameOk && phoneOk && !saving;

  const handleCategoryChange = (category: PropertyCategoryDb) => {
    setForm((f) => ({
      ...f,
      property_category: category,
      // The DB CHECK requires an SSD regime iff the property is private.
      ssd_regime_sel:
        category === 'private_residential'
          ? (f.ssd_regime_sel !== 'none' ? f.ssd_regime_sel : suggestSsdRegime(f.key_or_otp_date || null) || 'ssd_4yr')
          : 'none',
    }));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canSave) return;
    setSaving(true); setError(null);
    try {
      const consentJustGiven = form.pdpa_consent && !lead?.pdpa_consent;
      const saved = await saveLead(
        {
          id: lead?.id,
          full_name: form.full_name.trim(),
          phone_e164: phoneCheck.ok ? phoneCheck.e164 : null,
          email: form.email.trim() || null,
          client_track: form.client_track,
          life_stage_tags: form.life_stage_tags,
          notes: form.notes.trim(),
          next_follow_up: form.next_follow_up || null,
          pdpa_consent: form.pdpa_consent,
          pdpa_consent_at: form.pdpa_consent
            ? (lead?.pdpa_consent_at ?? new Date().toISOString())
            : null,
          source: form.source || null,
          event_tag: form.event_tag.trim() || null,
          property_category: form.property_category,
          estate_name: form.estate_name.trim() || null,
          block_unit: form.block_unit.trim() || null,
          key_or_otp_date: form.key_or_otp_date || null,
          ssd_regime_sel: form.ssd_regime_sel,
          manual_exit_date: form.manual_exit_date || null,
          dob: form.dob || null,
          srs_eligible: form.srs_eligible,
          policies_held: form.policies_held,
        },
        family.map((f) => ({
          id: f.id, relationship: f.relationship, name: f.name, dob: f.dob || null,
        })),
      );

      await writePdpaLog({
        action: lead?.id ? 'lead_updated' : 'lead_created',
        leadId: saved.id,
        consent: form.pdpa_consent,
        channel: 'in_app',
        payload: { consent_newly_obtained: consentJustGiven, source: form.source || null },
      });

      router.push(`/leads/${saved.id}`);
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save this client.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      {/* ===================== 1. BASIC & PDPA DETAILS ===================== */}
      <Collapsible
        title="1. Basic & PDPA details"
        subtitle="Who they are and your lawful basis for contacting them"
        defaultOpen
        badge={form.pdpa_consent
          ? <Chip tone="mint"><ShieldCheck size={11} /> Consent on file</Chip>
          : <Chip tone="urgent">No consent</Chip>}
      >
        <Field label="Full name" required htmlFor="c-name" error={!nameOk && form.full_name ? 'Enter the full name' : null}>
          <input
            id="c-name" className="field-input" value={form.full_name}
            onChange={(e) => set('full_name', e.target.value)}
            placeholder="Darren Lim Wei Jie" autoComplete="off"
          />
        </Field>

        <div className="grid gap-4 sm:grid-cols-2">
          <Field
            label="WhatsApp number"
            htmlFor="c-phone"
            error={form.phone && !phoneCheck.ok ? phoneCheck.error : null}
            hint={phoneCheck.ok ? `Will dial ${phoneCheck.pretty}` : '8 digits starting 8 or 9'}
          >
            <div className="flex items-center gap-2">
              <span className="shrink-0 rounded-lg border border-paper-line bg-paper px-3 py-2.5 text-sm font-semibold text-ink-faint">
                +65
              </span>
              <input
                id="c-phone" className="field-input" inputMode="tel" value={form.phone}
                onChange={(e) => set('phone', e.target.value)} placeholder="9123 4567"
              />
            </div>
          </Field>

          <Field label="Email" hint="Optional" htmlFor="c-email">
            <input
              id="c-email" type="email" className="field-input" value={form.email}
              onChange={(e) => set('email', e.target.value)} placeholder="darren@example.sg"
            />
          </Field>
        </div>

        <Field label="Client type">
          <Segmented<ClientTrack>
            name="Client type"
            value={form.client_track}
            onChange={(v) => set('client_track', v)}
            options={[
              { value: 'property', label: 'Property' },
              { value: 'insurance', label: 'Insurance' },
              { value: 'both', label: 'Both' },
            ]}
          />
        </Field>

        <Field label="Life stage / tag">
          <PillGroup
            values={form.life_stage_tags}
            options={LIFE_STAGE_TAGS}
            onToggle={(tag) => set(
              'life_stage_tags',
              form.life_stage_tags.includes(tag)
                ? form.life_stage_tags.filter((t) => t !== tag)
                : [...form.life_stage_tags, tag],
            )}
          />
        </Field>

        <div className="space-y-3 rounded-lg border-2 border-wa/25 bg-wa/5 p-3.5">
          <label className="flex cursor-pointer gap-2.5">
            <input
              type="checkbox" className="mt-0.5 h-4 w-4 shrink-0 accent-wa-dark"
              checked={form.pdpa_consent}
              onChange={(e) => set('pdpa_consent', e.target.checked)}
            />
            <span className="text-xs leading-relaxed text-ink-soft">
              <strong>PDPA consent obtained</strong> — the client agreed to WhatsApp / call
              follow-up for the purposes discussed.
            </span>
          </label>

          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Source" htmlFor="c-source">
              <select
                id="c-source" className="field-input" value={form.source}
                onChange={(e) => set('source', e.target.value as LeadSourceDb | '')}
              >
                <option value="">Not recorded</option>
                {LEAD_SOURCES.map((s) => (
                  <option key={s.value} value={s.value}>{s.label}</option>
                ))}
              </select>
            </Field>

            <Field label="Event / referral name" htmlFor="c-event">
              <input
                id="c-event" className="field-input" value={form.event_tag}
                onChange={(e) => set('event_tag', e.target.value)}
                placeholder="Suntec Wealth Expo"
              />
            </Field>
          </div>

          {lead?.pdpa_consent_at && (
            <p className="font-mono text-[11px] text-ink-faint">
              Consent recorded {formatSgStamp(lead.pdpa_consent_at)}
            </p>
          )}
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Next follow-up" htmlFor="c-followup">
            <input
              id="c-followup" type="date" className="field-input" value={form.next_follow_up}
              onChange={(e) => set('next_follow_up', e.target.value)}
            />
          </Field>
        </div>

        <Field label="Notes" htmlFor="c-notes">
          <textarea
            id="c-notes" className="field-input min-h-[90px] resize-y" value={form.notes}
            onChange={(e) => set('notes', e.target.value)}
            placeholder="What they want, budget, constraints, who else is involved…"
          />
        </Field>

        {lead?.raw_transcript && (
          <Notice tone="neutral">
            <strong>Original voice note:</strong> &ldquo;{lead.raw_transcript}&rdquo;
          </Notice>
        )}
      </Collapsible>

      {/* ============== 2. PROPERTY & MOP / SSD ============== */}
      <Collapsible
        title="2. Property & MOP / SSD"
        subtitle="Drives the automatic 9, 6 and 3-month milestone alerts"
        defaultOpen={hasProperty}
        badge={exit.exitDate ? <Chip tone="calm">{exit.label}</Chip> : undefined}
      >
        <Field label="Property category" htmlFor="c-category">
          <select
            id="c-category" className="field-input" value={form.property_category}
            onChange={(e) => handleCategoryChange(e.target.value as PropertyCategoryDb)}
          >
            {PROPERTY_CATEGORY_OPTIONS.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}{o.hint ? ` [${o.hint}]` : ''}
              </option>
            ))}
          </select>
          <p className="field-hint">
            {PROPERTY_CATEGORY_OPTIONS.find((o) => o.value === form.property_category)?.detail}
          </p>
        </Field>

        {hasProperty && (
          <>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Estate / project name" htmlFor="c-estate">
                <input
                  id="c-estate" className="field-input" value={form.estate_name}
                  onChange={(e) => set('estate_name', e.target.value)}
                  placeholder="Tampines GreenRidges"
                />
              </Field>
              <Field label="Block & unit / street" htmlFor="c-block">
                <input
                  id="c-block" className="field-input" value={form.block_unit}
                  onChange={(e) => set('block_unit', e.target.value)}
                  placeholder="Blk 612A #11-123"
                />
              </Field>
            </div>

            <Field
              label={isPrivate ? 'OTP exercise / purchase date' : 'Key collection date'}
              htmlFor="c-keydate"
              required
              hint={isPrivate
                ? 'The date of purchase/acquisition IRAS uses to run the SSD holding period'
                : 'MOP runs from the date keys were collected'}
            >
              <input
                id="c-keydate" type="date" className="field-input" value={form.key_or_otp_date}
                onChange={(e) => {
                  const date = e.target.value;
                  setForm((f) => ({
                    ...f,
                    key_or_otp_date: date,
                    // Only auto-switch the regime if the agent hasn't overridden it.
                    ssd_regime_sel:
                      f.property_category === 'private_residential' && date
                        ? suggestSsdRegime(date)
                        : f.ssd_regime_sel,
                  }));
                }}
              />
            </Field>

            {isPrivate && (
              <Field
                label="SSD regime"
                htmlFor="c-regime"
                hint={`The 4-year regime applies to residential property purchased on or after ${formatSgDate(SSD_4YR_EFFECTIVE_FROM)}.`}
              >
                <select
                  id="c-regime" className="field-input" value={form.ssd_regime_sel}
                  onChange={(e) => set('ssd_regime_sel', e.target.value as SsdRegimeDb)}
                >
                  <option value="ssd_4yr">Bought on/after 4 Jul 2025 [4-Yr · 16/12/8/4%]</option>
                  <option value="ssd_3yr">Bought 11 Mar 2017 – 3 Jul 2025 [3-Yr · 12/8/4%]</option>
                </select>
                {regimeMismatch && (
                  <p className="field-error">
                    The purchase date you entered suggests the{' '}
                    {suggestedRegime === 'ssd_4yr' ? '4-year' : '3-year'} regime. Keep your
                    override only if you know the acquisition date differs (e.g. an earlier OTP).
                  </p>
                )}
              </Field>
            )}

            <Field
              label="Manual exit date override"
              htmlFor="c-override"
              hint="Only when an approved whole-flat rental period pushed MOP completion out"
            >
              <input
                id="c-override" type="date" className="field-input" value={form.manual_exit_date}
                onChange={(e) => set('manual_exit_date', e.target.value)}
              />
            </Field>

            {/* ---------------------- LIVE PREVIEW ---------------------- */}
            <div className="rounded-xl2 border-2 border-calm/25 bg-calm/5 p-4">
              <div className="flex items-center gap-2">
                <CalendarCheck2 size={15} className="text-calm" />
                <h4 className="text-xs font-extrabold uppercase tracking-wide text-calm">
                  Calculated exit date
                </h4>
                {exit.isOverridden && <Chip tone="warn">Manual override</Chip>}
              </div>

              {exit.exitDate ? (
                <>
                  <p className="mt-2 text-2xl font-extrabold leading-none text-ink">
                    {formatSgDate(exit.exitDate)}
                  </p>
                  <p className="mt-1.5 text-[11px] leading-relaxed text-ink-faint">{exit.basis}</p>

                  <div className="mt-3 grid gap-2 sm:grid-cols-3">
                    {alerts.map((a) => (
                      <div key={a.kind} className="rounded-lg bg-white px-3 py-2">
                        <p className="text-[10px] font-bold uppercase tracking-wide text-ink-faint">
                          {a.monthsBefore} months prior
                        </p>
                        <p className="mt-0.5 text-xs font-bold text-ink">{formatSgDate(a.dueDate)}</p>
                        <p className="mt-0.5 text-[10px] leading-tight text-ink-faint">
                          {a.monthsBefore === 9 ? 'Early financial & upgrade chat'
                            : a.monthsBefore === 6 ? 'Block caveats & valuation'
                            : 'Pre-marketing & timeline'}
                        </p>
                      </div>
                    ))}
                  </div>
                </>
              ) : (
                <p className="mt-2 text-xs text-ink-faint">
                  Enter a {isPrivate ? 'purchase' : 'key collection'} date to see the exit date and
                  the three alert dates.
                </p>
              )}
            </div>
          </>
        )}
      </Collapsible>

      {/* ============== 3. INSURANCE & FAMILY MILESTONES ============== */}
      <Collapsible
        title="3. Insurance & family milestones"
        subtitle="ANB urgency, the SRS window and dependant age triggers"
        defaultOpen={showInsurance}
        badge={anb?.isUrgent ? <Chip tone="warn">ANB in {anb.daysUntilNextBirthday}d</Chip> : undefined}
      >
        <div className="grid gap-4 sm:grid-cols-2">
          <Field
            label="Client date of birth"
            htmlFor="c-dob"
            hint={anb
              ? `Age ${anb.currentAge} now · ANB ${anb.ageNextBirthday} on ${formatSgDate(anb.nextBirthday)} (${anb.daysUntilNextBirthday}d)`
              : 'Switches on Age Next Birthday premium alerts'}
          >
            <input
              id="c-dob" type="date" className="field-input" value={form.dob} max={today}
              onChange={(e) => set('dob', e.target.value)}
            />
          </Field>
        </div>

        {anb?.isUrgent && (
          <Notice tone="warn">
            <strong>Premium increase urgency.</strong> ANB turns {anb.ageNextBirthday} in{' '}
            {anb.daysUntilNextBirthday} days — this client is already on your Action Radar.
          </Notice>
        )}

        <label className="flex cursor-pointer gap-2.5 rounded-lg border border-paper-line bg-paper p-3">
          <input
            type="checkbox" className="mt-0.5 h-4 w-4 shrink-0 accent-wa-dark"
            checked={form.srs_eligible}
            onChange={(e) => set('srs_eligible', e.target.checked)}
          />
          <span className="text-xs leading-relaxed text-ink-soft">
            <strong>High income / SRS tax relief eligible</strong> — queues this client every
            1 Nov – 31 Dec for the year-end contribution push.
            {form.srs_eligible && (
              <span className="mt-1 block text-[11px] text-ink-faint">
                {isSrsWindow(today)
                  ? `Window is open now — deadline ${formatSgDate(srsDeadline(today))}.`
                  : `Next window opens 1 Nov, deadline ${formatSgDate(srsDeadline(today))}.`}
              </span>
            )}
          </span>
        </label>

        <Field label="Existing policies held">
          <PillGroup
            values={form.policies_held}
            options={POLICY_TYPES}
            onToggle={(p) => set(
              'policies_held',
              form.policies_held.includes(p)
                ? form.policies_held.filter((x) => x !== p)
                : [...form.policies_held, p],
            )}
          />
        </Field>

        <Field label="Spouse & children">
          <FamilyRepeater rows={family} onChange={setFamily} />
        </Field>
      </Collapsible>

      <Notice tone="neutral">{REGULATORY_DISCLAIMER}</Notice>

      {error && <Notice tone="urgent">{error}</Notice>}

      {/* Sticky action bar so Save is always reachable on a long mobile form. */}
      <div className="sticky bottom-20 z-20 flex gap-2 rounded-xl2 border border-paper-line bg-white/95 p-3 shadow-card backdrop-blur md:bottom-4">
        <Button type="submit" variant="wa" full disabled={!canSave}>
          {saving ? <><Loader2 size={16} className="animate-spin" /> Saving…</>
            : lead?.id ? 'Save changes' : 'Create client'}
        </Button>
        {lead?.id && (
          <Button
            type="button"
            variant="danger"
            onClick={async () => {
              if (!window.confirm(`Archive ${lead.full_name}? They will drop off your radar.`)) return;
              await archiveLead(lead.id);
              router.push('/leads');
            }}
          >
            <Trash2 size={15} />
          </Button>
        )}
      </div>
    </form>
  );
}
