-- =====================================================================
--  KakiFlow SG — seed data
--
--  Realistic Singapore records for a real Supabase project.
--
--  HOW TO USE
--  1. Run supabase/schema.sql first.
--  2. Sign up through the app (magic link) so auth.users + profiles exist.
--  3. Run this file. It seeds whichever account you name below, and all
--     dates are RELATIVE TO TODAY so every radar bucket is populated:
--     one client is overdue, one is due today, one hits MOP in ~3 months,
--     one in ~6 months, one ANB falls inside the 45-day window, and there
--     is a past viewing (24h follow-up due) plus one tonight.
--
--  Set the target account here:
-- =====================================================================
\set agent_email 'you@youragency.com.sg'

do $$
declare
  v_agent        uuid;
  v_today        date := (now() at time zone 'Asia/Singapore')::date;
  v_listing_1    uuid;
  v_listing_2    uuid;
  v_win_sat      uuid;
  v_win_tonight  uuid;
  v_win_past     uuid;
  v_lead_darren  uuid;
  v_lead_priya   uuid;
  v_lead_jon     uuid;
  v_saturday     date;
  v_slot         record;
  v_i            integer := 0;
begin
  -- -------------------------------------------------- resolve the agent
  select id into v_agent from auth.users
   where email = current_setting('myapp.agent_email', true)
   limit 1;

  if v_agent is null then
    select id into v_agent from auth.users order by created_at limit 1;
  end if;

  if v_agent is null then
    raise exception
      'No rows in auth.users. Sign up through the app first, then re-run this seed.';
  end if;

  raise notice 'Seeding KakiFlow SG demo data for agent %', v_agent;

  -- Make sure the profile exists and is filled in.
  insert into public.profiles (id, full_name, cea_no, agency_name, whatsapp_e164, digest_email)
  values (v_agent, 'Marcus Tan', 'R058421C', 'PropNex Realty', '6598761234',
          (select email from auth.users where id = v_agent))
  on conflict (id) do update set
    full_name     = coalesce(nullif(public.profiles.full_name, ''), excluded.full_name),
    cea_no        = coalesce(public.profiles.cea_no, excluded.cea_no),
    agency_name   = coalesce(public.profiles.agency_name, excluded.agency_name),
    whatsapp_e164 = coalesce(public.profiles.whatsapp_e164, excluded.whatsapp_e164);

  -- ================================================================
  --  LEADS
  -- ================================================================

  -- 1. Darren — HDB Standard, MOP in ~6 months, ANB inside 45 days,
  --    follow-up tomorrow. The flagship "both tracks" client.
  insert into public.leads (
    agent_id, full_name, phone_e164, email, client_track, life_stage_tags,
    notes, raw_transcript, next_follow_up,
    pdpa_consent, pdpa_consent_at, source, event_tag, captured_at,
    property_category, estate_name, block_unit, key_or_otp_date,
    dob, srs_eligible, policies_held
  ) values (
    v_agent, 'Darren Lim Wei Jie', '6591234567', 'darren.lim@example.sg', 'both',
    array['Newborn', 'BTO Upgrader'],
    'Met at Suntec Wealth Expo. 32, wife just delivered first baby. Looking at whole life + '
    || 'hospital plan for the newborn. Also owns Tampines BTO hitting MOP — wants to understand '
    || 'upgrade budget before committing to premiums.',
    'Met Darren at Suntec roadshow, 32 years old, just had a newborn, looking at whole life and '
    || 'hospital plan, his Tampines BTO is hitting MOP soon, follow up next Tuesday.',
    v_today + 1,
    true, now() - interval '1 month', 'roadshow_booth', 'Suntec Wealth Expo 2026',
    now() - interval '1 month',
    'hdb_standard', 'Tampines GreenRidges', 'Blk 612A #11-123',
    (v_today - interval '5 years' + interval '6 months')::date,
    (v_today - interval '33 years' + interval '18 days')::date, -- currently 32, ANB 33
    false, array['Hospital/ISP']
  ) returning id into v_lead_darren;

  -- 2. Siti — MOP in ~3 months, follow-up OVERDUE by 2 days.
  insert into public.leads (
    agent_id, full_name, phone_e164, email, client_track, life_stage_tags,
    notes, next_follow_up, pdpa_consent, pdpa_consent_at, source, event_tag, captured_at,
    property_category, estate_name, block_unit, key_or_otp_date, dob
  ) values (
    v_agent, 'Siti Nurhaliza Binte Rahman', '6598112233', 'siti.r@example.sg', 'property',
    array['BTO Upgrader'],
    'Sembawang 4-room, MOP in about 3 months. Husband is a teacher, combined income ~S$11k. '
    || 'Keen on an EC in the north. Already asked about ABSD-free transition timing.',
    v_today - 2,
    true, now() - interval '2 months', 'open_house', 'Canberra Crescent Open House',
    now() - interval '2 months',
    'hdb_standard', 'Canberra Vista', 'Blk 128B #07-45',
    (v_today - interval '5 years' + interval '3 months')::date,
    '1989-04-12'
  );

  -- 3. Jonathan — private condo in the NEW 4-year SSD regime,
  --    SRS eligible, follow-up DUE TODAY.
  insert into public.leads (
    agent_id, full_name, phone_e164, email, client_track, life_stage_tags,
    notes, next_follow_up, pdpa_consent, pdpa_consent_at, source, event_tag, captured_at,
    property_category, estate_name, block_unit, key_or_otp_date, ssd_regime_sel,
    dob, srs_eligible, policies_held
  ) values (
    v_agent, 'Jonathan Wee Keng Hoe', '6596540987', 'jon.wee@example.sg', 'both',
    array['Investor', 'Pre-Retiree'],
    'Director at a logistics firm. Bought a 3-bedder at The Continuum after the Jul 2025 SSD '
    || 'change — knows he is in the 4-year regime and wants a reminder before the window clears. '
    || 'High income, has not maxed SRS this year.',
    v_today,
    true, now() - interval '5 months', 'referral', 'Referred by Alvin Koh',
    now() - interval '5 months',
    'private_residential', 'The Continuum', '18 Thiam Siew Ave #22-07',
    (v_today - interval '9 months')::date, 'ssd_4yr',
    '1976-11-30', true, array['Whole Life', 'CI/Early CI', 'ILP/Wealth', 'Mortgage/HPS']
  ) returning id into v_lead_jon;

  -- 4. Priya — insurance only, SRS eligible, two children near 18 and 21.
  insert into public.leads (
    agent_id, full_name, phone_e164, email, client_track, life_stage_tags,
    notes, next_follow_up, pdpa_consent, pdpa_consent_at, source, captured_at,
    dob, srs_eligible, policies_held
  ) values (
    v_agent, 'Priya Raman', '6590223344', 'priya.raman@example.sg', 'insurance',
    array['Pre-Retiree'],
    'Senior nurse at SGH. Two children — elder approaching 18 so the child Shield rider needs '
    || 'a relook. SRS-eligible, contributes most years but late.',
    v_today + 4,
    true, now() - interval '6 months', 'existing_client', now() - interval '6 months',
    '1978-07-22', true, array['Hospital/ISP', 'Term', 'ILP/Wealth']
  ) returning id into v_lead_priya;

  -- 5. Chloe — Plus flat, 10-year MOP (long nurture), NO consent on file,
  --    leap-day date of birth to exercise the clamp.
  insert into public.leads (
    agent_id, full_name, phone_e164, client_track, life_stage_tags,
    notes, pdpa_consent, source, event_tag, captured_at,
    property_category, estate_name, block_unit, key_or_otp_date, dob
  ) values (
    v_agent, 'Chloe Ng Hui Min', '6587445566', 'property',
    array['Newlywed'],
    'Collected keys to a Plus flat in Bayshore — 10-year MOP, so this is a long-term nurture '
    || 'contact, not a near-term seller. Interested in renovation loan referrals.',
    false, 'portal_listing', 'PropertyGuru enquiry', now() - interval '9 days',
    'hdb_plus_prime', 'Bayshore Palms', 'Blk 7C #15-88',
    (v_today - interval '14 months')::date,
    '1996-02-29'
  );

  -- 6. Alvin — private condo in the OLD 3-year SSD regime, so his window
  --    clears earlier than the 4-year clients.
  insert into public.leads (
    agent_id, full_name, phone_e164, email, client_track, life_stage_tags,
    notes, next_follow_up, pdpa_consent, pdpa_consent_at, source, event_tag, captured_at,
    property_category, estate_name, block_unit, key_or_otp_date, ssd_regime_sel,
    dob, srs_eligible, policies_held
  ) values (
    v_agent, 'Alvin Koh Boon Teck', '6593338899', 'alvin.koh@example.sg', 'property',
    array['Investor'],
    'Owns a Bedok condo bought Feb 2024, so he sits in the OLD 3-year SSD regime — his window '
    || 'clears earlier than the 4-year clients. Watching for the right exit.',
    v_today + 6,
    true, now() - interval '4 months', 'cold_networking', 'Bedok Investors Meetup',
    now() - interval '4 months',
    'private_residential', 'Bedok Residences', '355 New Upper Changi Rd #09-12',
    '2024-02-20', 'ssd_3yr',
    '1984-09-05', true, array['Term', 'Mortgage/HPS']
  );

  -- ================================================================
  --  FAMILY MEMBERS
  -- ================================================================
  insert into public.family_members (agent_id, lead_id, relationship, name, dob, notes) values
    (v_agent, v_lead_darren, 'spouse', 'Rachel Tan Mei Ling', '1993-03-18', 'Homemaker on maternity leave'),
    (v_agent, v_lead_darren, 'child',  'Baby Lim', (v_today - interval '2 months')::date, 'Newborn — ISP enrolment window'),
    (v_agent, v_lead_priya,  'child',  'Anjali Raman', (v_today - interval '18 years' + interval '40 days')::date, 'Turns 18 soon'),
    (v_agent, v_lead_priya,  'child',  'Dev Raman', (v_today - interval '21 years' + interval '75 days')::date, 'Turns 21 — own policy transfer'),
    (v_agent, v_lead_jon,    'spouse', 'Serene Wee', '1979-06-02', null);

  -- ================================================================
  --  LISTINGS
  -- ================================================================
  insert into public.listings (
    agent_id, slug, project_name, block_street, asking_price, property_type,
    cobroke_note, seller_brief, status
  ) values (
    v_agent, 'treasure-at-tampines-22-11-a4f2', 'Treasure at Tampines',
    'Blk 31 Tampines Lane #22-11', 1388000.00, '3-Bedroom Condo (1,066 sqft)',
    '50/50 Co-Broke Welcome · 2% gross',
    'Owner relocating to KL in Mar. Flexible on completion. Tenanted till Feb.', 'live'
  ) returning id into v_listing_1;

  insert into public.listings (
    agent_id, slug, project_name, block_street, asking_price, property_type,
    cobroke_note, seller_brief, status
  ) values (
    v_agent, 'blk-612a-tampines-greenridges-7b1c', 'Tampines GreenRidges',
    'Blk 612A Tampines St 61 #11-123', 735000.00, '4-Room HDB (969 sqft)',
    '50/50 Co-Broke Welcome',
    'Just cleared MOP. Upgrading to EC — needs 3-month extension of stay.', 'live'
  ) returning id into v_listing_2;

  -- ================================================================
  --  VIEWING WINDOWS
  --  The AFTER INSERT trigger on viewing_windows generates the slot grid,
  --  so no slots are inserted by hand here.
  -- ================================================================

  -- Next Saturday, 2-5 PM, 20-minute slots (9 slots).
  v_saturday := v_today + ((6 - extract(dow from v_today)::int + 7) % 7);
  if v_saturday = v_today then v_saturday := v_today + 7; end if;

  insert into public.viewing_windows (agent_id, listing_id, viewing_date, start_time, end_time, slot_minutes)
  values (v_agent, v_listing_1, v_saturday, '14:00', '17:00', 20)
  returning id into v_win_sat;

  -- Tonight, 6-8 PM (drives the "Upcoming Viewings Today" KPI).
  insert into public.viewing_windows (agent_id, listing_id, viewing_date, start_time, end_time, slot_minutes)
  values (v_agent, v_listing_2, v_today, '18:00', '20:00', 20)
  returning id into v_win_tonight;

  -- Two days ago, 11 AM-12 PM (drives the 24-hour post-viewing trigger).
  insert into public.viewing_windows (agent_id, listing_id, viewing_date, start_time, end_time, slot_minutes)
  values (v_agent, v_listing_1, v_today - 2, '11:00', '12:00', 20)
  returning id into v_win_past;

  -- ================================================================
  --  BOOKINGS
  --  Written directly (not via the RPC) so the seed is deterministic.
  -- ================================================================

  -- Saturday: slots 1, 3 and 4 taken by three different agencies.
  for v_slot in
    select id, row_number() over (order by starts_at) as rn
    from public.viewing_slots where window_id = v_win_sat
  loop
    if v_slot.rn = 1 then
      update public.viewing_slots set
        status = 'booked', buyer_agent_name = 'Jasmine Toh', cea_no = 'R021874B',
        agency_name = 'ERA Realty', buyer_agent_phone = '6591772244', financing = 'hfe_approved',
        buyer_notes = 'SC family of 4, needs completion by Apr. No extension required.',
        cea_status = 'verified', cea_registered_name = 'TOH LI MIN, JASMINE',
        cea_registered_agency = 'ERA REALTY NETWORK PTE LTD', cea_name_match = 'partial',
        cea_verified_at = now() - interval '1 day',
        booked_at = now() - interval '1 day'
      where id = v_slot.id;
    elsif v_slot.rn = 3 then
      update public.viewing_slots set
        status = 'booked', buyer_agent_name = 'Kenneth Soh', cea_no = 'P045120D',
        agency_name = 'Huttons Asia', buyer_agent_phone = '6598330011', financing = 'bank_ipa',
        buyer_notes = 'Second-timer upgrader, IPA from DBS at 1.35m.',
        cea_status = 'verified', cea_registered_name = 'SOH KENG HOE, KENNETH',
        cea_registered_agency = 'HUTTONS ASIA PTE LTD', cea_name_match = 'partial',
        cea_verified_at = now() - interval '1 day',
        booked_at = now() - interval '1 day'
      where id = v_slot.id;
    elsif v_slot.rn = 4 then
      update public.viewing_slots set
        status = 'booked', buyer_agent_name = 'Grace Lau', cea_no = 'R066201E',
        agency_name = 'OrangeTee & Tie', buyer_agent_phone = '6587661133', financing = 'cash_no_loan',
        buyer_notes = 'Investor buyer, cash purchase, wants tenancy kept in place.',
        -- Register was unreachable at booking time: allowed through, flagged unverified.
        cea_status = 'unavailable',
        booked_at = now() - interval '1 day'
      where id = v_slot.id;
    end if;
  end loop;

  -- Tonight: first slot booked.
  update public.viewing_slots set
    status = 'booked', buyer_agent_name = 'Marcus Chia', cea_no = 'R033915F',
    agency_name = 'SRI Pte Ltd', buyer_agent_phone = '6596001234', financing = 'hfe_approved',
    buyer_notes = 'First-timer couple with HFE approved at 680k.',
    cea_status = 'verified', cea_registered_name = 'CHIA WEI MING, MARCUS',
    cea_registered_agency = 'SRI PTE. LTD.', cea_name_match = 'partial',
    cea_verified_at = now() - interval '1 day',
    booked_at = now() - interval '1 day'
  where id = (
    select id from public.viewing_slots where window_id = v_win_tonight order by starts_at limit 1
  );

  -- Two days ago: booked and now past, so the 24h follow-up is due.
  update public.viewing_slots set
    status = 'booked', buyer_agent_name = 'Dorothy Pang', cea_no = 'R012340G',
    agency_name = 'PropNex Realty', buyer_agent_phone = '6590887766', financing = 'not_assessed',
    buyer_notes = 'Buyer still deciding between this and a resale EC.',
    -- Real, current number, but registered to someone else: the roster flags it.
    cea_status = 'verified', cea_registered_name = 'LIM BOON HUAT, ANDREW',
    cea_registered_agency = 'PROPNEX REALTY PTE LTD', cea_name_match = 'mismatch',
    cea_verified_at = now() - interval '4 days',
    booked_at = now() - interval '4 days'
  where id = (
    select id from public.viewing_slots where window_id = v_win_past order by starts_at limit 1
  );

  -- ================================================================
  --  PDPA LOG — a few historical entries so the audit trail is not empty
  -- ================================================================
  insert into public.pdpa_logs (agent_id, lead_id, action, consent, source, event_tag, channel, captured_at)
  values
    (v_agent, v_lead_darren, 'consent_obtained', true, 'roadshow_booth', 'Suntec Wealth Expo 2026', 'in_app', now() - interval '1 month'),
    (v_agent, v_lead_darren, 'whatsapp_opened',  null, null, null, 'whatsapp', now() - interval '20 days'),
    (v_agent, v_lead_jon,    'consent_obtained', true, 'referral', 'Referred by Alvin Koh', 'in_app', now() - interval '5 months'),
    (v_agent, v_lead_priya,  'consent_obtained', true, 'existing_client', null, 'in_app', now() - interval '6 months');

  raise notice 'Seed complete: 6 leads, 5 family members, 2 listings, 3 viewing windows, 5 bookings.';
  raise notice 'Open /dashboard — you should see 1 overdue, 1 due today, a viewing tonight and a 24h follow-up.';
end $$;

-- =====================================================================
--  If the \set above did not take effect in your client, run this first:
--    select set_config('myapp.agent_email', 'you@youragency.com.sg', false);
--  Otherwise the seed targets the OLDEST account in auth.users.
-- =====================================================================
