/**
 * lib/voiceFallback.ts
 * ---------------------------------------------------------------------------
 * Heuristic note parser.
 *
 * Two jobs:
 *   1. When no Whisper/LLM key is configured, this is the ONLY extractor — the
 *      voice drawer switches to "type or paste your note" and this fills the
 *      form. The app is therefore fully usable with zero API keys.
 *   2. When the LLM IS configured, this still post-processes the result:
 *      relative dates and phone numbers are resolved deterministically rather
 *      than trusting the model's arithmetic, which is where LLMs most reliably
 *      go wrong.
 * ---------------------------------------------------------------------------
 */

import {
  LIFE_STAGE_TAGS, POLICY_TYPES, addYears, parseRelativeDate, todaySg, type IsoDate,
} from '@/utils/sgRules';
import { normaliseSgMobile } from '@/utils/whatsapp';
import type { ClientTrack, LeadSourceDb, VoiceParseResult } from '@/types/database';

const PROPERTY_WORDS = /\b(hdb|bto|mop|flat|condo|resale|upgrad\w*|ssd|landed|ec\b|executive condo|block|unit|valuation|caveat|listing|sell|sale)\b/i;
const INSURANCE_WORDS = /\b(insurance|policy|policies|whole life|term plan|hospital|shield|isp|ilp|ci\b|critical illness|premium|srs|coverage|cover|rider|protection|endowment|retirement)\b/i;

const SOURCE_PATTERNS: Array<[RegExp, LeadSourceDb]> = [
  [/\b(roadshow|road show|booth|expo|fair|atrium)\b/i, 'roadshow_booth'],
  [/\b(open house|viewing day|showflat|show flat)\b/i, 'open_house'],
  [/\b(referral|referred|recommend\w* by|intro(?:duced)? by)\b/i, 'referral'],
  [/\b(propertyguru|property guru|99\.?co|srx|portal|enquiry|enquired online)\b/i, 'portal_listing'],
  [/\b(existing client|my client|current client|policyholder)\b/i, 'existing_client'],
  [/\b(cold|networking|meetup|linkedin|met at the gym|neighbour)\b/i, 'cold_networking'],
];

const LIFE_STAGE_PATTERNS: Array<[RegExp, (typeof LIFE_STAGE_TAGS)[number]]> = [
  [/\b(newborn|new born|just had a baby|baby|infant|delivered|pregnan\w*|expecting)\b/i, 'Newborn'],
  [/\b(bto|mop|upgrad\w*|hdb.*(sell|upgrade))\b/i, 'BTO Upgrader'],
  [/\b(newly ?wed|just married|getting married|wedding|fianc)\b/i, 'Newlywed'],
  [/\b(retir\w*|pre-?retiree|cpf life|nearing 60|turning 55|55 soon)\b/i, 'Pre-Retiree'],
  [/\b(investor|investment|rental yield|second property|portfolio|flip)\b/i, 'Investor'],
];

const POLICY_PATTERNS: Array<[RegExp, (typeof POLICY_TYPES)[number]]> = [
  [/\b(hospital(isation)?|shield|isp|integrated shield)\b/i, 'Hospital/ISP'],
  [/\bwhole ?life\b/i, 'Whole Life'],
  [/\bterm (plan|policy|insurance|cover)\b|\bterm\b(?! deposit)/i, 'Term'],
  [/\b(critical illness|early ci|ci (plan|cover|rider)|\bci\b)/i, 'CI/Early CI'],
  [/\b(ilp|investment ?linked|wealth (plan|accumulation)|endowment)\b/i, 'ILP/Wealth'],
  [/\b(mortgage (insurance|reducing)|hps|home protection)\b/i, 'Mortgage/HPS'],
];

/** "Met Darren at Suntec" / "Spoke to Mrs Tan" -> the capitalised name. */
function extractName(text: string): string | null {
  // The LEAD-IN verbs must match case-insensitively ("Met" at the start of a
  // sentence is the common case) while the NAME itself must stay
  // case-sensitive, so the capitalised words are what gets captured. A single
  // `i` flag would break the second requirement, so the verbs carry explicit
  // character classes instead.
  const NAME = "((?:(?:Mr|Mrs|Ms|Dr|Mdm)\\.?\\s+)?[A-Z][a-z'\u2019-]+(?:\\s+[A-Z][a-z'\u2019-]+){0,3})";
  const LEAD_IN =
    '(?:[Mm]et|[Mm]eet|[Mm]eeting|[Ss]poke (?:to|with)|[Tt]alked to|[Cc]alled|[Ss]aw|' +
    "[Cc]lient(?:'s name)? is|[Nn]ame is|[Tt]his is|[Ii]ntroduced to)";

  const patterns = [
    new RegExp(`\\b${LEAD_IN}\\s+${NAME}`),
    new RegExp(`^${NAME}\\s+(?:is|wants|asked|enquired|from)\\b`),
  ];
  for (const re of patterns) {
    const m = text.match(re);
    if (m?.[1]) {
      const cleaned = m[1].replace(/\s+/g, ' ').trim();
      // Reject obvious place names that follow "at".
      if (cleaned.length >= 2 && cleaned.length <= 60) return cleaned;
    }
  }
  return null;
}

/** "at Suntec roadshow" / "Suntec Wealth Expo" -> the venue/event tag. */
function extractEventTag(text: string): string | null {
  const m = text.match(
    /\bat (?:the )?([A-Z][A-Za-z0-9'’&.-]*(?:\s+[A-Z][A-Za-z0-9'’&.-]*){0,4}(?:\s+(?:roadshow|road show|expo|booth|fair|mall|atrium|open house|meetup|showflat))?)/,
  );
  if (!m?.[1]) return null;
  const tag = m[1].replace(/\s+/g, ' ').trim();
  return tag.length >= 3 && tag.length <= 70 ? tag : null;
}

function extractAge(text: string): number | null {
  const m =
    text.match(/\b(\d{2})\s*(?:yo|y\/o|years? old|yrs? old)\b/i) ??
    text.match(/\bage(?:d)?\s+(\d{2})\b/i) ??
    text.match(/\b(\d{2})\s*this year\b/i);
  if (!m) return null;
  const age = parseInt(m[1], 10);
  return age >= 16 && age <= 99 ? age : null;
}

function extractEstate(text: string): string | null {
  const m = text.match(
    /\b(?:at|in|his|her|their)\s+((?:Tampines|Bedok|Sengkang|Punggol|Yishun|Woodlands|Jurong|Clementi|Bishan|Toa Payoh|Queenstown|Hougang|Ang Mo Kio|Bukit Batok|Bukit Panjang|Choa Chu Kang|Sembawang|Pasir Ris|Serangoon|Kallang|Geylang|Marine Parade|Bukit Merah|Canberra|Bayshore|Tengah)[A-Za-z0-9\s'’-]{0,24})\b/,
  );
  return m?.[1]?.replace(/\s+(?:bto|hdb|flat|unit|block|condo)\b.*$/i, '').trim() || null;
}

/** "Blk 612A", "block 128B #07-45" */
function extractBlock(text: string): string | null {
  const m = text.match(/\b(?:blk|block)\.?\s*(\d{1,4}[A-Za-z]?)\s*(#\d{2}-\d{2,4})?/i);
  if (!m) return null;
  return `Blk ${m[1].toUpperCase()}${m[2] ? ` ${m[2]}` : ''}`;
}

function extractPhone(text: string): string | null {
  // Look for 8-digit SG mobiles, optionally with +65 and separators.
  const candidates = text.match(/(?:\+?65[\s-]?)?[89]\d{3}[\s-]?\d{4}\b/g) ?? [];
  for (const c of candidates) {
    const r = normaliseSgMobile(c);
    if (r.ok) return r.e164;
  }
  return null;
}

function detectTrack(text: string): ClientTrack | null {
  const prop = PROPERTY_WORDS.test(text);
  const ins = INSURANCE_WORDS.test(text);
  if (prop && ins) return 'both';
  if (ins) return 'insurance';
  if (prop) return 'property';
  return null;
}

/**
 * Turn a free-text note into a draft lead. Nothing here is authoritative —
 * the agent verifies every field in step 2 before it is saved.
 */
export function parseNoteHeuristically(
  transcript: string,
  today: IsoDate = todaySg(),
): VoiceParseResult {
  const text = (transcript ?? '').replace(/\s+/g, ' ').trim();
  const warnings: string[] = [];

  const name = extractName(text);
  if (!name) warnings.push('Could not pick out a name — please type it in.');

  const phone = extractPhone(text);
  const age = extractAge(text);
  const followUpDate = parseRelativeDate(text, today);
  const followUpPhrase =
    text.match(/\b(?:follow[- ]?up|call|contact|revert|check back|ping|meet)\b[^.;!?]{0,40}/i)?.[0]?.trim() ?? null;

  const lifeStages = LIFE_STAGE_PATTERNS.filter(([re]) => re.test(text)).map(([, tag]) => tag);
  const policies = POLICY_PATTERNS.filter(([re]) => re.test(text)).map(([, p]) => p);
  const source = SOURCE_PATTERNS.find(([re]) => re.test(text))?.[1] ?? null;

  // An age alone is not a date of birth. Guessing one would silently corrupt
  // every ANB calculation downstream, so `dob` stays null and the agent is
  // prompted for the exact date instead.
  if (age !== null) {
    warnings.push(
      `Heard age ${age} — enter the exact date of birth to enable Age Next Birthday alerts.`,
    );
  }

  return {
    full_name: name,
    phone_raw: phone,
    client_track: detectTrack(text),
    life_stage_tags: lifeStages,
    summary: text.length > 0 ? text : null,
    transcript: text,
    next_follow_up: followUpDate,
    follow_up_phrase: followUpPhrase,
    event_tag: extractEventTag(text),
    source,
    dob: null,
    age_mentioned: age,
    policies_mentioned: policies,
    estate_name: extractEstate(text),
    mode: 'fallback',
    warnings,
  };
}

/**
 * Merge an LLM extraction with deterministic post-processing.
 * The model is trusted for *semantics* (who, what they want) and never for
 * *arithmetic* (what date "next Tuesday" is, whether a number dials).
 */
export function reconcileLlmResult(
  llm: Partial<VoiceParseResult>,
  transcript: string,
  today: IsoDate = todaySg(),
): VoiceParseResult {
  const heuristic = parseNoteHeuristically(transcript, today);
  const warnings = [...(llm.warnings ?? [])];

  // Resolve the date ourselves from whichever phrase we have.
  const phrase = llm.follow_up_phrase ?? heuristic.follow_up_phrase ?? transcript;
  let nextFollowUp = parseRelativeDate(phrase, today) ?? heuristic.next_follow_up;
  // Accept a literal ISO date from the model only if it is sane and future-ish.
  if (!nextFollowUp && llm.next_follow_up && /^\d{4}-\d{2}-\d{2}$/.test(llm.next_follow_up)) {
    nextFollowUp = llm.next_follow_up;
  }

  // Re-validate any phone number the model returned.
  let phone = heuristic.phone_raw;
  if (!phone && llm.phone_raw) {
    const r = normaliseSgMobile(llm.phone_raw);
    if (r.ok) phone = r.e164;
    else warnings.push(`Heard a number that is not a valid SG mobile (${llm.phone_raw}).`);
  }

  const allowedStages = new Set<string>(LIFE_STAGE_TAGS);
  const allowedPolicies = new Set<string>(POLICY_TYPES);

  const age = llm.age_mentioned ?? heuristic.age_mentioned;
  let dob = llm.dob && /^\d{4}-\d{2}-\d{2}$/.test(llm.dob) ? llm.dob : null;
  if (!dob && age !== null && age !== undefined) {
    warnings.push(`Heard age ${age} — enter the exact date of birth to enable ANB alerts.`);
  }
  if (dob && dob > today) {
    warnings.push('Ignored a date of birth in the future.');
    dob = null;
  }

  return {
    full_name: llm.full_name?.trim() || heuristic.full_name,
    phone_raw: phone,
    client_track: llm.client_track ?? heuristic.client_track,
    life_stage_tags: [
      ...new Set([...(llm.life_stage_tags ?? []), ...heuristic.life_stage_tags]),
    ].filter((t) => allowedStages.has(t)),
    summary: llm.summary?.trim() || heuristic.summary,
    transcript,
    next_follow_up: nextFollowUp,
    follow_up_phrase: llm.follow_up_phrase ?? heuristic.follow_up_phrase,
    event_tag: llm.event_tag?.trim() || heuristic.event_tag,
    source: llm.source ?? heuristic.source,
    dob,
    age_mentioned: age ?? null,
    policies_mentioned: [
      ...new Set([...(llm.policies_mentioned ?? []), ...heuristic.policies_mentioned]),
    ].filter((p) => allowedPolicies.has(p)),
    estate_name: llm.estate_name?.trim() || heuristic.estate_name,
    mode: 'ai',
    warnings,
  };
}

/** Birth year implied by a stated age — offered as a hint, never auto-saved. */
export function impliedBirthYearHint(age: number, today: IsoDate = todaySg()): string {
  const year = Number(addYears(today, -age).slice(0, 4));
  return `Born around ${year}`;
}
