/**
 * lib/radar.ts
 * ---------------------------------------------------------------------------
 * The Action Radar derivation engine.
 *
 * DESIGN NOTE — why milestones are DERIVED, not stored:
 * The obvious design is to write 3 milestone rows per property client at save
 * time. That drifts: the agent corrects a key-collection date six months later
 * and the stored rows still point at the old dates. So instead this module
 * recomputes every due item from the lead's own data on each read, and the
 * `milestones` table is used only as a COMPLETION LEDGER — a row exists there
 * once an item has been actioned, snoozed or dismissed.
 *
 * The dashboard and /api/cron/reminders both call `buildRadar()`, so the
 * 8:30 AM digest can never disagree with what the agent sees on screen.
 * ---------------------------------------------------------------------------
 */

import {
  type IsoDate,
  type RadarGroup,
  ageNextBirthday,
  computeExitDate,
  daysBetween,
  dependentMilestones,
  exitBadge,
  formatSgDate,
  formatSgDateTime,
  isIsoDate,
  isSrsWindow,
  monthsToExit,
  propertyMilestones,
  radarGroup,
  srsDaysLeft,
  srsDeadline,
  toSgDate,
  todaySg,
} from '@/utils/sgRules';
import type {
  FamilyMember, Lead, Listing, Milestone, MilestoneKind, ViewingSlot,
} from '@/types/database';
import type { ChipTone } from '@/components/ui/primitives';

export interface RadarCard {
  /** Stable synthetic id — also the completion-ledger key. */
  id: string;
  kind: MilestoneKind;
  dueDate: IsoDate;
  /** Set for the time-sensitive viewing triggers. */
  dueAt: string | null;
  group: RadarGroup;

  /** Who to contact. */
  title: string;
  phone: string | null;
  /** The badge shown on the card, e.g. "HDB 5-Yr MOP · 6m Left". */
  badgeText: string;
  badgeTone: ChipTone;
  /** Property or policy context line. */
  context: string;
  /** Extra detail line, e.g. financing readiness on a viewing. */
  detail: string | null;

  templateKey: string;
  pdpaVerified: boolean;

  leadId: string | null;
  listingId: string | null;
  slotId: string | null;
  familyMemberId: string | null;

  /** Lower sorts first within a group. */
  priority: number;
}

export interface BuildRadarInput {
  leads: Lead[];
  family?: FamilyMember[];
  slots?: Array<ViewingSlot & { listing?: Pick<Listing, 'id' | 'project_name' | 'block_street' | 'slug'> | null }>;
  /** Completion ledger — anything resolved is filtered out. */
  completions?: Array<Pick<Milestone, 'lead_id' | 'slot_id' | 'kind' | 'due_date' | 'status'>>;
  today?: IsoDate;
  now?: Date;
  /** How far ahead to surface items. Default 60 days. */
  horizonDays?: number;
  /**
   * How far BACK an un-actioned item keeps showing as overdue. Default 45 days.
   * Without this, adding a client whose MOP was years ago floods the radar with
   * milestones that were never actionable. The later alerts for the same
   * property still fire, and the lead keeps its exit badge in the pipeline.
   */
  backfillDays?: number;
}

/** Composite key used to match a derived card against the completion ledger. */
export function completionKey(
  kind: MilestoneKind, dueDate: string, leadId: string | null, slotId: string | null,
): string {
  return `${kind}|${dueDate}|${leadId ?? '-'}|${slotId ?? '-'}`;
}

function firstName(full: string): string {
  return (full || '').trim().split(/\s+/)[0] || 'Client';
}

function toneForDue(dueDate: IsoDate, today: IsoDate): ChipTone {
  const d = daysBetween(today, dueDate);
  if (d < 0) return 'urgent';
  if (d === 0) return 'warn';
  if (d <= 7) return 'calm';
  return 'neutral';
}

const FINANCING_SHORT: Record<string, string> = {
  hfe_approved: 'HFE Ready',
  bank_ipa: 'Bank IPA Ready',
  cash_no_loan: 'Cash',
  not_assessed: 'Financing Unassessed',
};

// ===========================================================================
// buildRadar
// ===========================================================================

export function buildRadar(input: BuildRadarInput): RadarCard[] {
  const today = input.today ?? todaySg(input.now);
  const now = input.now ?? new Date();
  const horizon = input.horizonDays ?? 60;
  const backfill = input.backfillDays ?? 45;

  const resolved = new Set(
    (input.completions ?? [])
      .filter((c) => c.status === 'done' || c.status === 'dismissed' || c.status === 'snoozed')
      .map((c) => completionKey(c.kind, c.due_date, c.lead_id, c.slot_id)),
  );

  const cards: RadarCard[] = [];
  const push = (card: RadarCard) => {
    if (resolved.has(completionKey(card.kind, card.dueDate, card.leadId, card.slotId))) return;
    const ahead = daysBetween(today, card.dueDate);
    if (ahead > horizon) return;        // too far out to act on yet
    if (ahead < -backfill) return;      // stale: never actionable, don't nag
    cards.push(card);
  };

  const familyByLead = new Map<string, FamilyMember[]>();
  for (const member of input.family ?? []) {
    const list = familyByLead.get(member.lead_id) ?? [];
    list.push(member);
    familyByLead.set(member.lead_id, list);
  }

  // ------------------------------------------------------------------- leads
  for (const lead of input.leads) {
    if (lead.is_archived) continue;
    const who = firstName(lead.full_name);
    const pdpa = lead.pdpa_consent;

    // --- 1. MOP / SSD 9m, 6m, 3m ---------------------------------------
    const exit = computeExitDate({
      propertyCategory: lead.property_category,
      keyOrOtpDate: lead.key_or_otp_date,
      ssdRegime: lead.ssd_regime_sel,
      manualExitDate: lead.manual_exit_date,
    });

    if (exit.exitDate) {
      const where = [lead.block_unit, lead.estate_name].filter(Boolean).join(' ') || 'the unit';
      for (const alert of propertyMilestones(exit, {
        estate: lead.estate_name, block: lead.block_unit,
      })) {
        const monthsLeft = monthsToExit(exit.exitDate, today);
        push({
          id: `${alert.kind}:${lead.id}:${alert.dueDate}`,
          kind: alert.kind,
          dueDate: alert.dueDate,
          dueAt: null,
          group: radarGroup(alert.dueDate, today),
          title: lead.full_name,
          phone: lead.phone_e164,
          badgeText: exitBadge(exit, today) ?? exit.label,
          badgeTone: toneForDue(alert.dueDate, today),
          context: `${where} · Exit ${formatSgDate(exit.exitDate)}`,
          detail:
            alert.monthsBefore === 9 ? 'Early financial & upgrade chat'
            : alert.monthsBefore === 6 ? 'Pull block resale caveats & valuation'
            : 'Pre-marketing & timeline check',
          templateKey: alert.templateKey,
          pdpaVerified: pdpa,
          leadId: lead.id,
          listingId: null,
          slotId: null,
          familyMemberId: null,
          priority: monthsLeft !== null && monthsLeft <= 3 ? 10 : 20,
        });
      }
    }

    // --- 2. Age Next Birthday within 45 days ----------------------------
    if (lead.dob && isIsoDate(lead.dob) && lead.client_track !== 'property') {
      const anb = ageNextBirthday(lead.dob, today);
      if (anb.isUrgent) {
        push({
          id: `anb:${lead.id}:${anb.nextBirthday}`,
          kind: 'anb',
          dueDate: anb.nextBirthday,
          dueAt: null,
          group: radarGroup(anb.nextBirthday, today),
          title: lead.full_name,
          phone: lead.phone_e164,
          badgeText:
            anb.daysUntilNextBirthday === 0
              ? `ANB ${anb.ageNextBirthday} Today`
              : `ANB in ${anb.daysUntilNextBirthday} Day${anb.daysUntilNextBirthday === 1 ? '' : 's'}`,
          badgeTone: anb.daysUntilNextBirthday <= 14 ? 'urgent' : 'warn',
          context: `Turns ${anb.ageNextBirthday} ANB on ${formatSgDate(anb.nextBirthday)} · Premium increase urgency`,
          detail: lead.policies_held.length
            ? `Holds: ${lead.policies_held.join(', ')}`
            : 'No policies on file — full needs analysis',
          templateKey: 'anb',
          pdpaVerified: pdpa,
          leadId: lead.id,
          listingId: null,
          slotId: null,
          familyMemberId: null,
          priority: 12,
        });
      }
    }

    // --- 3. SRS tax-relief queue, 1 Nov - 31 Dec ------------------------
    if (lead.srs_eligible && isSrsWindow(today)) {
      const deadline = srsDeadline(today);
      const daysLeft = srsDaysLeft(today);
      push({
        id: `srs_window:${lead.id}:${deadline}`,
        kind: 'srs_window',
        dueDate: deadline,
        dueAt: null,
        group: radarGroup(deadline, today),
        title: lead.full_name,
        phone: lead.phone_e164,
        badgeText: `SRS — ${daysLeft}d to 31 Dec`,
        badgeTone: daysLeft <= 14 ? 'urgent' : 'warn',
        context: `High income / SRS eligible · YA tax relief window closes ${formatSgDate(deadline)}`,
        detail: 'Confirm contribution made, then review deployment of SRS cash',
        templateKey: 'srs_window',
        pdpaVerified: pdpa,
        leadId: lead.id,
        listingId: null,
        slotId: null,
        familyMemberId: null,
        priority: daysLeft <= 14 ? 11 : 25,
      });
    }

    // --- 4. Dependent milestones — child turning 18 / 21 -----------------
    for (const member of familyByLead.get(lead.id) ?? []) {
      if (member.relationship !== 'child') continue;
      for (const ms of dependentMilestones(member.dob, member.name, today, horizon)) {
        push({
          id: `${ms.kind}:${lead.id}:${ms.dueDate}`,
          kind: ms.kind,
          dueDate: ms.dueDate,
          dueAt: null,
          group: radarGroup(ms.dueDate, today),
          title: lead.full_name,
          phone: lead.phone_e164,
          badgeText: `Child turns ${ms.turningAge}`,
          badgeTone: toneForDue(ms.dueDate, today),
          context: ms.label,
          detail: `${member.name || 'Child'} · DOB ${formatSgDate(member.dob)}`,
          templateKey: 'child_milestone',
          pdpaVerified: pdpa,
          leadId: lead.id,
          listingId: null,
          slotId: null,
          familyMemberId: member.id,
          priority: 22,
        });
      }
    }

    // --- 5. Voice-note / manual follow-up date --------------------------
    if (lead.next_follow_up && isIsoDate(lead.next_follow_up)) {
      push({
        id: `voice_follow_up:${lead.id}:${lead.next_follow_up}`,
        kind: 'voice_follow_up',
        dueDate: lead.next_follow_up,
        dueAt: null,
        group: radarGroup(lead.next_follow_up, today),
        title: lead.full_name,
        phone: lead.phone_e164,
        badgeText: 'Voice Follow-Up',
        badgeTone: toneForDue(lead.next_follow_up, today),
        context:
          (lead.notes || '').slice(0, 110) ||
          [lead.event_tag, lead.life_stage_tags.join(', ')].filter(Boolean).join(' · ') ||
          'Follow up as promised',
        detail: lead.event_tag ? `Met at ${lead.event_tag}` : null,
        templateKey: 'voice_follow_up',
        pdpaVerified: pdpa,
        leadId: lead.id,
        listingId: null,
        slotId: null,
        familyMemberId: null,
        priority: 5,
      });
    }
  }

  // ------------------------------------------------------- viewing triggers
  for (const slot of input.slots ?? []) {
    if (slot.status !== 'booked') continue;
    const listingName = slot.listing?.project_name ?? 'the listing';
    const buyerAgent = slot.buyer_agent_name ?? 'Buyer agent';
    const financing = slot.financing ? FINANCING_SHORT[slot.financing] : null;

    // 2-hour pre-viewing reminder
    const preAt = new Date(new Date(slot.starts_at).getTime() - 2 * 3600_000);
    const preDate = toSgDate(preAt);
    if (new Date(slot.starts_at) >= now) {
      push({
        id: `pre_viewing_2h:${slot.id}`,
        kind: 'pre_viewing_2h',
        dueDate: preDate,
        dueAt: preAt.toISOString(),
        group: radarGroup(preDate, today),
        title: buyerAgent,
        phone: slot.buyer_agent_phone,
        badgeText: 'Viewing in 2h',
        badgeTone: preAt <= now ? 'urgent' : 'warn',
        context: `${listingName} · ${formatSgDateTime(slot.starts_at)}`,
        detail: [slot.agency_name, financing].filter(Boolean).join(' · ') || null,
        templateKey: 'pre_viewing_2h',
        pdpaVerified: true,  // the buyer agent submitted their own details
        leadId: null,
        listingId: slot.listing_id,
        slotId: slot.id,
        familyMemberId: null,
        priority: 1,
      });
    }

    // 24-hour post-viewing co-broke follow-up
    const postAt = new Date(new Date(slot.ends_at).getTime() + 24 * 3600_000);
    const postDate = toSgDate(postAt);
    if (new Date(slot.ends_at) < now) {
      push({
        id: `post_viewing_24h:${slot.id}`,
        kind: 'post_viewing_24h',
        dueDate: postDate,
        dueAt: postAt.toISOString(),
        group: radarGroup(postDate, today),
        title: buyerAgent,
        phone: slot.buyer_agent_phone,
        badgeText: 'Post-Viewing 24h',
        badgeTone: postAt <= now ? 'urgent' : 'calm',
        context: `${listingName} · Viewed ${formatSgDateTime(slot.starts_at)}`,
        detail: [slot.agency_name, slot.cea_no, financing].filter(Boolean).join(' · ') || null,
        templateKey: 'post_viewing_24h',
        pdpaVerified: true,
        leadId: null,
        listingId: slot.listing_id,
        slotId: slot.id,
        familyMemberId: null,
        priority: 2,
      });
    }
  }

  // Sort: soonest first, then by intrinsic priority, then by name.
  cards.sort((a, b) =>
    a.dueDate.localeCompare(b.dueDate) ||
    a.priority - b.priority ||
    a.title.localeCompare(b.title));

  return cards;
}

// ===========================================================================
// Grouping + KPI helpers
// ===========================================================================

export const RADAR_ORDER: RadarGroup[] = ['overdue', 'due_today', 'next_7_days', 'later'];

export function groupRadar(cards: RadarCard[]): Record<RadarGroup, RadarCard[]> {
  const out: Record<RadarGroup, RadarCard[]> = {
    overdue: [], due_today: [], next_7_days: [], later: [],
  };
  for (const c of cards) out[c.group].push(c);
  return out;
}

export interface RadarKpis {
  dueToday: number;
  overdue: number;
  /** MOP or SSD exits inside 6 months. */
  exitsUnder6m: number;
  viewingsToday: number;
  anbSrsAlerts: number;
}

export function radarKpis(
  cards: RadarCard[],
  leads: Lead[],
  slots: ViewingSlot[],
  today: IsoDate = todaySg(),
): RadarKpis {
  const exitsUnder6m = leads.filter((l) => {
    if (l.is_archived) return false;
    const exit = computeExitDate({
      propertyCategory: l.property_category,
      keyOrOtpDate: l.key_or_otp_date,
      ssdRegime: l.ssd_regime_sel,
      manualExitDate: l.manual_exit_date,
    });
    if (!exit.exitDate) return false;
    const months = monthsToExit(exit.exitDate, today);
    return months !== null && months >= 0 && months < 6;
  }).length;

  const viewingsToday = slots.filter(
    (s) => s.status === 'booked' && toSgDate(s.starts_at) === today,
  ).length;

  return {
    dueToday: cards.filter((c) => c.group === 'due_today').length,
    overdue: cards.filter((c) => c.group === 'overdue').length,
    exitsUnder6m,
    viewingsToday,
    anbSrsAlerts: cards.filter((c) => c.kind === 'anb' || c.kind === 'srs_window').length,
  };
}

/** Cards the 8:30 AM digest should mention: anything overdue or due today. */
export function digestCards(cards: RadarCard[]): RadarCard[] {
  return cards.filter((c) => c.group === 'overdue' || c.group === 'due_today');
}
