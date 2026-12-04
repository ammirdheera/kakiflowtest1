'use client';

import { Plus, Trash2 } from 'lucide-react';
import { Button, Chip, Field } from '@/components/ui/primitives';
import { ageNextBirthday, dependentMilestones, formatSgDate, isIsoDate, todaySg } from '@/utils/sgRules';
import type { RelationshipKind } from '@/types/database';

export interface FamilyRow {
  id?: string;
  relationship: RelationshipKind;
  name: string;
  dob: string;
}

/**
 * Spouse & children repeater. A child's DOB immediately shows when the 18 and
 * 21 triggers will fire, so the agent can see the value of entering it.
 */
export default function FamilyRepeater({
  rows, onChange,
}: { rows: FamilyRow[]; onChange: (rows: FamilyRow[]) => void }) {
  const today = todaySg();

  const update = (i: number, patch: Partial<FamilyRow>) =>
    onChange(rows.map((r, idx) => (idx === i ? { ...r, ...patch } : r)));

  const milestoneHint = (row: FamilyRow): string | null => {
    if (!isIsoDate(row.dob)) return null;
    if (row.relationship === 'spouse') {
      const anb = ageNextBirthday(row.dob, today);
      return `ANB ${anb.ageNextBirthday} on ${formatSgDate(anb.nextBirthday)}`;
    }
    // Show the next of the two triggers regardless of how far out it is.
    const upcoming = dependentMilestones(row.dob, row.name, today, 365 * 25);
    if (!upcoming.length) return 'Past 21 — no further dependant triggers';
    const next = upcoming[0];
    return `Turns ${next.turningAge} on ${formatSgDate(next.dueDate)}`;
  };

  return (
    <div className="space-y-3">
      {rows.length === 0 && (
        <p className="text-xs text-ink-faint">
          No family members yet. Adding a child&rsquo;s date of birth switches on the
          &ldquo;turns 18&rdquo; and &ldquo;turns 21&rdquo; policy-review triggers.
        </p>
      )}

      {rows.map((row, i) => {
        const hint = milestoneHint(row);
        return (
          <div key={row.id ?? i} className="rounded-lg border border-paper-line bg-paper p-3">
            <div className="grid gap-3 sm:grid-cols-[7rem_1fr_9.5rem_auto] sm:items-end">
              <Field label="Relationship">
                <select
                  className="field-input"
                  value={row.relationship}
                  onChange={(e) => update(i, { relationship: e.target.value as RelationshipKind })}
                >
                  <option value="spouse">Spouse</option>
                  <option value="child">Child</option>
                </select>
              </Field>

              <Field label="Name">
                <input
                  className="field-input"
                  value={row.name}
                  onChange={(e) => update(i, { name: e.target.value })}
                  placeholder={row.relationship === 'spouse' ? 'Rachel Tan' : 'Ethan Lim'}
                />
              </Field>

              <Field label="Date of birth">
                <input
                  type="date"
                  className="field-input"
                  value={row.dob}
                  max={today}
                  onChange={(e) => update(i, { dob: e.target.value })}
                />
              </Field>

              <button
                type="button"
                onClick={() => onChange(rows.filter((_, idx) => idx !== i))}
                aria-label={`Remove ${row.name || 'family member'}`}
                className="mb-0.5 rounded-lg border border-paper-line bg-white p-2.5 text-ink-faint transition hover:border-urgent/30 hover:text-urgent"
              >
                <Trash2 size={15} />
              </button>
            </div>
            {hint && <div className="mt-2"><Chip tone="calm">{hint}</Chip></div>}
          </div>
        );
      })}

      <Button
        type="button"
        variant="secondary"
        size="sm"
        onClick={() => onChange([...rows, { relationship: 'child', name: '', dob: '' }])}
      >
        <Plus size={14} /> Add family member
      </Button>
    </div>
  );
}
