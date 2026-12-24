/**
 * A shared footprint as a Catena-X file (R10): the product carbon footprint aspect model, version 10.0.0, checked
 * against its published schema (lib/suppliers/catena-x-pcf). It is a file the person hands over; joining the Catena-X
 * network is a separate matter and is not done here.
 *
 * Everything the PACT footprint already states is carried over. What Catena-X asks and the footprint does not say is
 * asked of the person (`needs`), never filled in. Figures are written into the file digit for digit: JSON's numbers
 * hold any length, and going through a computer's own number would round them.
 */
import Ajv from 'ajv'
import schema from './catena-x-pcf/Pcf-schema.json'

export const CATENA_X_VERSION = '10.0.0'

export interface CatenaStated { bpnl?: unknown; sectorRule?: unknown; wasteIncineration?: unknown; massBalancing?: unknown; validUntil?: unknown; region?: unknown; carbonCapture?: unknown }
export interface CatenaNeed { field: keyof CatenaStated; why: string; choices?: string[] }

const at = (path: string[]): any => path.reduce((o: any, k) => o?.[k], schema as any)
/** The first list of allowed words under a property of that name, as the schema gives it. */
function wordsOf(name: string): string[] {
  const seen = new Set<any>()
  const deref = (s: any): any => (s?.$ref ? deref(at(String(s.$ref).replace('#/', '').split('/'))) : s?.allOf?.length === 1 ? deref(s.allOf[0]) : s)
  const find = (s: any): string[] | null => {
    s = deref(s)
    if (!s || typeof s !== 'object' || seen.has(s)) return null
    seen.add(s)
    for (const [k, v] of Object.entries(s.properties ?? {})) {
      const d = deref(v), leaf = d?.items ? deref(d.items) : d
      if (k === name && leaf?.enum) return leaf.enum as string[]
      const f = find(leaf)
      if (f) return f
    }
    return null
  }
  return find(schema) ?? []
}
export const REGIONS = wordsOf('geographyRegionOrSubregion')
export const WASTE_WAYS = wordsOf('allocationWasteIncineration')

/** PACT's word for a standard, in Catena-X's words. One that has none is Catena-X's own "Other". */
const STANDARDS: Record<string, string> = {
  ISO14067: 'ISO 14067', 'ISO14040-44': 'ISO 14040-44', 'GHGP-Product': 'GHG Protocol Product', PEF: 'PEF', PAS2050: 'PAS 2050', 'PACT-1.0': 'PACT-1.0', 'PACT-2.0': 'PACT-2.0', 'PACT-3.0': 'PACT-3.0',
}

let check: ReturnType<Ajv['compile']> | null = null
/** Draft 4 writes an exclusive bound as true beside the bound; the checker reads the later form. The rest is unchanged. */
const later = (s: any): any => {
  if (Array.isArray(s)) return s.map(later)
  if (!s || typeof s !== 'object') return s
  const o: any = Object.fromEntries(Object.entries(s).filter(([k]) => k !== '$schema').map(([k, v]) => [k, later(v)]))
  for (const [ex, bound] of [['exclusiveMinimum', 'minimum'], ['exclusiveMaximum', 'maximum']]) {
    if (o[ex] === true) { o[ex] = o[bound]; delete o[bound] } else if (o[ex] === false) delete o[ex]
  }
  return o
}
/** Every way a file breaks the published schema; none when it is valid. */
export function catenaErrors(doc: unknown): string[] {
  if (!check) {
    const ajv = new Ajv({ strict: false, allErrors: true })
    ajv.addFormat('uri', /^[a-z][a-z0-9+.-]*:\S+$/i)
    check = ajv.compile(later(schema))
  }
  return check(doc) ? [] : [...new Set((check.errors ?? []).map((e) => `${e.instancePath || 'the file'} ${e.message}`))]
}

/** A figure to be written with its own digits. */
class Digits { constructor(readonly text: string) {} }
const num = (v: unknown): Digits => {
  const m = /^([+-]?)0*(\d+)(\.\d+)?$/.exec(String(v ?? '').trim())
  if (!m) throw new Error('A figure in the footprint is not a plain number.')
  return new Digits(`${m[1] === '-' ? '-' : ''}${m[2]}${m[3] ?? ''}`)
}
const write = (v: any, pad = ''): string => {
  if (v instanceof Digits) return v.text
  if (v == null || typeof v !== 'object') return JSON.stringify(v)
  const list = Array.isArray(v), inner = `${pad}  `
  const parts = list ? v.map((x: any) => `${inner}${write(x, inner)}`) : Object.entries(v).filter(([, x]) => x !== undefined).map(([k, x]) => `${inner}${JSON.stringify(k)}: ${write(x, inner)}`)
  return parts.length ? `${list ? '[' : '{'}\n${parts.join(',\n')}\n${pad}${list ? ']' : '}'}` : list ? '[]' : '{}'
}

const DAY = /^\d{4}-\d{2}-\d{2}$/

/** The Catena-X file of a PACT v3 footprint, or what is still to be stated. `file` is the text to save. */
export function catenaX(pf: any, stated: CatenaStated = {}): { file: string | null; needs: CatenaNeed[]; errors: string[]; notes: string[] } {
  const pcf = pf.pcf, needs: CatenaNeed[] = [], notes: string[] = []
  const say = (k: keyof CatenaStated) => String(stated[k] ?? '').trim()

  const bpnl = say('bpnl').toUpperCase()
  if (!/^BPNL[0-9A-Z]{12}$/.test(bpnl)) needs.push({ field: 'bpnl', why: bpnl ? 'A Catena-X business partner number is BPNL and twelve letters or digits.' : 'Your Catena-X business partner number. It starts with BPNL.' })
  const rules: string[] = (pcf.productOrSectorSpecificRules ?? []).flatMap((r: any) => r.ruleNames ?? [r.otherOperatorName]).filter(Boolean)
  if (say('sectorRule')) rules.splice(0, rules.length, say('sectorRule').slice(0, 300))
  if (!rules.length) needs.push({ field: 'sectorRule', why: 'The product or sector rules you followed, by name. Catena-X asks for at least one.' })
  if (!WASTE_WAYS.includes(say('wasteIncineration'))) needs.push({ field: 'wasteIncineration', why: 'How emissions from burning waste are shared out in your footprint.', choices: WASTE_WAYS })
  if (typeof stated.massBalancing !== 'boolean') needs.push({ field: 'massBalancing', why: 'Whether the footprint uses mass balancing credits.', choices: ['yes', 'no'] })
  const ccs = typeof pcf.ccsTechnologicalCO2CaptureIncluded === 'boolean' ? pcf.ccsTechnologicalCO2CaptureIncluded : stated.carbonCapture
  if (typeof ccs !== 'boolean') needs.push({ field: 'carbonCapture', why: 'Whether the footprint counts captured and stored carbon.', choices: ['yes', 'no'] })
  const until = pf.validityPeriodEnd ?? (DAY.test(say('validUntil')) && !Number.isNaN(Date.parse(say('validUntil'))) ? `${say('validUntil')}T00:00:00Z` : null)
  if (!until) needs.push({ field: 'validUntil', why: 'The day this footprint stops being valid.' })
  else if (Date.parse(until) <= Date.parse(pcf.referencePeriodEnd)) needs.push({ field: 'validUntil', why: 'The footprint must stay valid past the end of the period it covers.' })
  const country = pcf.geographyCountry ?? pcf.geographyCountrySubdivision?.slice(0, 2)
  const region = pcf.geographyRegionOrSubregion ?? (country === 'US' || country === 'CA' ? 'Northern America' : REGIONS.includes(say('region')) ? say('region') : null)
  if (!region) needs.push({ field: 'region', why: 'The part of the world the product is made in.', choices: REGIONS })

  const errors: string[] = []
  const left = num(pcf.exemptedEmissionsPercent)
  if (Number(left.text) > 10) errors.push(`This footprint leaves out ${left.text}% of the emissions. Catena-X takes 10% at most.`)
  else if (Number(left.text) > 3) notes.push(`This footprint leaves out ${left.text}% of the emissions. The Catena-X rulebook asks for 3% at most.`)
  if (pcf.packagingEmissionsIncluded === false) notes.push('Packaging is not in this footprint. The Catena-X rulebook asks for it to be included.')
  if (needs.length || errors.length) return { file: null, needs, errors, notes }

  const reports: string[] = pcf.ipccCharacterizationFactors ?? []
  const standards = [...new Set((pcf.crossSectoralStandards as string[]).map((s) => STANDARDS[s] ?? 'Other'))]
  const opt = (v: unknown) => (v == null ? undefined : num(v))
  const doc = {
    scopeOfPcfForm: [{ specVersion: `urn:io.catenax.pcf:datamodel:version:${CATENA_X_VERSION}`, partialFullPcf: 'Cradle-to-gate' }],
    companyAndProductInformation: [{
      companyInformation: [{ companyName: pf.companyName, companyIds: [...new Set([`urn:${bpnl}`, ...pf.companyIds])] }],
      productInformation: [{
        productNameCompany: pf.productNameCompany, productIds: pf.productIds, productDescription: pf.productDescription || undefined, productClassifications: pf.productClassifications?.length ? pf.productClassifications : undefined,
        declaredUnitOfMeasurement: pcf.declaredUnitOfMeasurement, declaredUnitAmount: num(pcf.declaredUnitAmount), productMassPerDeclaredUnit: num(pcf.productMassPerDeclaredUnit),
      }],
    }],
    pcfAssessmentAndMethodology: [{
      pcfAssessmentInformation: [{
        idAndVersion: [{ id: pf.id, precedingPfIds: pf.precedingPfIds?.length ? pf.precedingPfIds : undefined, version: 0, status: pf.status, retroOrProspectivePcfType: 'Retrospective PCF' }],
        boundarySpecifications: [{ exemptedEmissionsPercent: left, exemptedEmissionsDescription: pcf.exemptedEmissionsDescription || undefined }],
        technology: [{ ccsTechnologicalCO2CaptureIncluded: ccs, boundaryProcessesDescription: pcf.boundaryProcessesDescription || undefined }],
        geography: [{ geographyRegionOrSubregion: region, geographyCountrySubdivision: pcf.geographyCountrySubdivision, geographyCountry: country }],
        time: [{ referencePeriodStart: pcf.referencePeriodStart, referencePeriodEnd: pcf.referencePeriodEnd, created: pf.created, validityPeriodStart: pf.validityPeriodStart, validityPeriodEnd: until }],
      }],
      pcfMethodology: [{
        standards: [{ crossSectoralStandards: standards, productOrSectorSpecificRules: [...new Set(rules)] }],
        // One report is all this field takes: with several in the footprint, none can be named alone.
        gwpCharacterizationFactorDetails: [{ ipccCharacterizationFactors: reports.length === 1 && ['AR4', 'AR5', 'AR6'].includes(reports[0]) ? reports[0] : 'unspecified' }],
        allocationInForeground: [{ allocationRulesDescription: pcf.allocationRulesDescription || undefined, allocationWasteIncineration: say('wasteIncineration') }],
        massBalancingInformation: [{ massBalancingUsed: stated.massBalancing }],
      }],
      dataSourcesAndQuality: [{ primaryDataShare: opt(pcf.primaryDataShare), secondaryEmissionFactorSources: pcf.secondaryEmissionFactorSources?.length ? [...new Set(pcf.secondaryEmissionFactorSources.map((s: any) => `${s.name} ${s.version}`))] : undefined }],
    }],
    general: [{ comment: pf.comment || undefined }],
    productLifeCycleStagesAndEmissions: [{
      productionStage: [{
        pcfIncludingBiogenicUptake: num(pcf.pcfIncludingBiogenicUptake), pcfExcludingBiogenicUptake: num(pcf.pcfExcludingBiogenicUptake), fossilGhgEmissions: opt(pcf.fossilGhgEmissions), biogenicNonCO2Emissions: opt(pcf.biogenicNonCO2Emissions),
        biogenicCO2Uptake: opt(pcf.biogenicCO2Uptake), landUseChangeGhgEmissions: opt(pcf.landUseChangeGhgEmissions), landManagementBiogenicCO2Emissions: opt(pcf.landManagementBiogenicCO2Emissions),
        landManagementBiogenicCO2Removals: opt(pcf.landManagementBiogenicCO2Removals), aircraftGhgEmissions: opt(pcf.aircraftGhgEmissions),
      }],
      // The model counts packaging inside the production stage ("avoid double accounting"), so its own figure is not repeated.
      packagingStage: [{ packagingEmissionsIncluded: pcf.packagingEmissionsIncluded === true }],
      distributionStage: [{ distributionStageIncluded: pcf.outboundLogisticsGhgEmissions != null, distributionStagePcfExcludingBiogenicUptake: opt(pcf.outboundLogisticsGhgEmissions) }],
    }],
    carbonContent: [{ fossilCarbonContent: opt(pcf.fossilCarbonContent), biogenicCarbonContent: opt(pcf.biogenicCarbonContent), recycledCarbonContent: opt(pcf.recycledCarbonContent), packagingBiogenicCarbonContent: opt(pcf.packagingBiogenicCarbonContent) }],
  }
  const file = `${write(doc)}\n`
  const wrong = catenaErrors(JSON.parse(file))
  return { file: wrong.length ? null : file, needs, errors: wrong, notes }
}
