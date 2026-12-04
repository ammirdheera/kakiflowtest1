'use client';

/**
 * components/VoiceLoggerDrawer.tsx
 * ---------------------------------------------------------------------------
 * The 15-second hold-to-speak logger, reachable from every screen.
 *
 * Step 1 — Audio capture: press and hold the mic. A 15-second countdown ring
 *          drains while a live waveform is drawn from an AnalyserNode, so the
 *          agent can see the mic is actually picking them up. Release early to
 *          stop; at 15s it stops itself.
 * Step 2 — Verification: every AI-filled field is editable BEFORE saving, and
 *          the PDPA block must be completed. The raw transcript is kept in an
 *          accordion and saved alongside the summary as audit evidence.
 *
 * If the browser blocks the mic, or no transcription key is configured, the
 * drawer switches to a "type or paste the note" box that runs the same parser.
 * ---------------------------------------------------------------------------
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, Check, ChevronDown, Keyboard, Loader2, Mic, ShieldCheck } from 'lucide-react';
import {
  Button, Chip, Field, Modal, Notice, PillGroup, Segmented, cx,
} from '@/components/ui/primitives';
import { useStore } from '@/lib/store';
import {
  LEAD_SOURCES, LIFE_STAGE_TAGS, POLICY_TYPES, formatSgStamp, todaySg,
} from '@/utils/sgRules';
import { normaliseSgMobile } from '@/utils/whatsapp';
import type { ClientTrack, LeadSourceDb, VoiceParseResult } from '@/types/database';

const MAX_SECONDS = 15;

const EXAMPLE_PROMPT =
  'e.g. "Met Darren at Suntec roadshow, 32yo, just had a newborn, looking at whole life ' +
  'and hospital plan, follow up next Tuesday."';

type Step = 'capture' | 'verify' | 'saving' | 'saved';

interface DraftForm {
  full_name: string;
  phone: string;
  client_track: ClientTrack;
  life_stage_tags: string[];
  notes: string;
  next_follow_up: string;
  policies_held: string[];
  // PDPA block
  pdpa_consent: boolean;
  source: LeadSourceDb | '';
  event_tag: string;
}

const EMPTY_DRAFT: DraftForm = {
  full_name: '', phone: '', client_track: 'property', life_stage_tags: [],
  notes: '', next_follow_up: '', policies_held: [],
  pdpa_consent: false, source: '', event_tag: '',
};

export default function VoiceLoggerDrawer({
  open, onClose,
}: { open: boolean; onClose: () => void }) {
  const { saveLead, writePdpaLog } = useStore();

  const [step, setStep] = useState<Step>('capture');
  const [recording, setRecording] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [typeMode, setTypeMode] = useState(false);
  const [typedNote, setTypedNote] = useState('');
  const [transcriptionAvailable, setTranscriptionAvailable] = useState<boolean | null>(null);

  const [parsed, setParsed] = useState<VoiceParseResult | null>(null);
  const [draft, setDraft] = useState<DraftForm>(EMPTY_DRAFT);
  const [showTranscript, setShowTranscript] = useState(false);
  const [capturedAt, setCapturedAt] = useState<string>(() => new Date().toISOString());
  const [savedName, setSavedName] = useState('');

  const recorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<BlobPart[]>([]);
  const streamRef = useRef<MediaStream | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const rafRef = useRef<number | null>(null);
  const tickRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const stopTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  // Ask the route whether a transcription provider is configured, so the drawer
  // can open straight into type-it-in mode instead of failing at release.
  useEffect(() => {
    if (!open || transcriptionAvailable !== null) return;
    void fetch('/api/voice-parse')
      .then((r) => r.json())
      .then((j: { transcriptionAvailable?: boolean }) => {
        setTranscriptionAvailable(Boolean(j.transcriptionAvailable));
        if (!j.transcriptionAvailable) setTypeMode(true);
      })
      .catch(() => { setTranscriptionAvailable(false); setTypeMode(true); });
  }, [open, transcriptionAvailable]);

  // ---------------------------------------------------------------- teardown
  const cleanupAudio = useCallback(() => {
    if (rafRef.current) cancelAnimationFrame(rafRef.current);
    if (tickRef.current) clearInterval(tickRef.current);
    if (stopTimerRef.current) clearTimeout(stopTimerRef.current);
    rafRef.current = null; tickRef.current = null; stopTimerRef.current = null;
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    void audioCtxRef.current?.close().catch(() => {});
    audioCtxRef.current = null;
    recorderRef.current = null;
  }, []);

  useEffect(() => cleanupAudio, [cleanupAudio]);

  const resetAll = useCallback(() => {
    cleanupAudio();
    setStep('capture'); setRecording(false); setElapsed(0); setBusy(false);
    setError(null); setParsed(null); setDraft(EMPTY_DRAFT); setTypedNote('');
    setShowTranscript(false); setSavedName('');
    setTypeMode(transcriptionAvailable === false);
  }, [cleanupAudio, transcriptionAvailable]);

  const handleClose = useCallback(() => { resetAll(); onClose(); }, [resetAll, onClose]);

  // ------------------------------------------------------------- waveform
  const drawWaveform = useCallback((analyser: AnalyserNode) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const buffer = new Uint8Array(analyser.frequencyBinCount);
    const bars = 40;

    const render = () => {
      analyser.getByteFrequencyData(buffer);
      const { width, height } = canvas;
      ctx.clearRect(0, 0, width, height);
      const barWidth = width / bars;
      const step = Math.floor(buffer.length / bars) || 1;

      for (let i = 0; i < bars; i++) {
        let sum = 0;
        for (let j = 0; j < step; j++) sum += buffer[i * step + j] ?? 0;
        const level = sum / step / 255;
        const barHeight = Math.max(2, level * height * 0.9);
        ctx.fillStyle = `rgba(18, 140, 126, ${0.35 + level * 0.65})`;
        ctx.fillRect(
          i * barWidth + barWidth * 0.2,
          (height - barHeight) / 2,
          barWidth * 0.6,
          barHeight,
        );
      }
      rafRef.current = requestAnimationFrame(render);
    };
    render();
  }, []);

  // ------------------------------------------------------------- recording
  const sendForParsing = useCallback(async (payload: Blob | string) => {
    setBusy(true); setError(null);
    try {
      const form = new FormData();
      form.append('today', todaySg());
      if (typeof payload === 'string') form.append('text', payload);
      else form.append('audio', payload, 'note.webm');

      const res = await fetch('/api/voice-parse', { method: 'POST', body: form });
      const json = await res.json();
      if (!res.ok) {
        setError(json.message || json.error || 'Could not parse that note.');
        return;
      }
      const result = json as VoiceParseResult;
      setParsed(result);
      setCapturedAt(new Date().toISOString());
      setDraft({
        full_name: result.full_name ?? '',
        phone: result.phone_raw ? normaliseSgMobile(result.phone_raw).pretty ?? '' : '',
        client_track: result.client_track ?? 'property',
        life_stage_tags: result.life_stage_tags ?? [],
        notes: result.summary ?? result.transcript ?? '',
        next_follow_up: result.next_follow_up ?? '',
        policies_held: result.policies_mentioned ?? [],
        pdpa_consent: false,
        source: result.source ?? '',
        event_tag: result.event_tag ?? '',
      });
      setStep('verify');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Network error while parsing the note.');
    } finally {
      setBusy(false);
    }
  }, []);

  const stopRecording = useCallback(() => {
    if (!recorderRef.current || recorderRef.current.state === 'inactive') return;
    recorderRef.current.stop();
    setRecording(false);
    if (rafRef.current) cancelAnimationFrame(rafRef.current);
    if (tickRef.current) clearInterval(tickRef.current);
    if (stopTimerRef.current) clearTimeout(stopTimerRef.current);
  }, []);

  const startRecording = useCallback(async () => {
    setError(null);
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      setError('This browser cannot record audio. Type the note instead.');
      setTypeMode(true);
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true },
      });
      streamRef.current = stream;

      // Pick a container the browser actually supports: Safari gives mp4, others webm.
      const candidates = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg'];
      const mimeType = candidates.find((t) => MediaRecorder.isTypeSupported(t));
      const recorder = new MediaRecorder(stream, mimeType ? { mimeType } : undefined);
      recorderRef.current = recorder;
      chunksRef.current = [];

      recorder.ondataavailable = (e) => { if (e.data.size > 0) chunksRef.current.push(e.data); };
      recorder.onstop = () => {
        const blob = new Blob(chunksRef.current, { type: recorder.mimeType || 'audio/webm' });
        cleanupAudio();
        if (blob.size < 1200) {
          setError('That was too short to pick up — hold the button and speak for a few seconds.');
          setElapsed(0);
          return;
        }
        void sendForParsing(blob);
      };

      // Live waveform
      const AudioCtor = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      const audioCtx = new AudioCtor();
      audioCtxRef.current = audioCtx;
      const analyser = audioCtx.createAnalyser();
      analyser.fftSize = 256;
      audioCtx.createMediaStreamSource(stream).connect(analyser);
      drawWaveform(analyser);

      recorder.start(250);
      setRecording(true);
      setElapsed(0);

      tickRef.current = setInterval(() => setElapsed((e) => Math.min(MAX_SECONDS, e + 0.1)), 100);
      stopTimerRef.current = setTimeout(stopRecording, MAX_SECONDS * 1000);
    } catch (err) {
      cleanupAudio();
      const name = err instanceof Error ? err.name : '';
      setError(
        name === 'NotAllowedError'
          ? 'Mic access was blocked. Allow it in your browser settings, or type the note instead.'
          : 'Could not start the mic. Type the note instead.',
      );
      setTypeMode(true);
    }
  }, [cleanupAudio, drawWaveform, sendForParsing, stopRecording]);

  // -------------------------------------------------------------- saving
  const phoneCheck = useMemo(() => normaliseSgMobile(draft.phone), [draft.phone]);
  const canSave =
    draft.full_name.trim().length > 1 &&
    (draft.phone.trim() === '' || phoneCheck.ok) &&
    draft.pdpa_consent &&
    draft.source !== '';

  const handleSave = useCallback(async () => {
    if (!canSave) return;
    setStep('saving'); setError(null);
    try {
      const lead = await saveLead({
        full_name: draft.full_name.trim(),
        phone_e164: phoneCheck.ok ? phoneCheck.e164 : null,
        client_track: draft.client_track,
        life_stage_tags: draft.life_stage_tags,
        notes: draft.notes.trim(),
        raw_transcript: parsed?.transcript ?? null,
        next_follow_up: draft.next_follow_up || null,
        policies_held: draft.policies_held,
        pdpa_consent: true,
        pdpa_consent_at: capturedAt,
        source: draft.source as LeadSourceDb,
        event_tag: draft.event_tag.trim() || null,
        captured_at: capturedAt,
      });
      await writePdpaLog({
        action: 'consent_obtained',
        leadId: lead.id,
        consent: true,
        channel: 'in_app',
        payload: {
          via: 'voice_logger',
          mode: parsed?.mode ?? 'fallback',
          event_tag: draft.event_tag || null,
          source: draft.source,
        },
      });
      setSavedName(draft.full_name.trim());
      setStep('saved');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save this lead.');
      setStep('verify');
    }
  }, [canSave, draft, phoneCheck, parsed, capturedAt, saveLead, writePdpaLog]);

  // ============================================================== rendering
  const remaining = Math.max(0, MAX_SECONDS - elapsed);
  const ringOffset = 283 * (elapsed / MAX_SECONDS);

  const footer =
    step === 'verify' ? (
      <div className="flex gap-2">
        <Button variant="secondary" onClick={() => { setStep('capture'); setElapsed(0); }}>
          Re-record
        </Button>
        <Button variant="wa" full onClick={() => void handleSave()} disabled={!canSave}>
          <Check size={16} /> Save lead & log consent
        </Button>
      </div>
    ) : step === 'saved' ? (
      <div className="flex gap-2">
        <Button variant="secondary" onClick={resetAll}>Log another</Button>
        <Button variant="primary" full onClick={handleClose}>Done</Button>
      </div>
    ) : undefined;

  return (
    <Modal
      open={open}
      onClose={handleClose}
      wide
      title={
        step === 'capture' ? 'Hold-to-Speak — 15s Voice Logger'
        : step === 'verify' ? 'Verify before saving'
        : step === 'saving' ? 'Saving…'
        : 'Lead saved'
      }
      footer={footer}
    >
      {/* =================================================== STEP 1 ===== */}
      {step === 'capture' && (
        <div className="space-y-5">
          {!typeMode ? (
            <>
              <div className="flex flex-col items-center gap-4 py-2">
                <div className="relative flex h-40 w-40 items-center justify-center">
                  <svg className="absolute inset-0 -rotate-90" viewBox="0 0 100 100" aria-hidden>
                    <circle cx="50" cy="50" r="45" fill="none" stroke="#e4e7ee" strokeWidth="5" />
                    <circle
                      cx="50" cy="50" r="45" fill="none"
                      stroke={remaining <= 4 ? '#dc2626' : '#25d366'}
                      strokeWidth="5" strokeLinecap="round"
                      strokeDasharray="283"
                      strokeDashoffset={recording ? ringOffset : 0}
                      style={{ transition: 'stroke-dashoffset .1s linear' }}
                    />
                  </svg>

                  <button
                    type="button"
                    disabled={busy}
                    onPointerDown={(e) => { e.preventDefault(); void startRecording(); }}
                    onPointerUp={(e) => { e.preventDefault(); stopRecording(); }}
                    onPointerLeave={() => { if (recording) stopRecording(); }}
                    onContextMenu={(e) => e.preventDefault()}
                    aria-label="Hold to record a 15 second voice note"
                    className={cx(
                      'flex h-28 w-28 select-none flex-col items-center justify-center gap-1 rounded-full text-white transition',
                      busy ? 'bg-ink-faint'
                        : recording ? 'mic-live bg-urgent'
                        : 'bg-wa hover:bg-wa-dark',
                    )}
                    style={{ touchAction: 'none' }}
                  >
                    {busy ? <Loader2 size={30} className="animate-spin" /> : <Mic size={30} />}
                    <span className="text-[11px] font-bold uppercase tracking-wide">
                      {busy ? 'Parsing' : recording ? `${remaining.toFixed(1)}s` : 'Hold'}
                    </span>
                  </button>
                </div>

                <canvas
                  ref={canvasRef}
                  width={320}
                  height={48}
                  className={cx('h-12 w-full max-w-xs rounded-lg bg-paper transition', !recording && 'opacity-35')}
                  aria-hidden
                />

                <p className="text-center text-xs font-semibold text-ink-soft">
                  Hold to log roadshow / coffee chat in 15s
                </p>
              </div>

              <Notice tone="neutral">
                {EXAMPLE_PROMPT}
                <br />
                <span className="mt-1 inline-block">
                  Say the name, age, what they want and when to follow up. Dates like
                  {' '}&ldquo;next Tuesday&rdquo; are resolved for you.
                </span>
              </Notice>
            </>
          ) : (
            <div className="space-y-3">
              <Notice tone={transcriptionAvailable === false ? 'warn' : 'calm'}>
                {transcriptionAvailable === false
                  ? 'No transcription key is configured, so audio cannot be transcribed. Type or paste the note — the same parser fills the form.'
                  : 'Typing mode. The same parser runs on whatever you paste here.'}
              </Notice>
              <Field label="Your note" hint={EXAMPLE_PROMPT} htmlFor="typed-note">
                <textarea
                  id="typed-note"
                  className="field-input min-h-[120px] resize-y"
                  value={typedNote}
                  onChange={(e) => setTypedNote(e.target.value)}
                  placeholder="Met Darren at Suntec roadshow, 32yo, just had a newborn…"
                />
              </Field>
              <Button
                variant="wa" full
                disabled={busy || typedNote.trim().length < 10}
                onClick={() => void sendForParsing(typedNote.trim())}
              >
                {busy ? <><Loader2 size={16} className="animate-spin" /> Parsing…</> : 'Parse note'}
              </Button>
            </div>
          )}

          {error && (
            <Notice tone="urgent">
              <span className="flex items-start gap-1.5">
                <AlertTriangle size={13} className="mt-0.5 shrink-0" />
                <span>{error}</span>
              </span>
            </Notice>
          )}

          {transcriptionAvailable !== false && (
            <button
              type="button"
              onClick={() => { setTypeMode((v) => !v); setError(null); }}
              className="mx-auto flex items-center gap-1.5 text-xs font-semibold text-ink-faint underline-offset-2 hover:text-ink hover:underline"
            >
              <Keyboard size={13} />
              {typeMode ? 'Use the mic instead' : 'Too noisy? Type the note instead'}
            </button>
          )}
        </div>
      )}

      {/* =================================================== STEP 2 ===== */}
      {(step === 'verify' || step === 'saving') && parsed && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-2">
            <Chip tone={parsed.mode === 'ai' ? 'mint' : 'neutral'}>
              {parsed.mode === 'ai' ? 'AI auto-filled' : 'Offline parser'}
            </Chip>
            <Chip tone="neutral">Editable before saving</Chip>
          </div>

          {parsed.warnings.length > 0 && (
            <Notice tone="warn">
              <ul className="list-inside list-disc space-y-1">
                {parsed.warnings.map((w, i) => <li key={i}>{w}</li>)}
              </ul>
            </Notice>
          )}

          <Field label="Full name" required htmlFor="v-name">
            <input
              id="v-name" className="field-input" value={draft.full_name}
              onChange={(e) => setDraft((d) => ({ ...d, full_name: e.target.value }))}
              placeholder="Darren Lim Wei Jie" autoComplete="off"
            />
          </Field>

          <Field
            label="WhatsApp number"
            htmlFor="v-phone"
            error={draft.phone && !phoneCheck.ok ? phoneCheck.error : null}
            hint={phoneCheck.ok ? `Will dial ${phoneCheck.pretty}` : '+65 is added automatically to an 8-digit mobile'}
          >
            <div className="flex items-center gap-2">
              <span className="shrink-0 rounded-lg border border-paper-line bg-paper px-3 py-2.5 text-sm font-semibold text-ink-faint">
                +65
              </span>
              <input
                id="v-phone" className="field-input" inputMode="tel" value={draft.phone}
                onChange={(e) => setDraft((d) => ({ ...d, phone: e.target.value }))}
                placeholder="9123 4567"
              />
            </div>
          </Field>

          <Field label="Client track">
            <Segmented<ClientTrack>
              name="Client track"
              value={draft.client_track}
              onChange={(v) => setDraft((d) => ({ ...d, client_track: v }))}
              options={[
                { value: 'property', label: 'Real Estate' },
                { value: 'insurance', label: 'Insurance / FA' },
                { value: 'both', label: 'Both' },
              ]}
            />
          </Field>

          <Field label="Life stage / tag">
            <PillGroup
              values={draft.life_stage_tags}
              options={LIFE_STAGE_TAGS}
              onToggle={(tag) =>
                setDraft((d) => ({
                  ...d,
                  life_stage_tags: d.life_stage_tags.includes(tag)
                    ? d.life_stage_tags.filter((t) => t !== tag)
                    : [...d.life_stage_tags, tag],
                }))}
            />
          </Field>

          {(draft.client_track === 'insurance' || draft.client_track === 'both') && (
            <Field label="Policies mentioned" hint="Heard in the note — adjust as needed">
              <PillGroup
                values={draft.policies_held}
                options={POLICY_TYPES}
                onToggle={(p) =>
                  setDraft((d) => ({
                    ...d,
                    policies_held: d.policies_held.includes(p)
                      ? d.policies_held.filter((x) => x !== p)
                      : [...d.policies_held, p],
                  }))}
              />
            </Field>
          )}

          <Field label="Interest / notes" htmlFor="v-notes">
            <textarea
              id="v-notes" className="field-input min-h-[90px] resize-y" value={draft.notes}
              onChange={(e) => setDraft((d) => ({ ...d, notes: e.target.value }))}
            />
          </Field>

          {/* Raw transcript accordion — kept verbatim as audit evidence. */}
          <div className="rounded-lg border border-paper-line bg-paper">
            <button
              type="button"
              onClick={() => setShowTranscript((v) => !v)}
              className="flex w-full items-center justify-between px-3 py-2.5 text-left"
              aria-expanded={showTranscript}
            >
              <span className="text-xs font-bold text-ink-soft">Raw transcript</span>
              <ChevronDown size={15} className={cx('text-ink-faint transition', showTranscript && 'rotate-180')} />
            </button>
            {showTranscript && (
              <p className="border-t border-paper-line px-3 py-3 text-xs italic leading-relaxed text-ink-faint">
                &ldquo;{parsed.transcript}&rdquo;
              </p>
            )}
          </div>

          <Field
            label="Next follow-up date"
            htmlFor="v-followup"
            hint={
              parsed.follow_up_phrase
                ? `Heard: "${parsed.follow_up_phrase}"`
                : 'Relative phrases like "next Tuesday" are resolved automatically'
            }
          >
            <input
              id="v-followup" type="date" className="field-input" value={draft.next_follow_up}
              onChange={(e) => setDraft((d) => ({ ...d, next_follow_up: e.target.value }))}
            />
          </Field>

          {/* ------------------------------ PDPA AUDIT BLOCK (mandatory) --- */}
          <section className="space-y-3 rounded-xl2 border-2 border-wa/30 bg-wa/5 p-4">
            <div className="flex items-center gap-2">
              <ShieldCheck size={16} className="text-wa-dark" />
              <h3 className="text-sm font-bold text-wa-ink">PDPA audit block</h3>
              <Chip tone="urgent">Required</Chip>
            </div>

            <label className="flex cursor-pointer gap-2.5 rounded-lg bg-white/70 p-3">
              <input
                type="checkbox"
                className="mt-0.5 h-4 w-4 shrink-0 accent-wa-dark"
                checked={draft.pdpa_consent}
                onChange={(e) => setDraft((d) => ({ ...d, pdpa_consent: e.target.checked }))}
              />
              <span className="text-xs leading-relaxed text-ink-soft">
                <strong>Client consented</strong> to WhatsApp / call follow-up for the purposes
                discussed. I obtained this consent directly from the individual.
              </span>
            </label>

            <Field label="Lead source" required htmlFor="v-source">
              <select
                id="v-source" className="field-input"
                value={draft.source}
                onChange={(e) => setDraft((d) => ({ ...d, source: e.target.value as LeadSourceDb | '' }))}
              >
                <option value="">Select where this lead came from…</option>
                {LEAD_SOURCES.map((s) => (
                  <option key={s.value} value={s.value}>{s.label}</option>
                ))}
              </select>
            </Field>

            <Field label="Location / event tag" htmlFor="v-event" hint="Where consent was obtained">
              <input
                id="v-event" className="field-input" value={draft.event_tag}
                onChange={(e) => setDraft((d) => ({ ...d, event_tag: e.target.value }))}
                placeholder="Suntec Wealth Expo"
              />
            </Field>

            <div className="rounded-lg border border-dashed border-wa-dark/30 bg-white/60 px-3 py-2.5">
              <p className="text-[10px] font-bold uppercase tracking-wide text-ink-faint">
                Auto-captured audit stamp
              </p>
              <p className="mt-1 font-mono text-xs text-ink-soft">{formatSgStamp(capturedAt)}</p>
              <p className="mt-0.5 text-[11px] text-ink-faint">
                Written to the append-only PDPA log on save. Read-only.
              </p>
            </div>
          </section>

          {!canSave && (
            <Notice tone="warn">
              A name, the consent checkbox and a lead source are all required before this can be
              saved — that record is what makes the follow-up defensible under the PDPA.
            </Notice>
          )}
          {error && <Notice tone="urgent">{error}</Notice>}
          {step === 'saving' && (
            <p className="flex items-center gap-2 text-xs text-ink-faint">
              <Loader2 size={14} className="animate-spin" /> Saving lead and writing the consent log…
            </p>
          )}
        </div>
      )}

      {/* =================================================== SAVED ====== */}
      {step === 'saved' && (
        <div className="flex flex-col items-center gap-3 py-6 text-center">
          <div className="flex h-14 w-14 items-center justify-center rounded-full bg-wa/15">
            <Check size={26} className="text-wa-dark" />
          </div>
          <h3 className="text-sm font-bold text-ink">{savedName} saved</h3>
          <p className="max-w-sm text-xs leading-relaxed text-ink-faint">
            Consent logged with a Singapore timestamp. Any follow-up date you set now appears on
            your Action Radar, and the raw transcript is attached to the record.
          </p>
        </div>
      )}
    </Modal>
  );
}
