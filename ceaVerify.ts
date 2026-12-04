/**
 * lib/ceaVerify.ts
 * ---------------------------------------------------------------------------
 * Server-side lookup against the CEA public register.
 *
 * Lives here rather than in the route file because Next.js route modules may
 * only export route handlers — /api/cea-verify and /api/book both import
 * `verifyCea` from here so the two can never reach different verdicts.
 * ---------------------------------------------------------------------------
 */

import 'server-only';
import {
  CEA_API_BASE, CEA_DATASET_ID, type CeaRecord, type CeaVerification,
  compareNames, describeVerification, hasCeaShape, isCurrent,
} from '@/utils/cea';
import { normaliseCea, todaySg } from '@/utils/sgRules';

/** The register changes three times a day, so an hour of cache is generous. */
const CACHE_TTL_MS = 60 * 60 * 1000;
const cache = new Map<string, { at: number; record: CeaRecord | null }>();

async function lookup(registrationNo: string): Promise<
  { ok: true; record: CeaRecord | null } | { ok: false; error: string }
> {
  const hit = cache.get(registrationNo);
  if (hit && Date.now() - hit.at < CACHE_TTL_MS) return { ok: true, record: hit.record };

  const url =
    `${CEA_API_BASE}?resource_id=${CEA_DATASET_ID}` +
    `&filters=${encodeURIComponent(JSON.stringify({ registration_no: registrationNo }))}` +
    `&limit=1`;

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 6000);
    const res = await fetch(url, {
      signal: controller.signal,
      headers: { Accept: 'application/json' },
      cache: 'no-store',
    });
    clearTimeout(timer);

    if (!res.ok) return { ok: false, error: `register returned ${res.status}` };

    const json = (await res.json()) as {
      success?: boolean;
      result?: { records?: CeaRecord[]; total?: number };
    };
    if (!json.success) return { ok: false, error: 'register returned success=false' };

    const record = json.result?.records?.[0] ?? null;
    cache.set(registrationNo, { at: Date.now(), record });
    return { ok: true, record };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error && err.name === 'AbortError'
        ? 'register timed out'
        : err instanceof Error ? err.message : 'network error',
    };
  }
}

/** Shared by this route and /api/book so both reach the same verdict. */
export async function verifyCea(rawNo: string, typedName?: string | null): Promise<CeaVerification> {
  const registrationNo = normaliseCea(rawNo);
  const base: Omit<CeaVerification, 'status' | 'message'> = {
    registrationNo,
    registeredName: null,
    registeredAgency: null,
    agencyLicenceNo: null,
    registrationStart: null,
    registrationEnd: null,
    nameMatch: null,
    checkedAt: new Date().toISOString(),
  };

  if (!hasCeaShape(registrationNo)) {
    const v = { ...base, status: 'malformed' as const, message: '' };
    return { ...v, message: describeVerification(v) };
  }

  const result = await lookup(registrationNo);
  if (!result.ok) {
    const v = { ...base, status: 'unavailable' as const, message: '' };
    return { ...v, message: describeVerification(v) };
  }
  if (!result.record) {
    const v = { ...base, status: 'not_found' as const, message: '' };
    return { ...v, message: describeVerification(v) };
  }

  const r = result.record;
  const filled = {
    ...base,
    registeredName: r.salesperson_name,
    registeredAgency: r.estate_agent_name,
    agencyLicenceNo: r.estate_agent_license_no,
    registrationStart: (r.registration_start_date || '').slice(0, 10) || null,
    registrationEnd: (r.registration_end_date || '').slice(0, 10) || null,
    nameMatch: typedName ? compareNames(typedName, r.salesperson_name) : null,
  };

  const status = isCurrent(r, todaySg()) ? ('verified' as const) : ('expired' as const);
  const v = { ...filled, status, message: '' };
  return { ...v, message: describeVerification(v) };
}

