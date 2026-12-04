/**
 * scripts/test-sg-rules.ts — run with: npm run test:rules
 * Assertion harness over the regulatory date math. No test framework needed.
 */
import {
  computeExitDate, propertyMilestones, ssdRateAt, suggestSsdRegime,
  ageNextBirthday, isSrsWindow, srsDeadline, dependentMilestones,
  parseRelativeDate, addYears, addMonths, addDays, monthsBetween,
  monthsToExit, exitBadge, radarGroup, formatSgDate, todaySg,
} from '../utils/sgRules';
import { normaliseSgMobile, buildWaLink, renderTemplate, suggestSlug } from '../utils/whatsapp';
import { parseNoteHeuristically } from '../lib/voiceFallback';
import { compareNames, hasCeaShape, isCurrent } from '../utils/cea';

let pass = 0;
const failures: string[] = [];

function eq(label: string, actual: unknown, expected: unknown) {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a === e) { pass++; return; }
  failures.push(`${label}\n    expected ${e}\n    actual   ${a}`);
}

// ---------------------------------------------------------------- date maths
eq('addYears leap clamp', addYears('2020-02-29', 5), '2025-02-28');
eq('addYears normal', addYears('2021-08-28', 5), '2026-08-28');
eq('addMonths month-end clamp', addMonths('2026-01-31', 1), '2026-02-28');
eq('addMonths negative', addMonths('2026-08-28', -9), '2025-11-28');
eq('addDays across year', addDays('2026-12-31', 1), '2027-01-01');
eq('monthsBetween partial', monthsBetween('2026-01-15', '2026-07-14'), 5);
eq('monthsBetween exact', monthsBetween('2026-01-15', '2026-07-15'), 6);

// ------------------------------------------------------------- HDB MOP rules
eq('HDB Standard 5-yr MOP',
  computeExitDate({ propertyCategory: 'hdb_standard', keyOrOtpDate: '2021-08-28' }).exitDate,
  '2026-08-28');
eq('HDB Plus/Prime 10-yr MOP',
  computeExitDate({ propertyCategory: 'hdb_plus_prime', keyOrOtpDate: '2025-03-15' }).exitDate,
  '2035-03-15');
eq('Pre-Oct-2024 PLH is 10 yrs, not 5',
  computeExitDate({ propertyCategory: 'hdb_plh_pre_oct_2024', keyOrOtpDate: '2023-06-01' }).exitDate,
  '2033-06-01');
eq('MOP manual override wins',
  computeExitDate({
    propertyCategory: 'hdb_standard', keyOrOtpDate: '2021-08-28', manualExitDate: '2027-02-14',
  }).exitDate,
  '2027-02-14');
eq('MOP override flagged',
  computeExitDate({
    propertyCategory: 'hdb_standard', keyOrOtpDate: '2021-08-28', manualExitDate: '2027-02-14',
  }).isOverridden,
  true);
eq('MOP label', computeExitDate({ propertyCategory: 'hdb_standard', keyOrOtpDate: '2021-08-28' }).label, 'HDB 5-Yr MOP');
eq('no category -> no date', computeExitDate({ propertyCategory: 'none', keyOrOtpDate: '2021-08-28' }).exitDate, null);
eq('missing key date -> null', computeExitDate({ propertyCategory: 'hdb_standard', keyOrOtpDate: null }).exitDate, null);

// ------------------------------------------------------------------ SSD rules
// SSD falls to 0% only once the holding period is EXCEEDED -> anniversary + 1 day.
eq('SSD 4-yr regime exit date',
  computeExitDate({ propertyCategory: 'private_residential', keyOrOtpDate: '2025-09-10', ssdRegime: 'ssd_4yr' }).exitDate,
  '2029-09-11');
eq('SSD 3-yr regime exit date',
  computeExitDate({ propertyCategory: 'private_residential', keyOrOtpDate: '2024-05-20', ssdRegime: 'ssd_3yr' }).exitDate,
  '2027-05-21');
eq('SSD label 4yr',
  computeExitDate({ propertyCategory: 'private_residential', keyOrOtpDate: '2025-09-10', ssdRegime: 'ssd_4yr' }).label,
  'Condo SSD (4-Yr)');

eq('regime suggest on/after 4 Jul 2025', suggestSsdRegime('2025-07-04'), 'ssd_4yr');
eq('regime suggest 3 Jul 2025 -> old', suggestSsdRegime('2025-07-03'), 'ssd_3yr');
eq('regime suggest 2019 -> old', suggestSsdRegime('2019-01-01'), 'ssd_3yr');

// IRAS worked example: bought 7 Jul 2025, sold 9 May 2026 -> under 1 year -> 16%
eq('SSD 16% within yr 1', ssdRateAt('2025-07-07', '2026-05-09', 'ssd_4yr').ratePct, 16);
eq('SSD 12% in yr 2', ssdRateAt('2025-07-07', '2027-01-01', 'ssd_4yr').ratePct, 12);
eq('SSD 8% in yr 3', ssdRateAt('2025-07-07', '2028-01-01', 'ssd_4yr').ratePct, 8);
eq('SSD 4% in yr 4', ssdRateAt('2025-07-07', '2029-01-01', 'ssd_4yr').ratePct, 4);
eq('SSD 4% ON the 4-yr anniversary', ssdRateAt('2025-07-07', '2029-07-07', 'ssd_4yr').ratePct, 4);
eq('SSD 0% day after 4 yrs', ssdRateAt('2025-07-07', '2029-07-08', 'ssd_4yr').ratePct, 0);
eq('old regime 12% yr 1', ssdRateAt('2024-01-10', '2024-06-01', 'ssd_3yr').ratePct, 12);
eq('old regime 0% day after 3 yrs', ssdRateAt('2024-01-10', '2027-01-11', 'ssd_3yr').ratePct, 0);

// ------------------------------------------------ 9m / 6m / 3m milestone dates
const mop = computeExitDate({ propertyCategory: 'hdb_standard', keyOrOtpDate: '2021-08-28' });
const alerts = propertyMilestones(mop, { estate: 'Tampines GreenRidges', block: 'Blk 612A' });
eq('3 milestones generated', alerts.length, 3);
eq('9m alert date', alerts[0].dueDate, '2025-11-28');
eq('6m alert date', alerts[1].dueDate, '2026-02-28');
eq('3m alert date', alerts[2].dueDate, '2026-05-28');
eq('9m template key', alerts[0].templateKey, 'mop_9m');
const ssdAlerts = propertyMilestones(
  computeExitDate({ propertyCategory: 'private_residential', keyOrOtpDate: '2025-09-10', ssdRegime: 'ssd_4yr' }));
eq('SSD alert kind', ssdAlerts[1].kind, 'ssd_6m');
eq('SSD alert uses ssd_exit template', ssdAlerts[1].templateKey, 'ssd_exit');

// ----------------------------------------------------------------- ANB / badges
eq('ANB turns 37', ageNextBirthday('1990-06-15', '2026-12-02').ageNextBirthday, 37);
eq('ANB current age 36', ageNextBirthday('1990-06-15', '2026-12-02').currentAge, 36);
eq('ANB next birthday', ageNextBirthday('1990-06-15', '2026-12-02').nextBirthday, '2027-06-15');
eq('ANB not urgent at 195 days', ageNextBirthday('1990-06-15', '2026-12-02').isUrgent, false);
eq('ANB urgent at 18 days', ageNextBirthday('1991-12-20', '2026-12-02').daysUntilNextBirthday, 18);
eq('ANB urgent flag', ageNextBirthday('1991-12-20', '2026-12-02').isUrgent, true);
eq('ANB on birthday rolls to next year', ageNextBirthday('1990-12-02', '2026-12-02').nextBirthday, '2027-12-02');
eq('ANB leap-day birthday clamps', ageNextBirthday('1992-02-29', '2026-12-02').nextBirthday, '2027-02-28');
eq('exit badge months', exitBadge(mop, '2026-02-28'), 'HDB 5-Yr MOP · 6m Left');
eq('exit badge cleared', exitBadge(mop, '2026-09-01'), 'HDB 5-Yr MOP · Cleared');
eq('monthsToExit', monthsToExit('2026-08-28', '2026-02-28'), 6);

// --------------------------------------------------------------------- SRS/kids
eq('SRS window 2 Dec', isSrsWindow('2026-12-02'), true);
eq('SRS window 1 Nov', isSrsWindow('2026-11-01'), true);
eq('SRS window 31 Oct', isSrsWindow('2026-10-31'), false);
eq('SRS window 1 Jan', isSrsWindow('2027-01-01'), false);
eq('SRS deadline in window', srsDeadline('2026-12-02'), '2026-12-31');
eq('SRS deadline after window', srsDeadline('2027-02-01'), '2027-12-31');
eq('child turning 18 flagged',
  dependentMilestones('2009-01-20', 'Ethan', '2026-12-02').map((m) => [m.kind, m.dueDate]),
  [['child_turns_18', '2027-01-20']]);
eq('child turning 21 flagged',
  dependentMilestones('2006-02-10', 'Clara', '2026-12-02').map((m) => m.kind),
  ['child_turns_21']);
eq('child outside window not flagged', dependentMilestones('2015-05-05', 'Kai', '2026-12-02').length, 0);

// ------------------------------------------------------- relative date parsing
// 2026-12-02 is a Wednesday.
eq('today', parseRelativeDate('follow up today', '2026-12-02'), '2026-12-02');
eq('tomorrow', parseRelativeDate('call him tomorrow', '2026-12-02'), '2026-12-03');
eq('this Friday', parseRelativeDate('meeting this friday', '2026-12-02'), '2026-12-04');
eq('bare Friday', parseRelativeDate('see him friday', '2026-12-02'), '2026-12-04');
eq('next Tuesday', parseRelativeDate('follow up next tuesday', '2026-12-02'), '2026-12-08');
eq('next Monday', parseRelativeDate('next monday please', '2026-12-02'), '2026-12-07');
eq('bare Wednesday rolls a week', parseRelativeDate('wednesday', '2026-12-02'), '2026-12-09');
eq('in 3 days', parseRelativeDate('in 3 days', '2026-12-02'), '2026-12-05');
eq('in two weeks', parseRelativeDate('ping me in two weeks', '2026-12-02'), '2026-12-16');
eq('next week', parseRelativeDate('next week ah', '2026-12-02'), '2026-12-09');
eq('end of month', parseRelativeDate('end of the month', '2026-12-02'), '2026-12-31');
eq('15 Jan rolls to next year', parseRelativeDate('15 jan', '2026-12-02'), '2027-01-15');
eq('20 Dec stays', parseRelativeDate('20 december', '2026-12-02'), '2026-12-20');
eq('literal iso', parseRelativeDate('on 2027-03-09 lah', '2026-12-02'), '2027-03-09');
eq('no match -> null', parseRelativeDate('sometime soon', '2026-12-02'), null);
// Regression: an incidental weekday token must not beat the real timing phrase.
eq('"newly wed" is not Wednesday',
  parseRelativeDate('met her at the expo, newly wed, follow up next tuesday', '2026-12-02'),
  '2026-12-08');
eq('bare "wed" in newlywed alone -> null',
  parseRelativeDate('newly wed couple looking at a resale flat', '2026-12-02'), null);
eq('qualified beats bare weekday',
  parseRelativeDate('saw him monday at the showflat, meeting again next friday', '2026-12-02'),
  '2026-12-11');
eq('timing cue beats incidental weekday',
  parseRelativeDate('sunday market chat, call him on thursday', '2026-12-02'), '2026-12-03');

// ------------------------------------------------------- note parsing (lead)
eq('name after capitalised "Met"',
  parseNoteHeuristically('Met Priscilla Goh at the Jurong Point roadshow, 41 years old', '2026-12-02').full_name,
  'Priscilla Goh');
eq('name after lowercase "met"',
  parseNoteHeuristically('met darren lim at suntec', '2026-12-02').full_name, null);
eq('name after "spoke to"',
  parseNoteHeuristically('Spoke to Mrs Tan Mei Ling about her ISP', '2026-12-02').full_name,
  'Mrs Tan Mei Ling');
eq('phone pulled from note',
  parseNoteHeuristically('Met Alvin Koh, his number is 9876 5432', '2026-12-02').phone_raw,
  '6598765432');
eq('newlywed note still tags Newlywed, not Wednesday',
  parseNoteHeuristically('Met Priscilla Goh at the expo, newly wed, follow up next tuesday', '2026-12-02').life_stage_tags,
  ['Newlywed']);
eq('newlywed follow-up date correct',
  parseNoteHeuristically('Met Priscilla Goh at the expo, newly wed, follow up next tuesday', '2026-12-02').next_follow_up,
  '2026-12-08');
eq('insurance + property -> both',
  parseNoteHeuristically('Met Jon Wee, his BTO hits MOP soon and he wants a whole life plan', '2026-12-02').client_track,
  'both');
eq('roadshow source detected',
  parseNoteHeuristically('Met Siti at the Jurong Point roadshow', '2026-12-02').source,
  'roadshow_booth');
eq('age captured, dob left null',
  [
    parseNoteHeuristically('Met Alvin Koh, 41 years old', '2026-12-02').age_mentioned,
    parseNoteHeuristically('Met Alvin Koh, 41 years old', '2026-12-02').dob,
  ],
  [41, null]);

// --------------------------------------------------------------- radar grouping
eq('overdue', radarGroup('2026-12-01', '2026-12-02'), 'overdue');
eq('due today', radarGroup('2026-12-02', '2026-12-02'), 'due_today');
eq('next 7 days', radarGroup('2026-12-08', '2026-12-02'), 'next_7_days');
eq('later', radarGroup('2026-12-20', '2026-12-02'), 'later');

// --------------------------------------------------------------- phone + WA
eq('bare 8-digit 9', normaliseSgMobile('91234567').e164, '6591234567');
eq('bare 8-digit 8', normaliseSgMobile('8123 4567').e164, '6581234567');
eq('+65 form', normaliseSgMobile('+65 9123-4567').e164, '6591234567');
eq('already 65-prefixed', normaliseSgMobile('6591234567').e164, '6591234567');
eq('0065 prefix stripped', normaliseSgMobile('0065 91234567').e164, '6591234567');
eq('landline rejected', normaliseSgMobile('61234567').ok, false);
eq('too short rejected', normaliseSgMobile('8123456').ok, false);
eq('pretty form', normaliseSgMobile('91234567').pretty, '+65 9123 4567');
eq('wa link', buildWaLink('91234567', 'Hi Darren!'), 'https://wa.me/6591234567?text=Hi%20Darren!');
eq('wa link invalid phone', buildWaLink('61234567', 'hi'), null);

// ------------------------------------------------------------ template render
eq('render all tokens',
  renderTemplate('Hi {Name}, your unit at {Block} {Estate} hits MOP in {Months_Left} months!',
    { Name: 'Darren', Block: 'Blk 612A', Estate: 'Tampines GreenRidges', Months_Left: 6 }),
  'Hi Darren, your unit at Blk 612A Tampines GreenRidges hits MOP in 6 months!');
eq('missing name falls back', renderTemplate('Hi {Name}!', {}), 'Hi there!');
eq('empty token collapses spaces', renderTemplate('Unit {Block} at {Estate} ok', { Estate: 'Bedok' }), 'Unit at Bedok ok');
eq('case-insensitive token', renderTemplate('Hi {name}', { Name: 'Wei' }), 'Hi Wei');
eq('spaced token', renderTemplate('Hi { Name }', { Name: 'Wei' }), 'Hi Wei');
eq('slug shape', /^[a-z0-9-]+-[a-z0-9]{4}$/.test(suggestSlug('Treasure at Tampines')), true);
eq('formatSgDate', formatSgDate('2026-08-28'), '28 Aug 2026');
eq('todaySg shape', /^\d{4}-\d{2}-\d{2}$/.test(todaySg()), true);

// --------------------------------------------------------- CEA register
// Real registrations use at least R and P prefixes; L is an AGENCY licence
// prefix, so the shape check must not narrow the leading letter.
eq('R prefix valid', hasCeaShape('R012345A'), true);
eq('P prefix valid', hasCeaShape('P015022G'), true);
eq('lowercase + spaces normalised', hasCeaShape('r0123 45a'), true);
eq('too few digits', hasCeaShape('R01234A'), false);
eq('missing trailing letter', hasCeaShape('R0123456'), false);
eq('agency licence is not a salesperson no', hasCeaShape('L3006213G'), false);

eq('exact name match', compareNames('Larry Wang Soon Yee', 'WANG SOON YEE, LARRY'), 'exact');
eq('partial name match', compareNames('Larry Wang', 'WANG SOON YEE, LARRY'), 'partial');
eq('patronymic tokens ignored',
  compareNames('Mohamed Rahimatullah', 'MOHAMED RAHIMATULLAH S/O S M IBRAHIM (MOHD)'), 'partial');
eq('different person flagged', compareNames('Bob Tan', 'WANG SOON YEE, LARRY'), 'mismatch');

const REC = {
  salesperson_name: 'X', registration_no: 'R012345A',
  registration_start_date: '2011-01-01', registration_end_date: '2029-12-31',
  estate_agent_name: 'Y', estate_agent_license_no: 'L3006213G',
};
eq('current registration', isCurrent(REC, '2026-12-02'), true);
eq('lapsed registration', isCurrent({ ...REC, registration_end_date: '2026-01-31' }, '2026-12-02'), false);
eq('not yet started', isCurrent({ ...REC, registration_start_date: '2027-01-01' }, '2026-12-02'), false);

// ----------------------------------------------------------------------- report
console.log(`\n  ${pass} passed, ${failures.length} failed\n`);
if (failures.length) {
  for (const f of failures) console.error(`  ✗ ${f}\n`);
  process.exit(1);
}
console.log('  All SG regulatory rules verified.\n');
