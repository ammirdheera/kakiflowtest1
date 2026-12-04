/**
 * app/api/voice-parse/route.ts
 * ---------------------------------------------------------------------------
 * POST /api/voice-parse
 *
 * Two accepted bodies:
 *   multipart/form-data  { audio: Blob, today?: string }   -> transcribe + extract
 *   application/json     { text: string, today?: string }  -> extract only
 *
 * Providers (first configured wins, or VOICE_PROVIDER to force one):
 *   Groq    — whisper-large-v3-turbo + llama-3.3-70b-versatile (JSON mode)
 *   OpenAI  — whisper-1 + gpt-4o-mini (json_schema structured output)
 *
 * With NO key configured the route still answers 200 with
 * `mode: "fallback"`, parsing whatever text was supplied with the regex
 * extractor. The UI then shows a "type your note" box instead of the mic, so
 * the feature degrades rather than breaking.
 *
 * Nothing is written to the database here — the route only returns a draft for
 * the agent to verify in step 2 of the drawer. That keeps the PDPA consent
 * checkbox on the human side of the loop.
 * ---------------------------------------------------------------------------
 */

import { NextResponse } from 'next/server';
import { parseNoteHeuristically, reconcileLlmResult } from '@/lib/voiceFallback';
import { LIFE_STAGE_TAGS, POLICY_TYPES, isIsoDate, todaySg } from '@/utils/sgRules';
import type { VoiceParseResult } from '@/types/database';

export const runtime = 'nodejs';
export const maxDuration = 60;

const MAX_AUDIO_BYTES = 8 * 1024 * 1024;   // a 15s clip is ~50-250 KB; 8 MB is generous

type Provider = 'groq' | 'openai' | null;

function pickProvider(): Provider {
  const preferred = (process.env.VOICE_PROVIDER || '').toLowerCase();
  const hasGroq = Boolean(process.env.GROQ_API_KEY);
  const hasOpenai = Boolean(process.env.OPENAI_API_KEY);
  if (preferred === 'groq' && hasGroq) return 'groq';
  if (preferred === 'openai' && hasOpenai) return 'openai';
  if (hasGroq) return 'groq';
  if (hasOpenai) return 'openai';
  return null;
}

const PROVIDERS = {
  groq: {
    base: 'https://api.groq.com/openai/v1',
    key: () => process.env.GROQ_API_KEY!,
    transcribeModel: 'whisper-large-v3-turbo',
    chatModel: 'llama-3.3-70b-versatile',
    structured: false,   // JSON mode only, no json_schema
  },
  openai: {
    base: 'https://api.openai.com/v1',
    key: () => process.env.OPENAI_API_KEY!,
    transcribeModel: 'whisper-1',
    chatModel: 'gpt-4o-mini',
    structured: true,
  },
} as const;

const SYSTEM_PROMPT = `You extract structured CRM fields from a Singapore property agent's or financial adviser's spoken note about a prospect they just met.

Rules:
- Return ONLY fields you actually heard. Use null for anything absent. Never invent a name, number or date.
- Singlish and local terms are expected ("BTO", "MOP", "HFE", "ah", "lah", "can or not"). Treat them as normal English.
- full_name: the PROSPECT's name, not the agent's, not a venue.
- phone_raw: any Singapore mobile you heard, digits as spoken.
- client_track: "property" if only property matters came up, "insurance" if only insurance/CPF/SRS, "both" if both.
- life_stage_tags: only from this exact list: ${LIFE_STAGE_TAGS.join(', ')}.
- policies_mentioned: only from this exact list: ${POLICY_TYPES.join(', ')}.
- follow_up_phrase: copy the EXACT words used about timing, e.g. "follow up next Tuesday". Do NOT convert it to a date — the application resolves dates itself.
- next_follow_up: leave null unless an explicit calendar date was spoken.
- dob: only if a full date of birth was spoken. An age is NOT a date of birth; put the number in age_mentioned instead.
- event_tag: where they met, e.g. "Suntec Wealth Expo".
- source: one of roadshow_booth, open_house, referral, portal_listing, cold_networking, existing_client.
- estate_name: HDB estate or condo project if mentioned.
- summary: 1-2 clean sentences an agent could paste into their notes.`;

const JSON_SCHEMA = {
  name: 'lead_extraction',
  strict: true,
  schema: {
    type: 'object',
    additionalProperties: false,
    required: [
      'full_name', 'phone_raw', 'client_track', 'life_stage_tags', 'summary',
      'next_follow_up', 'follow_up_phrase', 'event_tag', 'source', 'dob',
      'age_mentioned', 'policies_mentioned', 'estate_name',
    ],
    properties: {
      full_name: { type: ['string', 'null'] },
      phone_raw: { type: ['string', 'null'] },
      client_track: { type: ['string', 'null'], enum: ['property', 'insurance', 'both', null] },
      life_stage_tags: { type: 'array', items: { type: 'string', enum: [...LIFE_STAGE_TAGS] } },
      summary: { type: ['string', 'null'] },
      next_follow_up: { type: ['string', 'null'] },
      follow_up_phrase: { type: ['string', 'null'] },
      event_tag: { type: ['string', 'null'] },
      source: {
        type: ['string', 'null'],
        enum: ['roadshow_booth', 'open_house', 'referral', 'portal_listing', 'cold_networking', 'existing_client', null],
      },
      dob: { type: ['string', 'null'] },
      age_mentioned: { type: ['integer', 'null'] },
      policies_mentioned: { type: 'array', items: { type: 'string', enum: [...POLICY_TYPES] } },
      estate_name: { type: ['string', 'null'] },
    },
  },
} as const;

async function transcribe(provider: Exclude<Provider, null>, audio: Blob): Promise<string> {
  const cfg = PROVIDERS[provider];
  const form = new FormData();
  // Extension matters: Whisper endpoints sniff the container from the filename.
  const ext = audio.type.includes('mp4') ? 'mp4'
    : audio.type.includes('ogg') ? 'ogg'
    : audio.type.includes('wav') ? 'wav'
    : 'webm';
  form.append('file', audio, `note.${ext}`);
  form.append('model', cfg.transcribeModel);
  form.append('language', 'en');
  form.append('response_format', 'json');
  form.append(
    'prompt',
    'Singapore property and insurance agent note. Terms: BTO, MOP, HDB, HFE, IPA, ' +
    'SSD, ABSD, CPF, SRS, Integrated Shield, ILP, CEA, co-broke, PropNex, ERA, Huttons.',
  );

  const res = await fetch(`${cfg.base}/audio/transcriptions`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${cfg.key()}` },
    body: form,
  });
  if (!res.ok) throw new Error(`Transcription failed (${res.status}): ${(await res.text()).slice(0, 200)}`);
  const json = (await res.json()) as { text?: string };
  return (json.text ?? '').trim();
}

async function extract(
  provider: Exclude<Provider, null>,
  transcript: string,
): Promise<Partial<VoiceParseResult>> {
  const cfg = PROVIDERS[provider];
  const body: Record<string, unknown> = {
    model: cfg.chatModel,
    temperature: 0,
    messages: [
      { role: 'system', content: SYSTEM_PROMPT },
      { role: 'user', content: transcript },
    ],
    response_format: cfg.structured
      ? { type: 'json_schema', json_schema: JSON_SCHEMA }
      : { type: 'json_object' },
  };
  if (!cfg.structured) {
    // Groq JSON mode needs the shape described in the prompt itself.
    (body.messages as Array<{ role: string; content: string }>)[0].content +=
      `\n\nRespond with a single JSON object using exactly these keys: ${JSON_SCHEMA.schema.required.join(', ')}.`;
  }

  const res = await fetch(`${cfg.base}/chat/completions`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${cfg.key()}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`Extraction failed (${res.status}): ${(await res.text()).slice(0, 200)}`);

  const json = (await res.json()) as { choices?: Array<{ message?: { content?: string } }> };
  const content = json.choices?.[0]?.message?.content ?? '{}';
  try {
    return JSON.parse(content) as Partial<VoiceParseResult>;
  } catch {
    throw new Error('Model did not return valid JSON');
  }
}

export async function POST(request: Request) {
  const provider = pickProvider();

  try {
    const contentType = request.headers.get('content-type') ?? '';
    let transcript = '';
    let today = todaySg();
    let hadAudio = false;

    if (contentType.includes('multipart/form-data')) {
      const form = await request.formData();
      const supplied = form.get('today');
      if (typeof supplied === 'string' && isIsoDate(supplied)) today = supplied;

      const audio = form.get('audio');
      const typed = form.get('text');
      if (typeof typed === 'string') transcript = typed.trim();

      if (audio instanceof Blob && audio.size > 0) {
        if (audio.size > MAX_AUDIO_BYTES) {
          return NextResponse.json(
            { error: 'Recording too large — keep it under 15 seconds.' },
            { status: 413 },
          );
        }
        if (!provider) {
          return NextResponse.json(
            {
              error: 'no_transcription_provider',
              message:
                'No GROQ_API_KEY or OPENAI_API_KEY is set, so audio cannot be transcribed. ' +
                'Type or paste the note instead and it will still be parsed.',
            },
            { status: 501 },
          );
        }
        hadAudio = true;
        transcript = await transcribe(provider, audio);
      }
    } else {
      const body = (await request.json().catch(() => ({}))) as { text?: string; today?: string };
      if (body.today && isIsoDate(body.today)) today = body.today;
      transcript = (body.text ?? '').trim();
    }

    if (!transcript) {
      return NextResponse.json(
        {
          error: 'empty_transcript',
          message: hadAudio
            ? 'Nothing was picked up in that recording — try again a bit closer to the mic.'
            : 'Provide either an audio recording or some text to parse.',
        },
        { status: 400 },
      );
    }

    if (!provider) {
      return NextResponse.json(parseNoteHeuristically(transcript, today));
    }

    try {
      const llm = await extract(provider, transcript);
      return NextResponse.json(reconcileLlmResult(llm, transcript, today));
    } catch (extractionError) {
      // Transcription worked but extraction did not — still give the agent the
      // transcript plus a regex-parsed draft rather than losing the note.
      const fallback = parseNoteHeuristically(transcript, today);
      fallback.warnings.push(
        `AI extraction unavailable (${
          extractionError instanceof Error ? extractionError.message : 'unknown error'
        }) — fields below were filled by the offline parser.`,
      );
      return NextResponse.json(fallback);
    }
  } catch (err) {
    return NextResponse.json(
      {
        error: 'voice_parse_failed',
        message: err instanceof Error ? err.message : 'Unexpected error',
      },
      { status: 500 },
    );
  }
}

export async function GET() {
  // Lets the drawer decide between mic mode and type-it-in mode on open.
  return NextResponse.json({
    provider: pickProvider(),
    transcriptionAvailable: pickProvider() !== null,
  });
}
