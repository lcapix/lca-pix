/**
 * R4 (doc 14): the PACT footprint as a PDF, for the person at the customer who receives the JSON. The same footprint,
 * field by field, with what it covers and leaves out, the primary data share by component, the secondary sources, and
 * the checks it passed. Every figure is the JSON's own string, so the two read the same.
 */
import { PACT_METHODOLOGY_NAME, PACT_SPEC, pactFootprint } from '@/lib/workspace/reports'
import { INDICATORS, scoreSaid } from '@/lib/workspace/quality'
import { GREEN, MUTED, RUST, makePdf, num } from './pdf'

type Out = ReturnType<typeof pactFootprint>

export function pactPdf(out: Out): Promise<Buffer> {
  const doc = out.doc!
  const pcf = doc.pcf as Record<string, any>
  const per = `${pcf.declaredUnitAmount} ${pcf.declaredUnitOfMeasurement}`
  const pdf = makePdf({ title: `${doc.productNameCompany}: product carbon footprint (PACT ${doc.specVersion})`, author: doc.companyName, footer: `${doc.productNameCompany}: PACT footprint ${doc.id}, ${doc.companyName}` })
  pdf.eyebrow(`Product carbon footprint · PACT ${doc.specVersion} · screening, not verified`)
  pdf.title(doc.productNameCompany)
  // R4: the footprint's id on a row of its own, never wrapped at a hyphen (a buyer copies it whole).
  pdf.lede(`${doc.companyName}. ${doc.productDescription}. The same footprint is in the JSON file downloaded with this PDF, which a customer's system takes in (PACT Technical Specifications ${PACT_SPEC.version}); every figure here is the JSON's.`)
  // R4 (doc 14, D1): what rests on a simulated source is said before any figure (the JSON's comment says it first too).
  if (out.simulated) pdf.p(out.simulated, { colour: RUST })
  pdf.stats([
    { value: `${num(pcf.pcfExcludingBiogenicUptake, 3)} kg CO₂e`, label: `per ${per}, excluding biogenic uptake (to 3 places; in full below)` },
    { value: `${pcf.primaryDataShare}%`, label: 'primary data share (Methodology 4.2.2)', colour: RUST },
    { value: `${pcf.exemptedEmissionsPercent}%`, label: 'of emissions exempted (left out)', colour: GREEN },
  ])
  pdf.h('The footprint')
  pdf.kv([
    ['Footprint id', doc.id],
    ['Created', `${doc.created}, status ${doc.status}`],
    ['Product', `${doc.productNameCompany} (${doc.productIds.join(', ')})`],
    ['Company', `${doc.companyName} (${doc.companyIds.join(', ')})`],
    ['Declared unit', `${per}; ${pcf.productMassPerDeclaredUnit} kg of product per declared unit`],
    ['Reference period', `${String(pcf.referencePeriodStart).slice(0, 10)} to ${String(pcf.referencePeriodEnd).slice(0, 10)} (end not included)`],
    ['Where', pcf.geographyCountrySubdivision ?? pcf.geographyCountry ?? pcf.geographyRegionOrSubregion ?? 'not stated (PACT reads none as global)'],
    ['PCF excluding biogenic uptake', `${pcf.pcfExcludingBiogenicUptake} kg CO₂e per ${per}`],
    ['PCF including biogenic uptake', `${pcf.pcfIncludingBiogenicUptake} kg CO₂e per ${per}`],
    ['Fossil emissions', `${pcf.fossilGhgEmissions} kg CO₂e per ${per}`],
    ['Fossil carbon content', `${pcf.fossilCarbonContent} kg C per ${per}, as ${doc.companyName} states it`],
    ['Biogenic and land', 'left blank: unknown, as PACT\'s rule for them asks (0 only when not applicable); the factors give one figure per input, not split into fossil and biogenic'],
    ['Packaging', pcf.packagingEmissionsIncluded ? `included: ${pcf.packagingGhgEmissions} kg CO₂e of the figure` : 'not included'],
    ['Carbon capture', pcf.ccsTechnologicalCO2CaptureIncluded ? 'included' : 'none (no carbon capture and storage)'],
    ['IPCC factors', pcf.ipccCharacterizationFactors.join(', ')],
    ['Standards followed', `${pcf.crossSectoralStandards.join(', ')}, as ${doc.companyName} states it on export (a statement, not a verification)`],
  ])
  pdf.h('What it covers')
  pdf.kv([
    ['Boundary', pcf.boundaryProcessesDescription ?? ''],
    ['Allocation', pcf.allocationRulesDescription ?? ''],
    ['Exempted', `${pcf.exemptedEmissionsPercent}%${pcf.exemptedEmissionsDescription ? `: ${pcf.exemptedEmissionsDescription}` : ''}`],
  ])
  pdf.h('Where the data comes from')
  pdf.p(`Primary data share ${pcf.primaryDataShare}%. PACT counts an input as primary only when both its quantity and its emission factor are the company's or its supplier's own (Methodology Table 9); the share is each component's share of the footprint times its own share (4.2.2).`)
  pdf.table(['Component', 'kg CO₂e', 'Primary %', 'Why'], (out.primary?.components ?? []).map((c) => [c.label, String(Number(Number(c.kg).toPrecision(6))), c.pds, c.why]), [110, 60, 50, 280], { right: [1, 2] })
  if (pcf.secondaryEmissionFactorSources?.length) pdf.table(['Secondary source', 'Version'], pcf.secondaryEmissionFactorSources.map((s: any) => [s.name, s.version]), [360, 140])
  // R11a: the three ratings the file carries, and each input's own beside its reason.
  if (pcf.dqi) {
    pdf.h('How well the data fit')
    pdf.p(`Data quality ratings, from 1 (best) to 5: technology ${pcf.dqi.technologicalDQR}, place ${pcf.dqi.geographicalDQR}, time ${pcf.dqi.temporalDQR}. Each input is scored by fixed rules from what its source says of its kind, place and year, or by a person with a reason, and weighted by its carbon (${out.quality.source}). An input that could not be scored counts as 5.`)
    pdf.table(['Input', '% of carbon', 'Technology', 'Place', 'Time'], out.quality.rows.map((q) => [q.label, q.share, ...INDICATORS.map((k) => scoreSaid(q.ratings[k]))]), [130, 50, 110, 110, 110], { right: [1], size: 7 })
  } else pdf.p('Data quality ratings: none, as no input carries carbon.', { colour: MUTED })
  pdf.h('Machine checks of the file (not a verification)')
  pdf.p(`The file was checked by LCAPIX on export. Against the ProductFootprint schema of PACT ${PACT_SPEC.version} (the published OpenAPI's JSON Schema, run by ajv): ${out.errors.length ? `${out.errors.length} problem(s)` : 'no errors'}. Against each rule below, from the schema's own rules and the ${PACT_METHODOLOGY_NAME}. These checks test the file's fields and arithmetic; they do not verify the figures, which no third party has reviewed.`)
  pdf.table(['Check', 'Result'], out.checks.map((c) => [c.name, `${c.pass ? 'passes' : 'FAILS'}: ${c.said}`]), [150, 350])
  pdf.h('Notes written into the footprint')
  pdf.bullets(String(doc.comment ?? '').split('\n').filter(Boolean))
  return pdf.done()
}
