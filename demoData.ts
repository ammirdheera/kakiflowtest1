/**
 * lib/demoData.ts
 * ---------------------------------------------------------------------------
 * Realistic Singapore seed data.
 *
 * Used in two places:
 *   1. DEMO MODE — when Supabase env vars are absent the app loads this so
 *      `npm run dev` gives a working, populated UI with zero configuration.
 *   2. supabase/seed.sql mirrors these same records for a real database.
 *
 * Dates are generated RELATIVE TO TODAY so the radar always has something in
 * every bucket (overdue / due today / next 7 days) whenever the demo is opened.
 * ---------------------------------------------------------------------------
 */

import {
  addDays, addMonths, addYears, computeExitDate, todaySg, type IsoDate,
} from '@/utils/sgRules';
import type {
  FamilyMember, Lead, Listing, Profile, Template, ViewingSlot, ViewingWindow,
} from '@/types/database';

const DEMO_AGENT = '00000000-0000-4000-8000-000000000001';

/** Build an ISO timestamp for a given SGT date + hour/minute. */
function sgtAt(date: IsoDate, hour: number, minute = 0): string {
  // +08:00 offset is fixed year-round in Singapore — no DST.
  const hh = String(hour).padStart(2, '0');
  const mm = String(minute).padStart(2, '0');
  return new Date(`${date}T${hh}:${mm}:00+08:00`).toISOString();
}

export function buildDemoData(today: IsoDate = todaySg()) {
  // Work backwards from today so every radar bucket is populated.
  const keyCollection5yr = addMonths(addYears(today, -5), 6);   // MOP in ~6 months
  const keyCollection3m = addMonths(addYears(today, -5), 3);    // MOP in ~3 months
  const keyCollectionPlus = addMonths(today, -14);              // Plus flat, 10-yr MOP
  const condoPurchase = addMonths(today, -9);                   // bought after 4 Jul 2025
  const oldCondoPurchase = '2024-02-20';                        // 3-yr SSD regime

  const profile: Profile = {
    id: DEMO_AGENT,
    full_name: 'Marcus Tan',
    cea_no: 'R058421C',
    agency_name: 'PropNex Realty',
    whatsapp_e164: '6598761234',
    telegram_chat_id: null,
    digest_email: 'marcus@example.sg',
    digest_enabled: true,
    digest_hour_sgt: 8,
    digest_minute_sgt: 30,
    default_template_key: 'mop_6m',
    created_at: sgtAt(addMonths(today, -8), 9),
    updated_at: sgtAt(today, 9),
  };

  const base = {
    agent_id: DEMO_AGENT,
    is_archived: false,
    raw_transcript: null as string | null,
    manual_exit_date: null as string | null,
    created_at: sgtAt(addMonths(today, -3), 10),
    updated_at: sgtAt(today, 9),
  };

  /** `exit_date` is a GENERATED column in Postgres, so demo mode derives it
   *  the same way — which also asserts that sgRules.ts and schema.sql agree. */
  type LeadSeed = Omit<Lead, 'exit_date'>;

  const withExitDate = (seed: LeadSeed): Lead => ({
    ...seed,
    exit_date: computeExitDate({
      propertyCategory: seed.property_category,
      keyOrOtpDate: seed.key_or_otp_date,
      ssdRegime: seed.ssd_regime_sel,
      manualExitDate: seed.manual_exit_date,
    }).exitDate,
  });

  const leadSeeds: LeadSeed[] = [
    {
      ...base,
      id: 'lead-0001',
      full_name: 'Darren Lim Wei Jie',
      phone_e164: '6591234567',
      email: 'darren.lim@example.sg',
      client_track: 'both',
      life_stage_tags: ['Newborn', 'BTO Upgrader'],
      notes:
        'Met at Suntec Wealth Expo. 32, wife just delivered first baby. Looking at whole life + ' +
        'hospital plan for the newborn. Also owns Tampines BTO hitting MOP — wants to understand ' +
        'upgrade budget before committing to premiums.',
      raw_transcript:
        'Met Darren at Suntec roadshow, 32 years old, just had a newborn, looking at whole life and ' +
        'hospital plan, his Tampines BTO is hitting MOP soon, follow up next Tuesday.',
      next_follow_up: addDays(today, 1),
      pdpa_consent: true,
      pdpa_consent_at: sgtAt(addMonths(today, -1), 14, 20),
      source: 'roadshow_booth',
      event_tag: 'Suntec Wealth Expo 2026',
      captured_at: sgtAt(addMonths(today, -1), 14, 20),
      property_category: 'hdb_standard',
      estate_name: 'Tampines GreenRidges',
      block_unit: 'Blk 612A #11-123',
      key_or_otp_date: keyCollection5yr,
      ssd_regime_sel: 'none',
      dob: addDays(addYears(today, -33), 18),   // currently 32; ANB 33 inside 45 days
      srs_eligible: false,
      policies_held: ['Hospital/ISP'],
    },
    {
      ...base,
      id: 'lead-0002',
      full_name: 'Siti Nurhaliza Binte Rahman',
      phone_e164: '6598112233',
      email: 'siti.r@example.sg',
      client_track: 'property',
      life_stage_tags: ['BTO Upgrader'],
      notes:
        'Sembawang 4-room, MOP in about 3 months. Husband is a teacher, combined income ~S$11k. ' +
        'Keen on an EC in the north. Already asked about ABSD-free transition timing.',
      next_follow_up: addDays(today, -2),        // overdue
      pdpa_consent: true,
      pdpa_consent_at: sgtAt(addMonths(today, -2), 11),
      source: 'open_house',
      event_tag: 'Canberra Crescent Open House',
      captured_at: sgtAt(addMonths(today, -2), 11),
      property_category: 'hdb_standard',
      estate_name: 'Canberra Vista',
      block_unit: 'Blk 128B #07-45',
      key_or_otp_date: keyCollection3m,
      ssd_regime_sel: 'none',
      dob: '1989-04-12',
      srs_eligible: false,
      policies_held: [],
    },
    {
      ...base,
      id: 'lead-0003',
      full_name: 'Jonathan Wee Keng Hoe',
      phone_e164: '6596540987',
      email: 'jon.wee@example.sg',
      client_track: 'both',
      life_stage_tags: ['Investor', 'Pre-Retiree'],
      notes:
        'Director at a logistics firm. Bought a 3-bedder at The Continuum after the Jul 2025 SSD ' +
        'change — knows he is in the 4-year regime and wants a reminder before the window clears. ' +
        'High income, has not maxed SRS this year.',
      next_follow_up: today,                     // due today
      pdpa_consent: true,
      pdpa_consent_at: sgtAt(addMonths(today, -5), 16, 45),
      source: 'referral',
      event_tag: 'Referred by Alvin Koh',
      captured_at: sgtAt(addMonths(today, -5), 16, 45),
      property_category: 'private_residential',
      estate_name: 'The Continuum',
      block_unit: '18 Thiam Siew Ave #22-07',
      key_or_otp_date: condoPurchase,
      ssd_regime_sel: 'ssd_4yr',
      dob: '1976-11-30',
      srs_eligible: true,
      policies_held: ['Whole Life', 'CI/Early CI', 'ILP/Wealth', 'Mortgage/HPS'],
    },
    {
      ...base,
      id: 'lead-0004',
      full_name: 'Priya Raman',
      phone_e164: '6590223344',
      email: 'priya.raman@example.sg',
      client_track: 'insurance',
      life_stage_tags: ['Pre-Retiree'],
      notes:
        'Senior nurse at SGH. Two children — elder approaching 18 so the child Shield rider needs ' +
        'a relook. SRS-eligible, contributes most years but late.',
      next_follow_up: addDays(today, 4),
      pdpa_consent: true,
      pdpa_consent_at: sgtAt(addMonths(today, -6), 19, 10),
      source: 'existing_client',
      event_tag: null,
      captured_at: sgtAt(addMonths(today, -6), 19, 10),
      property_category: 'none',
      estate_name: null,
      block_unit: null,
      key_or_otp_date: null,
      ssd_regime_sel: 'none',
      dob: '1978-07-22',
      srs_eligible: true,
      policies_held: ['Hospital/ISP', 'Term', 'ILP/Wealth'],
    },
    {
      ...base,
      id: 'lead-0005',
      full_name: 'Chloe Ng Hui Min',
      phone_e164: '6587445566',
      email: null,
      client_track: 'property',
      life_stage_tags: ['Newlywed'],
      notes:
        'Collected keys to a Plus flat in Bayshore — 10-year MOP, so this is a long-term nurture ' +
        'contact, not a near-term seller. Interested in renovation loan referrals.',
      next_follow_up: null,
      pdpa_consent: false,                        // deliberately un-consented
      pdpa_consent_at: null,
      source: 'portal_listing',
      event_tag: 'PropertyGuru enquiry',
      captured_at: sgtAt(addDays(today, -9), 20, 5),
      property_category: 'hdb_plus_prime',
      estate_name: 'Bayshore Palms',
      block_unit: 'Blk 7C #15-88',
      key_or_otp_date: keyCollectionPlus,
      ssd_regime_sel: 'none',
      dob: '1996-02-29',                          // leap-day DOB, exercises the clamp
      srs_eligible: false,
      policies_held: [],
    },
    {
      ...base,
      id: 'lead-0006',
      full_name: 'Alvin Koh Boon Teck',
      phone_e164: '6593338899',
      email: 'alvin.koh@example.sg',
      client_track: 'property',
      life_stage_tags: ['Investor'],
      notes:
        'Owns a Bedok condo bought Feb 2024, so he sits in the OLD 3-year SSD regime — his window ' +
        'clears earlier than the 4-year clients. Watching for the right exit.',
      next_follow_up: addDays(today, 6),
      pdpa_consent: true,
      pdpa_consent_at: sgtAt(addMonths(today, -4), 13),
      source: 'cold_networking',
      event_tag: 'Bedok Investors Meetup',
      captured_at: sgtAt(addMonths(today, -4), 13),
      property_category: 'private_residential',
      estate_name: 'Bedok Residences',
      block_unit: '355 New Upper Changi Rd #09-12',
      key_or_otp_date: oldCondoPurchase,
      ssd_regime_sel: 'ssd_3yr',
      dob: '1984-09-05',
      srs_eligible: true,
      policies_held: ['Term', 'Mortgage/HPS'],
    },
  ];

  const leads: Lead[] = leadSeeds.map(withExitDate);

  const family: FamilyMember[] = [
    {
      id: 'fam-0001', agent_id: DEMO_AGENT, lead_id: 'lead-0001', relationship: 'spouse',
      name: 'Rachel Tan Mei Ling', dob: '1993-03-18', notes: 'Homemaker on maternity leave',
      created_at: base.created_at,
    },
    {
      id: 'fam-0002', agent_id: DEMO_AGENT, lead_id: 'lead-0001', relationship: 'child',
      name: 'Baby Lim', dob: addMonths(today, -2), notes: 'Newborn — ISP enrolment window',
      created_at: base.created_at,
    },
    {
      id: 'fam-0003', agent_id: DEMO_AGENT, lead_id: 'lead-0004', relationship: 'child',
      name: 'Anjali Raman', dob: addDays(addYears(today, -18), 40), notes: 'Turns 18 soon',
      created_at: base.created_at,
    },
    {
      id: 'fam-0004', agent_id: DEMO_AGENT, lead_id: 'lead-0004', relationship: 'child',
      name: 'Dev Raman', dob: addDays(addYears(today, -21), 75), notes: 'Turns 21 — own policy transfer',
      created_at: base.created_at,
    },
    {
      id: 'fam-0005', agent_id: DEMO_AGENT, lead_id: 'lead-0003', relationship: 'spouse',
      name: 'Serene Wee', dob: '1979-06-02', notes: null, created_at: base.created_at,
    },
  ];

  const listings: Listing[] = [
    {
      id: 'list-0001',
      agent_id: DEMO_AGENT,
      slug: 'treasure-at-tampines-22-11-a4f2',
      project_name: 'Treasure at Tampines',
      block_street: 'Blk 31 Tampines Lane #22-11',
      asking_price: 1388000,
      property_type: '3-Bedroom Condo (1,066 sqft)',
      cobroke_note: '50/50 Co-Broke Welcome · 2% gross',
      seller_brief: 'Owner relocating to KL in Mar. Flexible on completion. Tenanted till Feb.',
      status: 'live',
      require_cea_verification: true,
      created_at: sgtAt(addDays(today, -6), 10),
      updated_at: sgtAt(addDays(today, -1), 10),
    },
    {
      id: 'list-0002',
      agent_id: DEMO_AGENT,
      slug: 'blk-612a-tampines-greenridges-7b1c',
      project_name: 'Tampines GreenRidges',
      block_street: 'Blk 612A Tampines St 61 #11-123',
      asking_price: 735000,
      property_type: '4-Room HDB (969 sqft)',
      cobroke_note: '50/50 Co-Broke Welcome',
      seller_brief: 'Just cleared MOP. Upgrading to EC — needs 3-month extension of stay.',
      status: 'live',
      require_cea_verification: true,
      created_at: sgtAt(addDays(today, -3), 15),
      updated_at: sgtAt(addDays(today, -1), 15),
    },
  ];

  const saturday = addDays(today, (6 - new Date(`${today}T00:00:00Z`).getUTCDay() + 7) % 7 || 7);

  const windows: ViewingWindow[] = [
    {
      id: 'win-0001', agent_id: DEMO_AGENT, listing_id: 'list-0001',
      viewing_date: saturday, start_time: '14:00:00', end_time: '17:00:00',
      slot_minutes: 20, created_at: sgtAt(addDays(today, -6), 10),
    },
    {
      id: 'win-0002', agent_id: DEMO_AGENT, listing_id: 'list-0002',
      viewing_date: today, start_time: '18:00:00', end_time: '20:00:00',
      slot_minutes: 20, created_at: sgtAt(addDays(today, -3), 15),
    },
    {
      id: 'win-0003', agent_id: DEMO_AGENT, listing_id: 'list-0001',
      viewing_date: addDays(today, -2), start_time: '11:00:00', end_time: '12:00:00',
      slot_minutes: 20, created_at: sgtAt(addDays(today, -6), 10),
    },
  ];

  /** Generate the 20-min slot grid for a window, mirroring the SQL function. */
  function slotsFor(w: ViewingWindow): ViewingSlot[] {
    const out: ViewingSlot[] = [];
    const startH = Number(w.start_time.slice(0, 2));
    const startM = Number(w.start_time.slice(3, 5));
    const endH = Number(w.end_time.slice(0, 2));
    const endM = Number(w.end_time.slice(3, 5));
    const total = (endH * 60 + endM) - (startH * 60 + startM);
    const count = Math.floor(total / w.slot_minutes);

    for (let i = 0; i < count; i++) {
      const fromMin = startH * 60 + startM + i * w.slot_minutes;
      const toMin = fromMin + w.slot_minutes;
      out.push({
        id: `${w.id}-slot-${i}`,
        agent_id: DEMO_AGENT,
        listing_id: w.listing_id,
        window_id: w.id,
        starts_at: sgtAt(w.viewing_date, Math.floor(fromMin / 60), fromMin % 60),
        ends_at: sgtAt(w.viewing_date, Math.floor(toMin / 60), toMin % 60),
        status: 'open',
        buyer_agent_name: null, cea_no: null, agency_name: null, buyer_agent_phone: null,
        financing: null, buyer_notes: null, booked_at: null, booking_ip: null,
        cea_status: null, cea_registered_name: null, cea_registered_agency: null,
        cea_name_match: null, cea_verified_at: null,
        reminder_2h_sent_at: null, followup_24h_sent_at: null,
      });
    }
    return out;
  }

  const slots = windows.flatMap(slotsFor);

  // Pre-book a handful so the roster and the two co-broke triggers have data.
  const bookings: Array<[number, Partial<ViewingSlot>]> = [
    [0, {
      buyer_agent_name: 'Jasmine Toh', cea_no: 'R021874B', agency_name: 'ERA Realty',
      buyer_agent_phone: '6591772244', financing: 'hfe_approved',
      buyer_notes: 'SC family of 4, needs completion by Apr. No extension required.',
      cea_status: 'verified', cea_registered_name: 'TOH LI MIN, JASMINE',
      cea_registered_agency: 'ERA REALTY NETWORK PTE LTD', cea_name_match: 'partial',
    }],
    [2, {
      buyer_agent_name: 'Kenneth Soh', cea_no: 'P045120D', agency_name: 'Huttons Asia',
      buyer_agent_phone: '6598330011', financing: 'bank_ipa',
      buyer_notes: 'Second-timer upgrader, IPA from DBS at 1.35m.',
      cea_status: 'verified', cea_registered_name: 'SOH KENG HOE, KENNETH',
      cea_registered_agency: 'HUTTONS ASIA PTE LTD', cea_name_match: 'partial',
    }],
    [3, {
      buyer_agent_name: 'Grace Lau', cea_no: 'R066201E', agency_name: 'OrangeTee & Tie',
      buyer_agent_phone: '6587661133', financing: 'cash_no_loan',
      buyer_notes: 'Investor buyer, cash purchase, wants tenancy kept in place.',
      // Register was unreachable when this one booked - shows as unverified.
      cea_status: 'unavailable', cea_name_match: null,
    }],
  ];

  const saturdaySlots = slots.filter((s) => s.window_id === 'win-0001');
  for (const [idx, patch] of bookings) {
    const slot = saturdaySlots[idx];
    if (!slot) continue;
    Object.assign(slot, patch, { status: 'booked' as const, booked_at: sgtAt(addDays(today, -1), 21) });
  }

  // Today's evening viewing — drives the "Upcoming Viewings Today" KPI.
  const tonight = slots.filter((s) => s.window_id === 'win-0002');
  if (tonight[0]) {
    Object.assign(tonight[0], {
      status: 'booked' as const,
      buyer_agent_name: 'Marcus Chia', cea_no: 'R033915F', agency_name: 'SRI Pte Ltd',
      buyer_agent_phone: '6596001234', financing: 'hfe_approved',
      buyer_notes: 'First-timer couple with HFE approved at 680k.',
      cea_status: 'verified', cea_registered_name: 'CHIA WEI MING, MARCUS',
      cea_registered_agency: 'SRI PTE. LTD.', cea_name_match: 'partial',
      booked_at: sgtAt(addDays(today, -1), 9),
    });
  }

  // A past viewing — drives the 24-hour post-viewing follow-up trigger.
  const past = slots.filter((s) => s.window_id === 'win-0003');
  if (past[0]) {
    Object.assign(past[0], {
      status: 'booked' as const,
      buyer_agent_name: 'Dorothy Pang', cea_no: 'R012340G', agency_name: 'PropNex Realty',
      buyer_agent_phone: '6590887766', financing: 'not_assessed',
      buyer_notes: 'Buyer still deciding between this and a resale EC.',
      // Number is real but registered to someone else - the roster flags this.
      cea_status: 'verified', cea_registered_name: 'LIM BOON HUAT, ANDREW',
      cea_registered_agency: 'PROPNEX REALTY PTE LTD', cea_name_match: 'mismatch',
      booked_at: sgtAt(addDays(today, -4), 12),
    });
  }

  return { profile, leads, family, listings, windows, slots };
}

export const DEMO_AGENT_ID = DEMO_AGENT;

/** System template library, mirrored from schema.sql so demo mode has templates. */
export const DEMO_TEMPLATES: Template[] = [
  ['mop_9m', 'MOP 9-Month Early Planning', 'property', "Hi {Name}, time flies - your unit at {Block} {Estate} hits MOP in 9 months! Many owners start checking their upgrade budget around now so they don't rush later. Want me to share the recent block transactions?", false, 10],
  ['mop_6m', 'MOP 6-Month Valuation Hook', 'property', 'Hi {Name}, congrats - your BTO in {Estate} hits MOP in 6 months! Just pulled the latest resale caveats for your block, want me to send over what your unit can fetch right now?', true, 20],
  ['ssd_exit', 'Condo SSD Exit Window', 'property', "Hi {Name}, your unit at {Estate} clears its SSD holding period in {Months_Left} months. If you're thinking of cashing out or restructuring, worth mapping the timeline early - want me to run the numbers?", false, 25],
  ['mop_3m', 'MOP 3-Month Launch Prep', 'property', "Hi {Name}, only 3 months left until {Block} {Estate} officially hits MOP! If you're planning to sell and upgrade this year, let's do a quick 15-min timeline & ABSD-free transition check this week?", false, 30],
  ['pre_viewing_2h', 'Pre-Viewing 2-Hour Confirmation', 'cobroke', 'Hi {Agent_Name}, confirming your viewing of {Listing_Name} today at {Slot_Time}. Unit is {Block}. See you shortly - please WhatsApp me when you reach the lift lobby.', false, 35],
  ['post_viewing_24h', 'Post-Viewing Co-Broke Follow-Up (24h)', 'cobroke', 'Hi {Agent_Name}, thanks for bringing your buyer to view {Listing_Name} yesterday! Any feedback or offer from your buyer so I can update my seller?', false, 40],
  ['anb', 'Insurance ANB (Age Next Birthday)', 'insurance', 'Hi {Name}, happy early birthday! Just a quick heads-up that your Age Next Birthday turns {Age_Next} soon - if you were considering topping up your coverage before rates step up, happy to run a quick comparison for you.', false, 50],
  ['srs_window', 'Nov/Dec SRS Tax Relief', 'insurance', "Hi {Name}, quick year-end reminder before 31 Dec - have you maxed out your SRS contribution for this year's YA tax relief yet? Let me know if you'd like to look at options to deploy your SRS funds.", false, 60],
  ['child_milestone', 'Dependant Turning 18 / 21', 'insurance', "Hi {Name}, your child is turning {Age_Next} soon - that's usually the point where the under-18 Shield rider and any child policy need a relook before premiums step up. Shall I pull up the options?", false, 70],
  ['voice_follow_up', 'General Voice-Note Follow-Up', 'general', 'Hi {Name}, great chatting with you earlier! As promised, following up on what we discussed. When would be a good time this week for a quick 15-min call?', false, 80],
].map(([key, title, category, body, is_default, sort_order]) => ({
  id: `tpl-${key}`,
  agent_id: DEMO_AGENT,
  key: key as string,
  title: title as string,
  category: category as string,
  body: body as string,
  is_default: is_default as boolean,
  sort_order: sort_order as number,
  created_at: '2026-01-01T00:00:00.000Z',
  updated_at: '2026-01-01T00:00:00.000Z',
}));
