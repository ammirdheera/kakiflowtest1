'use client';

/**
 * components/ui/primitives.tsx
 * Small, dependency-free building blocks shared by every screen.
 */
import { ChevronDown, Info } from 'lucide-react';
import { useId, useState } from 'react';

export function cx(...parts: Array<string | false | null | undefined>): string {
  return parts.filter(Boolean).join(' ');
}

// --------------------------------------------------------------------- Button
type ButtonProps = React.ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: 'primary' | 'wa' | 'secondary' | 'ghost' | 'danger';
  size?: 'sm' | 'md' | 'lg';
  full?: boolean;
};

export function Button({
  variant = 'secondary', size = 'md', full, className, children, ...rest
}: ButtonProps) {
  const base =
    'inline-flex items-center justify-center gap-2 rounded-lg font-semibold transition ' +
    'disabled:opacity-45 disabled:cursor-not-allowed active:scale-[.985] ' +
    'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-1 focus-visible:ring-wa';
  const variants = {
    primary: 'bg-ink text-white hover:bg-ink-soft',
    wa: 'bg-wa text-white hover:bg-wa-dark shadow-sm',
    secondary: 'border border-paper-line bg-white text-ink-soft hover:bg-paper',
    ghost: 'text-ink-faint hover:bg-paper hover:text-ink',
    danger: 'border border-urgent/30 bg-white text-urgent hover:bg-urgent/5',
  } as const;
  const sizes = { sm: 'px-2.5 py-1.5 text-xs', md: 'px-3.5 py-2.5 text-sm', lg: 'px-5 py-3 text-base' } as const;

  return (
    <button className={cx(base, variants[variant], sizes[size], full && 'w-full', className)} {...rest}>
      {children}
    </button>
  );
}

// ----------------------------------------------------------------------- Chip
const CHIP_TONES = {
  urgent: 'bg-urgent/10 text-urgent',
  warn: 'bg-warn/10 text-warn',
  calm: 'bg-calm/10 text-calm',
  mint: 'bg-mint/10 text-mint',
  neutral: 'bg-paper text-ink-faint border border-paper-line',
  ink: 'bg-ink text-white',
} as const;
export type ChipTone = keyof typeof CHIP_TONES;

export function Chip({
  tone = 'neutral', children, className, title,
}: { tone?: ChipTone; children: React.ReactNode; className?: string; title?: string }) {
  return <span title={title} className={cx('chip', CHIP_TONES[tone], className)}>{children}</span>;
}

// ---------------------------------------------------------------------- Field
export function Field({
  label, hint, error, required, children, htmlFor,
}: {
  label: string; hint?: string; error?: string | null; required?: boolean;
  children: React.ReactNode; htmlFor?: string;
}) {
  return (
    <div>
      <label className="field-label" htmlFor={htmlFor}>
        {label}
        {required && <span className="ml-0.5 text-urgent">*</span>}
      </label>
      {children}
      {error ? <p className="field-error">{error}</p> : hint ? <p className="field-hint">{hint}</p> : null}
    </div>
  );
}

// ------------------------------------------------------------------ Segmented
export function Segmented<T extends string>({
  value, options, onChange, name,
}: {
  value: T;
  options: ReadonlyArray<{ value: T; label: string }>;
  onChange: (v: T) => void;
  name?: string;
}) {
  return (
    <div role="radiogroup" aria-label={name} className="flex rounded-lg border border-paper-line bg-paper p-1">
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="radio"
          aria-checked={value === o.value}
          onClick={() => onChange(o.value)}
          className={cx(
            'flex-1 rounded-md px-2 py-2 text-xs font-semibold transition',
            value === o.value ? 'bg-white text-ink shadow-sm' : 'text-ink-faint hover:text-ink-soft',
          )}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

// ----------------------------------------------------------------- Pill group
export function PillGroup<T extends string>({
  values, options, onToggle, multi = true,
}: {
  values: readonly T[];
  options: ReadonlyArray<T | { value: T; label: string }>;
  onToggle: (v: T) => void;
  multi?: boolean;
}) {
  return (
    <div className="flex flex-wrap gap-2">
      {options.map((raw) => {
        const opt = typeof raw === 'string' ? { value: raw, label: raw } : raw;
        const active = values.includes(opt.value);
        return (
          <button
            key={opt.value}
            type="button"
            aria-pressed={active}
            onClick={() => onToggle(opt.value)}
            className={cx(
              'rounded-full border px-3 py-1.5 text-xs font-semibold transition',
              active
                ? 'border-wa-dark bg-wa/10 text-wa-ink'
                : 'border-paper-line bg-white text-ink-faint hover:border-ink-faint/40 hover:text-ink-soft',
            )}
          >
            {opt.label}
          </button>
        );
      })}
      {!multi && <span className="sr-only">single select</span>}
    </div>
  );
}

// ---------------------------------------------------------------- Collapsible
export function Collapsible({
  title, subtitle, defaultOpen = false, badge, children,
}: {
  title: string; subtitle?: string; defaultOpen?: boolean;
  badge?: React.ReactNode; children: React.ReactNode;
}) {
  const [open, setOpen] = useState(defaultOpen);
  const id = useId();
  return (
    <section className="card overflow-hidden">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen((v) => !v)}
        className="flex w-full items-center gap-3 px-4 py-3.5 text-left hover:bg-paper/60"
      >
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <h3 className="truncate text-sm font-bold text-ink">{title}</h3>
            {badge}
          </div>
          {subtitle && <p className="mt-0.5 truncate text-xs text-ink-faint">{subtitle}</p>}
        </div>
        <ChevronDown
          size={18}
          className={cx('shrink-0 text-ink-faint transition-transform', open && 'rotate-180')}
        />
      </button>
      {open && <div id={id} className="space-y-4 border-t border-paper-line px-4 py-4">{children}</div>}
    </section>
  );
}

// --------------------------------------------------------------------- Notice
export function Notice({
  tone = 'calm', children, icon = true,
}: { tone?: 'calm' | 'warn' | 'urgent' | 'neutral'; children: React.ReactNode; icon?: boolean }) {
  const tones = {
    calm: 'bg-calm/5 border-calm/20 text-calm',
    warn: 'bg-warn/5 border-warn/20 text-warn',
    urgent: 'bg-urgent/5 border-urgent/20 text-urgent',
    neutral: 'bg-paper border-paper-line text-ink-faint',
  } as const;
  return (
    <div className={cx('flex gap-2 rounded-lg border px-3 py-2.5 text-xs leading-relaxed', tones[tone])}>
      {icon && <Info size={14} className="mt-0.5 shrink-0" />}
      <div className="min-w-0">{children}</div>
    </div>
  );
}

// ---------------------------------------------------------------------- Modal
export function Modal({
  open, onClose, title, children, footer, wide,
}: {
  open: boolean; onClose: () => void; title: string;
  children: React.ReactNode; footer?: React.ReactNode; wide?: boolean;
}) {
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center sm:items-center" role="dialog" aria-modal="true" aria-label={title}>
      <button aria-label="Close" className="absolute inset-0 bg-ink/40 backdrop-blur-sm" onClick={onClose} />
      <div
        className={cx(
          'relative flex max-h-[92vh] w-full flex-col rounded-t-2xl bg-white shadow-xl sm:rounded-2xl',
          wide ? 'sm:max-w-2xl' : 'sm:max-w-lg',
        )}
      >
        <header className="flex items-center justify-between border-b border-paper-line px-4 py-3.5">
          <h2 className="text-sm font-bold text-ink">{title}</h2>
          <Button variant="ghost" size="sm" onClick={onClose} aria-label="Close">Close</Button>
        </header>
        <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4">{children}</div>
        {footer && <footer className="border-t border-paper-line px-4 py-3 pb-safe">{footer}</footer>}
      </div>
    </div>
  );
}

// ------------------------------------------------------------------- Skeleton
export function Skeleton({ className }: { className?: string }) {
  return <div className={cx('animate-pulse rounded-lg bg-paper-line/70', className)} />;
}

export function EmptyState({
  title, body, action,
}: { title: string; body: string; action?: React.ReactNode }) {
  return (
    <div className="card flex flex-col items-center gap-3 px-6 py-10 text-center">
      <h3 className="text-sm font-bold text-ink">{title}</h3>
      <p className="max-w-sm text-xs leading-relaxed text-ink-faint">{body}</p>
      {action}
    </div>
  );
}
