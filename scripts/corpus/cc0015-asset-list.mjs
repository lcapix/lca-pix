#!/usr/bin/env node
/**
 * Plan item 2 (2026-12-10): CC0015's fixed-asset list, SIMULATED (doc 14 D1, tagged in its first cell). No public record
 * lists CC0015's machines, so this workbook holds the machines its routing and payroll imply, each figure from a cited
 * source (corpus/machines-2026-12/, read 2026-12-10) or from the plant's own files, and ties to the profit and loss's
 * depreciation line (6200, $1,092,869.88) to the cent.
 *
 * Tab "Asset list": IRS Form 4562's columns (description, date placed in service, cost or other basis, recovery period,
 * method, convention, depreciation deduction), with where each machine sits (Location), its power (rated kW, load
 * factor, share of its place's hours) and its maintenance plan (the maker's schedule and its cost a year). A total row.
 * Tab "Sources": one column, each rule and source in words.
 *
 * The rules, each a choice no record makes (D1):
 *   - How many machine tools Machining holds: its practical capacity (45,697 h, 80% of the payroll's hours paid) over
 *     the plant's production hours (ITAC CC0015, 2,125 h a year): 21.5, so 22. The mix (4 five-axis, 12 three-axis
 *     mills, 6 lathes) is assumed. Assembly and test's TIG welders: its routing hours (30,400) over 2,125 h: 14.3, so 14.
 *     Two ultrasonic cleaners (one per product), one CMM, one bandsaw, one parts washer, one compressor, one forklift.
 *   - Prices: a federal purchase of the model (USAspending, its total obligation, which may hold options or training),
 *     or the maker's list price; moved to the year placed in service by BLS PPI annual averages (WPU1141 metal cutting
 *     machine tools; PCU333992 welding equipment). A one-off item is placed in service on its purchase date.
 *   - Years placed in service: the machine tools and welders spread over 2017-2023 (one 7-year recovery period back
 *     from the reporting year), each on 1 July.
 *   - Depreciation: MACRS GDS, 7-year property (Pub 946 Table B-1, asset class 34.0, fabricated metal products),
 *     200% declining balance, half-year convention (Table A-1). The special depreciation allowance is taken as elected
 *     out (Pub 946 chapter 3, section 168(k)(7)), so the tables give each year.
 *   - What the machines do not account for of the P&L's depreciation is one line, "Other depreciable property, not
 *     itemised", at the plant as a whole: 7-year property placed in service on 1 July 2021 (the middle of the spread),
 *     its basis solved so its 2023 deduction is the remainder to the cent.
 *   - Power: the spindle motor's rating (maker's spec) x the average motor load factor for its size (LBNL, U.S. Motor
 *     System Market Assessment Vol. 1, 2021, Figure 55: 0.66 for 21-50 hp, 0.68 for 6-20 hp) x its share of the place's
 *     hours (Machining's hours run on its 22 machine tools in equal shares; the routing names no machine). Equipment
 *     with no motor load factor (welders, cleaners, the CMM) or no share given carries its rating only.
 *   - Maintenance a year: one Haas Factory Outlet PM inspection a year at its published price (on-site time only).
 *     The other makers publish schedules but no prices: their plans are named with no cost.
 *
 *   CORPUS_DIR=/path/to/corpus node scripts/corpus/cc0015-asset-list.mjs
 *     writes <corpus>/base-plant-cc0015/CC0015-asset-list-simulated.xlsx (a new file; it never overwrites one)
 */
import XLSX from 'xlsx'
import Decimal from 'decimal.js'
import fs from 'node:fs'
import path from 'node:path'

Decimal.set({ precision: 40, rounding: Decimal.ROUND_HALF_UP })
const D = (x) => new Decimal(x)
const cents = (x) => x.toDecimalPlaces(2, Decimal.ROUND_HALF_UP)
const CORPUS = path.resolve(process.env.CORPUS_DIR ?? path.join(process.cwd(), '..', 'corpus'))
const M = path.join(CORPUS, 'machines-2026-12')
const OUT = process.env.ASSET_OUT ? path.resolve(process.env.ASSET_OUT) : path.join(CORPUS, 'base-plant-cc0015', 'CC0015-asset-list-simulated.xlsx')
if (fs.existsSync(OUT) && !process.argv.includes('--again')) throw new Error(`${OUT} exists: pass --again to write it again`)

// ── the plant's own figures ──────────────────────────────────────────────────────────────────────────────────────────
const PL_DEPRECIATION = D('1092869.88') // CC0015-profit-and-loss-simulated.xlsx, 6200 Depreciation
const REPORTING_YEAR = 2023

// ── cited sources (each read from its saved file) ────────────────────────────────────────────────────────────────────
const award = (dir, id) => {
  const a = JSON.parse(fs.readFileSync(path.join(M, dir, `${id}.json`), 'utf8'))
  return { id, amount: D(a.total_obligation), date: a.date_signed, year: Number(a.date_signed.slice(0, 4)), what: String(a.description).replace(/^\d+!/, '') }
}
// BLS PPI, annual average of the monthly values (M01-M12), or one month's value.
const ppi = (() => {
  const by = new Map()
  for (const f of ['bls-2014-2023.json', 'bls-2024-2026.json', 'ppi-welding-2014-2023.json', 'ppi-welding-2024-2026.json']) {
    for (const s of JSON.parse(fs.readFileSync(path.join(M, 'bls-api', f), 'utf8')).Results.series) {
      for (const x of s.data) if (/^M(0[1-9]|1[0-2])$/.test(x.period)) by.set(`${s.seriesID} ${x.year} ${x.period}`, D(x.value))
    }
  }
  const year = (id, y) => {
    const v = [...Array(12)].map((_, i) => by.get(`${id} ${y} M${String(i + 1).padStart(2, '0')}`))
    if (v.some((x) => !x)) throw new Error(`${id} ${y}: not all twelve months`)
    return v.reduce((a, x) => a.plus(x), D(0)).div(12)
  }
  return { year, month: (id, y, m) => by.get(`${id} ${y} ${m}`) }
})()
const TOOLS = 'WPU1141', WELD = 'PCU333992333992'

const umc = award('usaspending-5axis', 'FA527022F0055')
const vf2 = award('usaspending-3axis', 'W91ZLK21F0039')
const st20y = award('usaspending-lathe', 'SPE8E323FB9TR')
const tig = award('usaspending-tig', '47QSCC24F338E')
const sonic = award('usaspending-ultrasonic', 'M6700422P5026')
const cmm = award('usaspending-cmm', 'FA812622P0031')
const comp = award('usaspending-compressor', 'SPE8E323FJ4BT')
const lift = award('usaspending-forklift', '36C25519F0284')
const HAB3232 = { amount: D(41995), index: ppi.month(TOOLS, 2026, 'M10') } // haascnc.com list, read 2026-12-10; PPI October 2026, the latest month
const CUDA2530 = { amount: D('12660.00'), year: 2020 } // Cuda 2020 distributor price list, effective 1 January 2020, part 1.043-366.0 (460/3)

/** A price moved from its year to another by a PPI series' annual averages, to the cent. */
const moved = (amount, series, from, to) => cents(amount.times(ppi.year(series, to)).div(typeof from === 'number' ? ppi.year(series, from) : from))

// Pub 946 Table A-1, 7-year, half-year convention (percent of basis by recovery year).
const A1_7 = ['14.29', '24.49', '17.49', '12.49', '8.93', '8.92', '8.93', '4.46'].map(D)
const dep7 = (basis, year, y = REPORTING_YEAR) => { const i = y - year; return i >= 0 && i < A1_7.length ? cents(basis.times(A1_7[i]).div(100)) : D(0) }

// LBNL MSMA Vol. 1 (2021), Figure 55: average motor load factor, industrial sector, by size.
const LF = { '6-20 hp': '0.68', '21-50 hp': '0.66' }

const PLANS = {
  vmc: 'Haas VMC maintenance schedule RD0080: daily, weekly, monthly, six-monthly and yearly tasks; one Haas Factory Outlet PM inspection a year',
  lathe: 'Haas lathe maintenance schedule RD0035: weekly chuck grease, yearly hydraulic filter and gearbox oil, hydraulic fluid every 2 years; one Haas Factory Outlet PM inspection a year',
  saw: 'Haas HAB maintenance schedule: monthly grease, weekly coolant, coolant tank every six months',
  washer: 'Cuda maintenance (2848 manual): daily, weekly, monthly sump clean-out, semi-annual pump and turntable',
  cmm: 'Zeiss CONTURA: maintenance at least every 2,000 operating hours (one extensive maintenance a year on one shift)',
  tig: 'Miller OM-401801B: every 3 months cords, hoses and terminals; every 6 months blow out the unit',
  sonic: 'No fixed interval published (clean when the bath is changed)',
  comp: 'Quincy QGS instruction book: air and oil filters every 2,000 h, separator every 4,000 h, oil every 8,000 h',
  lift: 'Toyota: every 250 h (or 6 weeks), 500 h (or 3 months), 2,000 h (or 12 months)',
}
// Haas Factory Outlet (HFO Gosiger) PM inspection prices, on-site time only.
const HFO = { umc: D(2795), vf: D(1395), yLathe: D(2395) }

// ── the list ─────────────────────────────────────────────────────────────────────────────────────────────────────────
const SPREAD = [2023, 2022, 2021, 2020, 2019, 2018, 2017]
const rows = []
const add = (r) => rows.push({ method: '200DB', recovery: '7', convention: 'HY', ...r })
const tools = [
  ...[1, 2, 3, 4].map((n) => ({ name: `UMC-${n} Haas UMC-750 5-axis machining centre`, kind: 'umc' })),
  ...[...Array(12)].map((_, i) => ({ name: `VF-${i + 1} Haas VF-2 vertical machining centre`, kind: 'vf' })),
  ...[1, 2, 3, 4, 5, 6].map((n) => ({ name: `ST-${n} Haas ST-20Y CNC lathe`, kind: 'lathe' })),
]
tools.forEach((t, k) => {
  const year = SPREAD[k % SPREAD.length]
  const ref = t.kind === 'umc' ? umc : t.kind === 'vf' ? vf2 : st20y
  add({
    name: t.name, where: 'Machining', placed: `${year}-07-01`, year, basis: moved(ref.amount, TOOLS, ref.year, year),
    kw: t.kind === 'lathe' ? '14.9' : '22.4', lf: t.kind === 'lathe' ? LF['6-20 hp'] : LF['21-50 hp'], share: '1/22',
    plan: t.kind === 'lathe' ? PLANS.lathe : PLANS.vmc, planYear: t.kind === 'umc' ? HFO.umc : t.kind === 'vf' ? HFO.vf : HFO.yLathe,
  })
})
add({ name: 'SAW-1 Haas HAB3232 automatic bandsaw', where: 'Machining', placed: '2020-07-01', year: 2020, basis: moved(HAB3232.amount, TOOLS, HAB3232.index, 2020), kw: '5', plan: PLANS.saw })
add({ name: 'WASH-1 Cuda 2530 aqueous parts washer', where: 'Machining', placed: '2020-07-01', year: 2020, basis: CUDA2530.amount, plan: PLANS.washer })
add({ name: 'CMM-1 Zeiss CONTURA coordinate measuring machine', where: 'Machining', placed: cmm.date, year: cmm.year, basis: cmm.amount, plan: PLANS.cmm })
for (let i = 0; i < 14; i++) {
  const year = SPREAD[i % SPREAD.length]
  add({ name: `TIG-${i + 1} Miller Dynasty 400 TIG welder`, where: 'Assembly and test', placed: `${year}-07-01`, year, basis: moved(tig.amount, WELD, tig.year, year), kw: '9.8', plan: PLANS.tig })
}
for (const n of [1, 2]) add({ name: `US-${n} industrial heated ultrasonic cleaning system`, where: 'Assembly and test', placed: sonic.date, year: sonic.year, basis: sonic.amount, plan: PLANS.sonic })
add({ name: 'AIR-1 Quincy QGS-15 rotary screw air compressor', where: 'Plant', placed: comp.date, year: comp.year, basis: comp.amount, kw: '11', plan: PLANS.comp })
add({ name: 'FL-1 Toyota electric forklift', where: 'Plant', placed: lift.date, year: lift.year, basis: lift.amount, plan: PLANS.lift })
for (const r of rows) r.dep = dep7(r.basis, r.year)

// The remainder: the P&L's depreciation less the machines', one line, its basis solved to the cent.
const machines = rows.reduce((a, r) => a.plus(r.dep), D(0))
const remainder = PL_DEPRECIATION.minus(machines)
let basis = cents(remainder.div(A1_7[REPORTING_YEAR - 2021]).times(100))
for (let i = 0; dep7(basis, 2021).cmp(remainder) !== 0; i++) {
  basis = basis.plus(dep7(basis, 2021).lt(remainder) ? '0.01' : '-0.01')
  if (i > 100) throw new Error('no basis gives the remainder to the cent')
}
add({ name: 'OTHER-1 Other depreciable property, not itemised', where: 'Plant', placed: '2021-07-01', year: 2021, basis, plan: null })
rows[rows.length - 1].dep = dep7(basis, 2021)
const total = rows.reduce((a, r) => a.plus(r.dep), D(0))
if (!total.eq(PL_DEPRECIATION)) throw new Error(`the list's depreciation ${total} is not the P&L's ${PL_DEPRECIATION}`)

// ── the workbook ─────────────────────────────────────────────────────────────────────────────────────────────────────
const TAG = `SIMULATED (doc 14 D1, tagged): CC0015 fixed-asset list, fiscal year ${REPORTING_YEAR}. Not a record of the plant. IRS Form 4562's columns for each asset, with where each machine sits, its power and its maintenance plan. The machines are the ones CC0015's routing and payroll imply; their prices are federal purchases (USAspending) or maker list prices moved to the year placed in service by BLS producer price indexes; depreciation is MACRS 7-year by IRS Publication 946; power is the maker's rating x LBNL's average motor load factor; maintenance is the maker's schedule and Haas Factory Outlet's PM price. The last line is what the profit and loss's depreciation holds beyond the machines. Every rule and source is on the Sources tab. Made by lca-v2-harden scripts/corpus/cc0015-asset-list.mjs.`
const HEAD = ['Description of property', 'Location', 'Date placed in service', 'Cost or other basis', 'Recovery period', 'Method', 'Convention', 'Depreciation deduction', 'Rated power (kW)', 'Load factor', "Share of its place's hours", 'Maintenance plan', 'Planned maintenance a year']
const day = (iso) => { const [y, m, d] = iso.split("-").map(Number); return new Date(y, m - 1, d) } // local midnight: the writer stores local time
const aoa = [[TAG], [], HEAD, ...rows.map((r) => [
  r.name, r.where, day(r.placed), r.basis.toNumber(), r.recovery, r.method, r.convention, r.dep.toNumber(),
  r.kw ? Number(r.kw) : null, r.lf ? Number(r.lf) : null, r.share ?? null, r.plan ?? null, r.planYear ? r.planYear.toNumber() : null,
]), ['Total', null, null, cents(rows.reduce((a, r) => a.plus(r.basis), D(0))).toNumber(), null, null, null, total.toNumber()]]
const sheet = XLSX.utils.aoa_to_sheet(aoa, { cellDates: true, dateNF: 'yyyy-mm-dd' })
// The share stays as written (1/22): a spreadsheet would read it as a date.
for (let i = 0; i < rows.length; i++) { const at = XLSX.utils.encode_cell({ r: 3 + i, c: 10 }); if (sheet[at]) sheet[at] = { t: 's', v: String(rows[i].share) } }
for (let i = 0; i <= rows.length; i++) for (const c of [3, 7, 12]) { const at = XLSX.utils.encode_cell({ r: 3 + i, c }); if (sheet[at]) sheet[at].z = '#,##0.00' }

const idx = (s, y) => ppi.year(s, y).toDecimalPlaces(3).toFixed(3)
const SOURCES = [
  'Sources and rules for CC0015-asset-list-simulated.xlsx (SIMULATED, doc 14 D1). Every source read 2026-12-10; saved under corpus/machines-2026-12/.',
  '',
  'THE PLANT\'S OWN FILES',
  `Profit and loss 6200 Depreciation $${PL_DEPRECIATION.toFixed(2)} (CC0015-profit-and-loss-simulated.xlsx): the list ties to it to the cent.`,
  'Machining practical capacity 45,697 h (CC0015-payroll-simulated.xlsx: 57,121 h paid x 80%); production hours 2,125 a year (DOE ITAC CC0015, CC0015-annual-records.xlsx): 45,697 / 2,125 = 21.5, so 22 machine tools at Machining.',
  'Assembly and test routing hours 30,400 a year (CC0015-routing-parts-simulated.xlsx: 45,600 x 20 min + 30,400 x 30 min): 30,400 / 2,125 = 14.3, so 14 TIG welders.',
  'Assumed (no record says): the machine tool mix 4 five-axis, 12 three-axis, 6 lathes; 2 ultrasonic cleaners (one per product); one CMM, bandsaw, parts washer, compressor and forklift.',
  '',
  'PRICES (cost or other basis)',
  `Haas UMC-750: USAspending award ${umc.id}, "${umc.what}", $${umc.amount.toFixed(2)}, signed ${umc.date} (usaspending-5axis/).`,
  `Haas VF-2: USAspending award ${vf2.id}, "${vf2.what}", $${vf2.amount.toFixed(2)}, signed ${vf2.date} (usaspending-3axis/).`,
  `Haas ST-20Y: USAspending award ${st20y.id}, "${st20y.what}", $${st20y.amount.toFixed(2)}, signed ${st20y.date} (usaspending-lathe/).`,
  `Miller Dynasty 400: USAspending award ${tig.id}, "${tig.what}", $${tig.amount.toFixed(2)}, signed ${tig.date} (usaspending-tig/).`,
  `Ultrasonic cleaner: USAspending award ${sonic.id}, "${sonic.what}", $${sonic.amount.toFixed(2)}, signed ${sonic.date} (usaspending-ultrasonic/).`,
  `Zeiss CONTURA: USAspending award ${cmm.id}, "${cmm.what}", $${cmm.amount.toFixed(2)}, signed ${cmm.date} (usaspending-cmm/).`,
  `Quincy QGS-15: USAspending award ${comp.id}, "${comp.what}", $${comp.amount.toFixed(2)}, signed ${comp.date} (usaspending-compressor/).`,
  `Toyota electric forklift: USAspending award ${lift.id}, "${lift.what}", $${lift.amount.toFixed(2)}, signed ${lift.date} (usaspending-forklift/).`,
  'Haas HAB3232 bandsaw: "Starting at 41995 US dollars", https://haascnc.com/machines/shop-equipment/saws/hab3232 (haas-hab3232-bandsaw/).',
  'Cuda 2530 parts washer: $12,660.00, part 1.043-366.0 (460/3), Cuda 2020 distributor price list, effective 1 January 2020 (cuda-partswasher/).',
  'A federal award is its total obligation, which may hold options, installation or training (a tax basis includes installation and freight, Pub 946 chapter 1).',
  `Moved to the year placed in service by BLS PPI annual averages (bls-api/, api.bls.gov v1): WPU1141 metal cutting machine tools ${SPREAD.slice().reverse().map((y) => `${y} ${idx(TOOLS, y)}`).join(', ')}, October 2026 ${HAB3232.index.toFixed(3)}; PCU333992333992 welding and soldering equipment ${SPREAD.slice().reverse().map((y) => `${y} ${idx(WELD, y)}`).join(', ')}, 2024 ${idx(WELD, 2024)}. Price in year y = the price x index(y) / index(its year), to the cent.`,
  '',
  'DEPRECIATION',
  'IRS Publication 946 (2025), Table B-1 asset class 34.0 Manufacture of Fabricated Metal Products: class life 12, GDS 7 years. MACRS GDS 200% declining balance, half-year convention: Table A-1, 7-year, 14.29, 24.49, 17.49, 12.49, 8.93, 8.92, 8.93, 4.46 percent (irs-pub946-tables/p946.pdf).',
  'The special depreciation allowance is taken as elected out (section 168(k)(7)), so each year is the table\'s. Each deduction is the basis x the table\'s percent, to the cent.',
  'Placed in service: machine tools and welders spread over 2017-2023 on 1 July (machine k in 2023 less k mod 7); a one-off purchase on its award date; the bandsaw and parts washer in 2020 (assumed).',
  `OTHER-1: the P&L's $${PL_DEPRECIATION.toFixed(2)} less the machines' $${machines.toFixed(2)} = $${remainder.toFixed(2)}; 7-year property placed in service 1 July 2021 (17.49% in 2023), basis $${basis.toFixed(2)} solved so its deduction is that remainder to the cent. A plant's own list would itemise it; no public record does. At the plant as a whole: its place is not known.`,
  '',
  'POWER',
  'Rated power: the spindle motor, from the maker\'s spec: UMC-750 and VF-2 "Spindle Power 30.0 hp 22.4 kW" (haas-umc750-spec/, haas-vf2-spec/); ST-20 "Spindle Power 20.0 hp 14.9 kW" (haas-st20-spec/; the ST-20Y\'s own page was not read, the ST-20\'s spindle is used); HAB3232 "Saw Blade Motor 6.7 hp 5 kW"; Dynasty 400 "KW 9.8" at 250 A, 100% duty, 460 V (miller-dynasty400-spec/); Quincy QGS-15 "11 kW 15hp" (quincy-qgs15-manual/).',
  'Load factor: LBNL, U.S. Industrial and Commercial Motor System Market Assessment Report Volume 1 (Rao et al., 2021), Figure 55, average motor load factor, industrial sector, by size: 21-50 hp 0.66, 6-20 hp 0.68 (lbnl-msma-vol1/msma-vol1.pdf, page 78; https://motors.lbl.gov/download/report/1). Its load factor is average motor output over rated output.',
  'Share of its place\'s hours: each hour of Machining\'s work runs on one of its 22 machine tools, in equal shares (1/22; the routing names no machine). Kilowatt-hours an hour of the place\'s work = rated kW x load factor x share, added up. The bandsaw, parts washer, CMM, welders, cleaners, compressor and forklift carry no share or no load factor (none published for a welder, cleaner or CMM), so their power is not counted at a step: what they draw stays in the bills the steps do not explain.',
  '',
  'MAINTENANCE',
  'Haas Factory Outlet (HFO Gosiger) preventive maintenance prices, "on-site time for the basic PM inspection only", travel extra: Complex Mills (UMC) $2,795; Small Mills (VF-1 through VF-5, no APC) $1,395; Large Lathe & Y-Axis (any Y-axis lathe) $2,395 (haas-hfo-pm-pricing/; https://www.haascnc.com/HFO/HFO-Haas_Factory_Outlet/Preventive-Maintenance.html). One a year each.',
  'Schedules: Haas RD0080 (VMC) and RD0035 (lathe), Haas HAB schedule, Cuda 2848 manual, Zeiss CONTURA operating instructions, Miller OM-401801B, Quincy QGS instruction book, Toyota maintenance intervals (each in its folder). None of these makers publishes a price: their plans have no cost a year.',
  'For scale only (not used in the list): DOE FEMP O&M Best Practices Guide Release 3.0 (2010) section 5.2 puts the average maintenance program at over 55% reactive, 31% preventive, 12% predictive (doe-femp-om-guide-r3/).',
]
const src = XLSX.utils.aoa_to_sheet(SOURCES.map((s) => [s]))
const wb = XLSX.utils.book_new()
XLSX.utils.book_append_sheet(wb, sheet, 'Asset list')
XLSX.utils.book_append_sheet(wb, src, 'Sources')
fs.writeFileSync(OUT, XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }))
console.log(`${OUT}: ${rows.length} lines; machines $${machines.toFixed(2)}; OTHER-1 $${remainder.toFixed(2)} (basis $${basis.toFixed(2)}); total $${total.toFixed(2)}`)
for (const r of rows) console.log(`  ${r.name} | ${r.where} | ${r.placed} | ${r.basis.toFixed(2)} | ${r.dep.toFixed(2)}${r.planYear ? ` | plan ${r.planYear}` : ''}`)
