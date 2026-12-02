// A product carbon footprint in PACT's exchange format (V2 Phase 7; ISO
// 14067; WBCSD PACT Technical Specifications 3.0.3, ProductFootprint): a
// job's carbon per declared unit, as the books hold it.
//
// What the books know goes in from the books: the job's kg CO2e (stock issued
// with its carbon, hours charged for carbon), its quantity, the reference
// period, the factor sources behind it, AR6. What they cannot know is asked
// for, each with its source, and never filled in: the product's mass per
// declared unit and its fossil carbon content (PACT requires both), the
// declared unit itself, and what share of emissions is left out and why. The
// boundary says what is in the figure and what is not.
//
// The export is deterministic (its id is derived from the organisation, the
// job and the date), so a test can pin it and check it against PACT's
// published schema (scripts/oracle/validate_exports.py).

import { createHash } from 'node:crypto'
import { z } from 'zod'
import { money, toDb } from '@/lib/exact-money'
import { BooksError, type Conn } from '@/lib/ledger/books'
import { listJobs } from '@/lib/costing/jobs'

const rowsOf = async (conn: Conn, sql: string, params: unknown[] = []): Promise<any[]> => {
  const [rows] = await conn.query(sql, params)
  return rows as any[]
}
const decimal = z.string().regex(/^\d+(\.\d+)?$/, 'a decimal such as 1.25')
const urn = z.string().regex(/^[uU][rR][nN]:/, 'a URN, such as urn:pact:...')
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'a date as YYYY-MM-DD')

export const PACT_SPEC_VERSION = '3.0.3'
export const DECLARED_UNITS = ['liter', 'kilogram', 'cubic meter', 'kilowatt hour', 'megajoule', 'ton kilometer', 'square meter', 'piece', 'hour', 'megabit second'] as const

export const PcfBody = z
  .object({
    job_id: z.number().int().positive(),
    created_on: date,
    reference_period: z.object({ from: date, to: date }).strict(),
    company: z.object({ name: z.string().trim().min(1).max(200), ids: z.array(urn).min(1).max(10) }).strict(),
    product: z
      .object({ name: z.string().trim().min(1).max(200), description: z.string().trim().min(1).max(500), ids: z.array(urn).min(1).max(10), classifications: z.array(urn).max(10).optional() })
      .strict(),
    declared: z
      .object({
        unit: z.enum(DECLARED_UNITS),
        // Declared units in one unit of the job's quantity (1 when a job unit is one piece).
        per_job_unit: decimal,
        mass_kg: decimal,
        mass_source: z.string().trim().min(1).max(255),
        fossil_carbon_kg: decimal,
        fossil_carbon_source: z.string().trim().min(1).max(255),
      })
      .strict(),
    exempted: z.object({ percent: decimal, description: z.string().trim().min(1).max(500) }).strict(),
  })
  .strict()

/** A UUID derived from the parts, in the version-5 layout, so the same export has the same id. */
function stableUuid(...parts: string[]): string {
  const h = createHash('sha1').update(parts.join('|')).digest()
  h[6] = (h[6] & 0x0f) | 0x50
  h[8] = (h[8] & 0x3f) | 0x80
  const x = h.subarray(0, 16).toString('hex')
  return `${x.slice(0, 8)}-${x.slice(8, 12)}-${x.slice(12, 16)}-${x.slice(16, 20)}-${x.slice(20, 32)}`
}

/** A factor source as PACT's EmissionFactorSource: a name and a version. */
function factorSource(source: string): { name: string; version: string } {
  const egrid = source.match(/eGRID(\d{4})/)
  if (egrid) return { name: 'EPA eGRID', version: egrid[1] }
  if (/Emission Factors Hub/.test(source)) return { name: 'EPA GHG Emission Factors Hub', version: (source.match(/(20\d\d)/) ?? ['', 'as stated'])[1] }
  return { name: source.slice(0, 120), version: 'as stated' }
}

export async function pcfForJob(conn: Conn, orgId: number, b: z.infer<typeof PcfBody>) {
  const [job] = await listJobs(conn, orgId, b.job_id)
  if (!job) return null
  if (job.quantity === null) throw new BooksError(`Job ${job.job_number} has no quantity: a footprint per unit needs one.`)
  const kg = money(job.footprint?.kg_co2e ?? '0')!
  const declaredUnits = money(job.quantity)!.times(money(b.declared.per_job_unit)!)
  if (!declaredUnits.greaterThan(0)) throw new BooksError('per_job_unit: more than zero declared units.')
  const perUnit = kg.div(declaredUnits)
  // The factors behind the carbon on this job's lines' sources in the period (the facility's emission postings).
  const sources = await rowsOf(
    conn,
    `SELECT DISTINCT f.source FROM emission_postings p JOIN ghg_factors f ON f.factor_id = p.factor_id AND f.org_id = p.org_id
       JOIN bill_lines bl ON bl.bill_line_id = p.bill_line_id AND bl.org_id = p.org_id
       JOIN bills b ON b.bill_id = bl.bill_id AND b.org_id = bl.org_id
       LEFT JOIN meters m ON m.meter_id = b.meter_id AND m.org_id = b.org_id
       LEFT JOIN cost_centers cc ON cc.cost_center_id = bl.cost_center_id AND cc.org_id = bl.org_id
      WHERE p.org_id = ? AND p.reversed_by_run_id IS NULL AND coalesce(m.facility_id, cc.facility_id) = ?
        AND p.period_month BETWEEN date_trunc('month', ?::date)::date AND ?::date ORDER BY f.source`,
    [orgId, job.facility_id, b.reference_period.from, b.reference_period.to],
  )
  const efSources = [...new Map(sources.map((s) => factorSource(String(s.source))).map((x) => [`${x.name}|${x.version}`, x])).values()]
  const material = job.material.filter((m) => !m.customer_owned)
  const boundary = [
    `Gate to gate at ${b.company.name}: the job's share of the plant's carbon as its books allocate it (ISO 14044 order; electricity location-based, eGRID).`,
    material.length ? `Stock issued to the job with its carbon (${material.length} item${material.length === 1 ? '' : 's'}).` : 'No stock of the plant issued to the job.',
    job.material.some((m) => m.customer_owned) ? "The customer's own parts are not in it (they are the customer's)." : null,
    job.carbon_uncounted ? 'Some stock issued had no carbon figure and is not counted.' : null,
  ]
    .filter(Boolean)
    .join(' ')
  const t = (d: string) => `${d}T00:00:00Z`
  const end = (d: string) => `${d}T23:59:59Z`
  const pcf = toDb(perUnit, 6)!
  return {
    id: stableUuid(String(orgId), String(b.job_id), b.created_on, PACT_SPEC_VERSION),
    specVersion: PACT_SPEC_VERSION,
    created: t(b.created_on),
    status: 'Active',
    companyName: b.company.name,
    companyIds: b.company.ids,
    productDescription: b.product.description,
    productIds: b.product.ids,
    ...(b.product.classifications?.length ? { productClassifications: b.product.classifications } : {}),
    productNameCompany: b.product.name,
    comment: `Job ${job.job_number}: ${toDb(kg, 3)} kg CO2e over ${job.quantity} ${job.unit ?? 'units'}. Mass: ${b.declared.mass_source}. Fossil carbon content: ${b.declared.fossil_carbon_source}.`,
    pcf: {
      declaredUnitOfMeasurement: b.declared.unit,
      declaredUnitAmount: '1',
      productMassPerDeclaredUnit: b.declared.mass_kg,
      referencePeriodStart: t(b.reference_period.from),
      referencePeriodEnd: end(b.reference_period.to),
      boundaryProcessesDescription: boundary,
      pcfExcludingBiogenicUptake: pcf,
      pcfIncludingBiogenicUptake: pcf,
      fossilGhgEmissions: pcf,
      fossilCarbonContent: b.declared.fossil_carbon_kg,
      ipccCharacterizationFactors: ['AR6'],
      crossSectoralStandards: ['ISO14067'],
      exemptedEmissionsPercent: b.exempted.percent,
      exemptedEmissionsDescription: b.exempted.description,
      ...(efSources.length ? { secondaryEmissionFactorSources: efSources } : {}),
    },
  }
}
