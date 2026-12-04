/**
 * utils/sgRules.ts
 * ---------------------------------------------------------------------------
 * KakiFlow SG — Singapore regulatory & life-stage rules engine.
 *
 * Pure functions, zero dependencies, no `Date.now()` captured at module load:
 * every function that needs "today" takes it as an argument so the dashboard,
 * the cron job and the unit tests all agree.
 *
 * ALL dates are handled as Asia/Singapore CALENDAR dates in `YYYY-MM-DD` form.
 * Never pass a `Date` straight from a `timestamptz` — call `toSgDate()` first,
 * or a late-evening SGT timestamp silently becomes the previous UTC day.
 *
 * ---------------------------------------------------------------------------
 * SOURCES (verified 2 Dec 2026)
 *   HDB MOP          — HDB "Conditions After Buying"; MND BTO classification
 *                      framework (Standard 5 yrs / Plus 10 yrs / Prime 10 yrs)
 *   Pre-Oct-2024 PLH — Prime Location Public Housing flats keep a 10-yr MOP
 *   SSD              — IRAS "Seller's Stamp Duty for Residential Property";
 *                      MOF/MND/MAS media release, 3 Jul 2025
 *
 * NOT TAX OR LEGAL ADVICE. These are prospecting-timeline aids. Confirm every
 * figure against IRAS / HDB before advising a client.
 * ---------------------------------------------------------------------------
 */

// ===========================================================================
// Types
// ===========================================================================

/** `YYYY-MM-DD`, always interpreted as an Asia/Singapore calendar date. */
export type IsoDate = string;

export type PropertyCategory =
  | 'none'
  | 'hdb_standard'            // Standard flat, or pre-Oct-2024 non-PLH flat -> 5-yr MOP
  | 'hdb_plh_pre_oct_2024'    // Prime Location Public Housing, pre-Oct-2024 -> 10-yr MOP
  | 'hdb_plus_prime'          // Plus or Prime under the Oct-2024 framework  -> 10-yr MOP
  | 'private_residential';    // Condo / landed -> SSD regime, no MOP

export type SsdRegime =
  | 'none'
  | 'ssd_4yr'   // purchased ON or AFTER 4 Jul 2025  -> 4-yr holding, 16/12/8/4%
  | 'ssd_3yr';  // purchased 11 Mar 2017 - 3 Jul 2025 -> 3-yr holding, 12/8/4%

export type ExitKind = 'mop' | 'ssd' | 'none';

export interface ExitDateInput {
  propertyCategory: PropertyCategory;
  /** Key collection date (HDB) or OTP exercise / purchase date (private). */
  keyOrOtpDate: IsoDate | null;
  ssdRegime?: SsdRegime;
  /** Set when an approved whole-flat rental period pushed MOP completion out. */
  manualExitDate?: IsoDate | null;
}

export interface ExitDateResult {
  /** First date the client may dispose without MOP breach / SSD liability. */
  exitDate: IsoDate | null;
  kind: ExitKind;
  /** Holding period in years, 5 | 10 | 4 | 3, or null when not applicable. */
  holdingYears: number | null;
  /** True when `manualExitDate` was used instead of the calculation. */
  isOverridden: boolean;
  /** Short badge text, e.g. "HDB 5-Yr MOP" or "Condo SSD (4-Yr)". */
  label: string;
  /** One-line plain-English explanation of how the date was derived. */
  basis: string;
}

export interface SsdTier {
  /** Human label, e.g. "More than 1 year and up to 2 years". */
  band: string;
  /** Rate as a percentage, e.g. 16 for 16%. */
  ratePct: number;
  /** Lower bound of the band in whole years (exclusive above 0). */
  fromYears: number;
  /** Upper bound of the band in whole years (inclusive). */
  toYears: number | null;
}

export interface MilestoneAlert {
  kind:
    | 'mop_9m' | 'mop_6m' | 'mop_3m'
    | 'ssd_9m' | 'ssd_6m' | 'ssd_3m';
  /** Date the agent should reach out. */
  dueDate: IsoDate;
  monthsBefore: 9 | 6 | 3;
  label: string;
  templateKey: 'mop_9m' | 'mop_6m' | 'mop_3m' | 'ssd_exit';
}

export interface AnbResult {
  /** Age the client turns on their next birthday (insurance ANB convention). */
  ageNextBirthday: number;
  /** Age as of `today`. */
  currentAge: number;
  nextBirthday: IsoDate;
  daysUntilNextBirthday: number;
  /** True within ANB_URGENCY_DAYS — "Premium Increase Urgency". */
  isUrgent: boolean;
}

export interface DependentMilestone {
  kind: 'child_turns_18' | 'child_turns_21';
  dueDate: IsoDate;
  turningAge: 18 | 21;
  label: string;
}

// ===========================================================================
// Constants
// ===========================================================================

export const SG_TIMEZONE = 'Asia/Singapore';

/** Flag an ANB this many days ahead of the birthday. */
export const ANB_URGENCY_DAYS = 45;

/** SRS tax-relief push window: 1 Nov – 31 Dec inclusive. */
export const SRS_WINDOW = { startMonth: 11, startDay: 1, endMonth: 12, endDay: 31 } as const;

/** The date the 4-year SSD regime took effect (MOF/MND/MAS, 3 Jul 2025). */
export const SSD_4YR_EFFECTIVE_FROM: IsoDate = '2025-07-04';
/** Start of the 3-year SSD regime that it replaced. */
export const SSD_3YR_EFFECTIVE_FROM: IsoDate = '2017-03-11';

export const MOP_YEARS: Record<PropertyCategory, number | null> = {
  none: null,
  hdb_standard: 5,
  hdb_plh_pre_oct_2024: 10,
  hdb_plus_prime: 10,
  private_residential: null,
};

/**
 * SSD rates on and after 4 Jul 2025 — four-year holding period.
 * IRAS: "More than 4 years — No SSD payable".
 */
export const SSD_TIERS_4YR: SsdTier[] = [
  { band: 'Up to 1 year', ratePct: 16, fromYears: 0, toYears: 1 },
  { band: 'More than 1 year and up to 2 years', ratePct: 12, fromYears: 1, toYears: 2 },
  { band: 'More than 2 years and up to 3 years', ratePct: 8, fromYears: 2, toYears: 3 },
  { band: 'More than 3 years and up to 4 years', ratePct: 4, fromYears: 3, toYears: 4 },
  { band: 'More than 4 years', ratePct: 0, fromYears: 4, toYears: null },
];

/** SSD rates for property purchased 11 Mar 2017 – 3 Jul 2025 — three-year holding. */
export const SSD_TIERS_3YR: SsdTier[] = [
  { band: 'Up to 1 year', ratePct: 12, fromYears: 0, toYears: 1 },
  { band: 'More than 1 year and up to 2 years', ratePct: 8, fromYears: 1, toYears: 2 },
  { band: 'More than 2 years and up to 3 years', ratePct: 4, fromYears: 2, toYears: 3 },
  { band: 'More than 3 years', ratePct: 0, fromYears: 3, toYears: null },
];

export const LIFE_STAGE_TAGS = [
  'Newborn',
  'BTO Upgrader',
  'Newlywed',
  'Pre-Retiree',
  'Investor',
] as const;
export type LifeStageTag = (typeof LIFE_STAGE_TAGS)[number];

export const POLICY_TYPES = [
  'Hospital/ISP',
  'Whole Life',
  'Term',
  'CI/Early CI',
  'ILP/Wealth',
  'Mortgage/HPS',
] as const;
export type PolicyType = (typeof POLICY_TYPES)[number];

export const LEAD_SOURCES = [
  { value: 'roadshow_booth', label: 'Roadshow / Booth' },
  { value: 'open_house', label: 'Open House' },
  { value: 'referral', label: 'Referral' },
  { value: 'portal_listing', label: 'PropertyGuru / 99.co' },
  { value: 'cold_networking', label: 'Cold / Networking' },
  { value: 'existing_client', label: 'Existing Client' },
] as const;

export const FINANCING_OPTIONS = [
  { value: 'hfe_approved', label: 'HFE Letter Approved', short: 'HFE Ready' },
  { value: 'bank_ipa', label: 'Bank IPA Ready', short: 'IPA Ready' },
  { value: 'cash_no_loan', label: 'Cash / No Loan Needed', short: 'Cash' },
  { value: 'not_assessed', label: 'Not Yet Assessed', short: 'Unassessed' },
] as const;

export const PROPERTY_CATEGORY_OPTIONS = [
  {
    value: 'hdb_standard',
    label: 'HDB Standard / Pre-Oct 2024',
    hint: '5-Yr MOP',
    detail: 'Standard BTO or any pre-Oct-2024 flat that was NOT launched under the PLH model.',
  },
  {
    value: 'hdb_plh_pre_oct_2024',
    label: 'HDB Prime Location (PLH, pre-Oct 2024)',
    hint: '10-Yr MOP',
    detail: 'PLH flats launched before Oct 2024 keep a 10-year MOP — a common mis-dating.',
  },
  {
    value: 'hdb_plus_prime',
    label: 'HDB Plus / Prime (Oct 2024+)',
    hint: '10-Yr MOP',
    detail: 'Plus and Prime flats under the Oct-2024 classification framework.',
  },
  {
    value: 'private_residential',
    label: 'Private Condo / Landed',
    hint: 'SSD',
    detail: 'No MOP. Seller’s Stamp Duty applies within the holding period.',
  },
  { value: 'none', label: 'None / Not Applicable', hint: '', detail: 'Insurance-only client.' },
] as const;

// ===========================================================================
// Date primitives — UTC-anchored so there is no timezone drift
// ===========================================================================

const ISO_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

export function isIsoDate(v: unknown): v is IsoDate {
  if (typeof v !== 'string' || !ISO_RE.test(v)) return false;
  const [y, m, d] = v.split('-').map(Number);
  if (m < 1 || m > 12 || d < 1) return false;
  return d <= daysInMonth(y, m);
}

function daysInMonth(year: number, month1to12: number): number {
  return new Date(Date.UTC(year, month1to12, 0)).getUTCDate();
}

/** Parse `YYYY-MM-DD` into a UTC-midnight Date. Throws on malformed input. */
export function parseIso(iso: IsoDate): Date {
  if (!isIsoDate(iso)) throw new Error(`sgRules: invalid ISO date "${iso}"`);
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d));
}

export function toIso(d: Date): IsoDate {
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

/**
 * Today's calendar date in Asia/Singapore.
 * `en-CA` gives `YYYY-MM-DD` directly, so no manual assembly is needed.
 */
export function todaySg(now: Date = new Date()): IsoDate {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: SG_TIMEZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
}

/** Convert any instant (e.g. a `timestamptz` from Supabase) to its SGT date. */
export function toSgDate(instant: Date | string): IsoDate {
  const d = typeof instant === 'string' ? new Date(instant) : instant;
  return todaySg(d);
}

export function addDays(iso: IsoDate, days: number): IsoDate {
  const d = parseIso(iso);
  d.setUTCDate(d.getUTCDate() + days);
  return toIso(d);
}

/**
 * Add whole months, clamping to the end of the target month.
 * 31 Jan + 1 month -> 28/29 Feb (not 2/3 Mar, which naive Date arithmetic gives).
 */
export function addMonths(iso: IsoDate, months: number): IsoDate {
  const [y, m, d] = iso.split('-').map(Number);
  const total = (y * 12 + (m - 1)) + months;
  const ny = Math.floor(total / 12);
  const nm = (total % 12 + 12) % 12 + 1;
  const nd = Math.min(d, daysInMonth(ny, nm));
  return `${ny}-${String(nm).padStart(2, '0')}-${String(nd).padStart(2, '0')}`;
}

/** Add whole years, clamping 29 Feb -> 28 Feb in non-leap target years. */
export function addYears(iso: IsoDate, years: number): IsoDate {
  return addMonths(iso, years * 12);
}

export function daysBetween(fromIso: IsoDate, toIsoDate: IsoDate): number {
  const ms = parseIso(toIsoDate).getTime() - parseIso(fromIso).getTime();
  return Math.round(ms / 86_400_000);
}

/**
 * Whole elapsed months between two dates (the later day-of-month must have
 * been reached). Used for "6m Left" badges, so it must not round up.
 */
export function monthsBetween(fromIso: IsoDate, toIsoDate: IsoDate): number {
  const [fy, fm, fd] = fromIso.split('-').map(Number);
  const [ty, tm, td] = toIsoDate.split('-').map(Number);
  let months = (ty - fy) * 12 + (tm - fm);
  if (td < fd) months -= 1;
  return months;
}

export function compareIso(a: IsoDate, b: IsoDate): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

export function minIso(...dates: IsoDate[]): IsoDate {
  return dates.reduce((a, b) => (a <= b ? a : b));
}

// ===========================================================================
// 1. HDB MOP + 2. SSD exit date calculator
// ===========================================================================

/**
 * Suggest the SSD regime from the purchase date so the agent does not have to
 * remember the 4 Jul 2025 cut-over.
 */
export function suggestSsdRegime(purchaseDate: IsoDate | null): SsdRegime {
  if (!purchaseDate || !isIsoDate(purchaseDate)) return 'none';
  return purchaseDate >= SSD_4YR_EFFECTIVE_FROM ? 'ssd_4yr' : 'ssd_3yr';
}

export function ssdTiers(regime: SsdRegime): SsdTier[] {
  if (regime === 'ssd_4yr') return SSD_TIERS_4YR;
  if (regime === 'ssd_3yr') return SSD_TIERS_3YR;
  return [];
}

export function ssdHoldingYears(regime: SsdRegime): number | null {
  if (regime === 'ssd_4yr') return 4;
  if (regime === 'ssd_3yr') return 3;
  return null;
}

/**
 * The SSD rate that would apply to a disposal on `disposalDate`.
 *
 * Band boundaries are EXCLUSIVE at the anniversary: a disposal exactly 4 years
 * after purchase falls in "more than 3 and up to 4 years" (4%), not in the
 * zero-rated band. Holding must exceed the period for SSD to fall away.
 */
export function ssdRateAt(
  purchaseDate: IsoDate,
  disposalDate: IsoDate,
  regime: SsdRegime,
): { ratePct: number; tier: SsdTier | null } {
  const tiers = ssdTiers(regime);
  if (!tiers.length) return { ratePct: 0, tier: null };
  for (const tier of tiers) {
    if (tier.toYears === null) return { ratePct: tier.ratePct, tier };
    // Inside this band when disposal is on or before the upper anniversary.
    if (disposalDate <= addYears(purchaseDate, tier.toYears)) {
      return { ratePct: tier.ratePct, tier };
    }
  }
  const last = tiers[tiers.length - 1];
  return { ratePct: last.ratePct, tier: last };
}

/**
 * Core exit-date calculator.
 *
 *   HDB Standard / pre-Oct-2024 non-PLH : key collection + 5 years
 *   HDB PLH (pre-Oct-2024)              : key collection + 10 years
 *   HDB Plus / Prime (Oct-2024+)        : key collection + 10 years
 *   Private, bought on/after 4 Jul 2025 : purchase + 4 years + 1 day
 *   Private, bought 11 Mar 17 - 3 Jul 25: purchase + 3 years + 1 day
 *
 * The `+ 1 day` on the private cases is deliberate: SSD only falls to 0% once
 * the holding period has been EXCEEDED, so the first SSD-free disposal date is
 * the day after the anniversary. MOP has no such offset — a flat may be sold
 * on the MOP completion date itself.
 *
 * `manualExitDate` always wins, for flats whose MOP was pushed out by an
 * approved whole-flat rental period.
 */
export function computeExitDate(input: ExitDateInput): ExitDateResult {
  const { propertyCategory, keyOrOtpDate, manualExitDate } = input;
  const ssdRegime = input.ssdRegime ?? 'none';

  const none: ExitDateResult = {
    exitDate: null,
    kind: 'none',
    holdingYears: null,
    isOverridden: false,
    label: '',
    basis: '',
  };

  if (propertyCategory === 'none') return none;

  const override = manualExitDate && isIsoDate(manualExitDate) ? manualExitDate : null;
  const isHdb = propertyCategory !== 'private_residential';

  if (isHdb) {
    const years = MOP_YEARS[propertyCategory];
    if (years == null) return none;
    const label = `HDB ${years}-Yr MOP`;

    if (override) {
      return {
        exitDate: override,
        kind: 'mop',
        holdingYears: years,
        isOverridden: true,
        label,
        basis: `Manual override — ${years}-year MOP extended by an approved whole-flat rental period.`,
      };
    }
    if (!keyOrOtpDate || !isIsoDate(keyOrOtpDate)) {
      return { ...none, kind: 'mop', holdingYears: years, label };
    }
    return {
      exitDate: addYears(keyOrOtpDate, years),
      kind: 'mop',
      holdingYears: years,
      isOverridden: false,
      label,
      basis: `Key collection ${keyOrOtpDate} + ${years} years.`,
    };
  }

  // Private residential -> SSD
  const years = ssdHoldingYears(ssdRegime);
  if (years == null) return { ...none, kind: 'ssd', label: 'Condo / Landed SSD' };
  const label = `Condo SSD (${years}-Yr)`;

  if (override) {
    return {
      exitDate: override,
      kind: 'ssd',
      holdingYears: years,
      isOverridden: true,
      label,
      basis: `Manual override of the ${years}-year SSD holding period.`,
    };
  }
  if (!keyOrOtpDate || !isIsoDate(keyOrOtpDate)) {
    return { ...none, kind: 'ssd', holdingYears: years, label };
  }
  const anniversary = addYears(keyOrOtpDate, years);
  return {
    exitDate: addDays(anniversary, 1),
    kind: 'ssd',
    holdingYears: years,
    isOverridden: false,
    label,
    basis:
      `Purchase / OTP ${keyOrOtpDate} + ${years} years = ${anniversary}. ` +
      `SSD only falls to 0% once the holding period is exceeded, so the first ` +
      `SSD-free disposal date is the day after.`,
  };
}

// ===========================================================================
// 3. Automatic property milestone alerts — 9m / 6m / 3m prior
// ===========================================================================

export function propertyMilestones(
  exit: ExitDateResult,
  context: { estate?: string | null; block?: string | null } = {},
): MilestoneAlert[] {
  if (!exit.exitDate || exit.kind === 'none') return [];
  const isMop = exit.kind === 'mop';
  const where = context.estate || context.block || 'the unit';

  const spec: Array<{
    monthsBefore: 9 | 6 | 3;
    title: string;
    templateKey: MilestoneAlert['templateKey'];
  }> = [
    { monthsBefore: 9, title: 'Early Financial & Upgrade Chat', templateKey: isMop ? 'mop_9m' : 'ssd_exit' },
    { monthsBefore: 6, title: 'Block Resale Caveats & Valuation', templateKey: isMop ? 'mop_6m' : 'ssd_exit' },
    { monthsBefore: 3, title: 'Pre-Marketing & Timeline', templateKey: isMop ? 'mop_3m' : 'ssd_exit' },
  ];

  return spec.map(({ monthsBefore, title, templateKey }) => ({
    kind: (isMop ? `mop_${monthsBefore}m` : `ssd_${monthsBefore}m`) as MilestoneAlert['kind'],
    dueDate: addMonths(exit.exitDate as IsoDate, -monthsBefore),
    monthsBefore,
    label: `${exit.label} — ${monthsBefore}m Left · ${title} (${where})`,
    templateKey,
  }));
}

/** Months remaining until the exit date — the number the badges show. */
export function monthsToExit(exitDate: IsoDate | null, today: IsoDate): number | null {
  if (!exitDate || !isIsoDate(exitDate)) return null;
  return monthsBetween(today, exitDate);
}

/** Short badge, e.g. "HDB 5-Yr MOP · 6m Left" or "Condo SSD (4-Yr) · Cleared". */
export function exitBadge(exit: ExitDateResult, today: IsoDate): string | null {
  if (!exit.exitDate) return null;
  const months = monthsToExit(exit.exitDate, today);
  if (months === null) return exit.label;
  if (months < 0) return `${exit.label} · Cleared`;
  if (months === 0) {
    const days = daysBetween(today, exit.exitDate);
    return days <= 0 ? `${exit.label} · Cleared` : `${exit.label} · ${days}d Left`;
  }
  return `${exit.label} · ${months}m Left`;
}

// ===========================================================================
// 4a. Age Next Birthday (ANB)
// ===========================================================================

/**
 * Insurance ANB: the age the life assured attains at their NEXT birthday —
 * the age most SG insurers rate premiums on. A birthday falling today counts
 * as already reached, so the next birthday is next year.
 */
export function ageNextBirthday(dob: IsoDate, today: IsoDate = todaySg()): AnbResult {
  if (!isIsoDate(dob)) throw new Error(`sgRules: invalid dob "${dob}"`);

  const [by, bm, bd] = dob.split('-').map(Number);
  const [ty] = today.split('-').map(Number);

  // Candidate birthday in the current year, clamped for 29 Feb.
  const thisYear = `${ty}-${String(bm).padStart(2, '0')}-${String(Math.min(bd, daysInMonth(ty, bm))).padStart(2, '0')}`;
  const nextYear = `${ty + 1}-${String(bm).padStart(2, '0')}-${String(Math.min(bd, daysInMonth(ty + 1, bm))).padStart(2, '0')}`;
  const nextBirthday = thisYear > today ? thisYear : nextYear;

  const nbYear = Number(nextBirthday.slice(0, 4));
  const anb = nbYear - by;
  const daysUntil = daysBetween(today, nextBirthday);

  return {
    ageNextBirthday: anb,
    currentAge: anb - 1,
    nextBirthday,
    daysUntilNextBirthday: daysUntil,
    isUrgent: daysUntil <= ANB_URGENCY_DAYS,
  };
}

export function anbBadge(dob: IsoDate | null, today: IsoDate = todaySg()): string | null {
  if (!dob || !isIsoDate(dob)) return null;
  const r = ageNextBirthday(dob, today);
  if (!r.isUrgent) return null;
  if (r.daysUntilNextBirthday === 0) return `ANB ${r.ageNextBirthday} Today`;
  return `ANB in ${r.daysUntilNextBirthday} Day${r.daysUntilNextBirthday === 1 ? '' : 's'}`;
}

// ===========================================================================
// 4b. SRS tax-relief queue — 1 Nov to 31 Dec
// ===========================================================================

export function isSrsWindow(today: IsoDate = todaySg()): boolean {
  const [, m, d] = today.split('-').map(Number);
  const afterStart = m > SRS_WINDOW.startMonth || (m === SRS_WINDOW.startMonth && d >= SRS_WINDOW.startDay);
  const beforeEnd = m < SRS_WINDOW.endMonth || (m === SRS_WINDOW.endMonth && d <= SRS_WINDOW.endDay);
  return afterStart && beforeEnd;
}

/** The 31 Dec contribution deadline for the current (or next) SRS window. */
export function srsDeadline(today: IsoDate = todaySg()): IsoDate {
  const [y, m] = today.split('-').map(Number);
  const year = m > SRS_WINDOW.endMonth ? y + 1 : y;
  return `${year}-12-31`;
}

export function srsDaysLeft(today: IsoDate = todaySg()): number {
  return daysBetween(today, srsDeadline(today));
}

// ===========================================================================
// 4c. Dependent milestones — child turning 18 / 21
// ===========================================================================

export function dependentMilestones(
  dob: IsoDate | null,
  childName: string,
  today: IsoDate = todaySg(),
  lookAheadDays = 120,
): DependentMilestone[] {
  if (!dob || !isIsoDate(dob)) return [];
  const name = childName?.trim() || 'Child';
  const out: DependentMilestone[] = [];

  for (const age of [18, 21] as const) {
    const dueDate = addYears(dob, age);
    const days = daysBetween(today, dueDate);
    if (days < 0 || days > lookAheadDays) continue;
    out.push({
      kind: age === 18 ? 'child_turns_18' : 'child_turns_21',
      dueDate,
      turningAge: age,
      label:
        age === 18
          ? `${name} turns 18 — New Adult Policy / Shield Upgrade`
          : `${name} turns 21 — Own-Policy Transfer / CI Review`,
    });
  }
  return out;
}

// ===========================================================================
// Priority grouping for the Action Radar
// ===========================================================================

export type RadarGroup = 'overdue' | 'due_today' | 'next_7_days' | 'later';

export function radarGroup(dueDate: IsoDate, today: IsoDate = todaySg()): RadarGroup {
  const diff = daysBetween(today, dueDate);
  if (diff < 0) return 'overdue';
  if (diff === 0) return 'due_today';
  if (diff <= 7) return 'next_7_days';
  return 'later';
}

export const RADAR_GROUP_META: Record<RadarGroup, { title: string; tone: string }> = {
  overdue: { title: 'Overdue', tone: 'urgent' },
  due_today: { title: 'Due Today', tone: 'warn' },
  next_7_days: { title: 'Next 7 Days', tone: 'calm' },
  later: { title: 'Later', tone: 'faint' },
};

// ===========================================================================
// Relative-date parsing — "next Tuesday" from a 15-second voice note
// ===========================================================================

const WEEKDAYS: Record<string, number> = {
  sunday: 0, sun: 0,
  monday: 1, mon: 1,
  tuesday: 2, tue: 2, tues: 2,
  wednesday: 3, wed: 3,
  thursday: 4, thu: 4, thur: 4, thurs: 4,
  friday: 5, fri: 5,
  saturday: 6, sat: 6,
};

/** Day-of-week (0=Sun) for an ISO date. */
function dowOf(iso: IsoDate): number {
  return parseIso(iso).getUTCDay();
}

/**
 * Best-effort natural-language date parsing, SGT-anchored.
 *
 * Handles: today, tomorrow, day after tomorrow, tonight, this/next/coming
 * <weekday>, in N days/weeks/months, next week/month, end of the month,
 * <D> <Mon> [YYYY], and a literal YYYY-MM-DD.
 *
 * "next Tuesday" means the Tuesday of the following week; a bare "Tuesday" or
 * "this Tuesday" means the next upcoming Tuesday. Returns null when nothing
 * matches — the UI then leaves the date field empty rather than guessing.
 */
export function parseRelativeDate(text: string, today: IsoDate = todaySg()): IsoDate | null {
  if (!text) return null;
  const t = text.toLowerCase().replace(/\s+/g, ' ').trim();

  const literal = t.match(/(\d{4}-\d{2}-\d{2})/);
  if (literal && isIsoDate(literal[1])) return literal[1];

  if (/\b(today|tonight|later today|this evening)\b/.test(t)) return today;
  if (/\b(tomorrow|tmr|tmrw)\b/.test(t)) return addDays(today, 1);
  if (/\bday after tomorrow\b/.test(t)) return addDays(today, 2);

  const inN = t.match(/\bin (?:about )?(\d{1,3}|a|one|two|three|four|five|six|seven) (day|days|week|weeks|month|months)\b/);
  if (inN) {
    const words: Record<string, number> = { a: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7 };
    const n = /^\d+$/.test(inN[1]) ? parseInt(inN[1], 10) : (words[inN[1]] ?? 1);
    if (inN[2].startsWith('day')) return addDays(today, n);
    if (inN[2].startsWith('week')) return addDays(today, n * 7);
    return addMonths(today, n);
  }

  if (/\bend of (the )?month\b/.test(t)) {
    const [y, m] = today.split('-').map(Number);
    return `${y}-${String(m).padStart(2, '0')}-${daysInMonth(y, m)}`;
  }
  if (/\bnext month\b/.test(t)) return addMonths(today, 1);
  if (/\bnext week\b/.test(t) && !new RegExp(`\\b(${Object.keys(WEEKDAYS).join('|')})\\b`).test(t)) {
    return addDays(today, 7);
  }

  // Weekday handling needs care: a bare weekday token can appear incidentally
  // ("newly wed" contains "wed"), and `String.match` would return that first
  // and resolve the follow-up to the wrong day. So collect EVERY weekday
  // candidate and prefer the one that is actually about timing.
  const weekdayRe = new RegExp(
    `\\b(next|this|coming|following)?\\s*(${Object.keys(WEEKDAYS).join('|')})\\b`,
    'g',
  );
  const TIMING_CUE = /(?:on|by|follow[- ]?up|call|contact|revert|meet|see|visit|appointment|schedule|book)\s*$/;

  const candidates: Array<{ qualifier?: string; day: number; score: number }> = [];
  for (const m of t.matchAll(weekdayRe)) {
    const qualifier = m[1];
    const token = m[2];
    const index = m.index ?? 0;
    const before = t.slice(Math.max(0, index - 14), index);

    // "newly wed" / "newlywed" is not a Wednesday.
    if ((token === 'wed' || token === 'wednesday') && /newly\s*$/.test(before)) continue;

    let score = 0;
    if (qualifier) score += 2;
    if (TIMING_CUE.test(before.trim())) score += 1;
    candidates.push({ qualifier, day: WEEKDAYS[token], score });
  }

  if (candidates.length) {
    const best = candidates.reduce((a, b) => (b.score > a.score ? b : a));
    const current = dowOf(today);

    if (best.qualifier === 'next' || best.qualifier === 'following') {
      // "next <weekday>" = that weekday in the FOLLOWING Mon-Sun week.
      const daysToNextMonday = (8 - current) % 7 || 7;
      const offsetInWeek = (best.day - 1 + 7) % 7;   // Mon=0 ... Sun=6
      return addDays(today, daysToNextMonday + offsetInWeek);
    }

    // Bare / "this" / "coming" <weekday> = the next upcoming occurrence.
    const delta = (best.day - current + 7) % 7 || 7;  // never resolves to today
    return addDays(today, delta);
  }

  const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
  const dMon = t.match(
    new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)? (?:of )?(${MONTHS.join('|')})[a-z]*\\.?( \\d{4})?\\b`),
  );
  if (dMon) {
    const day = parseInt(dMon[1], 10);
    const month = MONTHS.indexOf(dMon[2]) + 1;
    const year = dMon[3] ? parseInt(dMon[3], 10) : Number(today.slice(0, 4));
    if (day >= 1 && day <= daysInMonth(year, month)) {
      const candidate = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
      // No explicit year and the date already passed -> assume next year.
      if (!dMon[3] && candidate < today) return addYears(candidate, 1);
      return candidate;
    }
  }

  return null;
}

// ===========================================================================
// Formatting helpers
// ===========================================================================

const MONTH_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "28 Aug 2026" */
export function formatSgDate(iso: IsoDate | null | undefined): string {
  if (!iso || !isIsoDate(iso)) return '—';
  const [y, m, d] = iso.split('-').map(Number);
  return `${d} ${MONTH_SHORT[m - 1]} ${y}`;
}

/** "28 Aug 2026, 14:20 SGT" — for the PDPA audit stamp. */
export function formatSgStamp(instant: Date | string = new Date()): string {
  const d = typeof instant === 'string' ? new Date(instant) : instant;
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: SG_TIMEZONE,
    day: '2-digit', month: 'short', year: 'numeric',
    hour: '2-digit', minute: '2-digit', hour12: false,
  }).formatToParts(d);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? '';
  return `${get('day')} ${get('month')} ${get('year')}, ${get('hour')}:${get('minute')} SGT`;
}

/** "2:00 PM" in SGT, for viewing slot pills. */
export function formatSgTime(instant: Date | string): string {
  const d = typeof instant === 'string' ? new Date(instant) : instant;
  return new Intl.DateTimeFormat('en-SG', {
    timeZone: SG_TIMEZONE, hour: 'numeric', minute: '2-digit', hour12: true,
  }).format(d).toUpperCase();
}

/** "Sat 6 Dec, 2:00 PM" */
export function formatSgDateTime(instant: Date | string): string {
  const d = typeof instant === 'string' ? new Date(instant) : instant;
  return new Intl.DateTimeFormat('en-SG', {
    timeZone: SG_TIMEZONE, weekday: 'short', day: 'numeric', month: 'short',
    hour: 'numeric', minute: '2-digit', hour12: true,
  }).format(d);
}

/** "S$1,288,000" */
export function formatSgd(amount: number | null | undefined): string {
  if (amount == null || Number.isNaN(amount)) return '—';
  return `S$${Math.round(amount).toLocaleString('en-SG')}`;
}

/**
 * CEA salesperson registration number shape: one letter, six digits, one letter.
 *
 * Do NOT narrow the leading letter. Real numbers in the CEA register use at
 * least `R` and `P` prefixes, and an earlier version of this file guessed
 * `[RLK]`, which would have rejected every `P`-prefixed salesperson. `L` is the
 * prefix of an estate AGENCY licence number (e.g. L3006213G), not a
 * salesperson's registration.
 *
 * This checks shape only. Actual validity is decided by a lookup against the
 * CEA public register — see utils/cea.ts and /api/cea-verify.
 */
export const CEA_REGEX = /^[A-Z][0-9]{6}[A-Z]$/;

export function normaliseCea(input: string): string {
  return (input || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
}

export function isValidCea(input: string): boolean {
  return CEA_REGEX.test(normaliseCea(input));
}

/** Exported for the UI so the disclaimer wording stays in one place. */
export const REGULATORY_DISCLAIMER =
  'Exit dates, SSD tiers and ANB figures are prospecting-timeline aids generated from the ' +
  'dates you entered. They are not tax, legal or financial advice — verify against IRAS, ' +
  'HDB and the insurer before advising a client.';
