-- =====================================================================
--  KakiFlow SG — Supabase schema
--  Run in Supabase SQL Editor (or: supabase db reset)
--  Order: extensions -> enums -> tables -> generated cols -> indexes
--         -> public views -> RPCs -> triggers -> RLS -> grants
-- =====================================================================

create extension if not exists "pgcrypto";
create extension if not exists "citext";

-- ---------------------------------------------------------------------
-- 1. ENUMS
-- ---------------------------------------------------------------------
do $$ begin
  create type client_track as enum ('property', 'insurance', 'both');
exception when duplicate_object then null; end $$;

do $$ begin
  -- hdb_standard          : Standard flat, or any pre-Oct-2024 non-PLH flat  -> 5-yr MOP
  -- hdb_plh_pre_oct_2024  : Prime Location Public Housing launched before    -> 10-yr MOP
  --                         Oct 2024. IMPORTANT: "pre-Oct 2024" is NOT a
  --                         blanket 5 years; PLH flats keep a 10-yr MOP.
  -- hdb_plus_prime        : Plus or Prime flat under the Oct-2024 framework  -> 10-yr MOP
  -- private_residential   : Condo / landed -> SSD regime, no MOP
  create type property_category as enum (
    'none', 'hdb_standard', 'hdb_plh_pre_oct_2024', 'hdb_plus_prime', 'private_residential'
  );
exception when duplicate_object then null; end $$;

do $$ begin
  -- ssd_4yr : purchased on/after 4 Jul 2025  -> 4-yr holding, 16/12/8/4%
  -- ssd_3yr : purchased 11 Mar 2017 - 3 Jul 2025 -> 3-yr holding, 12/8/4%
  create type ssd_regime as enum ('none', 'ssd_4yr', 'ssd_3yr');
exception when duplicate_object then null; end $$;

do $$ begin
  create type lead_source as enum (
    'roadshow_booth', 'open_house', 'referral', 'portal_listing', 'cold_networking', 'existing_client'
  );
exception when duplicate_object then null; end $$;

do $$ begin
  create type milestone_kind as enum (
    'mop_9m', 'mop_6m', 'mop_3m',
    'ssd_9m', 'ssd_6m', 'ssd_3m',
    'anb', 'srs_window',
    'child_turns_18', 'child_turns_21',
    'voice_follow_up',
    'pre_viewing_2h', 'post_viewing_24h'
  );
exception when duplicate_object then null; end $$;

do $$ begin
  create type milestone_status as enum ('open', 'done', 'snoozed', 'dismissed');
exception when duplicate_object then null; end $$;

do $$ begin
  create type slot_status as enum ('open', 'booked', 'blocked');
exception when duplicate_object then null; end $$;

do $$ begin
  create type financing_readiness as enum ('hfe_approved', 'bank_ipa', 'cash_no_loan', 'not_assessed');
exception when duplicate_object then null; end $$;

do $$ begin
  create type relationship_kind as enum ('spouse', 'child');
exception when duplicate_object then null; end $$;

do $$ begin
  create type pdpa_action as enum (
    'consent_obtained', 'consent_withdrawn', 'whatsapp_opened', 'call_logged',
    'note_added', 'lead_created', 'lead_updated', 'data_exported', 'cobroke_submission'
  );
exception when duplicate_object then null; end $$;

do $$ begin
  create type listing_status as enum ('draft', 'live', 'closed');
exception when duplicate_object then null; end $$;

do $$ begin
  -- Outcome of a lookup against the CEA public register (see utils/cea.ts).
  create type cea_status as enum ('verified', 'expired', 'not_found', 'malformed', 'unavailable');
exception when duplicate_object then null; end $$;

-- ---------------------------------------------------------------------
-- 2. PROFILES (one row per authenticated agent)
-- ---------------------------------------------------------------------
create table if not exists public.profiles (
  id                uuid primary key references auth.users(id) on delete cascade,
  full_name         text not null default '',
  cea_no            text,                       -- e.g. R012345A
  agency_name       text,
  whatsapp_e164     text,                       -- digits only, e.g. 6591234567
  -- Reminder channels
  telegram_chat_id  text,
  digest_email      citext,
  digest_enabled    boolean not null default true,
  digest_hour_sgt   smallint not null default 8   check (digest_hour_sgt between 0 and 23),
  digest_minute_sgt smallint not null default 30  check (digest_minute_sgt between 0 and 59),
  default_template_key text not null default 'mop_6m',
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now()
);
comment on table public.profiles is 'Agent profile + reminder channel configuration.';

-- ---------------------------------------------------------------------
-- 3. LEADS (the CRM core — property + insurance in one row)
-- ---------------------------------------------------------------------
create table if not exists public.leads (
  id                 uuid primary key default gen_random_uuid(),
  agent_id           uuid not null references auth.users(id) on delete cascade,

  -- Basic
  full_name          text not null check (length(trim(full_name)) > 0),
  phone_e164         text check (phone_e164 ~ '^65[89][0-9]{7}$'),  -- normalised SG mobile
  email              citext,
  client_track       client_track not null default 'property',
  life_stage_tags    text[] not null default '{}',   -- Newborn / BTO Upgrader / Newlywed / Pre-Retiree / Investor
  notes              text not null default '',
  raw_transcript     text,                           -- verbatim voice note, kept for audit
  next_follow_up     date,
  is_archived        boolean not null default false,

  -- PDPA audit
  pdpa_consent       boolean not null default false,
  pdpa_consent_at    timestamptz,
  source             lead_source,
  event_tag          text,                           -- "Suntec Wealth Expo"
  captured_at        timestamptz not null default now(),

  -- Property / MOP + SSD
  property_category  property_category not null default 'none',
  estate_name        text,                           -- "Tampines GreenRidges"
  block_unit         text,                           -- "Blk 612A #11-123"
  key_or_otp_date    date,                           -- key collection (HDB) or OTP exercise (private)
  ssd_regime_sel     ssd_regime not null default 'none',
  manual_exit_date   date,                           -- override when approved whole-flat rental delayed MOP

  -- Insurance / FA
  dob                date,
  srs_eligible       boolean not null default false,
  policies_held      text[] not null default '{}',   -- Hospital/ISP, Whole Life, Term, CI, ILP, Mortgage/HPS

  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),

  -- A private property must carry an SSD regime; an HDB flat must not.
  constraint leads_ssd_regime_coherent check (
    (property_category = 'private_residential' and ssd_regime_sel <> 'none')
    or (property_category <> 'private_residential' and ssd_regime_sel = 'none')
  ),
  -- Consent timestamp must exist whenever consent is true (PDPA evidence).
  constraint leads_consent_stamped check (pdpa_consent = false or pdpa_consent_at is not null)
);

-- Computed exit date. Immutable expression, so it can be a STORED generated column:
-- the DB is the single source of truth and the reminder cron can index/filter on it.
-- Mirrors utils/sgRules.ts -> computeExitDate().
alter table public.leads
  drop column if exists exit_date;
alter table public.leads
  add column exit_date date generated always as (
    coalesce(
      manual_exit_date,
      case
        when key_or_otp_date is null then null
        when property_category = 'hdb_standard'         then (key_or_otp_date + interval '5 years')::date
        when property_category = 'hdb_plh_pre_oct_2024' then (key_or_otp_date + interval '10 years')::date
        when property_category = 'hdb_plus_prime'       then (key_or_otp_date + interval '10 years')::date
        when property_category = 'private_residential'  then
          case ssd_regime_sel
            when 'ssd_4yr' then (key_or_otp_date + interval '4 years')::date
            when 'ssd_3yr' then (key_or_otp_date + interval '3 years')::date
            else null
          end
        else null
      end
    )
  ) stored;

comment on column public.leads.exit_date is
  'MOP completion date (HDB) or SSD-free date (private). manual_exit_date wins when set.';
comment on column public.leads.phone_e164 is
  'Normalised SG mobile: 65 + 8 digits beginning 8 or 9. Enforced by CHECK; see utils/whatsapp.ts.';

-- ---------------------------------------------------------------------
-- 4. FAMILY MEMBERS (spouse + children, drives age-18/21 triggers)
-- ---------------------------------------------------------------------
create table if not exists public.family_members (
  id            uuid primary key default gen_random_uuid(),
  agent_id      uuid not null references auth.users(id) on delete cascade,
  lead_id       uuid not null references public.leads(id) on delete cascade,
  relationship  relationship_kind not null,
  name          text not null default '',
  dob           date,
  notes         text,
  created_at    timestamptz not null default now()
);

-- ---------------------------------------------------------------------
-- 5. LISTINGS + VIEWING WINDOWS + VIEWING SLOTS (co-broke coordinator)
-- ---------------------------------------------------------------------
create table if not exists public.listings (
  id             uuid primary key default gen_random_uuid(),
  agent_id       uuid not null references auth.users(id) on delete cascade,
  slug           text not null unique check (slug ~ '^[a-z0-9]([a-z0-9-]{4,62})$'),
  project_name   text not null,                   -- "Treasure at Tampines"
  block_street   text,                            -- "Blk 612A Tampines St 61"
  asking_price   numeric(12,2) check (asking_price is null or asking_price >= 0),
  property_type  text,                            -- "4-Room HDB" / "3BR Condo"
  cobroke_note   text not null default '50/50 Co-Broke Welcome',
  seller_brief   text,
  status         listing_status not null default 'live',
  -- When true, a definitive CEA register failure blocks the booking.
  -- A register OUTAGE never blocks - see /api/book.
  require_cea_verification boolean not null default true,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now()
);

create table if not exists public.viewing_windows (
  id            uuid primary key default gen_random_uuid(),
  agent_id      uuid not null references auth.users(id) on delete cascade,
  listing_id    uuid not null references public.listings(id) on delete cascade,
  viewing_date  date not null,
  start_time    time not null,
  end_time      time not null,
  slot_minutes  smallint not null default 20 check (slot_minutes between 5 and 180),
  created_at    timestamptz not null default now(),
  constraint viewing_windows_time_order check (end_time > start_time),
  unique (listing_id, viewing_date, start_time)
);
comment on table public.viewing_windows is
  'One viewing block, e.g. Sat 2:00 PM - 5:00 PM @ 20 min. Slots are generated from this.';

create table if not exists public.viewing_slots (
  id                  uuid primary key default gen_random_uuid(),
  agent_id            uuid not null references auth.users(id) on delete cascade,
  listing_id          uuid not null references public.listings(id) on delete cascade,
  window_id           uuid not null references public.viewing_windows(id) on delete cascade,
  starts_at           timestamptz not null,
  ends_at             timestamptz not null,
  status              slot_status not null default 'open',

  -- Visiting buyer agent (filled on public booking)
  buyer_agent_name    text,
  cea_no              text check (cea_no is null or cea_no ~ '^[A-Za-z][0-9]{6}[A-Za-z]$'),
  agency_name         text,
  buyer_agent_phone   text check (buyer_agent_phone is null or buyer_agent_phone ~ '^65[89][0-9]{7}$'),
  financing           financing_readiness,
  buyer_notes         text,
  booked_at           timestamptz,
  booking_ip          text,

  -- CEA public-register verification, written by /api/book
  cea_status            cea_status,
  cea_registered_name   text,
  cea_registered_agency text,
  cea_name_match        text
    check (cea_name_match is null or cea_name_match in ('exact','partial','mismatch','not_compared')),
  cea_verified_at       timestamptz,

  -- Follow-up bookkeeping (idempotency for the cron)
  reminder_2h_sent_at timestamptz,
  followup_24h_sent_at timestamptz,

  constraint viewing_slots_time_order check (ends_at > starts_at),
  constraint viewing_slots_booked_fields check (
    status <> 'booked' or (
      buyer_agent_name is not null and cea_no is not null
      and buyer_agent_phone is not null and financing is not null
    )
  ),
  unique (listing_id, starts_at)   -- hard guarantee against double-booking a time
);
comment on column public.viewing_slots.cea_no is
  'CEA salesperson registration number: one letter, six digits, one letter (e.g. R012345A, '
  'P015022G). Do not narrow the leading letter - L is an estate AGENCY licence prefix.';
comment on column public.viewing_slots.cea_registered_name is
  'Name held by the CEA register for this number. Shown on the roster so a booking made '
  'under a borrowed registration number is obvious.';

-- ---------------------------------------------------------------------
-- 6. MILESTONES (the Action Radar feed)
-- ---------------------------------------------------------------------
create table if not exists public.milestones (
  id              uuid primary key default gen_random_uuid(),
  agent_id        uuid not null references auth.users(id) on delete cascade,
  lead_id         uuid references public.leads(id) on delete cascade,
  listing_id      uuid references public.listings(id) on delete cascade,
  slot_id         uuid references public.viewing_slots(id) on delete cascade,
  family_member_id uuid references public.family_members(id) on delete cascade,

  kind            milestone_kind not null,
  due_date        date not null,
  due_at          timestamptz,                     -- set for the 2h / 24h viewing triggers
  label           text not null,                   -- "HDB 5-Yr MOP - 6m Left"
  template_key    text,                            -- which WhatsApp template to open
  status          milestone_status not null default 'open',
  completed_at    timestamptz,
  auto_generated  boolean not null default true,
  meta            jsonb not null default '{}'::jsonb,
  created_at      timestamptz not null default now(),

  -- One auto milestone per (lead, kind, due date): makes regeneration idempotent.
  constraint milestones_unique_auto unique nulls not distinct (lead_id, kind, due_date, slot_id)
);

-- ---------------------------------------------------------------------
-- 7. TEMPLATES (1-tap WhatsApp library)
-- ---------------------------------------------------------------------
create table if not exists public.templates (
  id          uuid primary key default gen_random_uuid(),
  agent_id    uuid references auth.users(id) on delete cascade,  -- null = system default
  key         text not null,
  title       text not null,
  category    text not null default 'general',   -- property | insurance | cobroke | general
  body        text not null,
  is_default  boolean not null default false,
  sort_order  smallint not null default 100,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  unique (agent_id, key)
);
comment on column public.templates.body is
  'Supports {Name} {Estate} {Block} {Months_Left} {Age_Next} {Listing_Name} {Agent_Name} {My_Name}.';

-- ---------------------------------------------------------------------
-- 8. PDPA LOGS (append-only consent + outreach audit trail)
-- ---------------------------------------------------------------------
create table if not exists public.pdpa_logs (
  id           uuid primary key default gen_random_uuid(),
  agent_id     uuid not null references auth.users(id) on delete cascade,
  lead_id      uuid references public.leads(id) on delete set null,
  slot_id      uuid references public.viewing_slots(id) on delete set null,
  action       pdpa_action not null,
  consent      boolean,
  source       lead_source,
  event_tag    text,
  channel      text,                       -- whatsapp | telegram | email | push | in_app
  captured_at  timestamptz not null default now(),
  actor_ip     text,
  user_agent   text,
  payload      jsonb not null default '{}'::jsonb
);
comment on table public.pdpa_logs is
  'Append-only. No UPDATE/DELETE policy is granted, so the trail cannot be rewritten from the client.';

-- ---------------------------------------------------------------------
-- 9. INTERACTIONS ("Mark Done" + outreach timestamps)
-- ---------------------------------------------------------------------
create table if not exists public.interactions (
  id            uuid primary key default gen_random_uuid(),
  agent_id      uuid not null references auth.users(id) on delete cascade,
  lead_id       uuid references public.leads(id) on delete cascade,
  milestone_id  uuid references public.milestones(id) on delete set null,
  slot_id       uuid references public.viewing_slots(id) on delete set null,
  kind          text not null default 'note',      -- whatsapp | call | meeting | note | marked_done
  template_key  text,
  message_preview text,
  occurred_at   timestamptz not null default now()
);

-- ---------------------------------------------------------------------
-- 10. PUSH SUBSCRIPTIONS (web push)
-- ---------------------------------------------------------------------
create table if not exists public.push_subscriptions (
  id          uuid primary key default gen_random_uuid(),
  agent_id    uuid not null references auth.users(id) on delete cascade,
  endpoint    text not null unique,
  p256dh      text not null,
  auth        text not null,
  user_agent  text,
  created_at  timestamptz not null default now()
);

-- ---------------------------------------------------------------------
-- 11. INDEXES
-- ---------------------------------------------------------------------
create index if not exists leads_agent_idx            on public.leads (agent_id) where is_archived = false;
create index if not exists leads_exit_date_idx        on public.leads (agent_id, exit_date);
create index if not exists leads_followup_idx         on public.leads (agent_id, next_follow_up);
create index if not exists leads_dob_idx              on public.leads (agent_id, dob);
create index if not exists leads_srs_idx              on public.leads (agent_id) where srs_eligible = true;
create index if not exists leads_name_trgm_idx        on public.leads (agent_id, lower(full_name));
create index if not exists family_lead_idx            on public.family_members (lead_id);
create index if not exists milestones_radar_idx       on public.milestones (agent_id, status, due_date);
create index if not exists milestones_lead_idx        on public.milestones (lead_id);
create index if not exists slots_listing_idx          on public.viewing_slots (listing_id, starts_at);
create index if not exists slots_upcoming_idx         on public.viewing_slots (agent_id, starts_at) where status = 'booked';
create index if not exists windows_listing_idx        on public.viewing_windows (listing_id, viewing_date);
create index if not exists pdpa_lead_idx              on public.pdpa_logs (lead_id, captured_at desc);
create index if not exists interactions_lead_idx      on public.interactions (lead_id, occurred_at desc);

-- ---------------------------------------------------------------------
-- 12. updated_at TRIGGER
-- ---------------------------------------------------------------------
create or replace function public.touch_updated_at()
returns trigger language plpgsql as $$
begin
  new.updated_at = now();
  return new;
end $$;

do $$
declare t text;
begin
  foreach t in array array['profiles','leads','listings','templates'] loop
    execute format('drop trigger if exists trg_touch_%1$s on public.%1$s', t);
    execute format(
      'create trigger trg_touch_%1$s before update on public.%1$s
       for each row execute function public.touch_updated_at()', t);
  end loop;
end $$;

-- ---------------------------------------------------------------------
-- 13. NEW USER -> PROFILE + DEFAULT TEMPLATES
-- ---------------------------------------------------------------------
create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into public.profiles (id, full_name, digest_email)
  values (new.id, coalesce(new.raw_user_meta_data->>'full_name', ''), new.email)
  on conflict (id) do nothing;

  -- Clone the system template library for the new agent so they can edit freely.
  insert into public.templates (agent_id, key, title, category, body, is_default, sort_order)
  select new.id, key, title, category, body, is_default, sort_order
  from public.templates where agent_id is null
  on conflict (agent_id, key) do nothing;

  return new;
end $$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- ---------------------------------------------------------------------
-- 14. SLOT GENERATION FROM A VIEWING WINDOW
-- ---------------------------------------------------------------------
-- Generates 20-min (or slot_minutes) slots in Asia/Singapore local time.
-- Existing booked slots are never destroyed: ON CONFLICT DO NOTHING.
create or replace function public.generate_slots_for_window(p_window_id uuid)
returns integer language plpgsql security definer set search_path = public as $$
declare
  w            public.viewing_windows;
  cur          timestamptz;
  slot_end     timestamptz;
  window_end   timestamptz;
  made         integer := 0;
begin
  select * into w from public.viewing_windows where id = p_window_id;
  if not found then raise exception 'viewing window % not found', p_window_id; end if;

  -- Only the owning agent (or a service-role call) may generate.
  if auth.uid() is not null and auth.uid() <> w.agent_id then
    raise exception 'not authorised for this viewing window';
  end if;

  cur        := ((w.viewing_date::text || ' ' || w.start_time::text)::timestamp) at time zone 'Asia/Singapore';
  window_end := ((w.viewing_date::text || ' ' || w.end_time::text)::timestamp)   at time zone 'Asia/Singapore';

  while cur < window_end loop
    slot_end := cur + make_interval(mins => w.slot_minutes);
    exit when slot_end > window_end;

    insert into public.viewing_slots (agent_id, listing_id, window_id, starts_at, ends_at)
    values (w.agent_id, w.listing_id, w.id, cur, slot_end)
    on conflict (listing_id, starts_at) do nothing;

    if found then made := made + 1; end if;
    cur := slot_end;
  end loop;

  return made;
end $$;

-- Auto-generate whenever a window is created or its timing changes.
create or replace function public.trg_generate_slots()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  perform public.generate_slots_for_window(new.id);
  return new;
end $$;

drop trigger if exists trg_windows_generate_slots on public.viewing_windows;
create trigger trg_windows_generate_slots
  after insert or update of viewing_date, start_time, end_time, slot_minutes
  on public.viewing_windows
  for each row execute function public.trg_generate_slots();

-- ---------------------------------------------------------------------
-- 15. PUBLIC (NO-LOGIN) READ SURFACE FOR THE CO-BROKE PAGE
-- ---------------------------------------------------------------------
-- RLS cannot hide individual columns, so the anon-facing surface is a pair of
-- SECURITY DEFINER views that expose ONLY non-PII fields. Buyer-agent names,
-- phone numbers and CEA numbers of earlier bookings are never readable by anon.
create or replace view public.public_listings
with (security_invoker = false) as
select
  l.id, l.slug, l.project_name, l.block_street, l.property_type,
  l.asking_price, l.cobroke_note, l.seller_brief, l.require_cea_verification,
  p.full_name   as agent_name,
  p.agency_name as agent_agency,
  p.cea_no      as agent_cea_no
from public.listings l
join public.profiles p on p.id = l.agent_id
where l.status = 'live';

create or replace view public.public_viewing_slots
with (security_invoker = false) as
select
  s.id, s.listing_id, s.starts_at, s.ends_at,
  (s.status <> 'open') as is_taken
from public.viewing_slots s
join public.listings l on l.id = s.listing_id
where l.status = 'live';

-- ---------------------------------------------------------------------
-- 16. PUBLIC BOOKING RPC (atomic, double-booking proof, CEA-gated)
-- ---------------------------------------------------------------------
-- Called by /api/book with the SERVICE ROLE after that route has looked the
-- buyer agent's registration number up in the CEA public register. anon has
-- no EXECUTE on this function: if the browser could call it directly it could
-- simply pass p_cea_status => 'verified' and defeat the check.
--
-- SECURITY DEFINER + row lock: two agents tapping the same slot at the same
-- moment -> one wins, one gets a clean "slot_taken" and the UI refreshes.
create or replace function public.book_viewing_slot(
  p_slot_id        uuid,
  p_agent_name     text,
  p_cea_no         text,
  p_agency         text,
  p_phone          text,
  p_financing      text,
  p_notes          text default null,
  -- Supplied by the server after it has called the CEA register. Not
  -- client-trusted: anon has no EXECUTE on this function (see grants below).
  p_cea_status     text default null,
  p_cea_reg_name   text default null,
  p_cea_reg_agency text default null,
  p_cea_name_match text default null
)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  s          public.viewing_slots;
  l          public.listings;
  norm_phone text;
  norm_cea   text;
begin
  -- ---- validate inputs -------------------------------------------------
  if coalesce(trim(p_agent_name), '') = '' then
    return jsonb_build_object('ok', false, 'error', 'name_required');
  end if;

  norm_cea := upper(trim(coalesce(p_cea_no, '')));
  if norm_cea !~ '^[A-Z][0-9]{6}[A-Z]$' then
    return jsonb_build_object('ok', false, 'error', 'cea_invalid');
  end if;

  norm_phone := regexp_replace(coalesce(p_phone, ''), '[^0-9]', '', 'g');
  if length(norm_phone) = 8 then norm_phone := '65' || norm_phone; end if;
  if norm_phone !~ '^65[89][0-9]{7}$' then
    return jsonb_build_object('ok', false, 'error', 'phone_invalid');
  end if;

  if p_financing not in ('hfe_approved', 'bank_ipa', 'cash_no_loan', 'not_assessed') then
    return jsonb_build_object('ok', false, 'error', 'financing_invalid');
  end if;

  -- ---- lock the slot ---------------------------------------------------
  select * into s from public.viewing_slots where id = p_slot_id for update;
  if not found then return jsonb_build_object('ok', false, 'error', 'slot_not_found'); end if;
  if s.status <> 'open' then return jsonb_build_object('ok', false, 'error', 'slot_taken'); end if;
  if s.starts_at < now() then return jsonb_build_object('ok', false, 'error', 'slot_past'); end if;

  select * into l from public.listings where id = s.listing_id;
  if l.status <> 'live' then return jsonb_build_object('ok', false, 'error', 'listing_closed'); end if;

  -- ---- CEA gate --------------------------------------------------------
  -- Only a DEFINITIVE negative blocks. 'unavailable' (register down) and a
  -- null status (verification not configured) are allowed through and simply
  -- show as unverified on the roster.
  if l.require_cea_verification and p_cea_status in ('not_found', 'expired', 'malformed') then
    return jsonb_build_object('ok', false, 'error', 'cea_' || p_cea_status);
  end if;

  -- ---- book it ---------------------------------------------------------
  update public.viewing_slots set
    status                = 'booked',
    buyer_agent_name      = trim(p_agent_name),
    cea_no                = norm_cea,
    agency_name           = nullif(trim(coalesce(p_agency, '')), ''),
    buyer_agent_phone     = norm_phone,
    financing             = p_financing::financing_readiness,
    buyer_notes           = nullif(trim(coalesce(p_notes, '')), ''),
    booked_at             = now(),
    booking_ip            = left(coalesce(current_setting('request.headers', true)::jsonb ->> 'x-forwarded-for', ''), 120),
    cea_status            = nullif(p_cea_status, '')::cea_status,
    cea_registered_name   = nullif(trim(coalesce(p_cea_reg_name, '')), ''),
    cea_registered_agency = nullif(trim(coalesce(p_cea_reg_agency, '')), ''),
    cea_name_match        = nullif(p_cea_name_match, ''),
    cea_verified_at       = case when p_cea_status is not null then now() end
  where id = p_slot_id;

  -- ---- queue the two co-broke follow-up alerts -------------------------
  insert into public.milestones
    (agent_id, listing_id, slot_id, kind, due_date, due_at, label, template_key, meta)
  values
    (s.agent_id, s.listing_id, s.id, 'pre_viewing_2h',
     (s.starts_at - interval '2 hours')::date, s.starts_at - interval '2 hours',
     'Viewing in 2h - ' || l.project_name, 'pre_viewing_2h',
     jsonb_build_object('buyer_agent', trim(p_agent_name), 'agency', p_agency,
                        'financing', p_financing, 'cea_status', p_cea_status)),
    (s.agent_id, s.listing_id, s.id, 'post_viewing_24h',
     (s.ends_at + interval '24 hours')::date, s.ends_at + interval '24 hours',
     'Post-Viewing 24h - ' || l.project_name, 'post_viewing_24h',
     jsonb_build_object('buyer_agent', trim(p_agent_name), 'agency', p_agency))
  on conflict (lead_id, kind, due_date, slot_id) do nothing;

  -- ---- audit -----------------------------------------------------------
  insert into public.pdpa_logs (agent_id, slot_id, action, channel, payload)
  values (s.agent_id, s.id, 'cobroke_submission', 'in_app',
          jsonb_build_object('cea_no', norm_cea, 'agency', p_agency,
                             'financing', p_financing, 'cea_status', p_cea_status,
                             'cea_registered_name', p_cea_reg_name));

  return jsonb_build_object(
    'ok', true, 'slot_id', s.id, 'starts_at', s.starts_at, 'ends_at', s.ends_at,
    'project_name', l.project_name, 'block_street', l.block_street,
    'cea_status', p_cea_status, 'cea_registered_name', p_cea_reg_name
  );
end $$;

-- ---------------------------------------------------------------------
-- 17. ROW LEVEL SECURITY
-- ---------------------------------------------------------------------
alter table public.profiles            enable row level security;
alter table public.leads               enable row level security;
alter table public.family_members      enable row level security;
alter table public.listings            enable row level security;
alter table public.viewing_windows     enable row level security;
alter table public.viewing_slots       enable row level security;
alter table public.milestones          enable row level security;
alter table public.templates           enable row level security;
alter table public.pdpa_logs           enable row level security;
alter table public.interactions        enable row level security;
alter table public.push_subscriptions  enable row level security;

-- profiles: own row only
drop policy if exists profiles_select_own on public.profiles;
create policy profiles_select_own on public.profiles for select using (id = auth.uid());
drop policy if exists profiles_update_own on public.profiles;
create policy profiles_update_own on public.profiles for update using (id = auth.uid()) with check (id = auth.uid());
drop policy if exists profiles_insert_own on public.profiles;
create policy profiles_insert_own on public.profiles for insert with check (id = auth.uid());

-- Generic owner policies for the agent-scoped tables.
do $$
declare t text;
begin
  foreach t in array array[
    'leads','family_members','listings','viewing_windows','viewing_slots',
    'milestones','interactions','push_subscriptions'
  ] loop
    execute format('drop policy if exists %1$s_owner_select on public.%1$s', t);
    execute format('create policy %1$s_owner_select on public.%1$s for select using (agent_id = auth.uid())', t);
    execute format('drop policy if exists %1$s_owner_insert on public.%1$s', t);
    execute format('create policy %1$s_owner_insert on public.%1$s for insert with check (agent_id = auth.uid())', t);
    execute format('drop policy if exists %1$s_owner_update on public.%1$s', t);
    execute format('create policy %1$s_owner_update on public.%1$s for update using (agent_id = auth.uid()) with check (agent_id = auth.uid())', t);
    execute format('drop policy if exists %1$s_owner_delete on public.%1$s', t);
    execute format('create policy %1$s_owner_delete on public.%1$s for delete using (agent_id = auth.uid())', t);
  end loop;
end $$;

-- templates: own rows, plus read-only access to the system defaults
drop policy if exists templates_select on public.templates;
create policy templates_select on public.templates
  for select using (agent_id = auth.uid() or agent_id is null);
drop policy if exists templates_insert on public.templates;
create policy templates_insert on public.templates
  for insert with check (agent_id = auth.uid());
drop policy if exists templates_update on public.templates;
create policy templates_update on public.templates
  for update using (agent_id = auth.uid()) with check (agent_id = auth.uid());
drop policy if exists templates_delete on public.templates;
create policy templates_delete on public.templates
  for delete using (agent_id = auth.uid());

-- pdpa_logs: insert + read own, NEVER update or delete (append-only audit trail)
drop policy if exists pdpa_select_own on public.pdpa_logs;
create policy pdpa_select_own on public.pdpa_logs for select using (agent_id = auth.uid());
drop policy if exists pdpa_insert_own on public.pdpa_logs;
create policy pdpa_insert_own on public.pdpa_logs for insert with check (agent_id = auth.uid());
-- (intentionally no UPDATE or DELETE policy)

-- ---------------------------------------------------------------------
-- 18. GRANTS — the anon surface is exactly two views and one RPC
-- ---------------------------------------------------------------------
revoke all on public.listings, public.viewing_slots, public.leads from anon;

grant select on public.public_listings       to anon, authenticated;
grant select on public.public_viewing_slots  to anon, authenticated;

-- Booking is NOT exposed to anon. /api/book verifies the CEA registration
-- server-side and then calls this with the service role.
revoke all on function public.book_viewing_slot(
  uuid, text, text, text, text, text, text, text, text, text, text) from anon, public;
grant execute on function public.book_viewing_slot(
  uuid, text, text, text, text, text, text, text, text, text, text) to service_role;
grant execute on function public.generate_slots_for_window(uuid) to authenticated;

-- ---------------------------------------------------------------------
-- 19. SYSTEM TEMPLATE LIBRARY (agent_id = null, cloned on signup)
-- ---------------------------------------------------------------------
insert into public.templates (agent_id, key, title, category, body, is_default, sort_order) values
(null, 'mop_9m', 'MOP 9-Month Early Planning', 'property',
 'Hi {Name}, time flies - your unit at {Block} {Estate} hits MOP in 9 months! Many owners start checking their upgrade budget around now so they don''t rush later. Want me to share the recent block transactions?',
 false, 10),
(null, 'mop_6m', 'MOP 6-Month Valuation Hook', 'property',
 'Hi {Name}, congrats - your BTO in {Estate} hits MOP in 6 months! Just pulled the latest resale caveats for your block, want me to send over what your unit can fetch right now?',
 true, 20),
(null, 'mop_3m', 'MOP 3-Month Launch Prep', 'property',
 'Hi {Name}, only 3 months left until {Block} {Estate} officially hits MOP! If you''re planning to sell and upgrade this year, let''s do a quick 15-min timeline & ABSD-free transition check this week?',
 false, 30),
(null, 'post_viewing_24h', 'Post-Viewing Co-Broke Follow-Up (24h)', 'cobroke',
 'Hi {Agent_Name}, thanks for bringing your buyer to view {Listing_Name} yesterday! Any feedback or offer from your buyer so I can update my seller?',
 false, 40),
(null, 'anb', 'Insurance ANB (Age Next Birthday)', 'insurance',
 'Hi {Name}, happy early birthday! Just a quick heads-up that your Age Next Birthday turns {Age_Next} soon - if you were considering topping up your coverage before rates step up, happy to run a quick comparison for you.',
 false, 50),
(null, 'srs_window', 'Nov/Dec SRS Tax Relief', 'insurance',
 'Hi {Name}, quick year-end reminder before 31 Dec - have you maxed out your SRS contribution for this year''s YA tax relief yet? Let me know if you''d like to look at options to deploy your SRS funds.',
 false, 60),
(null, 'pre_viewing_2h', 'Pre-Viewing 2-Hour Confirmation', 'cobroke',
 'Hi {Agent_Name}, confirming your viewing of {Listing_Name} today at {Slot_Time}. Unit is {Block}. See you shortly - please WhatsApp me when you reach the lift lobby.',
 false, 35),
(null, 'ssd_exit', 'Condo SSD Exit Window', 'property',
 'Hi {Name}, your unit at {Estate} clears its SSD holding period in {Months_Left} months. If you''re thinking of cashing out or restructuring, worth mapping the timeline early - want me to run the numbers?',
 false, 25),
(null, 'child_milestone', 'Dependant Turning 18 / 21', 'insurance',
 'Hi {Name}, your child is turning {Age_Next} soon - that''s usually the point where the under-18 Shield rider and any child policy need a relook before premiums step up. Shall I pull up the options?',
 false, 70),
(null, 'voice_follow_up', 'General Voice-Note Follow-Up', 'general',
 'Hi {Name}, great chatting with you earlier! As promised, following up on what we discussed. When would be a good time this week for a quick 15-min call?',
 false, 80)
on conflict (agent_id, key) do nothing;

-- =====================================================================
--  END OF SCHEMA
--  NOTE: Exit dates and SSD tiers are planning aids only, not tax or
--  legal advice. Always verify against IRAS / HDB before advising.
-- =====================================================================
