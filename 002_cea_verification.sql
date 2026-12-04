-- =====================================================================
--  Migration 002 — CEA public-register verification
--
--  Run this if you already applied schema.sql. A fresh schema.sql already
--  contains everything here.
--
--  What changes and why:
--   1. The cea_no CHECK was [RLK] — wrong. Real salesperson registrations
--      include a P prefix (e.g. P015022G); L is an estate AGENCY licence
--      prefix, not a salesperson's. Widened to any letter + 6 digits + letter.
--   2. Slots now record the verification verdict and the name the register
--      actually holds, so a nuisance booker using someone else's real number
--      is visible on the roster.
--   3. Listings can require a verified registration before a slot is taken.
--   4. anon loses EXECUTE on book_viewing_slot. Verification happens in
--      /api/book on the server; if the browser could call the RPC directly it
--      could simply assert that it had been verified.
-- =====================================================================

-- 1. ------------------------------------------------- widen the CEA format
alter table public.viewing_slots drop constraint if exists viewing_slots_cea_no_check;
alter table public.viewing_slots
  add constraint viewing_slots_cea_no_check
  check (cea_no is null or cea_no ~ '^[A-Za-z][0-9]{6}[A-Za-z]$');

-- 2. ------------------------------------------- verification result on slot
do $$ begin
  create type cea_status as enum ('verified', 'expired', 'not_found', 'malformed', 'unavailable');
exception when duplicate_object then null; end $$;

alter table public.viewing_slots
  add column if not exists cea_status             cea_status,
  add column if not exists cea_registered_name    text,
  add column if not exists cea_registered_agency  text,
  add column if not exists cea_name_match         text
    check (cea_name_match is null or cea_name_match in ('exact','partial','mismatch','not_compared')),
  add column if not exists cea_verified_at        timestamptz;

comment on column public.viewing_slots.cea_registered_name is
  'Name held by the CEA register for this registration number. Shown on the '
  'roster so a booking made under a borrowed number is obvious.';

-- 3. ------------------------------------------------ per-listing enforcement
alter table public.listings
  add column if not exists require_cea_verification boolean not null default true;

comment on column public.listings.require_cea_verification is
  'When true, a slot can only be booked by a registration number found and '
  'current in the CEA register. A register OUTAGE never blocks a booking — '
  'only a definitive not_found or expired does.';

-- 4. ---------------------------------------- RPC gains verification params
drop function if exists public.book_viewing_slot(uuid, text, text, text, text, text, text);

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

-- 5. -------------------------------------------------------------- grants
-- anon must NOT be able to call this directly: it could then pass
-- p_cea_status => 'verified' and defeat the register check entirely.
-- Bookings go through /api/book, which verifies server-side and calls this
-- with the service role.
revoke all on function public.book_viewing_slot(
  uuid, text, text, text, text, text, text, text, text, text, text) from anon, public;
grant execute on function public.book_viewing_slot(
  uuid, text, text, text, text, text, text, text, text, text, text) to service_role;

-- The read-only public views are unchanged and still anon-readable.
grant select on public.public_listings      to anon, authenticated;
grant select on public.public_viewing_slots to anon, authenticated;

-- 6. -------------------------------- surface the flag on the public view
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

grant select on public.public_listings to anon, authenticated;
