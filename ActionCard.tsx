'use client';

import { CheckCircle2, MessageCircle, ShieldAlert, ShieldCheck } from 'lucide-react';
import { Button, Chip } from '@/components/ui/primitives';
import { formatSgDate } from '@/utils/sgRules';
import type { RadarCard } from '@/lib/radar';

export default function ActionCard({
  card, onWhatsApp, onMarkDone, busy,
}: {
  card: RadarCard;
  onWhatsApp: (card: RadarCard) => void;
  onMarkDone: (card: RadarCard) => void;
  busy?: boolean;
}) {
  return (
    <article className="card p-3.5">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5">
            <h3 className="truncate text-sm font-bold text-ink">{card.title}</h3>
            {card.pdpaVerified ? (
              <ShieldCheck size={14} className="shrink-0 text-mint" aria-label="PDPA consent on file" />
            ) : (
              <ShieldAlert size={14} className="shrink-0 text-urgent" aria-label="No PDPA consent on file" />
            )}
          </div>
          <p className="mt-1 line-clamp-2 text-xs leading-relaxed text-ink-faint">{card.context}</p>
          {card.detail && (
            <p className="mt-1 line-clamp-1 text-[11px] text-ink-faint/80">{card.detail}</p>
          )}
        </div>
        <Chip tone={card.badgeTone} className="shrink-0 whitespace-nowrap">{card.badgeText}</Chip>
      </div>

      <div className="mt-3 flex items-center gap-2">
        <Button variant="wa" size="sm" className="flex-1" onClick={() => onWhatsApp(card)} disabled={busy}>
          <MessageCircle size={14} /> 1-Tap WhatsApp
        </Button>
        <Button variant="secondary" size="sm" onClick={() => onMarkDone(card)} disabled={busy}>
          <CheckCircle2 size={14} /> Mark Done
        </Button>
      </div>

      <p className="mt-2 text-[10px] font-medium uppercase tracking-wide text-ink-faint/70">
        Due {formatSgDate(card.dueDate)}
      </p>
    </article>
  );
}
