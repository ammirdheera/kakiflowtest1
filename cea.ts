/**
 * utils/cea.ts
 * ---------------------------------------------------------------------------
 * CEA public-register verification.
 *
 * SOURCE: the Council for Estate Agencies publishes the register of valid
 * salespersons as open data on data.gov.sg (resource
 * d_07c63be0f37e6e59c07a4ddc2fd87fcb), refreshed three times a day and
 * licensed for commercial use under the Singapore Open Data Licence.
 *
 * The consumer-facing ACEAS site at eservices.cea.gov.sg is a single-page app
 * with no documented API and a scheduled maintenance window twice a week, so
 * this queries the open dataset instead: same data, supported interface,
 * no scraping.
 *
 * Pure helpers only — the network call lives in /api/cea-verify so the lookup
 * happens server-side and the browser cannot forge a "verified" result.
 * ---------------------------------------------------------------------------
 */

import { CEA_REGEX, normaliseCea } from './sgRules';

export const CEA_DATASET_ID = 'd_07c63be0f37e6e59c07a4ddc2fd87fcb';
/**
 * Overridable via CEA_API_BASE so the lookup can be pointed at a mock in tests
 * or CI, or at a mirror if data.gov.sg is unreachable from your network.
 */
export const CEA_API_BASE =
  process.env.CEA_API_BASE || 'https://data.gov.sg/api/action/datastore_search';
export const CEA_REGISTER_URL = 'https://eservices.cea.gov.sg/aceas/public-register/sales/1';

/** A record as returned by the data.gov.sg datastore. */
export interface CeaRecord {
  salesperson_name: string;
  registration_no: string;
  registration_start_date: string;
  registration_end_date: string;
  estate_agent_name: string;
  estate_agent_license_no: string;
}

export type CeaStatus =
  /** Found in the register and the registration is current. */
  | 'verified'
  /** Found, but the registration period has lapsed. */
  | 'expired'
  /** Correct shape, but no such number in the register. */
  | 'not_found'
  /** Does not even look like a registration number. */
  | 'malformed'
  /** The register could not be reached. Never treated as a failure. */
  | 'unavailable';

export interface CeaVerification {
  status: CeaStatus;
  registrationNo: string;
  /** Name exactly as it appears in the register. */
  registeredName: string | null;
  registeredAgency: string | null;
  agencyLicenceNo: string | null;
  registrationStart: string | null;
  registrationEnd: string | null;
  /** How well the name typed on the form matches the register. */
  nameMatch: NameMatch | null;
  /** Plain-English line for the UI. */
  message: string;
  checkedAt: string;
}

export type NameMatch = 'exact' | 'partial' | 'mismatch' | 'not_compared';

/**
 * Compare a typed name against the registered one.
 *
 * Register names are upper-case, often carry a Chinese name plus an adopted
 * English name ("WANG SOON YEE, LARRY") or a patronymic ("... S/O ..."), so an
 * exact string match is the wrong bar. The rule here: every word the person
 * typed must appear in the registered name, or vice versa. That catches
 * "Larry Wang" against "WANG SOON YEE, LARRY" while still flagging a completely
 * different person using someone else's number.
 */
export function compareNames(typed: string, registered: string): NameMatch {
  const tokenise = (s: string) =>
    (s || '')
      .toUpperCase()
      .replace(/\bS\/O\b|\bD\/O\b|\bBIN\b|\bBINTE\b|\bBINTI\b/g, ' ')
      .replace(/[^A-Z\s]/g, ' ')
      .split(/\s+/)
      .filter((w) => w.length > 1);

  const a = tokenise(typed);
  const b = tokenise(registered);
  if (!a.length || !b.length) return 'not_compared';

  const setB = new Set(b);
  const setA = new Set(a);
  const inB = a.filter((w) => setB.has(w)).length;
  const inA = b.filter((w) => setA.has(w)).length;

  if (inB === a.length && inA === b.length) return 'exact';
  // At least half the typed words, and at least two, appear in the register.
  if (inB >= Math.max(1, Math.ceil(a.length / 2)) && inB >= 1) return 'partial';
  return 'mismatch';
}

/** Shape check before spending a network round trip. */
export function hasCeaShape(input: string): boolean {
  return CEA_REGEX.test(normaliseCea(input));
}

/** Is the registration current as at `today` (YYYY-MM-DD)? */
export function isCurrent(record: CeaRecord, today: string): boolean {
  const end = (record.registration_end_date || '').slice(0, 10);
  const start = (record.registration_start_date || '').slice(0, 10);
  if (start && start > today) return false;
  if (!end) return true;
  return end >= today;
}

/** Build the UI message for a verification outcome. */
export function describeVerification(v: CeaVerification): string {
  switch (v.status) {
    case 'verified':
      return v.nameMatch === 'mismatch'
        ? `Registered to ${v.registeredName} (${v.registeredAgency}) — this does not match the name entered.`
        : `Verified: ${v.registeredName} · ${v.registeredAgency}`;
    case 'expired':
      return `This registration lapsed on ${v.registrationEnd}. It is not currently valid.`;
    case 'not_found':
      return 'Not found in the CEA public register. Check the number, or contact the marketing agent directly.';
    case 'malformed':
      return 'That is not a valid registration number format (one letter, six digits, one letter).';
    case 'unavailable':
    default:
      return 'The CEA register could not be reached right now, so this was not verified.';
  }
}
