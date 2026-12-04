'use client';

/**
 * Create / edit a listing plus its first viewing window.
 * Slot generation is handled by the DB trigger on viewing_windows, so this
 * form only has to describe the window: date, time range and slot length.
 */

import { useMemo, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { Button, Field, Notice, Segmented } from '@/components/ui/primitives';
import { useStore } from '@/lib/store';
import { formatSgd, todaySg } from '@/utils/sgRules';
import { suggestSlug } from '@/utils/whatsapp';
import type { Listing } from '@/types/database';

export default function ListingForm({
  listing, onDone,
}: { listing?: Listing | null; onDone?: (id: string) => void }) {
  const { saveListing, addViewingWindow } = useStore();
  const today = todaySg();

  const [projectName, setProjectName] = useState(listing?.project_name ?? '');
  const [blockStreet, setBlockStreet] = useState(listing?.block_street ?? '');
  const [propertyType, setPropertyType] = useState(listing?.property_type ?? '');
  const [askingPrice, setAskingPrice] = useState(
    listing?.asking_price != null ? String(listing.asking_price) : '',
  );
  const [cobrokeNote, setCobrokeNote] = useState(listing?.cobroke_note ?? '50/50 Co-Broke Welcome');
  const [sellerBrief, setSellerBrief] = useState(listing?.seller_brief ?? '');
  const [requireCea, setRequireCea] = useState(listing?.require_cea_verification ?? true);

  // First viewing window — only collected when creating.
  const [viewingDate, setViewingDate] = useState('');
  const [startTime, setStartTime] = useState('14:00');
  const [endTime, setEndTime] = useState('17:00');
  const [slotMinutes, setSlotMinutes] = useState<'15' | '20' | '30'>('20');

  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const priceNumber = useMemo(() => {
    const cleaned = askingPrice.replace(/[^0-9.]/g, '');
    const n = Number(cleaned);
    return cleaned && Number.isFinite(n) && n > 0 ? n : null;
  }, [askingPrice]);

  const slotCount = useMemo(() => {
    if (!startTime || !endTime) return 0;
    const toMin = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
    const span = toMin(endTime) - toMin(startTime);
    return span > 0 ? Math.floor(span / Number(slotMinutes)) : 0;
  }, [startTime, endTime, slotMinutes]);

  const windowValid = !listing ? Boolean(viewingDate) && slotCount > 0 : true;
  const canSave = projectName.trim().length > 1 && windowValid && !saving;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canSave) return;
    setSaving(true); setError(null);
    try {
      const saved = await saveListing({
        id: listing?.id,
        slug: listing?.slug ?? suggestSlug(projectName),
        project_name: projectName.trim(),
        block_street: blockStreet.trim() || null,
        property_type: propertyType.trim() || null,
        asking_price: priceNumber,
        cobroke_note: cobrokeNote.trim() || '50/50 Co-Broke Welcome',
        seller_brief: sellerBrief.trim() || null,
        status: listing?.status ?? 'live',
        require_cea_verification: requireCea,
      });

      if (!listing && viewingDate) {
        await addViewingWindow({
          listing_id: saved.id,
          viewing_date: viewingDate,
          start_time: `${startTime}:00`,
          end_time: `${endTime}:00`,
          slot_minutes: Number(slotMinutes),
        });
      }
      onDone?.(saved.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save this listing.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      <Field label="Project / block name" required htmlFor="l-project">
        <input
          id="l-project" className="field-input" value={projectName}
          onChange={(e) => setProjectName(e.target.value)}
          placeholder="Treasure at Tampines"
        />
      </Field>

      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Block & unit / street" htmlFor="l-block">
          <input
            id="l-block" className="field-input" value={blockStreet}
            onChange={(e) => setBlockStreet(e.target.value)}
            placeholder="Blk 31 Tampines Lane #22-11"
          />
        </Field>
        <Field label="Property type" htmlFor="l-type">
          <input
            id="l-type" className="field-input" value={propertyType}
            onChange={(e) => setPropertyType(e.target.value)}
            placeholder="4-Room HDB (969 sqft)"
          />
        </Field>
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <Field
          label="Asking price (S$)"
          htmlFor="l-price"
          hint={priceNumber ? formatSgd(priceNumber) : 'Shown on the public co-broke page'}
        >
          <input
            id="l-price" className="field-input" inputMode="numeric" value={askingPrice}
            onChange={(e) => setAskingPrice(e.target.value)}
            placeholder="1388000"
          />
        </Field>
        <Field label="Co-broke commission note" htmlFor="l-cobroke">
          <input
            id="l-cobroke" className="field-input" value={cobrokeNote}
            onChange={(e) => setCobrokeNote(e.target.value)}
            placeholder="50/50 Co-Broke Welcome"
          />
        </Field>
      </div>

      <Field label="Seller brief" hint="Internal only — never shown on the public page" htmlFor="l-brief">
        <textarea
          id="l-brief" className="field-input min-h-[70px] resize-y" value={sellerBrief}
          onChange={(e) => setSellerBrief(e.target.value)}
          placeholder="Owner needs 3-month extension of stay. Flexible on completion."
        />
      </Field>

      <label className="flex cursor-pointer gap-2.5 rounded-lg border border-paper-line bg-paper p-3">
        <input
          type="checkbox" className="mt-0.5 h-4 w-4 shrink-0 accent-wa-dark"
          checked={requireCea}
          onChange={(e) => setRequireCea(e.target.checked)}
        />
        <span className="text-xs leading-relaxed text-ink-soft">
          <strong>Require a valid CEA registration to book</strong> — the number is checked against
          the CEA public register before the slot is held. Keeps the public link usable by real
          agents only.
          <span className="mt-1 block text-[11px] text-ink-faint">
            If the register is unreachable the booking still goes through and is flagged as
            unverified on your roster, so an outage never costs you a viewing.
          </span>
        </span>
      </label>

      {!listing && (
        <fieldset className="space-y-4 rounded-xl2 border border-paper-line bg-paper p-3.5">
          <legend className="px-1 text-xs font-extrabold uppercase tracking-wide text-ink-soft">
            First viewing window
          </legend>

          <Field label="Viewing date" required htmlFor="l-date">
            <input
              id="l-date" type="date" className="field-input" value={viewingDate} min={today}
              onChange={(e) => setViewingDate(e.target.value)}
            />
          </Field>

          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="From" htmlFor="l-start">
              <input
                id="l-start" type="time" className="field-input" value={startTime}
                onChange={(e) => setStartTime(e.target.value)}
              />
            </Field>
            <Field label="To" htmlFor="l-end">
              <input
                id="l-end" type="time" className="field-input" value={endTime}
                onChange={(e) => setEndTime(e.target.value)}
              />
            </Field>
          </div>

          <Field label="Slot duration">
            <Segmented<'15' | '20' | '30'>
              name="Slot duration"
              value={slotMinutes}
              onChange={setSlotMinutes}
              options={[
                { value: '15', label: '15 min' },
                { value: '20', label: '20 min' },
                { value: '30', label: '30 min' },
              ]}
            />
          </Field>

          <Notice tone={slotCount > 0 ? 'calm' : 'warn'}>
            {slotCount > 0
              ? `${slotCount} × ${slotMinutes}-minute slots will be generated and opened for booking.`
              : 'The end time must be after the start time.'}
          </Notice>
        </fieldset>
      )}

      {error && <Notice tone="urgent">{error}</Notice>}

      <Button type="submit" variant="wa" full disabled={!canSave}>
        {saving ? <><Loader2 size={16} className="animate-spin" /> Saving…</>
          : listing ? 'Save listing' : 'Create listing & open slots'}
      </Button>
    </form>
  );
}
