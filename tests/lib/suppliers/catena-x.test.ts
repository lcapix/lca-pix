/**
 * The Catena-X file (R10): checked against the published schema, version 10.0.0. The checker is itself checked first, on
 * the published example and on that example broken in ways the draft 4 bounds decide.
 */
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { catenaErrors, catenaX, REGIONS, WASTE_WAYS } from '@/lib/suppliers/catena-x'

const footprint = (o: any = {}, p: any = {}) => ({
  id: 'd9be4477-e351-45b3-acd9-e1da05e6f633', specVersion: '3.0.3', status: 'Active', created: '2026-01-02T00:00:00Z', companyName: 'SIMULATED Metals', companyIds: ['urn:example:metals'], productNameCompany: 'SIMULATED bracket',
  productDescription: 'SIMULATED for a test', productIds: ['urn:example:bracket'], ...o,
  pcf: {
    declaredUnitOfMeasurement: 'piece', declaredUnitAmount: '1', productMassPerDeclaredUnit: '0.55', referencePeriodStart: '2025-01-01T00:00:00Z', referencePeriodEnd: '2026-01-01T00:00:00Z', geographyCountrySubdivision: 'US-NC',
    pcfExcludingBiogenicUptake: '1.6522603519667320000001', pcfIncludingBiogenicUptake: '-0.10', fossilGhgEmissions: '1.6522603519667320000001', fossilCarbonContent: '0', ipccCharacterizationFactors: ['AR6'], crossSectoralStandards: ['ISO14067', 'ISO14083'],
    exemptedEmissionsPercent: '1.5', packagingEmissionsIncluded: true, ccsTechnologicalCO2CaptureIncluded: false, primaryDataShare: '19.3', ...p,
  },
})
const stated = { bpnl: 'bpnl00000000abcd', sectorRule: 'SIMULATED rule', wasteIncineration: 'reverse cut-off', massBalancing: false, validUntil: '2027-01-01' }

describe('the Catena-X file', () => {
  it('is checked with the schema as published', () => {
    const dir = path.join(process.cwd(), 'lib', 'suppliers', 'catena-x-pcf')
    expect(readFileSync(path.join(dir, 'README.md'), 'utf8')).toContain(createHash('sha256').update(readFileSync(path.join(dir, 'Pcf-schema.json'))).digest('hex'))
    expect([REGIONS.length, WASTE_WAYS.length]).toEqual([24, 4])
  })

  it('is valid, and holds each figure digit for digit', () => {
    const out = catenaX(footprint(), stated)
    expect([out.needs, out.errors, out.notes]).toEqual([[], [], []])
    expect(out.file).toContain('"pcfExcludingBiogenicUptake": 1.6522603519667320000001')
    expect(out.file).toContain('"pcfIncludingBiogenicUptake": -0.10')
    const d = JSON.parse(out.file!)
    expect(d.companyAndProductInformation[0].companyInformation[0].companyIds).toEqual(['urn:BPNL00000000ABCD', 'urn:example:metals'])
    expect(d.pcfAssessmentAndMethodology[0].pcfAssessmentInformation[0].geography[0]).toEqual({ geographyRegionOrSubregion: 'Northern America', geographyCountrySubdivision: 'US-NC', geographyCountry: 'US' })
    expect(d.pcfAssessmentAndMethodology[0].pcfMethodology[0].standards[0].crossSectoralStandards).toEqual(['ISO 14067', 'Other'])
  })

  it('forced red: the checker refuses a file with a zero declared amount, a missing part, or a word not in the list', () => {
    const good = () => JSON.parse(catenaX(footprint(), stated).file!)
    const broken = [
      (d: any) => { d.companyAndProductInformation[0].productInformation[0].declaredUnitAmount = 0 },
      (d: any) => { delete d.general },
      (d: any) => { d.scopeOfPcfForm[0].partialFullPcf = 'Gate-to-gate' },
      (d: any) => { d.pcfAssessmentAndMethodology[0].pcfAssessmentInformation[0].boundarySpecifications[0].exemptedEmissionsPercent = 10.5 },
    ]
    expect(catenaErrors(good())).toEqual([])
    for (const b of broken) { const d = good(); b(d); expect(catenaErrors(d).length).toBeGreaterThan(0) }
  })

  it('never fills in what only a person can say, and refuses what Catena-X does not take', () => {
    expect(catenaX(footprint({}, { ccsTechnologicalCO2CaptureIncluded: undefined, geographyCountrySubdivision: undefined }), { bpnl: 'BPNL1' }).needs.map((n) => n.field)).toEqual(['bpnl', 'sectorRule', 'wasteIncineration', 'massBalancing', 'carbonCapture', 'validUntil', 'region'])
    expect(catenaX(footprint(), { ...stated, validUntil: '2025-06-01' }).needs.map((n) => n.field)).toEqual(['validUntil'])
    expect(catenaX(footprint({}, { exemptedEmissionsPercent: '12' }), stated).errors).toEqual(['This footprint leaves out 12% of the emissions. Catena-X takes 10% at most.'])
    expect(catenaX(footprint({}, { exemptedEmissionsPercent: '5', packagingEmissionsIncluded: false }), stated).notes).toHaveLength(2)
  })
})
