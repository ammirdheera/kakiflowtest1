# KakiFlow SG

An all-in-one, mobile-first PWA for Singapore real estate agents and financial advisers:
a **WhatsApp-first CRM**, a **15-second voice-to-PDPA logger**, an **MOP / SSD + life-stage
radar**, and a **co-broke viewing coordinator** with a public, no-login booking link.

Works on iOS and Android as an installable PWA and on desktop browsers from the same codebase.

> **Not tax, legal or financial advice.** Exit dates, SSD tiers and ANB figures are
> prospecting-timeline aids computed from the dates you enter. Verify against IRAS, HDB and the
> insurer before advising a client.

---

## Quick start

```bash
npm install
npm run dev          # http://localhost:3000
```

It runs **with zero configuration**. Without Supabase keys the app boots in **demo mode** against
seeded Singapore sample data held in memory (six clients, two listings, a booked viewing tonight
and a 24-hour follow-up already due), so every screen is populated and clickable. A banner says so,
and edits reset on reload.

### Already applied an earlier `schema.sql`?

Run `supabase/migrations/002_cea_verification.sql`. It adds the CEA verification columns, the
per-listing enforcement flag, and revokes `anon`'s `EXECUTE` on the booking RPC. A fresh
`schema.sql` already includes all of it.

### Going live

1. Create a Supabase project.
2. Run `supabase/schema.sql` in the SQL editor.
3. Copy `.env.example` to `.env.local` and set `NEXT_PUBLIC_SUPABASE_URL`,
   `NEXT_PUBLIC_SUPABASE_ANON_KEY` and `SUPABASE_SERVICE_ROLE_KEY` (the last is required for
   public co-broke bookings — see CEA verification below).
4. Sign up through `/login` (magic link). The `on_auth_user_created` trigger creates your
   `profiles` row and clones the template library for you.
5. Optional: edit the email at the top of `supabase/seed.sql` and run it for realistic test data.

Everything else is optional and degrades gracefully — see **Progressive configuration** below.

---

## Running it as an app

There are four ways to run this, depending on what you need.

### 1. On your own machine, in a browser

You need **Node.js 18.18 or newer** (`node --version`). Get it from nodejs.org if you have not
got it.

```bash
unzip kakiflow-sg.zip
cd kakiflow-sg
npm install        # once, ~1 min
npm run dev        # then open http://localhost:3000
```

That is the whole thing. `Ctrl+C` stops it.

### 2. As a desktop app (no extra tooling)

This is already a PWA, so Chrome or Edge will install it as a real desktop application — its own
window with no address bar, its own icon, an entry in the Start menu or Dock, and it opens
independently of your browser.

```bash
npm run build && npm start     # NOT `npm run dev`
```

Then open `http://localhost:3000` and click the **install icon** in the address bar (a monitor
with a down-arrow, or ⋮ → *Cast, save and share* → *Install page as app*).

Use `npm start`, not `npm run dev`: the service worker is deliberately disabled in development so
it cannot serve you stale code while you are editing, and without it the install prompt may not
appear.

The catch: the app still needs `npm start` running in a terminal to serve it. For a desktop app
that works on its own, deploy it (option 4) and install from the deployed URL instead.

### 3. On your phone

Open the URL in Safari (iOS) or Chrome (Android) → **Share → Add to Home Screen**. It then
launches full-screen with its own icon, and the mic, bottom tab bar and floating voice button are
all sized for one-handed use.

On iOS the PWA must be installed to the home screen before web push notifications will work.

### 4. Deployed, so the co-broke link actually works

**This is the one that matters for real use.** A `localhost` address only exists on your own
machine, so a co-broke link pointing at `http://localhost:3000/book/...` will not open for any
other agent. To share viewing links you need a public URL.

The free path, about ten minutes:

1. Push the folder to a GitHub repository.
2. Import it at **vercel.com** → New Project. It detects Next.js with no configuration.
3. Paste your environment variables from `.env.local` into Vercel's *Environment Variables*,
   and set `NEXT_PUBLIC_SITE_URL` to the domain Vercel gives you.
4. Deploy. `vercel.json` already registers the reminder cron.

You then install the app from *that* URL on your laptop and phone, it runs without a terminal, and
the booking links you send open for everyone. Netlify, Railway, Render or your own VPS all work
the same way; any host that runs Node will do, since this is a standard Next.js app.

### Do I need Electron or Tauri?

Almost certainly not. Installing the PWA gives you a genuine desktop app window, icon and launcher
entry. Wrapping it in Electron or Tauri only buys you things this app does not use — offline
filesystem access, OS-level integrations, an installer you can hand someone on a USB stick — at
the cost of a build toolchain per platform and code signing. Start with the PWA; reach for Tauri
only if you later need a signed installer.

---

## What is in here

| Area | Files |
|---|---|
| Regulatory rules engine | `utils/sgRules.ts` |
| WhatsApp deep links + templating | `utils/whatsapp.ts` |
| Action Radar derivation | `lib/radar.ts` |
| Database, RLS, booking RPC | `supabase/schema.sql` |
| Seed data | `supabase/seed.sql`, `lib/demoData.ts` |
| Voice capture + extraction | `components/VoiceLoggerDrawer.tsx`, `app/api/voice-parse/route.ts`, `lib/voiceFallback.ts` |
| Reminders | `app/api/cron/reminders/route.ts`, `lib/notify.ts` |
| CEA register verification | `utils/cea.ts`, `lib/ceaVerify.ts`, `app/api/cea-verify/route.ts`, `app/api/book/route.ts` |
| Tests | `scripts/test-sg-rules.ts` (`npm run test:rules`) |

```
/dashboard       Today's Action Radar  — KPI strip, hold-to-speak bar, grouped action cards
/leads           Leads & Pipeline      — search, filters, 1-tap WhatsApp
/leads/new|[id]  Add / Edit Client     — 3 collapsible sections, live exit-date preview
/listings        Co-Broke manager      — listings, slot grid, shareable link
/listings/[id]   Viewing roster        — booked slots, 2h and 24h follow-up actions
/radar           Life & Policy Radar   — ANB, SRS queue, dependant milestones
/templates       Template library      — edit messages, live preview, settings
/book/[slug]     PUBLIC booking page   — no login, 20-min slots, CEA + HFE/IPA capture
```

---

## The Singapore rules, and where they came from

All of this lives in `utils/sgRules.ts` as pure functions and is covered by `npm run test:rules`
(106 assertions, including IRAS's own worked example).

### HDB MOP

| Category | MOP | Exit date |
|---|---|---|
| Standard, or any pre-Oct-2024 non-PLH flat | 5 years | key collection + 5 years |
| **Prime Location Public Housing (PLH), pre-Oct 2024** | **10 years** | key collection + 10 years |
| Plus / Prime (Oct-2024 framework) | 10 years | key collection + 10 years |

> **One deliberate correction to the spec.** The brief said "Standard / Pre-Oct 2024 HDB flat =
> 5 years". That is true of *most* pre-Oct-2024 flats but **not** of flats launched under the
> earlier Prime Location Public Housing model, which keep a 10-year MOP regardless of when they
> are resold. Treating every pre-Oct-2024 flat as 5-year MOP would put a PLH owner on your radar
> five years early and have you prospecting a client who legally cannot sell. There is therefore a
> separate `hdb_plh_pre_oct_2024` category.

### Seller's Stamp Duty

| Purchased | Holding period | Rates (Yr 1 → 4) |
|---|---|---|
| On/after **4 Jul 2025** | 4 years | 16% · 12% · 8% · 4% |
| 11 Mar 2017 – 3 Jul 2025 | 3 years | 12% · 8% · 4% |

The regime is **suggested automatically** from the purchase date, with an override and a warning
when the two disagree (a resale OTP exercised after an earlier option fee can legitimately differ).

> **Band boundaries are exclusive at the anniversary.** IRAS zero-rates only "more than 4 years",
> so a disposal *exactly* four years after purchase still attracts 4%. `computeExitDate()`
> therefore returns **anniversary + 1 day** as the first SSD-free disposal date for private
> property. MOP has no such offset — a flat may be sold on the MOP completion date itself. This
> one-day distinction is the kind of thing that turns a confident "you're clear" into a
> five-figure surprise.

### Automatic milestones

Every property client generates three alerts — **9 months** (early financial & upgrade chat),
**6 months** (block resale caveats & valuation) and **3 months** (pre-marketing & timeline) before
the exit date. The client form previews all three dates live as you type the key collection date.

### Insurance / FA triggers

- **Age Next Birthday** — days to the next birthday, flagged inside **45 days** as premium-increase
  urgency. Leap-day birthdays clamp to 28 Feb in non-leap years.
- **SRS tax relief** — clients tagged *High income / SRS eligible* are queued every
  **1 Nov – 31 Dec** with a countdown to the 31 Dec deadline.
- **Dependant milestones** — children's dates of birth drive **turns 18** and **turns 21** policy
  reviews.

---

## CEA public-register verification

Every booking on the public co-broke link is checked against the **Council for Estate Agencies
public register** before the slot is held. This is the main defence against nuisance bookings.

**Where the data comes from.** The consumer-facing register at
`eservices.cea.gov.sg/aceas/public-register` is a single-page app with no documented API and a
scheduled maintenance window twice a week. CEA also publishes the same register as **open data on
data.gov.sg** (`d_07c63be0f37e6e59c07a4ddc2fd87fcb`), refreshed three times a day and licensed for
commercial use. KakiFlow queries the open dataset: same data, supported interface, no scraping and
no API key.

**What happens on the form.** As soon as the number is the right shape, the page looks it up and
shows the **name and agency the register actually holds**. Four outcomes:

| Verdict | Booking | Shown on the roster |
|---|---|---|
| **verified**, name matches | allowed | `CEA verified` |
| **verified**, name does *not* match | allowed, flagged loudly | `CEA name mismatch` + the registered name |
| **not_found** / **expired** | **refused** (when the listing requires it) | — |
| **unavailable** (register down) | allowed | `CEA unverified` |

The name-mismatch case matters most: the number is real and current but belongs to someone else,
which is exactly what a nuisance booking made with a number copied off a listing looks like. The
roster shows the registered name next to the name they typed, so the discrepancy is unmissable.

**A register outage never blocks a booking.** Only a definitive `not_found` or `expired` refuses.
Treating an unreachable data.gov.sg as "unverified, let them through and flag it" is the right
trade: losing a real viewing to someone else's downtime costs more than one unverified row.

**The verdict cannot be forged.** `anon` has **no `EXECUTE`** on `book_viewing_slot`. Bookings go
through `POST /api/book`, which does the register lookup server-side and then calls the RPC with
the service role. If the browser could call the RPC directly it would simply pass
`p_cea_status => 'verified'`. This means **`SUPABASE_SERVICE_ROLE_KEY` is required for live
bookings** — see the migration note below.

Per listing, `require_cea_verification` (default on) controls enforcement; there is a checkbox on
the listing form. Lookups are cached for an hour and rate-limited to 30/min per IP, with bookings
limited to 8 per 10 min per IP.

### Note on registration number format

Real salesperson registrations are **one letter, six digits, one letter**, and the leading letter
is **not** restricted to `R` — `P` prefixes are common (e.g. `P015022G`). An earlier version of
this project guessed `^[RLK]...`, which would have rejected every `P`-prefixed agent. `L` is the
prefix of an estate **agency** licence number (e.g. `L3006213G`), not a salesperson's. The shape
check is therefore `^[A-Z][0-9]{6}[A-Z]$` and the register is the authority on validity.

---

## Three design decisions worth knowing

### 1. Milestones are derived, not stored

The obvious approach is to write three milestone rows when a property client is saved. That drifts:
correct the key collection date six months later and the stored rows still point at the old dates.

So `lib/radar.ts` **recomputes** every due item from the lead's own data on each read, and the
`milestones` table is used purely as a **completion ledger** — a row exists once an item has been
actioned, snoozed or dismissed. The dashboard and the 8:30 AM cron both call the same
`buildRadar()`, so the digest can never disagree with what the agent sees on screen.

Overdue items are bounded by `backfillDays` (default 45). Without it, adding a client whose MOP
passed years ago floods the radar with milestones that were never actionable; the later alerts for
the same property still fire, and the lead keeps its exit badge in the pipeline.

### 2. Nothing is ever sent on the agent's behalf

The WhatsApp integration is a `https://wa.me/<msisdn>?text=...` deep link — no Business API, no
per-message cost, no webhook. The agent sees the fully rendered message, can edit it, and presses
send themselves in WhatsApp. That is both the zero-cost part and the PDPA-defensible part: a human
reviewed every outbound message. 8-digit SG mobiles get `65` prepended automatically; a `6xxx`
landline is rejected rather than guessed at, because it will never reach WhatsApp.

### 3. The public booking page cannot leak buyer-agent PII

RLS cannot hide individual columns, so the anon-facing surface is two `SECURITY DEFINER` views
(`public_listings`, `public_viewing_slots`) that expose **availability only**. A visiting agent
never sees who booked the other slots, their CEA number, their phone or their buyer notes. The
write goes through one `SECURITY DEFINER` RPC, `book_viewing_slot`, which re-validates every field
server-side and takes `SELECT … FOR UPDATE` on the slot, so two agents tapping the same time cannot
both win — one gets a clean `slot_taken` and the grid refreshes. A `UNIQUE (listing_id, starts_at)`
constraint backstops it at the storage layer.

`pdpa_logs` has `INSERT` and `SELECT` policies and deliberately **no** `UPDATE` or `DELETE` policy,
so the consent trail cannot be rewritten from the client.

---

## Progressive configuration

Every integration is optional and fails soft. Nothing below is required to run the app.

| Feature | Without configuration | With configuration |
|---|---|---|
| Database | Demo mode, in-memory seed data | Supabase + RLS |
| Voice transcription | Drawer switches to "type or paste the note"; the regex parser still fills the form | `GROQ_API_KEY` (whisper-large-v3-turbo) or `OPENAI_API_KEY` (whisper-1) |
| AI field extraction | Regex extractor in `lib/voiceFallback.ts` | LLM structured output, reconciled against the regex parser |
| Telegram reminders | Channel reports "not configured" and the others still send | `TELEGRAM_BOT_TOKEN` + `telegram_chat_id` on the profile |
| Email digest | Skipped | `RESEND_API_KEY` + `RESEND_FROM` |
| Web push | Button says unsupported | `npx web-push generate-vapid-keys` → `NEXT_PUBLIC_VAPID_PUBLIC_KEY` + `VAPID_PRIVATE_KEY` |
| Cron | Route refuses with 503 rather than running unauthenticated | `CRON_SECRET` |
| CEA verification | Status `unavailable`; bookings allowed and flagged unverified | Nothing — data.gov.sg needs no key. `CEA_API_BASE` only to point at a mock or mirror |

**Dates are never trusted to the model.** The LLM is asked for the *phrase* ("follow up next
Tuesday"), never the date; `parseRelativeDate()` resolves it in SGT. Phone numbers are re-validated
and an age is never converted into a date of birth — the agent is prompted for the exact date,
because a guessed DOB silently corrupts every ANB calculation downstream.

---

## Reminders

`GET|POST /api/cron/reminders?job=digest|pre_viewing|post_viewing|all`

Authenticate with `CRON_SECRET` as `Authorization: Bearer …`, `x-cron-secret: …` or `?key=…`.

| Job | Fires | Idempotency |
|---|---|---|
| `digest` | Morning Action Digest in the agent's configured window (default 08:30 SGT) | one `milestones` row per agent per SGT date |
| `pre_viewing` | 2 hours before each booked viewing | `viewing_slots.reminder_2h_sent_at` |
| `post_viewing` | 24 hours after each viewing ends, giving up after 7 days | `viewing_slots.followup_24h_sent_at` |

Because each job stamps its own marker, it is safe to run the cron **every 15 minutes** with
`job=all`; `vercel.json` already does this. Vercel Cron runs in UTC, and the digest checks the
SGT clock itself, so a frequent UTC schedule is simpler and more robust than computing 00:30 UTC.
Any cron service works — GitHub Actions, cron-job.org, EasyCron.

Add `&force=1` to bypass the window and idempotency guards when testing.

---

## Verification

```bash
npm run test:rules   # 106 assertions over the regulatory date maths
npm run typecheck    # tsc --noEmit
npm run build        # production build, 16 routes
```

`test:rules` covers CEA number shapes and register name-matching, the MOP and SSD tables, IRAS's published worked example (bought 7 Jul 2025,
sold 9 May 2026 → 16%), the exclusive-boundary behaviour at the 4-year anniversary, leap-year and
month-end clamping, ANB on and around a birthday, the SRS window edges, dependant triggers, SG
mobile normalisation, template rendering, and the natural-language date parser — including the
regression that "newly **wed**" must not be read as Wednesday.

---

## Known limits

- **CEA verification confirms the number, not the person.** A booking made with someone else's
  real registration number passes the lookup; it is flagged as a name mismatch, not refused,
  because register names and everyday names legitimately differ. The agent makes the call.
- **The register can lag.** data.gov.sg refreshes three times a day, so an agent registered this
  morning may not appear yet. They are told to contact the marketing agent directly.
- **The rate limiter is per server instance**, so on serverless it limits a warm instance rather
  than the whole deployment. Put Upstash or Cloudflare in front if you need a hard guarantee.
- **The public booking page is unauthenticated by design.** Anyone with the link can open it.
  Slots can be released from the roster, and `booking_ip` is recorded.
- **Demo-mode edits are in memory only** and reset on reload.
- The service worker caches only content-hashed assets under `/_next/static` and `/icons`, never
  data or RSC payloads. A CRM that serves a stale MOP date or an already-booked slot is worse than
  one that shows a loading state.
- Push notifications on iOS require the PWA to be installed to the home screen first.
