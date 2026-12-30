/**
 * Published studies' figures (lib/factors/studies.ts): every value that a source does not print per kilogram is worked out
 * here again from the numbers the source does print, and every estimate says its range in its own source line.
 */
import { describe, expect, it } from 'vitest'
import { factorOfStudy, rangeOf, STUDIES, type Study, type StudyKey } from '@/lib/factors/studies'
import { offersFor } from '@/lib/factors/offers'

const two = (n: number) => n.toFixed(2)
/** Plastics Europe's own flows for a kilogram: fossil carbon dioxide, methane, nitrous oxide, at IPCC AR6's 1, 29.8 and 273. */
const gases = (co2: number, ch4: number, n2o: number) => two(co2 + 29.8 * ch4 + 273 * n2o)

describe('each figure, worked out again from what its source prints', () => {
  it('a battery pack: 72.87 kg CO2e a kWh, for 23.5 kWh in 165 kg (Dai et al. 2019, Table S2)', () => {
    expect(two((72.87 * 23.5) / 165)).toBe(STUDIES.battery_li.value)
    // IVL 2019's high of 106 a kWh, at the same pack.
    expect(((106 * 23.5) / 165).toFixed(1)).toBe(STUDIES.battery_li.high)
    // Forced red: the pack's weight taken for its cells' alone would say more.
    expect(two((72.87 * 23.5) / 120)).not.toBe(STUDIES.battery_li.value)
  })
  it('a plastic with 20% carbon fibre: the study\'s fibre and mixing, with new plastic in place of its recycled one', () => {
    expect(two(0.2 * 29.0 + 0.7 * 0.82 + 0.8 * 0)).toBe(STUDIES.cf_plastic.low) // the study's own total, 6.37
    expect(two(0.2 * 29.0 + 0.574 + 0.8 * 3.8616)).toBe(STUDIES.cf_plastic.value)
    expect((0.2 * 29.0 + 0.574 + 0.8 * 6.61).toFixed(1)).toBe(STUDIES.cf_plastic.high)
  })
  it('three plastics from Plastics Europe\'s flows', () => {
    expect(gases(4.013629, 0.0193181, 0.00741791)).toBe(STUDIES.nylon.value)
    expect(gases(4.7656213, 0.02047577, 0.00404235)).toBe(STUDIES.nylon.low)
    expect(gases(3.1102381, 0.00955657, 0.00006785)).toBe(STUDIES.polycarbonate.value)
    expect(gases(2.893296, 0.01210406, 0.00002776)).toBe(STUDIES.acetal.value)
  })
  it('the UK Government\'s, a tonne to a kilogram', () => {
    expect([two(24865.47556 / 1000), two(5647.94563 / 1000), two(3170.5068 / 1000), two(3267 / 1000), two(6308 / 1000)])
      .toEqual([STUDIES.electronics.value, STUDIES.electrical.value, STUDIES.plastic.value, STUDIES.electrical.low, STUDIES.battery_li.low])
    // Glass and mineral oil, each new and from used.
    expect([(1402.76667 / 1000).toFixed(1), two(823.18954 / 1000), (1401 / 1000).toFixed(1), two(676 / 1000)]).toEqual([STUDIES.glass.value, STUDIES.glass.low, STUDIES.oil.value, STUDIES.oil.low])
  })
})

describe('the ten added from data sheets and declarations, each sum again', () => {
  it('per metre, per cubic metre or per tonne, to a kilogram', () => {
    expect([two(0.0953391 / 0.02), two(0.462212 / 0.121), two(3519.41 / 403.69)]).toEqual([STUDIES.cable.value, STUDIES.cable.low, STUDIES.cable.high])
    expect([two(6370.453 / 1190), two(9190 / 1190)]).toEqual([STUDIES.acrylic.value, STUDIES.acrylic.high])
    expect([two(334.004 / 823.93), two(121 / 484), two(226 / 500)]).toEqual([STUDIES.plywood.value, STUDIES.plywood.low, STUDIES.plywood.high])
    expect([String(2855 / 1000), two(1061 / 1000), two(176.048 / 30), two(86.929 / 25)]).toEqual([STUDIES.brass.value, STUDIES.brass.low, STUDIES.polyurethane.high, STUDIES.epp.high])
    expect((10.41 / (0.024 + 0.00888)).toFixed(0)).toBe(STUDIES.pcb.high)
    expect((170 / 0.35 / 44.9).toFixed(1)).toBe(STUDIES.motor.high)
  })
})

describe('an estimate as a factor', () => {
  const all = Object.entries(STUDIES) as Array<[StudyKey, Study]>
  it('is a stand-in, says it is an estimate and its range, and fits where it is kept', () => {
    for (const [k, s] of all) {
      const f = factorOfStudy(k)
      expect([f.rule, f.perUnit, f.source.kind, f.dataset, f.impacts], k).toEqual(['proxy', 'kg', 'published', undefined, undefined])
      expect(rangeOf(f), k).toEqual({ value: s.value, low: s.low, high: s.high })
      expect(Number(s.low) <= Number(s.value) && Number(s.value) <= Number(s.high), k).toBe(true)
      expect([f.source.label.length <= 255, (f.region ?? '').length <= 20, /^https:\/\//.test(f.source.url ?? '')], k).toEqual([true, true, true])
    }
    expect(factorOfStudy('battery_li').source.label).toBe('Estimate, 10.38 (6.31 to 15.1) kg CO2e per kg: lithium-ion battery pack, Dai et al. 2019, Batteries 5(2) 48')
  })
  it('no range is read from any other source', () => {
    expect([rangeOf(null), rangeOf({ source: { label: 'Supplier EPD 2025', kind: 'typed' } }), rangeOf({ source: { label: 'my note: Estimate, 1 (0 to 2) kg CO2e per kg: x', kind: 'typed' } })]).toEqual([null, null, null])
  })
})

describe('which study is offered', () => {
  const of = (name: string, material?: string) => offersFor({ name, material }).study?.study ?? null
  it('by a stated material USLCI has nothing for', () => {
    expect([of('Main Enclosure', 'PETG-CF'), of('Busbar Pair', 'Copper'), of('Washer M2, Nylon'), of('Panel Set (Polycarbonate 4mm)'), of('Cover', 'plastic')])
      .toEqual(['cf_plastic', 'copper', 'nylon', 'polycarbonate', 'plastic'])
  })
  it('by what an assembly is, on real lists\' names', () => {
    expect([of('Battery, Tattu 4.0 14S 30000 mAh'), of('Motor + ESC, Hobbywing XRotor X6 Plus'), of('ALL - Nema23 Motor'), of('Main PCB, assembled'), of('Radar Altimeter, Nanoradar NRA15'), of('Raspberry Pi 4B 2G'), of('Wago 3 connectors'), of('PRO/FAB - Limit Switches PCB Assembly')])
      .toEqual(['battery_li', 'motor', 'motor', 'pcb', 'electronics', 'electronics', 'electrical', 'pcb'])
    expect([of('Nema34 Stepper Motor 6A 12.7mm Shaft'), of('Motor shaft 12.7mm')]).toEqual(['motor', null])
    expect([of('y1-motor-harness'), of('top-camera-cable'), of('Rubber foot'), of('Brass standoff M3x10'), of('Plywood board 18mm'), of('Clear acrylic cover')]).toEqual(['cable', 'cable', 'rubber', 'brass', 'plywood', 'acrylic'])
  })
  it('a plastic by its ISO 1043 code, where the list says it is a plastic; the same letters elsewhere are not read as one', () => {
    expect([of('Clip', 'Polymer Thermoplastic PA (PA6-GF35)'), of('Lens', 'Polymer Thermoplastic PC'), of('Gear', '>POM<'), of('Case', 'Polymer Thermoplastic PBT (PBT-GF30)'), of('Seal', 'Rubber (EPDM)'), of('Pane', 'Glass'), of('Pad', 'Polymer Thermoset Foam')])
      .toEqual(['nylon', 'polycarbonate', 'acetal', 'plastic', 'rubber', 'glass', 'polyurethane'])
    expect([of('PA system speaker bracket'), of('PC mount'), of('Glass fibre mat')]).toEqual([null, null, null])
    const pp = offersFor({ name: 'Shield', material: 'Polymer Thermoplastic PP (PP-GF40)' })
    expect([pp.offers[0]?.pick, /40% glass/.test(pp.offers[0]?.why ?? '')]).toEqual(['pp', true])
  })
  it('oil that is in it, never what moves or seals oil', () => {
    expect([of('Gear Oil'), of('Gearbox Oil, 1 L'), of('Oil Pump'), of('Oil Seal'), of('Gear Oil Pump')]).toEqual(['oil', 'oil', null, null, null])
  })
  it('a name that says where a part goes is read by the part, not by the place', () => {
    expect([of('Housing_Battery Pack'), of('Front Plate_Battery Module_Battery Pack'), of('Bolt_Drive Motor Mount'), of('Circuit Board 4_OBC'), of('Battery Module_Battery Pack')]).toEqual([null, null, null, 'pcb', 'battery_li'])
    // With no spaces an underscore is one.
    expect([of('Stepper_Motor_Nema17'), of('main_circuit_board')]).toEqual(['motor', 'pcb'])
    // The side of a car it is on has nothing to drive in it.
    expect(offersFor({ name: 'Bolt_Driver Side Panel' }).offers[0]?.basis).toBe('kind')
  })
  it('never for what holds or joins one, nor where a dataset is offered', () => {
    for (const n of ['Foldable Motor Arm Connector', 'Motor mount', 'Battery holder', 'Camera bracket', 'Cable tie 100mm', 'Cable chain 15x20', 'Cable gland M12', 'Steel cable', 'PCB standoff', 'Plastic Head Thumb Screw', 'Alkaline battery AA', 'solenoid-valve']) expect(of(n), n).toBeNull()
    for (const [n, m] of [['Battery Wall', 'Aluminum'], ['Motor Arm Tube', 'Carbon fiber 3K'], ['Socket Head Screw M3x10', undefined]] as const) expect([of(n, m), offersFor({ name: n, material: m }).offers.length > 0], n).toEqual([null, true])
  })
})
