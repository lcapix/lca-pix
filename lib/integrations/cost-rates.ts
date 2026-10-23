// lib/integrations/cost-rates.ts — thin cache for BLS/EIA/Metals API rate lookups.
import { queryOne, insert } from '@/lib/db-helpers';
import { log } from '@/lib/observability/log';
import { money, toNumber } from '@/lib/exact-money';

export interface CostRate {
  rateValue: number;
  unit: string;
  source: string;
  effectiveDate: string;
}

/**
 * A DATE column as YYYY-MM-DD. mysql2 returns a DATE as a Date at local
 * midnight, and String(date).slice(0, 10) gave "Thu May 01": read the local
 * calendar fields instead. A string is kept as it is.
 */
export function isoDate(v: unknown): string {
  if (v instanceof Date && !Number.isNaN(v.getTime())) {
    const mm = String(v.getMonth() + 1).padStart(2, '0');
    const dd = String(v.getDate()).padStart(2, '0');
    return `${v.getFullYear()}-${mm}-${dd}`;
  }
  return String(v ?? '').slice(0, 10);
}

export type CostRateType = 'labor' | 'electricity' | 'natural_gas' | 'material' | 'transport';

export interface GetOrFetchParams {
  type: CostRateType;
  key: string;
  region: string;
  maxAgeDays?: number;
  fetcher: () => Promise<CostRate>;
  /**
   * Static reference value used when the live fetcher can't run — e.g. the
   * provider's API key isn't configured (the clients throw immediately, before
   * any network call, so this keeps the MVP working with zero API hits). When
   * a key IS present the live `fetcher` runs first and this is only a safety net.
   */
  staticFallback?: () => CostRate | Promise<CostRate>;
}

/**
 * Return a rate from cache if newer than `maxAgeDays`, otherwise call `fetcher`
 * to obtain a fresh value and cache it in cost_rates.
 */
export async function getOrFetchRate(params: GetOrFetchParams): Promise<CostRate> {
  const maxAgeDays = params.maxAgeDays ?? 30;

  const cached = await queryOne<any>(
    `SELECT rate_value, rate_unit, source, effective_date, fetched_at
       FROM cost_rates
      WHERE rate_type = ? AND rate_key = ? AND region_code = ?
      ORDER BY fetched_at DESC LIMIT 1`,
    [params.type, params.key, params.region],
  );

  if (cached) {
    const fetchedAt = new Date(cached.fetched_at).getTime();
    const ageMs = Date.now() - fetchedAt;
    if (ageMs < maxAgeDays * 24 * 60 * 60 * 1000) {
      return {
        // numeric(21,8) text; eight places fit a number exactly.
        rateValue: toNumber(money(cached.rate_value))!,
        unit: cached.rate_unit,
        source: cached.source,
        effectiveDate: isoDate(cached.effective_date),
      };
    }
  }

  // Try the live fetcher; if it can't run (no API key, network error, no data)
  // fall back to the static reference value so cost lookups always resolve in
  // the keyless MVP. Only if there's no fallback either do we surface the error.
  // The fallback is returned but never cached: any signed-in user can trigger
  // a lookup, so the shared cache holds only what an upstream API returned,
  // and a reference value never shadows the live rate once a key is set.
  let fresh: CostRate;
  try {
    fresh = await params.fetcher();
  } catch (err) {
    if (params.staticFallback) {
      // The reference value is labelled as such where it is shown; the reason
      // the live lookup failed (no key, a bad key, an outage) is logged, so a
      // broken key is found rather than silently priced at the reference.
      log('warn', 'cost_rate.live_failed', {
        rate_type: params.type,
        rate_key: params.key,
        region: params.region,
        reason: err instanceof Error ? err.message : String(err),
      });
      return await params.staticFallback();
    }
    throw err;
  }
  await insert(
    `INSERT INTO cost_rates
       (rate_type, rate_key, region_code, rate_value, rate_unit, effective_date, source)
     VALUES (?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT (rate_type, rate_key, region_code, effective_date) DO UPDATE SET rate_value = EXCLUDED.rate_value,
       rate_unit = EXCLUDED.rate_unit, source = EXCLUDED.source,
       fetched_at = CURRENT_TIMESTAMP`,
    [params.type, params.key, params.region, fresh.rateValue, fresh.unit,
     fresh.effectiveDate, fresh.source],
  );
  return fresh;
}
