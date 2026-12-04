/**
 * utils/whatsapp.ts
 * ---------------------------------------------------------------------------
 * Zero-fee WhatsApp integration.
 *
 * No Business API, no per-message cost, no webhook: a `https://wa.me/<msisdn>`
 * deep link opens WhatsApp Desktop on a laptop and the WhatsApp app on a
 * phone, with the message already typed. The agent reads it, edits if they
 * want, and hits send themselves — which also keeps the human in the loop for
 * PDPA purposes, since nothing is ever transmitted on their behalf.
 * ---------------------------------------------------------------------------
 */

import {
  type IsoDate,
  formatSgDate,
  formatSgTime,
  monthsToExit,
  todaySg,
  ageNextBirthday,
  isIsoDate,
} from './sgRules';

// ===========================================================================
// SG mobile number normalisation
// ===========================================================================

export interface PhoneParseResult {
  ok: boolean;
  /** Dial-ready MSISDN with no `+`, e.g. `6591234567`. */
  e164: string | null;
  /** Pretty form for display, e.g. `+65 9123 4567`. */
  pretty: string | null;
  error: string | null;
}

/**
 * Normalise anything an agent might type or an LLM might transcribe into a
 * dial-ready SG mobile number.
 *
 *   "9123 4567"      -> 6591234567
 *   "+65 9123-4567"  -> 6591234567
 *   "6591234567"     -> 6591234567
 *   "0065 91234567"  -> 6591234567
 *   "8123456"        -> error (7 digits)
 *   "6123 4567"      -> error (SG mobiles start with 8 or 9)
 *
 * An 8-digit number starting 8 or 9 gets `65` auto-prepended. A bare 8-digit
 * number starting with anything else is rejected rather than guessed at: 6xxx
 * is a landline and will not reach WhatsApp.
 */
export function normaliseSgMobile(raw: string | null | undefined): PhoneParseResult {
  const fail = (error: string): PhoneParseResult => ({ ok: false, e164: null, pretty: null, error });
  if (!raw || !String(raw).trim()) return fail('Number is required');

  let digits = String(raw).replace(/[^0-9]/g, '');
  if (!digits) return fail('No digits found');

  // Strip international dial-out prefixes: 0065..., 00065..., 065...
  digits = digits.replace(/^0+(?=65[89]\d{7}$)/, '');

  // Auto-prepend the country code for a bare 8-digit SG mobile.
  if (digits.length === 8) {
    if (!/^[89]/.test(digits)) {
      return fail('SG mobile numbers start with 8 or 9 — this looks like a landline');
    }
    digits = `65${digits}`;
  }

  if (digits.length !== 10) {
    return fail(
      digits.length < 10
        ? `Too short (${digits.length} digits) — expected 8 local or 10 with 65`
        : `Too long (${digits.length} digits)`,
    );
  }
  if (!digits.startsWith('65')) return fail('Expected a Singapore number starting 65');
  if (!/^65[89]/.test(digits)) return fail('SG mobile numbers start with 8 or 9');

  return {
    ok: true,
    e164: digits,
    pretty: `+65 ${digits.slice(2, 6)} ${digits.slice(6)}`,
    error: null,
  };
}

/** Display helper that never throws — falls back to the raw string. */
export function prettyPhone(e164: string | null | undefined): string {
  if (!e164) return '—';
  const r = normaliseSgMobile(e164);
  return r.pretty ?? e164;
}

// ===========================================================================
// Deep links
// ===========================================================================

/**
 * Build a `wa.me` deep link.
 *
 * `encodeURIComponent` (not `URLSearchParams`) is used for the text so spaces
 * become `%20` rather than `+`: WhatsApp renders a literal `+` for the latter.
 */
export function buildWaLink(phone: string | null | undefined, message: string): string | null {
  const parsed = normaliseSgMobile(phone);
  if (!parsed.ok || !parsed.e164) return null;
  const text = encodeURIComponent(message ?? '');
  return `https://wa.me/${parsed.e164}${text ? `?text=${text}` : ''}`;
}

/** Share link with no recipient — opens the contact picker. */
export function buildWaShareLink(message: string): string {
  return `https://wa.me/?text=${encodeURIComponent(message ?? '')}`;
}

/** `tel:` fallback for agents who would rather just call. */
export function buildTelLink(phone: string | null | undefined): string | null {
  const parsed = normaliseSgMobile(phone);
  return parsed.ok && parsed.e164 ? `tel:+${parsed.e164}` : null;
}

// ===========================================================================
// Template variable rendering
// ===========================================================================

export interface TemplateVars {
  Name?: string | null;
  Estate?: string | null;
  Block?: string | null;
  Months_Left?: number | string | null;
  Age_Next?: number | string | null;
  Listing_Name?: string | null;
  Agent_Name?: string | null;
  My_Name?: string | null;
  Slot_Time?: string | null;
  Exit_Date?: string | null;
  Asking_Price?: string | null;
  [key: string]: string | number | null | undefined;
}

/** Every placeholder the library understands, for the editor's hint row. */
export const TEMPLATE_VARIABLES = [
  { token: '{Name}', desc: "Client's first name" },
  { token: '{Estate}', desc: 'Estate or project name' },
  { token: '{Block}', desc: 'Block & unit / street' },
  { token: '{Months_Left}', desc: 'Months to MOP / SSD exit' },
  { token: '{Age_Next}', desc: 'Age Next Birthday' },
  { token: '{Listing_Name}', desc: 'Listing project name' },
  { token: '{Agent_Name}', desc: 'Co-broke buyer agent name' },
  { token: '{My_Name}', desc: 'Your own name' },
  { token: '{Slot_Time}', desc: 'Viewing slot time' },
  { token: '{Exit_Date}', desc: 'Calculated exit date' },
  { token: '{Asking_Price}', desc: 'Listing asking price' },
] as const;

/**
 * Substitute `{Token}` placeholders.
 *
 * Case-insensitive on the token name, tolerant of inner spaces (`{ Name }`).
 * Unknown or empty tokens are replaced with `fallback` (default `'there'` for
 * `{Name}` only, empty elsewhere) so a half-filled client record never sends a
 * message containing a literal `{Name}`.
 */
export function renderTemplate(body: string, vars: TemplateVars): string {
  if (!body) return '';
  const lookup = new Map<string, string>();
  for (const [k, v] of Object.entries(vars)) {
    if (v === null || v === undefined || v === '') continue;
    lookup.set(k.toLowerCase(), String(v));
  }

  return body
    .replace(/\{\s*([A-Za-z_][A-Za-z0-9_]*)\s*\}/g, (_match, token: string) => {
      const key = token.toLowerCase();
      const hit = lookup.get(key);
      if (hit !== undefined) return hit;
      if (key === 'name' || key === 'agent_name') return 'there';
      return '';
    })
    // Collapse the double spaces left behind by an empty substitution.
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/ +([,.!?])/g, '$1')
    .trim();
}

/** Extract the `{Tokens}` a template actually uses, for the preview panel. */
export function templateTokens(body: string): string[] {
  const found = new Set<string>();
  for (const m of body.matchAll(/\{\s*([A-Za-z_][A-Za-z0-9_]*)\s*\}/g)) found.add(m[1]);
  return [...found];
}

// ===========================================================================
// Context builders — turn a DB row into template variables
// ===========================================================================

export interface LeadLike {
  full_name: string;
  phone_e164: string | null;
  estate_name: string | null;
  block_unit: string | null;
  exit_date: string | null;
  dob: string | null;
}

export function varsFromLead(
  lead: LeadLike,
  opts: { myName?: string | null; today?: IsoDate } = {},
): TemplateVars {
  const today = opts.today ?? todaySg();
  const firstName = (lead.full_name || '').trim().split(/\s+/)[0] || 'there';
  const months = lead.exit_date && isIsoDate(lead.exit_date)
    ? monthsToExit(lead.exit_date, today)
    : null;
  const anb = lead.dob && isIsoDate(lead.dob) ? ageNextBirthday(lead.dob, today) : null;

  return {
    Name: firstName,
    Estate: lead.estate_name ?? '',
    Block: lead.block_unit ?? '',
    Months_Left: months !== null && months >= 0 ? months : '',
    Age_Next: anb?.ageNextBirthday ?? '',
    Exit_Date: lead.exit_date ? formatSgDate(lead.exit_date as IsoDate) : '',
    My_Name: opts.myName ?? '',
  };
}

export interface SlotLike {
  buyer_agent_name: string | null;
  buyer_agent_phone: string | null;
  starts_at: string;
}

export function varsFromSlot(
  slot: SlotLike,
  listing: { project_name: string; block_street: string | null; asking_price: number | null },
  opts: { myName?: string | null } = {},
): TemplateVars {
  const firstName = (slot.buyer_agent_name || '').trim().split(/\s+/)[0] || 'there';
  return {
    Agent_Name: firstName,
    Listing_Name: listing.project_name,
    Block: listing.block_street ?? '',
    Estate: listing.project_name,
    Slot_Time: formatSgTime(slot.starts_at),
    Asking_Price: listing.asking_price != null ? `S$${Math.round(listing.asking_price).toLocaleString('en-SG')}` : '',
    My_Name: opts.myName ?? '',
  };
}

// ===========================================================================
// Shareable co-broke link
// ===========================================================================

export function siteUrl(): string {
  const env = process.env.NEXT_PUBLIC_SITE_URL;
  if (env) return env.replace(/\/+$/, '');
  if (typeof window !== 'undefined') return window.location.origin;
  return 'http://localhost:3000';
}

export function bookingUrl(slug: string): string {
  return `${siteUrl()}/book/${slug}`;
}

/** The message an agent blasts into their co-broke WhatsApp groups. */
export function cobrokeBlastMessage(listing: {
  project_name: string;
  block_street: string | null;
  asking_price: number | null;
  property_type: string | null;
  cobroke_note: string;
  slug: string;
}, firstWindowLabel?: string | null): string {
  const lines = [
    `*CO-BROKE VIEWING — ${listing.project_name}*`,
    listing.block_street ? `📍 ${listing.block_street}` : null,
    listing.property_type ? `🏠 ${listing.property_type}` : null,
    listing.asking_price != null
      ? `💰 Asking S$${Math.round(listing.asking_price).toLocaleString('en-SG')}`
      : null,
    firstWindowLabel ? `🗓 ${firstWindowLabel}` : null,
    `🤝 ${listing.cobroke_note}`,
    '',
    'Book your 20-min slot directly (no login needed):',
    bookingUrl(listing.slug),
    '',
    'Please have your CEA no. and your buyer’s HFE / IPA status ready. Thanks!',
  ].filter(Boolean);
  return lines.join('\n');
}

/** Slug suggestion from a project name, e.g. "Treasure at Tampines" -> treasure-at-tampines-4f2a */
export function suggestSlug(projectName: string): string {
  const base = (projectName || 'listing')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48) || 'listing';
  const suffix = Math.random().toString(36).slice(2, 6);
  const padded = base.length >= 5 ? base : `${base}-listing`;
  return `${padded}-${suffix}`;
}
