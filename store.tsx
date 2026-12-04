'use client';

/**
 * lib/store.tsx
 * ---------------------------------------------------------------------------
 * Single client-side data layer for the authenticated app.
 *
 * Two backends behind one interface:
 *   LIVE mode — Supabase browser client; every query is RLS-scoped to the
 *               signed-in agent, so no `agent_id` filter is ever needed
 *               client-side (they are added anyway, as defence in depth).
 *   DEMO mode — in-memory, used automatically when the Supabase env vars are
 *               absent so `npm run dev` yields a populated, clickable app with
 *               zero setup. Demo edits live in React state only and reset on
 *               reload; the banner in the shell says so.
 * ---------------------------------------------------------------------------
 */

import {
  createContext, useCallback, useContext, useEffect, useMemo, useState,
} from 'react';
import { createClient, isSupabaseConfigured } from '@/utils/supabase/client';
import { buildDemoData, DEMO_AGENT_ID, DEMO_TEMPLATES } from '@/lib/demoData';
import { computeExitDate, todaySg } from '@/utils/sgRules';
import type {
  FamilyMember, Lead, LeadWrite, Listing, Milestone, MilestoneKind, PdpaAction,
  Profile, Template, ViewingSlot, ViewingWindow,
} from '@/types/database';

export type SlotWithListing = ViewingSlot & {
  listing?: Pick<Listing, 'id' | 'project_name' | 'block_street' | 'slug'> | null;
};

interface StoreState {
  mode: 'live' | 'demo';
  loading: boolean;
  error: string | null;
  agentId: string | null;
  profile: Profile | null;
  leads: Lead[];
  family: FamilyMember[];
  listings: Listing[];
  windows: ViewingWindow[];
  slots: SlotWithListing[];
  templates: Template[];
  completions: Milestone[];
}

interface StoreApi extends StoreState {
  refresh: () => Promise<void>;
  saveLead: (lead: Partial<LeadWrite> & { id?: string }, family?: Array<Partial<FamilyMember>>) => Promise<Lead>;
  archiveLead: (id: string) => Promise<void>;
  markDone: (args: {
    kind: MilestoneKind; dueDate: string; label: string;
    leadId?: string | null; slotId?: string | null; listingId?: string | null;
    status?: 'done' | 'snoozed' | 'dismissed';
  }) => Promise<void>;
  logOutreach: (args: {
    leadId?: string | null; slotId?: string | null; templateKey?: string | null;
    preview?: string; kind?: string;
  }) => Promise<void>;
  writePdpaLog: (args: {
    action: PdpaAction; leadId?: string | null; slotId?: string | null;
    consent?: boolean | null; channel?: string; payload?: Record<string, unknown>;
  }) => Promise<void>;
  saveListing: (listing: Partial<Listing> & { id?: string }) => Promise<Listing>;
  addViewingWindow: (w: Omit<ViewingWindow, 'id' | 'agent_id' | 'created_at'>) => Promise<void>;
  saveTemplate: (t: Partial<Template> & { key: string }) => Promise<void>;
  signOut: () => Promise<void>;
}

const StoreContext = createContext<StoreApi | null>(null);

const EMPTY: StoreState = {
  mode: 'demo', loading: true, error: null, agentId: null, profile: null,
  leads: [], family: [], listings: [], windows: [], slots: [], templates: [], completions: [],
};

function uid(prefix: string) {
  return `${prefix}-${Math.random().toString(36).slice(2, 10)}`;
}

/** Mirror the Postgres generated column so demo rows look identical to live rows. */
function withExitDate<T extends Partial<Lead>>(lead: T): T & { exit_date: string | null } {
  return {
    ...lead,
    exit_date: computeExitDate({
      propertyCategory: lead.property_category ?? 'none',
      keyOrOtpDate: lead.key_or_otp_date ?? null,
      ssdRegime: lead.ssd_regime_sel ?? 'none',
      manualExitDate: lead.manual_exit_date ?? null,
    }).exitDate,
  };
}

export function StoreProvider({ children }: { children: React.ReactNode }) {
  const [state, setState] = useState<StoreState>(EMPTY);
  const live = isSupabaseConfigured();

  // ---------------------------------------------------------------- loading
  const load = useCallback(async () => {
    if (!live) {
      const demo = buildDemoData(todaySg());
      setState({
        mode: 'demo', loading: false, error: null, agentId: DEMO_AGENT_ID,
        profile: demo.profile, leads: demo.leads, family: demo.family,
        listings: demo.listings, windows: demo.windows,
        slots: demo.slots.map((s) => ({
          ...s,
          listing: demo.listings.find((l) => l.id === s.listing_id) ?? null,
        })),
        templates: DEMO_TEMPLATES, completions: [],
      });
      return;
    }

    setState((s) => ({ ...s, loading: true, error: null }));
    try {
      const sb = createClient();
      const { data: { user }, error: authError } = await sb.auth.getUser();
      if (authError || !user) {
        setState({ ...EMPTY, mode: 'live', loading: false, error: 'not-authenticated' });
        return;
      }

      const [profileRes, leadsRes, famRes, listRes, winRes, slotRes, tplRes, compRes] =
        await Promise.all([
          sb.from('profiles').select('*').eq('id', user.id).maybeSingle(),
          sb.from('leads').select('*').eq('agent_id', user.id).order('created_at', { ascending: false }),
          sb.from('family_members').select('*').eq('agent_id', user.id),
          sb.from('listings').select('*').eq('agent_id', user.id).order('created_at', { ascending: false }),
          sb.from('viewing_windows').select('*').eq('agent_id', user.id).order('viewing_date'),
          sb.from('viewing_slots').select('*, listing:listings(id,project_name,block_street,slug)')
            .eq('agent_id', user.id).order('starts_at'),
          sb.from('templates').select('*').order('sort_order'),
          sb.from('milestones').select('*').eq('agent_id', user.id).neq('status', 'open'),
        ]);

      const firstError = [leadsRes, famRes, listRes, winRes, slotRes, tplRes, compRes]
        .find((r) => r.error)?.error;
      if (firstError) throw firstError;

      // Prefer the agent's own copy of a template over the system default.
      const allTemplates = (tplRes.data ?? []) as Template[];
      const owned = new Set(allTemplates.filter((t) => t.agent_id === user.id).map((t) => t.key));
      const templates = allTemplates.filter((t) => t.agent_id === user.id || !owned.has(t.key));

      setState({
        mode: 'live', loading: false, error: null, agentId: user.id,
        profile: (profileRes.data as Profile | null) ?? null,
        leads: (leadsRes.data ?? []) as Lead[],
        family: (famRes.data ?? []) as FamilyMember[],
        listings: (listRes.data ?? []) as Listing[],
        windows: (winRes.data ?? []) as ViewingWindow[],
        slots: (slotRes.data ?? []) as SlotWithListing[],
        templates,
        completions: (compRes.data ?? []) as Milestone[],
      });
    } catch (err) {
      setState((s) => ({
        ...s, mode: 'live', loading: false,
        error: err instanceof Error ? err.message : 'Failed to load data',
      }));
    }
  }, [live]);

  useEffect(() => { void load(); }, [load]);

  // ---------------------------------------------------------------- mutators
  const saveLead = useCallback<StoreApi['saveLead']>(async (patch, familyRows) => {
    const agentId = state.agentId;
    if (!agentId) throw new Error('Not signed in');

    if (state.mode === 'demo') {
      const now = new Date().toISOString();
      const existing = patch.id ? state.leads.find((l) => l.id === patch.id) : undefined;
      const merged = withExitDate({
        ...(existing ?? {
          id: uid('lead'), agent_id: agentId, full_name: '', phone_e164: null, email: null,
          client_track: 'property' as const, life_stage_tags: [], notes: '', raw_transcript: null,
          next_follow_up: null, is_archived: false, pdpa_consent: false, pdpa_consent_at: null,
          source: null, event_tag: null, captured_at: now, property_category: 'none' as const,
          estate_name: null, block_unit: null, key_or_otp_date: null,
          ssd_regime_sel: 'none' as const, manual_exit_date: null, dob: null,
          srs_eligible: false, policies_held: [], created_at: now,
        }),
        ...patch,
        updated_at: now,
      }) as Lead;

      const leads = existing
        ? state.leads.map((l) => (l.id === merged.id ? merged : l))
        : [merged, ...state.leads];

      let family = state.family;
      if (familyRows) {
        family = state.family.filter((f) => f.lead_id !== merged.id).concat(
          familyRows
            .filter((f) => (f.name?.trim() || f.dob))
            .map((f) => ({
              id: f.id ?? uid('fam'), agent_id: agentId, lead_id: merged.id,
              relationship: f.relationship ?? 'child', name: f.name ?? '',
              dob: f.dob ?? null, notes: f.notes ?? null, created_at: now,
            })),
        );
      }
      setState((s) => ({ ...s, leads, family }));
      return merged;
    }

    const sb = createClient();
    // exit_date is generated — never send it.
    const { exit_date: _ignored, ...writable } = patch as Record<string, unknown>;
    const row = { ...writable, agent_id: agentId };

    const { data, error } = patch.id
      ? await sb.from('leads').update(row).eq('id', patch.id).select('*').single()
      : await sb.from('leads').insert(row).select('*').single();
    if (error) throw error;
    const saved = data as Lead;

    if (familyRows) {
      await sb.from('family_members').delete().eq('lead_id', saved.id);
      const rows = familyRows
        .filter((f) => (f.name?.trim() || f.dob))
        .map((f) => ({
          agent_id: agentId, lead_id: saved.id,
          relationship: f.relationship ?? 'child',
          name: f.name ?? '', dob: f.dob ?? null, notes: f.notes ?? null,
        }));
      if (rows.length) {
        const { error: famErr } = await sb.from('family_members').insert(rows);
        if (famErr) throw famErr;
      }
    }

    await load();
    return saved;
  }, [state, load]);

  const archiveLead = useCallback<StoreApi['archiveLead']>(async (id) => {
    if (state.mode === 'demo') {
      setState((s) => ({
        ...s, leads: s.leads.map((l) => (l.id === id ? { ...l, is_archived: true } : l)),
      }));
      return;
    }
    const sb = createClient();
    const { error } = await sb.from('leads').update({ is_archived: true }).eq('id', id);
    if (error) throw error;
    await load();
  }, [state.mode, load]);

  const markDone = useCallback<StoreApi['markDone']>(async (args) => {
    const agentId = state.agentId;
    if (!agentId) return;
    const now = new Date().toISOString();
    const record: Milestone = {
      id: uid('ms'), agent_id: agentId,
      lead_id: args.leadId ?? null, listing_id: args.listingId ?? null,
      slot_id: args.slotId ?? null, family_member_id: null,
      kind: args.kind, due_date: args.dueDate, due_at: null, label: args.label,
      template_key: null, status: args.status ?? 'done', completed_at: now,
      auto_generated: true, meta: {}, created_at: now,
    };

    if (state.mode === 'demo') {
      setState((s) => ({ ...s, completions: [...s.completions, record] }));
      return;
    }
    const sb = createClient();
    const { id: _dropId, ...insertable } = record;
    const { error } = await sb.from('milestones').upsert(insertable, {
      onConflict: 'lead_id,kind,due_date,slot_id',
    });
    if (error) throw error;
    setState((s) => ({ ...s, completions: [...s.completions, record] }));
  }, [state.agentId, state.mode]);

  const logOutreach = useCallback<StoreApi['logOutreach']>(async (args) => {
    const agentId = state.agentId;
    if (!agentId || state.mode === 'demo') return;
    const sb = createClient();
    await sb.from('interactions').insert({
      agent_id: agentId, lead_id: args.leadId ?? null, slot_id: args.slotId ?? null,
      kind: args.kind ?? 'whatsapp', template_key: args.templateKey ?? null,
      message_preview: (args.preview ?? '').slice(0, 400),
    });
  }, [state.agentId, state.mode]);

  const writePdpaLog = useCallback<StoreApi['writePdpaLog']>(async (args) => {
    const agentId = state.agentId;
    if (!agentId || state.mode === 'demo') return;
    const sb = createClient();
    await sb.from('pdpa_logs').insert({
      agent_id: agentId, lead_id: args.leadId ?? null, slot_id: args.slotId ?? null,
      action: args.action, consent: args.consent ?? null,
      channel: args.channel ?? 'in_app',
      user_agent: typeof navigator !== 'undefined' ? navigator.userAgent.slice(0, 300) : null,
      payload: args.payload ?? {},
    });
  }, [state.agentId, state.mode]);

  const saveListing = useCallback<StoreApi['saveListing']>(async (patch) => {
    const agentId = state.agentId;
    if (!agentId) throw new Error('Not signed in');

    if (state.mode === 'demo') {
      const now = new Date().toISOString();
      const existing = patch.id ? state.listings.find((l) => l.id === patch.id) : undefined;
      const merged: Listing = {
        id: existing?.id ?? uid('list'),
        agent_id: agentId,
        slug: patch.slug ?? existing?.slug ?? uid('listing'),
        project_name: patch.project_name ?? existing?.project_name ?? 'Untitled',
        block_street: patch.block_street ?? existing?.block_street ?? null,
        asking_price: patch.asking_price ?? existing?.asking_price ?? null,
        property_type: patch.property_type ?? existing?.property_type ?? null,
        cobroke_note: patch.cobroke_note ?? existing?.cobroke_note ?? '50/50 Co-Broke Welcome',
        seller_brief: patch.seller_brief ?? existing?.seller_brief ?? null,
        status: patch.status ?? existing?.status ?? 'live',
        require_cea_verification:
          patch.require_cea_verification ?? existing?.require_cea_verification ?? true,
        created_at: existing?.created_at ?? now,
        updated_at: now,
      };
      setState((s) => ({
        ...s,
        listings: existing
          ? s.listings.map((l) => (l.id === merged.id ? merged : l))
          : [merged, ...s.listings],
      }));
      return merged;
    }

    const sb = createClient();
    // created_at / updated_at are server-owned; the DB rejects them on write.
    const { created_at: _c, updated_at: _u, ...writable } = patch;
    const row = { ...writable, agent_id: agentId };
    const { data, error } = patch.id
      ? await sb.from('listings').update(row).eq('id', patch.id).select('*').single()
      : await sb.from('listings').insert(row).select('*').single();
    if (error) throw error;
    await load();
    return data as Listing;
  }, [state, load]);

  const addViewingWindow = useCallback<StoreApi['addViewingWindow']>(async (w) => {
    const agentId = state.agentId;
    if (!agentId) throw new Error('Not signed in');

    if (state.mode === 'demo') {
      const id = uid('win');
      const win: ViewingWindow = { ...w, id, agent_id: agentId, created_at: new Date().toISOString() };
      // Mirror the SQL trigger: generate the slot grid for the new window.
      const startMin = Number(w.start_time.slice(0, 2)) * 60 + Number(w.start_time.slice(3, 5));
      const endMin = Number(w.end_time.slice(0, 2)) * 60 + Number(w.end_time.slice(3, 5));
      const count = Math.max(0, Math.floor((endMin - startMin) / w.slot_minutes));
      const listing = state.listings.find((l) => l.id === w.listing_id) ?? null;
      const newSlots: SlotWithListing[] = Array.from({ length: count }, (_, i) => {
        const from = startMin + i * w.slot_minutes;
        const to = from + w.slot_minutes;
        const iso = (mins: number) =>
          new Date(
            `${w.viewing_date}T${String(Math.floor(mins / 60)).padStart(2, '0')}:` +
            `${String(mins % 60).padStart(2, '0')}:00+08:00`,
          ).toISOString();
        return {
          id: `${id}-slot-${i}`, agent_id: agentId, listing_id: w.listing_id, window_id: id,
          starts_at: iso(from), ends_at: iso(to), status: 'open',
          buyer_agent_name: null, cea_no: null, agency_name: null, buyer_agent_phone: null,
          financing: null, buyer_notes: null, booked_at: null, booking_ip: null,
          cea_status: null, cea_registered_name: null, cea_registered_agency: null,
          cea_name_match: null, cea_verified_at: null,
          reminder_2h_sent_at: null, followup_24h_sent_at: null,
          listing: listing && {
            id: listing.id, project_name: listing.project_name,
            block_street: listing.block_street, slug: listing.slug,
          },
        };
      });
      setState((s) => ({ ...s, windows: [...s.windows, win], slots: [...s.slots, ...newSlots] }));
      return;
    }

    const sb = createClient();
    // The AFTER INSERT trigger on viewing_windows generates the slot grid.
    const { error } = await sb.from('viewing_windows').insert({ ...w, agent_id: agentId });
    if (error) throw error;
    await load();
  }, [state, load]);

  const saveTemplate = useCallback<StoreApi['saveTemplate']>(async (t) => {
    const agentId = state.agentId;
    if (!agentId) throw new Error('Not signed in');

    if (state.mode === 'demo') {
      setState((s) => ({
        ...s,
        templates: s.templates.map((existing) =>
          existing.key === t.key
            ? { ...existing, ...t, updated_at: new Date().toISOString() }
            : t.is_default ? { ...existing, is_default: false } : existing),
      }));
      return;
    }
    const sb = createClient();
    if (t.is_default) {
      await sb.from('templates').update({ is_default: false }).eq('agent_id', agentId);
    }
    const { error } = await sb.from('templates').upsert(
      {
        agent_id: agentId, key: t.key, title: t.title ?? t.key,
        category: t.category ?? 'general', body: t.body ?? '',
        is_default: t.is_default ?? false, sort_order: t.sort_order ?? 100,
      },
      { onConflict: 'agent_id,key' },
    );
    if (error) throw error;
    await load();
  }, [state, load]);

  const signOut = useCallback(async () => {
    if (state.mode === 'demo') return;
    await createClient().auth.signOut();
    window.location.href = '/login';
  }, [state.mode]);

  const api = useMemo<StoreApi>(() => ({
    ...state,
    refresh: load,
    saveLead, archiveLead, markDone, logOutreach, writePdpaLog,
    saveListing, addViewingWindow, saveTemplate, signOut,
  }), [state, load, saveLead, archiveLead, markDone, logOutreach, writePdpaLog,
       saveListing, addViewingWindow, saveTemplate, signOut]);

  return <StoreContext.Provider value={api}>{children}</StoreContext.Provider>;
}

export function useStore(): StoreApi {
  const ctx = useContext(StoreContext);
  if (!ctx) throw new Error('useStore must be used inside <StoreProvider>');
  return ctx;
}

/** Convenience selectors. */
export function useLead(id: string | undefined) {
  const { leads, family } = useStore();
  return useMemo(() => ({
    lead: id ? leads.find((l) => l.id === id) ?? null : null,
    family: id ? family.filter((f) => f.lead_id === id) : [],
  }), [id, leads, family]);
}
