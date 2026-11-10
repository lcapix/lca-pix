/**
 * What a list of cases shows about each one (E07 Cases, E12 Home): its latest
 * run's headline number. Pure; the routes read the rows.
 */

export interface Headline {
  category: string
  /** Per functional unit: the run's total x its per_fu_scale. */
  value: number
  unit: string
}

const HEADLINE = /global warming|climate/i

/**
 * The headline of a run from its frozen totals (`$.totals` of the snapshot)
 * and its per-FU scale (`$.goal_scope.per_fu_scale`): global warming, else the
 * first category. Null for a run that froze no totals.
 */
export function headlineOf(totalsRaw: unknown, perFuScaleRaw: unknown): Headline | null {
  let totals: unknown = totalsRaw
  if (typeof totals === 'string') {
    try {
      totals = JSON.parse(totals)
    } catch {
      return null
    }
  }
  if (!Array.isArray(totals) || totals.length === 0) return null
  const pick = totals.find((t: any) => HEADLINE.test(String(t?.category_name ?? ''))) ?? totals[0]
  const value = Number((pick as any)?.value)
  if (!Number.isFinite(value)) return null
  const scale = Number(perFuScaleRaw)
  return {
    category: String((pick as any).category_name ?? ''),
    value: value * (Number.isFinite(scale) && scale > 0 ? scale : 1),
    unit: String((pick as any).unit ?? ''),
  }
}

/**
 * A run's cost as the lists show it (demo review, screens 1 and 2: cost beside
 * carbon on Home and Cases). The sum and its currency come from SQL
 * (RUN_COST_SQL: every frozen step's six cost kinds, as Results adds them),
 * scaled per functional unit the same way as the headline. Null when the run
 * froze no cost at all.
 */
export interface RunCost {
  value: number
  currency: string
}

export function runCostOf(totalRaw: unknown, currencyRaw: unknown, perFuScaleRaw: unknown): RunCost | null {
  if (totalRaw === null || totalRaw === undefined || totalRaw === '') return null
  const total = Number(totalRaw)
  if (!Number.isFinite(total)) return null
  const scale = Number(perFuScaleRaw)
  return {
    value: total * (Number.isFinite(scale) && scale > 0 ? scale : 1),
    currency: typeof currencyRaw === 'string' && currencyRaw ? currencyRaw : 'USD',
  }
}

/**
 * The SQL columns `cost_total` and `cost_currency` for an assessment_runs row
 * (alias `ar`): the six cost kinds of every step the run froze, summed (null
 * when none was entered), and the first currency a step names.
 */
export const RUN_COST_SQL = `
  (SELECT SUM(k.v) FROM jsonb_array_elements(COALESCE(ar.run_snapshot->'steps', '[]'::jsonb)) s
     CROSS JOIN LATERAL (VALUES
       ((s->'costs'->>'labor')::numeric), ((s->'costs'->>'energy')::numeric), ((s->'costs'->>'material')::numeric),
       ((s->'costs'->>'transportation')::numeric), ((s->'costs'->>'equipment')::numeric), ((s->'costs'->>'overhead')::numeric)
     ) AS k(v)) AS cost_total,
  (SELECT s->'costs'->>'currency' FROM jsonb_array_elements(COALESCE(ar.run_snapshot->'steps', '[]'::jsonb)) s
    WHERE s->'costs'->>'currency' IS NOT NULL LIMIT 1) AS cost_currency`
