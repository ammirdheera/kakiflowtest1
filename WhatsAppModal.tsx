'use client';

/**
 * components/WhatsAppModal.tsx
 * ---------------------------------------------------------------------------
 * The 1-tap WhatsApp flow: pick a template, see the rendered message with the
 * client's real details substituted, edit it, then launch `wa.me`.
 *
 * The agent always sees the exact text before it opens, and presses send
 * themselves in WhatsApp — so no message ever leaves on their behalf. That is
 * both the zero-cost part (no Business API) and the PDPA-defensible part
 * (a human reviewed every outbound message).
 * ---------------------------------------------------------------------------
 */

import { useEffect, useMemo, useState } from 'react';
import { Copy, ExternalLink, Phone, ShieldAlert, ShieldCheck } from 'lucide-react';
import { Button, Chip, Field, Modal, Notice, cx } from '@/components/ui/primitives';
import { useStore } from '@/lib/store';
import {
  buildTelLink, buildWaLink, prettyPhone, renderTemplate, type TemplateVars,
} from '@/utils/whatsapp';

export interface WhatsAppTarget {
  name: string;
  phone: string | null;
  /** Which template to preselect. */
  templateKey?: string | null;
  vars: TemplateVars;
  /** Shown under the heading, e.g. "Blk 612A Tampines GreenRidges". */
  context?: string | null;
  pdpaVerified?: boolean;
  leadId?: string | null;
  slotId?: string | null;
}

export default function WhatsAppModal({
  target, onClose, onSent,
}: {
  target: WhatsAppTarget | null;
  onClose: () => void;
  onSent?: () => void;
}) {
  const { templates, profile, logOutreach, writePdpaLog } = useStore();
  const [templateKey, setTemplateKey] = useState<string>('');
  const [message, setMessage] = useState('');
  const [copied, setCopied] = useState(false);
  const [edited, setEdited] = useState(false);

  const sorted = useMemo(
    () => [...templates].sort((a, b) => a.sort_order - b.sort_order),
    [templates],
  );

  const vars = useMemo<TemplateVars>(
    () => ({ My_Name: profile?.full_name ?? '', ...target?.vars }),
    [profile?.full_name, target?.vars],
  );

  // Preselect the template the radar card asked for, else the agent's default.
  useEffect(() => {
    if (!target) return;
    const wanted =
      sorted.find((t) => t.key === target.templateKey) ??
      sorted.find((t) => t.is_default) ??
      sorted[0];
    setTemplateKey(wanted?.key ?? '');
    setMessage(wanted ? renderTemplate(wanted.body, vars) : '');
    setEdited(false);
    setCopied(false);
  }, [target, sorted, vars]);

  const selectTemplate = (key: string) => {
    const tpl = sorted.find((t) => t.key === key);
    setTemplateKey(key);
    setMessage(tpl ? renderTemplate(tpl.body, vars) : '');
    setEdited(false);
  };

  if (!target) return null;

  const waLink = buildWaLink(target.phone, message);
  const telLink = buildTelLink(target.phone);

  const handleLaunch = () => {
    if (!waLink) return;
    void logOutreach({
      leadId: target.leadId ?? null,
      slotId: target.slotId ?? null,
      templateKey,
      preview: message,
      kind: 'whatsapp',
    });
    void writePdpaLog({
      action: 'whatsapp_opened',
      leadId: target.leadId ?? null,
      slotId: target.slotId ?? null,
      channel: 'whatsapp',
      payload: { template_key: templateKey, edited },
    });
    window.open(waLink, '_blank', 'noopener,noreferrer');
    onSent?.();
  };

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(message);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      setCopied(false);
    }
  };

  return (
    <Modal
      open
      onClose={onClose}
      wide
      title={`1-Tap WhatsApp — ${target.name}`}
      footer={
        <div className="flex gap-2">
          {telLink && (
            <a href={telLink} className="shrink-0">
              <Button variant="secondary" aria-label="Call instead"><Phone size={16} /></Button>
            </a>
          )}
          <Button variant="secondary" onClick={() => void handleCopy()}>
            <Copy size={15} /> {copied ? 'Copied' : 'Copy'}
          </Button>
          <Button variant="wa" full onClick={handleLaunch} disabled={!waLink}>
            <ExternalLink size={16} /> Open WhatsApp
          </Button>
        </div>
      }
    >
      <div className="space-y-4">
        <div className="flex flex-wrap items-center gap-2">
          <Chip tone={target.pdpaVerified ? 'mint' : 'urgent'}>
            {target.pdpaVerified
              ? <><ShieldCheck size={11} /> PDPA verified</>
              : <><ShieldAlert size={11} /> No consent on file</>}
          </Chip>
          <Chip tone="neutral">{prettyPhone(target.phone)}</Chip>
          {target.context && <Chip tone="neutral">{target.context}</Chip>}
        </div>

        {!target.pdpaVerified && (
          <Notice tone="urgent">
            This contact has no recorded consent for WhatsApp follow-up. Under the PDPA you need
            consent (or a listed exception) before sending marketing messages — record it on the
            client record first.
          </Notice>
        )}

        {!target.phone && (
          <Notice tone="warn">
            No WhatsApp number on file for {target.name}, so the link cannot be built. Add an
            8-digit SG mobile to the record.
          </Notice>
        )}

        <Field label="Template">
          <div className="flex flex-wrap gap-2">
            {sorted.map((t) => (
              <button
                key={t.key}
                type="button"
                onClick={() => selectTemplate(t.key)}
                className={cx(
                  'rounded-full border px-3 py-1.5 text-[11px] font-semibold transition',
                  templateKey === t.key
                    ? 'border-wa-dark bg-wa/10 text-wa-ink'
                    : 'border-paper-line bg-white text-ink-faint hover:text-ink-soft',
                )}
              >
                {t.title}
                {t.is_default && <span className="ml-1 opacity-60">· default</span>}
              </button>
            ))}
          </div>
        </Field>

        <Field
          label="Message preview"
          htmlFor="wa-message"
          hint={`${message.length} characters · edit freely before sending`}
        >
          <textarea
            id="wa-message"
            className="field-input min-h-[150px] resize-y leading-relaxed"
            value={message}
            onChange={(e) => { setMessage(e.target.value); setEdited(true); }}
          />
        </Field>

        {/* A WhatsApp-style bubble so the agent sees it as the client will. */}
        <div className="rounded-xl2 bg-[#e5ddd5] p-3">
          <div className="ml-auto max-w-[85%] rounded-xl rounded-tr-sm bg-[#dcf8c6] px-3 py-2 shadow-sm">
            <p className="whitespace-pre-wrap break-words text-[13px] leading-relaxed text-ink">
              {message || <span className="italic text-ink-faint">Nothing to send yet</span>}
            </p>
          </div>
        </div>

        <Notice tone="neutral">
          Opening WhatsApp does not send anything — you review and press send yourself. On desktop
          this opens WhatsApp Desktop or web; on your phone it opens the app.
        </Notice>
      </div>
    </Modal>
  );
}
