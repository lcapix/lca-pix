/**
 * The short calculator for a supplier with no footprint (R10): one site, one year, one product's share already split
 * out by the supplier. Energy they paid for and materials they bought, each at a factor already in the app with its
 * source, over the units made. All of it exact decimals.
 */
import Decimal from 'decimal.js'
import { co2e, DEFINED_UNITS, EGRID_2023, EGRID_2023_SOURCE, egridPerKwh, EPA_FUELS_2025, EPA_HUB_2025 } from '@/lib/carbon/factors'

export const FUELS = [
  { id: 'naturalGas', label: 'Natural gas', units: ['therm', 'MMBtu', 'ccf', 'Mcf'] },
  { id: 'propane', label: 'Propane', units: ['gal'] },
  { id: 'fuelOil2', label: 'Heating oil or diesel (No. 2)', units: ['gal'] },
] as const

/**
 * Materials offered by plain name: each is one dataset of the USLCI catalogue already in the database. The figure comes
 * from the database when the answer is worked out, never from here.
 */
export const MATERIALS = [
  { id: 'a591c53f-ce67-41da-b0c1-65b6d91a1a43', label: 'Steel, hot rolled coil' },
  { id: 'f2ddc783-1192-43c8-aa84-938af62d8328', label: 'Steel, plate' },
  { id: '1b8709a5-5df4-4c52-85e4-dd6e7ed8deba', label: 'Steel, sections' },
  { id: '49f5324b-fc33-36e9-b5af-3c80d73492bd', label: 'Stainless steel 304, coil' },
  { id: '77fe2197-8861-3569-8d85-07151789b1e7', label: 'Aluminum, extruded' },
  { id: '2b196386-eb1a-352a-aeda-4d003144f6df', label: 'Aluminum, cold rolled' },
  { id: '076898a5-e1ce-3c50-9df4-6445fc0bb6aa', label: 'Iron, sand cast' },
  { id: '7a0942f9-5fe3-3a78-aff1-9399fea7c14b', label: 'Zinc, sheet' },
  { id: '2e8facf6-46aa-4ddb-95de-a4e2a00eb2bb', label: 'Polypropylene' },
  { id: '2712f03a-80fe-4a2b-9005-ca9ba99f7eb3', label: 'Polyethylene, high density' },
  { id: '6a12cba1-889d-4515-90f8-89feb8d662f2', label: 'Polyethylene, low density' },
  { id: '2b2f738d-2044-462f-ba56-5112ee683cb6', label: 'PET' },
  { id: '0e42a306-ee2d-362e-8bc3-580000096459', label: 'ABS' },
  { id: '3dbccdda-2014-4239-ad1f-4e15c034942b', label: 'PVC' },
  { id: '13821cca-f344-37b9-a367-0467be778061', label: 'Polystyrene' },
  { id: '226ed3c2-e020-4c95-b1fc-4559fc2d18ac', label: 'Corrugated board' },
  { id: '60970f46-7a3f-47d7-ab17-e102327bed27', label: 'Glass fiber' },
  { id: '62993671-574c-3fc5-b66a-6be3bb21ad3d', label: 'Portland cement' },
] as const

export interface CalcInput {
  units?: unknown
  kwh?: unknown
  /** An eGRID region, or 'other' with the grid factor and where it is printed. */
  grid?: unknown
  gridFactor?: unknown
  gridSource?: unknown
  fuel?: unknown
  fuelAmount?: unknown
  fuelUnit?: unknown
  materials?: unknown
  /** The supplier says everything is listed: every fuel and every material. */
  complete?: unknown
}

export interface CalcResult {
  units: string
  kwh: string
  grid: string | null
  gridFactor: string | null
  gridSource: string | null
  fuel: string | null
  fuelAmount: string | null
  fuelUnit: string | null
  fuelFactor: string | null
  materials: Array<{ id: string; label: string; kg: string; factor: string }>
  complete: boolean
  totalKg: string
  perUnit: string
  lines: Array<{ label: string; kg: string }>
}

/** An answer the calculator cannot use, in a sentence for the person who typed it. */
export class CalcError extends Error {
  constructor(message: string) { super(message); this.name = 'CalcError' }
}

function amount(v: unknown, what: string, zero = true): Decimal {
  const t = String(v ?? '').trim().replace(/^(\d{1,3}(?:,\d{3})+)(\.\d+)?$/, (m) => m.replace(/,/g, ''))
  if (!/^\d{1,15}(\.\d{1,9})?$/.test(t)) throw new CalcError(`${what}: give a number, such as 1200 or 1200.5.`)
  const d = new Decimal(t)
  if (!zero && d.lte(0)) throw new CalcError(`${what}: give a number above zero.`)
  return d
}

const E = Decimal.clone({ precision: 40 })

/** Work the figure out. `factorOf` gives a material's kg CO2e per kg from the catalogue, or null. */
export async function calculate(input: CalcInput, factorOf: (id: string) => Promise<string | null>): Promise<CalcResult> {
  const units = amount(input.units, 'How many you made', false)
  const kwh = amount(input.kwh, 'Electricity')
  const lines: CalcResult['lines'] = []
  let total = new E(0)
  const add = (label: string, kg: Decimal) => { total = total.plus(kg); lines.push({ label, kg: kg.toFixed() }) }

  let grid: string | null = null, gridFactor: Decimal | null = null, gridSource: string | null = null
  if (kwh.gt(0)) {
    grid = String(input.grid ?? '').trim()
    if (grid === 'other') {
      gridFactor = amount(input.gridFactor, 'Your electricity factor', false)
      if (gridFactor.gt(3)) throw new CalcError('Your electricity factor: give kilograms of CO2e per kilowatt hour. It is below 3 everywhere.')
      gridSource = String(input.gridSource ?? '').replace(/\s+/g, ' ').trim().slice(0, 300)
      if (gridSource.length < 5) throw new CalcError('Your electricity factor: say where it is printed.')
    } else {
      const row = EGRID_2023.find((r) => r.region === grid)
      if (!row) throw new CalcError('Choose where your electricity comes from.')
      const g = egridPerKwh(row)
      gridFactor = new E(co2e({ co2: g.co2.toFixed(), ch4: g.ch4.toFixed(), n2o: g.n2o.toFixed() }).toFixed())
      gridSource = EGRID_2023_SOURCE.slice(0, 300)
    }
    add('Electricity', new E(kwh).times(gridFactor))
  }

  let fuel: string | null = null, fuelAmount: Decimal | null = null, fuelUnit: string | null = null, fuelFactor: Decimal | null = null
  if (input.fuel && input.fuel !== 'none') {
    const f = FUELS.find((x) => x.id === input.fuel), row = EPA_FUELS_2025.find((x) => x.activity === input.fuel)
    if (!f || !row) throw new CalcError('Choose a fuel from the list.')
    fuel = f.id
    fuelUnit = String(input.fuelUnit ?? '')
    if (!(f.units as readonly string[]).includes(fuelUnit)) throw new CalcError(`${f.label}: choose the unit on your bill.`)
    fuelAmount = amount(input.fuelAmount, f.label)
    const defined = DEFINED_UNITS[fuelUnit]
    const heat = defined?.to === 'MMBtu' ? defined.factor : row.heat_content[fuelUnit]
    if (!heat) throw new CalcError(`${f.label}: that unit is not one the factor covers.`)
    const perMmbtu = new E(co2e({ co2: row.co2_kg_per_mmbtu, ch4: new E(row.ch4_g_per_mmbtu).div(1000).toFixed(), n2o: new E(row.n2o_g_per_mmbtu).div(1000).toFixed() }).toFixed())
    fuelFactor = perMmbtu.times(heat)
    add(f.label, new E(fuelAmount).times(fuelFactor))
  } else if (input.fuel !== 'none') throw new CalcError('Say which fuel you burn, or that you burn none.')

  const materials: CalcResult['materials'] = []
  const list = Array.isArray(input.materials) ? input.materials : []
  if (list.length > 20) throw new CalcError('Give up to 20 materials.')
  for (const m of list) {
    const known = MATERIALS.find((x) => x.id === (m as any)?.id)
    if (!known) throw new CalcError('Choose each material from the list.')
    if (materials.some((x) => x.id === known.id)) throw new CalcError(`${known.label} is listed twice: add the two amounts together.`)
    const kg = amount((m as any).kg, known.label, false)
    const factor = await factorOf(known.id)
    if (factor == null) throw new CalcError(`${known.label} has no factor here. Leave it out and say that not everything is listed.`)
    materials.push({ id: known.id, label: known.label, kg: kg.toFixed(), factor: new Decimal(factor).toFixed() })
    add(known.label, new E(kg).times(factor))
  }
  if (typeof input.complete !== 'boolean') throw new CalcError('Say whether everything is listed.')
  if (total.lte(0)) throw new CalcError('Nothing was entered that carries carbon: give your electricity, fuel or materials.')
  return {
    units: units.toFixed(), kwh: kwh.toFixed(), grid, gridFactor: gridFactor?.toFixed() ?? null, gridSource,
    fuel, fuelAmount: fuelAmount?.toFixed() ?? null, fuelUnit, fuelFactor: fuelFactor?.toFixed() ?? null,
    materials, complete: input.complete && materials.length > 0, totalKg: total.toFixed(), perUnit: total.div(units).toFixed(), lines,
  }
}

export const FUEL_SOURCE = `${EPA_HUB_2025.title}, Table 1`
