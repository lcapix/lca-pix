/**
 * A supplier's product footprint in PACT's own exchange format (plan 08 P5, "supplier footprints in"): the
 * ProductFootprint of PACT Technical Specifications v3 (WBCSD; the schema kept in lib/workspace/pact/openapi.yaml),
 * one footprint or a ListFootprints answer ({data: [...]}). It is read into the figures an EPD's reading has, so a
 * confirmed figure goes onto an item the same way (lib/workspace/products.ts attachDocumentFactor):
 *   gwp_excl_biogenic   pcf.pcfExcludingBiogenicUptake   the GHG Protocol figure; the one a product carries
 *   gwp_incl_biogenic   pcf.pcfIncludingBiogenicUptake
 *   gwp_fossil          pcf.fossilGhgEmissions
 *   gwp_luluc           pcf.landUseChangeGhgEmissions
 * all per pcf.declaredUnitAmount of pcf.declaredUnitOfMeasurement (kg CO2e). A document that does not validate against
 * the schema is still read, with what failed asked about, never trusted as stated.
 */
import type { Question, Read } from '@/lib/intake/read'
import { validatePact } from '@/lib/workspace/reports'

const UNITS: Record<string, string> = {
  kilogram: 'kg', liter: 'L', litre: 'L', 'cubic meter': 'm3', 'kilowatt hour': 'kWh', megajoule: 'MJ', 'ton kilometer': 'tkm',
  'square meter': 'm2', item: 'piece', piece: 'piece',
}

/** The footprints of a PACT document, or null when it is not one. */
export function pactFootprints(doc: any): any[] | null {
  const one = (d: any) => d && typeof d === 'object' && typeof d.specVersion === 'string' && d.pcf && typeof d.pcf === 'object' && typeof d.id === 'string'
  if (one(doc)) return [doc]
  if (Array.isArray(doc?.data) && doc.data.length && doc.data.every(one)) return doc.data
  return null
}

const day = (v: unknown) => (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}/.test(v) ? v.slice(0, 10) : null)
const n = (v: unknown) => (v === null || v === undefined || v === '' || !Number.isFinite(Number(v)) ? null : Number(v))

/** The reading of a PACT document: the first footprint's figures as values; every footprint as a line. */
export function readPact(footprints: any[], file: string): Read & { sure: boolean } {
  const lines = footprints.map((f, i) => ({
    ref: `${file} ${footprints.length > 1 ? `data[${i}]` : 'ProductFootprint'}`,
    fields: Object.fromEntries(Object.entries({
      id: f.id, product: f.productNameCompany, product_ids: Array.isArray(f.productIds) ? f.productIds.join(' ') : null, company: f.companyName, status: f.status,
      declared: `${f.pcf.declaredUnitAmount} ${UNITS[String(f.pcf.declaredUnitOfMeasurement)] ?? f.pcf.declaredUnitOfMeasurement}`,
      gwp_excl_biogenic: n(f.pcf.pcfExcludingBiogenicUptake), gwp_incl_biogenic: n(f.pcf.pcfIncludingBiogenicUptake),
    }).filter(([, v]) => v != null && v !== '')) as Record<string, string | number>,
  }))
  const f = footprints[0]
  const unit = UNITS[String(f.pcf.declaredUnitOfMeasurement)]
  const all: Record<string, string | number | null> = {
    declaration_number: `PACT ${f.id}`, product: f.productNameCompany ?? null, supplier: f.companyName ?? null,
    declared_unit: unit ? `${f.pcf.declaredUnitAmount} ${unit}` : null,
    gwp_excl_biogenic: n(f.pcf.pcfExcludingBiogenicUptake), gwp_incl_biogenic: n(f.pcf.pcfIncludingBiogenicUptake),
    gwp_fossil: n(f.pcf.fossilGhgEmissions), gwp_luluc: n(f.pcf.landUseChangeGhgEmissions),
    issue_date: day(f.created), valid_from: day(f.validityPeriodStart), valid_to: day(f.validityPeriodEnd),
    reference_period: [day(f.pcf.referencePeriodStart), day(f.pcf.referencePeriodEnd)].filter(Boolean).join(' to ') || null,
    spec_version: f.specVersion, status: f.status ?? null,
    // R1: where the figure holds. PACT sets at most one of the three, and none for a Global footprint
    // (CarbonFootprint scope, tests/fixtures/standards/pact-openapi-3.0.3.yaml).
    geography: f.pcf.geographyCountrySubdivision ?? f.pcf.geographyCountry ?? f.pcf.geographyRegionOrSubregion ?? 'global',
  }
  const values = Object.fromEntries(Object.entries(all).filter(([, v]) => v !== null && v !== '')) as Record<string, string | number>
  const refs: Record<string, string> = {
    gwp_excl_biogenic: 'pcf.pcfExcludingBiogenicUptake', gwp_incl_biogenic: 'pcf.pcfIncludingBiogenicUptake',
    gwp_fossil: 'pcf.fossilGhgEmissions', gwp_luluc: 'pcf.landUseChangeGhgEmissions',
    geography: f.pcf.geographyCountrySubdivision ? 'pcf.geographyCountrySubdivision' : f.pcf.geographyCountry ? 'pcf.geographyCountry'
      : f.pcf.geographyRegionOrSubregion ? 'pcf.geographyRegionOrSubregion' : 'no geography property, so Global (PACT CarbonFootprint scope)',
  }
  const errors = footprints.flatMap((x, i) => validatePact(x).map((e) => (footprints.length > 1 ? `data[${i}]: ${e}` : e)))
  const questions: Question[] = []
  const ask = (code: string, text: string, covers: string[], reason: string) => questions.push({ code, text, covers, proposed: '', reason })
  if (!unit) ask('pact_unit', `The footprint is per ${f.pcf.declaredUnitAmount} ${f.pcf.declaredUnitOfMeasurement}: which unit is that here (kg, L, kWh, m3, MJ, tkm, m2, piece)?`, ['declared_unit'], 'PACT names the unit in words, and this one is not one LCAPIX maps')
  if (errors.length) ask('pact_schema', `The footprint does not validate against PACT's schema (${errors.slice(0, 3).join('; ')}${errors.length > 3 ? `; and ${errors.length - 3} more` : ''}). Confirm the figures as read, or ask the supplier for a valid one.`, Object.keys(refs), "a footprint outside PACT's schema is not trusted as stated")
  if (f.status && f.status !== 'Active') ask('pact_status', `The supplier marks this footprint ${f.status}: use it anyway?`, ['status'], 'PACT keeps a replaced footprint as Deprecated')
  return {
    lines, values, refs, totals: { footprints: footprints.length },
    questions, flags: [] as any[],
    notes: [errors.length ? `PACT ${f.specVersion}: ${errors.length} schema ${errors.length === 1 ? 'error' : 'errors'}` : `valid against PACT's ProductFootprint schema (${f.specVersion})`,
      ...(footprints.length > 1 ? [`${footprints.length} footprints: the first one's figures are the values; each is a line`] : [])],
    sure: !errors.length && !!unit && (!f.status || f.status === 'Active'),
  }
}
