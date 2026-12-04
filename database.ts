/**
 * types/database.ts
 * ---------------------------------------------------------------------------
 * Hand-written TypeScript mirror of supabase/schema.sql.
 * Regenerate with: npx supabase gen types typescript --project-id <id>
 * ---------------------------------------------------------------------------
 */

export type ClientTrack = 'property' | 'insurance' | 'both';

export type PropertyCategoryDb =
  | 'none'
  | 'hdb_standard'
  | 'hdb_plh_pre_oct_2024'
  | 'hdb_plus_prime'
  | 'private_residential';

export type SsdRegimeDb = 'none' | 'ssd_4yr' | 'ssd_3yr';

export type LeadSourceDb =
  | 'roadshow_booth'
  | 'open_house'
  | 'referral'
  | 'portal_listing'
  | 'cold_networking'
  | 'existing_client';

export type MilestoneKind =
  | 'mop_9m' | 'mop_6m' | 'mop_3m'
  | 'ssd_9m' | 'ssd_6m' | 'ssd_3m'
  | 'anb' | 'srs_window'
  | 'child_turns_18' | 'child_turns_21'
  | 'voice_follow_up'
  | 'pre_viewing_2h' | 'post_viewing_24h';

export type MilestoneStatus = 'open' | 'done' | 'snoozed' | 'dismissed';
export type SlotStatus = 'open' | 'booked' | 'blocked';
export type FinancingReadiness = 'hfe_approved' | 'bank_ipa' | 'cash_no_loan' | 'not_assessed';
export type CeaStatusDb = 'verified' | 'expired' | 'not_found' | 'malformed' | 'unavailable';
export type CeaNameMatchDb = 'exact' | 'partial' | 'mismatch' | 'not_compared';
export type RelationshipKind = 'spouse' | 'child';
export type ListingStatus = 'draft' | 'live' | 'closed';
export type PdpaAction =
  | 'consent_obtained' | 'consent_withdrawn' | 'whatsapp_opened' | 'call_logged'
  | 'note_added' | 'lead_created' | 'lead_updated' | 'data_exported' | 'cobroke_submission';

export type Profile = {
  id: string;
  full_name: string;
  cea_no: string | null;
  agency_name: string | null;
  whatsapp_e164: string | null;
  telegram_chat_id: string | null;
  digest_email: string | null;
  digest_enabled: boolean;
  digest_hour_sgt: number;
  digest_minute_sgt: number;
  default_template_key: string;
  created_at: string;
  updated_at: string;
}

export type Lead = {
  id: string;
  agent_id: string;
  full_name: string;
  phone_e164: string | null;
  email: string | null;
  client_track: ClientTrack;
  life_stage_tags: string[];
  notes: string;
  raw_transcript: string | null;
  next_follow_up: string | null;
  is_archived: boolean;

  pdpa_consent: boolean;
  pdpa_consent_at: string | null;
  source: LeadSourceDb | null;
  event_tag: string | null;
  captured_at: string;

  property_category: PropertyCategoryDb;
  estate_name: string | null;
  block_unit: string | null;
  key_or_otp_date: string | null;
  ssd_regime_sel: SsdRegimeDb;
  manual_exit_date: string | null;
  /** GENERATED column — read-only. Never send this on insert/update. */
  exit_date: string | null;

  dob: string | null;
  srs_eligible: boolean;
  policies_held: string[];

  created_at: string;
  updated_at: string;
}

/** Shape accepted by insert/update — omits generated and server-owned columns. */
export type LeadWrite = Omit<Lead, 'id' | 'exit_date' | 'created_at' | 'updated_at'> & {
  id?: string;
};

export type FamilyMember = {
  id: string;
  agent_id: string;
  lead_id: string;
  relationship: RelationshipKind;
  name: string;
  dob: string | null;
  notes: string | null;
  created_at: string;
}

export type Listing = {
  id: string;
  agent_id: string;
  slug: string;
  project_name: string;
  block_street: string | null;
  asking_price: number | null;
  property_type: string | null;
  cobroke_note: string;
  seller_brief: string | null;
  status: ListingStatus;
  require_cea_verification: boolean;
  created_at: string;
  updated_at: string;
}

export type ViewingWindow = {
  id: string;
  agent_id: string;
  listing_id: string;
  viewing_date: string;
  start_time: string;
  end_time: string;
  slot_minutes: number;
  created_at: string;
}

export type ViewingSlot = {
  id: string;
  agent_id: string;
  listing_id: string;
  window_id: string;
  starts_at: string;
  ends_at: string;
  status: SlotStatus;
  buyer_agent_name: string | null;
  cea_no: string | null;
  agency_name: string | null;
  buyer_agent_phone: string | null;
  financing: FinancingReadiness | null;
  buyer_notes: string | null;
  booked_at: string | null;
  booking_ip: string | null;
  cea_status: CeaStatusDb | null;
  cea_registered_name: string | null;
  cea_registered_agency: string | null;
  cea_name_match: CeaNameMatchDb | null;
  cea_verified_at: string | null;
  reminder_2h_sent_at: string | null;
  followup_24h_sent_at: string | null;
}

export type Milestone = {
  id: string;
  agent_id: string;
  lead_id: string | null;
  listing_id: string | null;
  slot_id: string | null;
  family_member_id: string | null;
  kind: MilestoneKind;
  due_date: string;
  due_at: string | null;
  label: string;
  template_key: string | null;
  status: MilestoneStatus;
  completed_at: string | null;
  auto_generated: boolean;
  meta: Record<string, unknown>;
  created_at: string;
}

export type Template = {
  id: string;
  agent_id: string | null;
  key: string;
  title: string;
  category: string;
  body: string;
  is_default: boolean;
  sort_order: number;
  created_at: string;
  updated_at: string;
}

export type PdpaLog = {
  id: string;
  agent_id: string;
  lead_id: string | null;
  slot_id: string | null;
  action: PdpaAction;
  consent: boolean | null;
  source: LeadSourceDb | null;
  event_tag: string | null;
  channel: string | null;
  captured_at: string;
  actor_ip: string | null;
  user_agent: string | null;
  payload: Record<string, unknown>;
}

export type Interaction = {
  id: string;
  agent_id: string;
  lead_id: string | null;
  milestone_id: string | null;
  slot_id: string | null;
  kind: string;
  template_key: string | null;
  message_preview: string | null;
  occurred_at: string;
}

export type PushSubscriptionRow = {
  id: string;
  agent_id: string;
  endpoint: string;
  p256dh: string;
  auth: string;
  user_agent: string | null;
  created_at: string;
}

/** Anon-readable view — deliberately carries no buyer-agent PII. */
export type PublicListing = {
  require_cea_verification: boolean;
  id: string;
  slug: string;
  project_name: string;
  block_street: string | null;
  property_type: string | null;
  asking_price: number | null;
  cobroke_note: string;
  seller_brief: string | null;
  agent_name: string;
  agent_agency: string | null;
  agent_cea_no: string | null;
}

/** Anon-readable view — exposes availability only, never who booked. */
export type PublicViewingSlot = {
  id: string;
  listing_id: string;
  starts_at: string;
  ends_at: string;
  is_taken: boolean;
}

export type BookSlotResult =
  | {
      ok: true;
      slot_id: string;
      starts_at: string;
      ends_at: string;
      project_name: string;
      block_street: string | null;
    }
  | {
      ok: false;
      error:
        | 'name_required' | 'cea_invalid' | 'phone_invalid' | 'financing_invalid'
        | 'slot_not_found' | 'slot_taken' | 'slot_past' | 'listing_closed'
        | 'cea_not_found' | 'cea_expired' | 'cea_malformed'
        | 'rate_limited' | 'not_configured' | 'rpc_failed';
      message?: string;
    };

/** Joined row the Action Radar renders. */
export interface RadarItem extends Milestone {
  lead: Pick<
    Lead,
    'id' | 'full_name' | 'phone_e164' | 'estate_name' | 'block_unit' | 'exit_date'
    | 'dob' | 'pdpa_consent' | 'client_track' | 'property_category'
  > | null;
  listing: Pick<Listing, 'id' | 'project_name' | 'block_street' | 'asking_price' | 'slug'> | null;
  slot: Pick<ViewingSlot, 'id' | 'starts_at' | 'ends_at' | 'buyer_agent_name' | 'buyer_agent_phone' | 'financing' | 'agency_name'> | null;
}

/**
 * Supabase's `GenericSchema` requires a `Relationships` key on every table and
 * view; without it the generic resolves to `never` and every `.insert()` call
 * fails to typecheck. Kept as `[]` since we never rely on generated joins.
 */
export type Database = {
  public: {
    Tables: {
      profiles: {
        Row: Profile;
        Insert: Partial<Profile> & { id: string };
        Update: Partial<Profile>;
        Relationships: [];
      };
      leads: {
        Row: Lead;
        Insert: Partial<LeadWrite> & { agent_id: string };
        Update: Partial<LeadWrite>;
        Relationships: [];
      };
      family_members: {
        Row: FamilyMember;
        Insert: Partial<Omit<FamilyMember, 'created_at'>> & { agent_id: string; lead_id: string };
        Update: Partial<FamilyMember>;
        Relationships: [];
      };
      listings: {
        Row: Listing;
        Insert: Partial<Omit<Listing, 'created_at' | 'updated_at'>> & { agent_id: string };
        Update: Partial<Listing>;
        Relationships: [];
      };
      viewing_windows: {
        Row: ViewingWindow;
        Insert: Partial<Omit<ViewingWindow, 'created_at'>> & {
          agent_id: string; listing_id: string; viewing_date: string;
          start_time: string; end_time: string;
        };
        Update: Partial<ViewingWindow>;
        Relationships: [];
      };
      viewing_slots: {
        Row: ViewingSlot;
        Insert: Partial<ViewingSlot> & {
          agent_id: string; listing_id: string; window_id: string;
          starts_at: string; ends_at: string;
        };
        Update: Partial<ViewingSlot>;
        Relationships: [
          {
            foreignKeyName: 'viewing_slots_listing_id_fkey';
            columns: ['listing_id'];
            isOneToOne: false;
            referencedRelation: 'listings';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'viewing_slots_window_id_fkey';
            columns: ['window_id'];
            isOneToOne: false;
            referencedRelation: 'viewing_windows';
            referencedColumns: ['id'];
          },
        ];
      };
      milestones: {
        Row: Milestone;
        Insert: Partial<Milestone> & {
          agent_id: string; kind: MilestoneKind; due_date: string; label: string;
        };
        Update: Partial<Milestone>;
        Relationships: [];
      };
      templates: {
        Row: Template;
        Insert: Partial<Template> & { key: string; title: string; body: string };
        Update: Partial<Template>;
        Relationships: [];
      };
      pdpa_logs: {
        Row: PdpaLog;
        Insert: Partial<PdpaLog> & { agent_id: string; action: PdpaAction };
        /** Append-only: no UPDATE policy exists, so nothing is updatable. */
        Update: Record<string, never>;
        Relationships: [];
      };
      interactions: {
        Row: Interaction;
        Insert: Partial<Interaction> & { agent_id: string };
        Update: Partial<Interaction>;
        Relationships: [];
      };
      push_subscriptions: {
        Row: PushSubscriptionRow;
        Insert: Omit<PushSubscriptionRow, 'id' | 'created_at'> & { id?: string };
        Update: Partial<PushSubscriptionRow>;
        Relationships: [];
      };
    };
    Views: {
      public_listings: { Row: PublicListing; Relationships: [] };
      public_viewing_slots: { Row: PublicViewingSlot; Relationships: [] };
    };
    Functions: {
      book_viewing_slot: {
        Args: {
          p_slot_id: string; p_agent_name: string; p_cea_no: string;
          p_agency: string | null; p_phone: string; p_financing: string;
          p_notes?: string | null;
          p_cea_status?: string | null; p_cea_reg_name?: string | null;
          p_cea_reg_agency?: string | null; p_cea_name_match?: string | null;
        };
        Returns: BookSlotResult;
      };
      generate_slots_for_window: { Args: { p_window_id: string }; Returns: number };
    };
    Enums: {
      client_track: ClientTrack;
      property_category: PropertyCategoryDb;
      ssd_regime: SsdRegimeDb;
      lead_source: LeadSourceDb;
      milestone_kind: MilestoneKind;
      milestone_status: MilestoneStatus;
      slot_status: SlotStatus;
      financing_readiness: FinancingReadiness;
      cea_status: CeaStatusDb;
      relationship_kind: RelationshipKind;
      pdpa_action: PdpaAction;
      listing_status: ListingStatus;
    };
    CompositeTypes: Record<string, never>;
  };
}

/** Voice-parse API contract — shared by the route and the drawer. */
export type VoiceParseResult = {
  full_name: string | null;
  phone_raw: string | null;
  client_track: ClientTrack | null;
  life_stage_tags: string[];
  summary: string | null;
  transcript: string;
  next_follow_up: string | null;
  /** Free-text date phrase the LLM heard, e.g. "next Tuesday". */
  follow_up_phrase: string | null;
  event_tag: string | null;
  source: LeadSourceDb | null;
  dob: string | null;
  age_mentioned: number | null;
  policies_mentioned: string[];
  estate_name: string | null;
  /** How the result was produced, surfaced in the UI so nothing looks magic. */
  mode: 'ai' | 'fallback';
  warnings: string[];
}
