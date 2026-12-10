#!/usr/bin/env node
/**
 * CC0015's base-case documents (doc 14, the version approved 2026-12-10, item 3): the records a small plant keeps beside
 * its profit and loss, so the plant's costs can come from its own records. Every file is SIMULATED (doc 14 D1) and says
 * so inside itself, with its sources; every figure is either the plant's own file (the simulated P&L, production log and
 * routing-parts workbook in corpus/base-plant-cc0015/) or a cited published source. Nothing else is filled in.
 *
 *   a) CC0015-purchases-2023-simulated.xlsx: the year's supplier bills, one row a bill line (date, bill number, vendor,
 *      account, item, description, quantity, unit, rate, amount), as a small plant's books export them. Its lines add to
 *      the P&L's materials accounts (5000, 5010, 5020) to the cent. The parts on the routing's parts list are bought in
 *      kg, production x the parts list, at published 2023 US unit values; the rest of account 5000 (what the parts list
 *      does not name) is split by the Census 2022 materials consumed by machine shops (NAICS 332710), by kind.
 *   b) Four quarterly EPA e-Manifests (the e-Manifest system's own JSON, as its Get Manifest service returns a signed one)
 *      for the plant's one hazardous waste stream, spent degreasing solvent (D001), and the hauler's four invoices (PDF)
 *      that price them: transport and disposal per 55-gallon drum, and EPA's e-Manifest user fee.
 *   c) Twelve monthly water and wastewater bills (PDF) priced on Fayetteville Public Works Commission's (NC) published
 *      non-residential inside-city tariff, on the median water use per employee of the plant's ITAC peers.
 *
 *   ANSWERS_CORPUS_DIR=/path/to/corpus node scripts/corpus/cc0015-base-docs.mjs [--out DIR]
 *
 * New files only: the base plant's folder is shared, so a file already there is never changed. If one exists the script
 * says which and stops before writing anything. --out writes elsewhere (a scratch folder, to look before keeping).
 */
import XLSX from 'xlsx'
import PDFDocument from 'pdfkit'
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { execFileSync } from 'node:child_process'

const CORPUS = path.resolve(process.env.ANSWERS_CORPUS_DIR ?? path.join(process.cwd(), '..', 'corpus'))
const PLANT = path.join(CORPUS, 'base-plant-cc0015')
const outAt = process.argv.indexOf('--out')
const OUT = outAt > 0 ? path.resolve(process.argv[outAt + 1]) : PLANT
const at = (...p) => path.join(CORPUS, ...p)

// ── Sources, each as the file and place it is read from ─────────────────────────────────────────────────────────────

const SRC = {
  pl: 'base-plant-cc0015/CC0015-profit-and-loss-simulated.xlsx',
  production: 'base-plant-cc0015/CC0015-production-simulated.xlsx',
  parts: 'base-plant-cc0015/CC0015-routing-parts-simulated.xlsx',
  itac: 'itac/ITAC_Database_20260830.xlsx',
  census: 'census-matfuel-2022/EC2231MATFUEL.zip',
  usitc: 'prices-2023/usitc-pub5560-aluminum-extrusions/pub5560.pdf',
  mesh: 'prices-2023/uncomtrade-us-imports-2023/us-imports-2023-hs731414.json',
  box: 'prices-2023/uncomtrade-us-imports-2023/us-imports-2023-hs481910.json',
  waterOld: 'water-tariff-fayetteville-pwc/Water-Abstract-FY2023-C2M-Rate-Codes.pdf',
  sewerOld: 'water-tariff-fayetteville-pwc/Wastewater-Abstract-FY2023-C2M-Rate-Codes.pdf',
  waterNew: 'water-tariff-fayetteville-pwc/R.C.9-NON-RES-WATER-SVC-INSIDE-CITY-_-May-2023.pdf',
  sewerNew: 'water-tariff-fayetteville-pwc/R.D.4-NON-RES-SS-SVC-INSIDE-CITY-_-May-2023.pdf',
  regs: 'water-tariff-fayetteville-pwc/rates-service-regulations-charges-july23.pdf',
  fees: 'epa-emanifest-fees/e-manifest-user-fees.html',
  notebook: 'epa-sector-notebook-fabmet/fabmetsn.pdf',
  emanifest: 'e-manifest/Scenario-1-emanifest-save-valid-Full-Electronic-example.json',
}

// USITC Pub. 5560 (Aluminum Extrusions from China, ..., final, Dec 2024), Table III-9, page III-30: US producers' US
// shipments of aluminum extrusions in 2023, 1,200,168 short tons worth $6,822,601 thousand.
const USITC_2023 = { shortTons: 1200168, dollarsThousand: 6822601 }
const SHORT_TON_KG = 907.18474
// EPA e-Manifest user fees (the page in SOURCES): electronic manifest, FY2022/2023 (1 Oct 2021 to 30 Sep 2023) $8.00;
// FY2024/2025 (manifests on or after 1 Oct 2023) $6.00.
const EMANIFEST_FEE = (shipped) => (shipped < '2023-10-01' ? 8 : 6)
// Fayetteville PWC non-residential inside-city water and wastewater, 2" meter (the meter size is this file's choice, D1).
// Usage in micro-dollars a gallon (so a charge is exact in whole numbers): $3.12 and $6.31 per thousand gallons from
// 1 July 2022 (FY2023 abstracts), $0.00335 and $0.00716 a gallon from schedules WCI Rev. 18 and SS-5 Rev. 13 (all charges
// effective 1 May 2023), which PWC's April 2023 bill insert says apply "on bills rendered on or after May 1, 2023": each
// bill here is dated 3 days after its period, so March's (3 April) is on the old rates and April's (3 May) on the new.
// Basic facilities and utility line relocation rider a month.
const TARIFF = {
  before: { from: 'rates effective July 1, 2022', water: { bfc: 8620, ulr: 1060, usage: 3120 }, sewer: { bfc: 8620, ulr: 530, usage: 6310 }, cite: `${SRC.waterOld}; ${SRC.sewerOld}` },
  after: { from: 'schedules WCI Rev. 18 and SS-5 Rev. 13, for service from April 2023', water: { bfc: 9160, ulr: 2120, usage: 3350 }, sewer: { bfc: 9590, ulr: 1060, usage: 7160 }, cite: `${SRC.waterNew}; ${SRC.sewerNew}` },
}
const METER = '2 inch'
// One 55-gallon drum of spent solvent, transported and disposed: DOE ITAC SD0640 (NAICS 332710, CA, FY2023), W3
// hazardous liquid waste 660 gal for $18,000: $27.2727 a gallon, $1,500.00 a 55-gallon drum.
const DRUM_GAL = 55

// ── Reading helpers ─────────────────────────────────────────────────────────────────────────────────────────────────

const sheetRows = (file, sheet) => {
  const wb = XLSX.read(fs.readFileSync(at(file)), { dense: true, sheets: sheet ? [sheet] : undefined })
  return XLSX.utils.sheet_to_json(wb.Sheets[sheet ?? wb.SheetNames[0]], { header: 1, defval: null, raw: true })
}
const cents = (x) => Math.round(x * 100)
const usd = (c) => (c / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const sha = (buf) => crypto.createHash('sha256').update(buf).digest('hex')
const fail = (msg) => { console.error(`STOP: ${msg}`); process.exit(1) }
const check = (ok, said) => { console.log(`${ok ? 'TIES ' : 'FAILS'} ${said}`); if (!ok) process.exitCode = 1 }
const MONTH = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
const dayCount = (y, m) => new Date(Date.UTC(y, m, 0)).getUTCDate()
const isoDay = (y, m, d) => `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`
const words = (iso) => `${MONTH[Number(iso.slice(5, 7)) - 1]} ${Number(iso.slice(8, 10))}, ${iso.slice(0, 4)}`
const addDays = (iso, n) => new Date(Date.parse(`${iso}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10)
const serial = (iso) => (Date.parse(`${iso}T00:00:00Z`) - Date.UTC(1899, 11, 30)) / 86400000

// ── The plant's own files ───────────────────────────────────────────────────────────────────────────────────────────

const pl = new Map(sheetRows(SRC.pl).filter((r) => /^\d{4}$/.test(String(r[0] ?? ''))).map((r) => [String(r[0]), { name: String(r[1]), cents: cents(Number(r[3])) }]))
const made = sheetRows(SRC.production).filter((r, i) => i > 2 && r[0] && Number.isFinite(Number(r[2]))).map((r) => ({ product: String(r[0]), year: Number(r[1]), pieces: Number(r[2]) }))
const partRows = sheetRows(SRC.parts, 'Parts').filter((r, i) => i > 2 && r[0] && r[1])
const YEAR = made[0].year
if (made.some((m) => m.year !== YEAR) || YEAR !== 2023) fail(`the production log is not one year 2023: ${JSON.stringify(made)}`)
// Each part's year, in kg: pieces made x kg a piece, summed over the products that use it.
const partKg = new Map()
for (const r of partRows) {
  const m = made.find((x) => x.product === r[0])
  if (!m) fail(`the parts list names ${r[0]}, which the production log does not`)
  if (String(r[3]) !== 'kg') fail(`${r[1]} is in ${r[3]}, not kg`)
  const name = String(r[1])
  const p = partKg.get(name) ?? { kg: 0, uses: [] }
  p.kg = Math.round((p.kg + m.pieces * Number(r[2])) * 1000) / 1000
  p.uses.push(`${m.pieces.toLocaleString('en-US')} x ${r[2]} kg (${m.product})`)
  partKg.set(name, p)
}

// ── Published prices for the parts list (2023, US) ──────────────────────────────────────────────────────────────────

const comtrade = (file) => {
  const r = JSON.parse(fs.readFileSync(at(file), 'utf8')).data[0]
  if (r.period !== '2023' || r.reporterCode !== 842 || r.flowCode !== 'M') fail(`${file} is not US imports for 2023`)
  return { kg: r.netWgt, cif: r.primaryValue, code: r.cmdCode }
}
const mesh = comtrade(SRC.mesh), box = comtrade(SRC.box)
const rate4 = (x) => Math.round(x * 10000) / 10000
const PRICES = {
  'Aluminium frame stock': {
    rate: rate4((USITC_2023.dollarsThousand * 1000) / (USITC_2023.shortTons * SHORT_TON_KG)),
    vendor: 'Aluminium supplier (simulated)', code: 'ALU',
    cite: `USITC Pub. 5560, Table III-9 (p. III-30): US producers' US shipments of aluminum extrusions 2023, $${USITC_2023.dollarsThousand.toLocaleString('en-US')} thousand / ${USITC_2023.shortTons.toLocaleString('en-US')} short tons`,
  },
  'Stainless 304 mesh stock': {
    rate: rate4(mesh.cif / mesh.kg), vendor: 'Wire cloth supplier (simulated)', code: 'WIR',
    cite: `UN Comtrade, US imports 2023, HS ${mesh.code} (woven stainless steel wire cloth), $${mesh.cif.toLocaleString('en-US')} CIF / ${mesh.kg.toLocaleString('en-US')} kg`,
  },
  'Corrugated box': {
    rate: rate4(box.cif / box.kg), vendor: 'Box maker (simulated)', code: 'BOX',
    cite: `UN Comtrade, US imports 2023, HS ${box.code} (cartons and boxes of corrugated paper), $${box.cif.toLocaleString('en-US')} CIF / ${Number(box.kg.toFixed(3)).toLocaleString('en-US')} kg`,
  },
}
for (const name of partKg.keys()) if (!PRICES[name]) fail(`no cited price for the part ${name}`)

// ── The rest of account 5000: Census 2022 materials consumed by machine shops, by kind ──────────────────────────────

const census = execFileSync('unzip', ['-p', at(SRC.census), 'EC2231MATFUEL.dat']).toString('latin1').split(/\r?\n/)
const head = census[0].replace(/^#/, '').split('|')
const ci = (k) => head.indexOf(k)
// Materials (M), every kind but the total (00772000) and "not specified by kind" (00971000), which is spread over the
// kinds in proportion, as a share of what the kinds do say.
const KINDS = census.slice(1).map((l) => l.split('|')).filter((r) => r[ci('NAICS2022')] === '332710' && r[ci('M_FI')] === 'M' && !['00772000', '00971000'].includes(r[ci('MATFUEL')]) && Number(r[ci('MATFUELCOST')]) > 0 && !r[ci('MATFUELCOST_F')])
  .map((r) => ({ code: r[ci('MATFUEL')], label: r[ci('PROD_LABEL')], k: Number(r[ci('MATFUELCOST')]) }))
const ITEM = {
  '00970099': ['Other materials, parts, containers and supplies', 'Industrial supplies distributor (simulated)', 'IND'],
  '33100025': ['Steel structural shapes', 'Steel service centre (simulated)', 'STL'],
  '33110090': ['Iron and steel shapes, other', 'Steel service centre (simulated)', 'STL'],
  '33120007': ['Steel bar and plate', 'Steel service centre (simulated)', 'STL'],
  '33120073': ['Steel sheet and strip', 'Steel service centre (simulated)', 'STL'],
  '33131020': ['Aluminium shapes, other', 'Aluminium supplier (simulated)', 'ALU'],
  '33131040': ['Aluminium rod, bar and pipe', 'Aluminium supplier (simulated)', 'ALU'],
  '33131501': ['Aluminium sheet and plate', 'Aluminium supplier (simulated)', 'ALU'],
  '33141000': ['Other nonferrous shapes and wire', 'Nonferrous metals supplier (simulated)', 'NFM'],
  '33142040': ['Copper and brass rod and bar', 'Nonferrous metals supplier (simulated)', 'NFM'],
  '33151000': ['Iron and steel castings', 'Foundry (simulated)', 'FDY'],
  '33152300': ['Nonferrous castings', 'Foundry (simulated)', 'FDY'],
  '33152401': ['Aluminium castings', 'Foundry (simulated)', 'FDY'],
  '33200091': ['Fabricated metal parts, other', 'Metal fabricator (simulated)', 'FAB'],
  '33211000': ['Forgings', 'Forge (simulated)', 'FRG'],
  '33272203': ['Bolts, nuts, screws and washers', 'Fastener distributor (simulated)', 'FST'],
  '33351505': ['Cutting tools and machine tool accessories', 'Tooling distributor (simulated)', 'TLG'],
}
for (const k of KINDS) if (!ITEM[k.code]) fail(`Census kind ${k.code} (${k.label}) has no item name here`)

/** Split a sum in cents by weights, largest remainder: the parts add up to the sum exactly. */
const apportion = (totalCents, weights) => {
  const all = weights.reduce((a, b) => a + b, 0)
  const raw = weights.map((w) => (totalCents * w) / all)
  const out = raw.map(Math.floor)
  let left = totalCents - out.reduce((a, b) => a + b, 0)
  raw.map((x, i) => [x - Math.floor(x), i]).sort((a, b) => b[0] - a[0] || a[1] - b[1]).forEach(([, i]) => { if (left > 0) { out[i]++; left-- } })
  return out
}
/** A year in twelve months: equal twelfths, December takes what is left (cents, or whole units of a quantity). */
const twelfths = (total) => { const m = Math.floor(total / 12); return [...Array(11).fill(m), total - 11 * m] }

// ── a) The purchases ledger ─────────────────────────────────────────────────────────────────────────────────────────

const lines = []
const vendorDay = new Map()
const billDay = (vendor) => { if (!vendorDay.has(vendor)) vendorDay.set(vendor, 3 + 2 * vendorDay.size); return Math.min(vendorDay.get(vendor), 28) }
const code = new Map()
const addLine = (month, vendor, vcode, account, item, description, qty, unit, rate, amountCents) => {
  code.set(vendor, vcode)
  const date = isoDay(YEAR, month, billDay(vendor))
  lines.push({ date, bill: `${vcode}-${String(YEAR).slice(2)}${String(month).padStart(2, '0')}`, vendor, account, item, description, qty, unit, rate, cents: amountCents })
}
// The parts list, in kg: whole kg a month, December takes the rest.
let partsCents = 0
for (const [name, p] of partKg) {
  const pr = PRICES[name]
  if (!Number.isInteger(p.kg)) fail(`${name}: ${p.kg} kg a year is not whole kg`)
  twelfths(p.kg).forEach((kg, i) => {
    const c = Math.round(kg * pr.rate * 100)
    partsCents += c
    addLine(i + 1, pr.vendor, pr.code, '5000', name, `On the parts list: bought by weight at ${pr.rate.toFixed(4)} $/kg (${pr.cite})`, kg, 'kg', pr.rate, c)
  })
}
const acct5000 = pl.get('5000').cents
const restCents = acct5000 - partsCents
if (restCents <= 0) fail('the parts list costs more than account 5000')
const shares = apportion(restCents, KINDS.map((k) => k.k))
const kindsSum = KINDS.reduce((a, k) => a + k.k, 0)
KINDS.forEach((k, i) => {
  const [item, vendor, vcode] = ITEM[k.code]
  twelfths(shares[i]).forEach((c, m) => addLine(m + 1, vendor, vcode, '5000', item, `Not on the parts list: ${(100 * k.k / kindsSum).toFixed(2)}% of account 5000's rest, Census 2022 NAICS 332710 materials consumed, kind ${k.code} (${k.label})`, null, null, null, c))
})
for (const [acct, item, vendor, vcode] of [['5010', 'Goods bought for resale', 'Resale goods supplier (simulated)', 'RSL'], ['5020', 'Contract work done by others', 'Contract shop (simulated)', 'CTR']]) {
  twelfths(pl.get(acct).cents).forEach((c, m) => addLine(m + 1, vendor, vcode, acct, item, `Account ${acct} (${pl.get(acct).name}) in the profit and loss, a twelfth a month`, null, null, null, c))
}
lines.sort((a, b) => a.date.localeCompare(b.date) || a.bill.localeCompare(b.bill) || (a.qty == null) - (b.qty == null))

const ledgerTag = `SIMULATED (doc 14 D1, tagged): CC0015 purchases, fiscal year ${YEAR}, one row a supplier bill line. Not a record of the plant: no public record gives its bills. `
  + `Its lines add to the profit and loss's accounts 5000, 5010 and 5020 to the cent (${SRC.pl}). `
  + `The parts on the routing's parts list are bought in kg, pieces made (${SRC.production}) x kg a piece (${SRC.parts}, sheet Parts), at published 2023 US unit values: `
  + Object.entries(PRICES).map(([n, p]) => `${n} ${p.rate.toFixed(4)} $/kg (${p.cite})`).join('; ') + '. '
  + `The rest of account 5000 is split by the kinds of materials machine shops consumed in 2022 (Census Economic Census EC2231MATFUEL, NAICS 332710; the part not specified by kind spread in proportion), ${SRC.census}. `
  + 'Accounts 5010 and 5020 are as the profit and loss gives them. Each line is a twelfth of its year (whole kg, or cents), December takes the rest. Vendors are named by what they sell, never a real company. '
  + 'Made by scripts/corpus/cc0015-base-docs.mjs.'
const HEAD = ['Date', 'Bill no.', 'Vendor', 'Account', 'Account name', 'Item', 'Description', 'Quantity', 'Unit', 'Rate', 'Amount']
const aoa = [[ledgerTag], [], HEAD, ...lines.map((l) => [
  { t: 'n', v: serial(l.date), z: 'yyyy-mm-dd' }, l.bill, l.vendor, l.account, pl.get(l.account).name, l.item, l.description,
  l.qty ?? null, l.unit ?? null, l.rate ?? null, { t: 'n', v: l.cents / 100, z: '#,##0.00' },
])]
const totalCents = lines.reduce((a, l) => a + l.cents, 0)
aoa.push([null, null, 'Total', null, null, null, null, null, null, null, { t: 'n', v: totalCents / 100, z: '#,##0.00' }])
const ws = XLSX.utils.aoa_to_sheet(aoa)
ws['!cols'] = [12, 10, 38, 8, 40, 42, 80, 10, 6, 8, 14].map((wch) => ({ wch }))
const wb = XLSX.utils.book_new()
XLSX.utils.book_append_sheet(wb, ws, 'Purchases')
const files = new Map()
files.set(`CC0015-purchases-${YEAR}-simulated.xlsx`, XLSX.write(wb, { type: 'buffer', bookType: 'xlsx', compression: true }))

console.log(`\na) Purchases ${YEAR}: ${lines.length} bill lines, ${new Set(lines.map((l) => l.bill)).size} bills, ${new Set(lines.map((l) => l.vendor)).size} vendors`)
for (const [name, p] of partKg) {
  const ls = lines.filter((l) => l.item === name)
  const kg = ls.reduce((a, l) => a + l.qty, 0)
  check(kg === p.kg, `${name}: ${kg.toLocaleString('en-US')} kg bought = ${p.uses.join(' + ')} = ${p.kg.toLocaleString('en-US')} kg; $${usd(ls.reduce((a, l) => a + l.cents, 0))} at ${PRICES[name].rate.toFixed(4)} $/kg`)
}
console.log(`      parts list $${usd(partsCents)} = ${(100 * partsCents / acct5000).toFixed(2)}% of account 5000 ($${usd(acct5000)}); the rest $${usd(restCents)} by ${KINDS.length} Census kinds`)
for (const acct of ['5000', '5010', '5020']) {
  const got = lines.filter((l) => l.account === acct).reduce((a, l) => a + l.cents, 0)
  check(got === pl.get(acct).cents, `account ${acct}: lines $${usd(got)} = P&L $${usd(pl.get(acct).cents)}`)
}
check(totalCents === pl.get('5000').cents + pl.get('5010').cents + pl.get('5020').cents, `all lines $${usd(totalCents)} = 5000 + 5010 + 5020`)

// ── b) Hazardous waste: four e-Manifests and the hauler's four invoices ─────────────────────────────────────────────

const itacRows = sheetRows(SRC.itac, 'ASSESS')
const ih = itacRows[0]
const icol = (k) => ih.indexOf(k)
const plant = itacRows.find((r) => r[icol('ID')] === 'CC0015')
const peerRow = itacRows.find((r) => r[icol('ID')] === 'SD0640')
if (!plant || !peerRow) fail('CC0015 or SD0640 is not in the ITAC workbook')
const employees = Number(plant[icol('EMPLOYEES')])
const w3 = { gal: Number(peerRow[icol('W3_plant_usage')]), dollars: Number(peerRow[icol('W3_plant_cost')]), employees: Number(peerRow[icol('EMPLOYEES')]), naics: String(peerRow[icol('NAICS')]), fy: peerRow[icol('FY')] }
const perDrumCents = Math.round((w3.dollars / w3.gal) * DRUM_GAL * 100)
check(perDrumCents === 150000, `SD0640 W3 $${w3.dollars.toLocaleString('en-US')} / ${w3.gal} gal x ${DRUM_GAL} gal = $${usd(perDrumCents)} a drum`)
// The year's spent solvent, scaled from SD0640 by employees (inferred): whole drums shipped, the rest stays on site.
const yearGal = (w3.gal * employees) / w3.employees
const drums = Math.floor(yearGal / DRUM_GAL)
const byQuarter = [Math.ceil(drums / 4), Math.floor(drums / 4), Math.ceil(drums / 4), drums - 2 * Math.ceil(drums / 4) - Math.floor(drums / 4)]
const SHIPPED = ['2023-03-15', '2023-06-14', '2023-09-13', '2023-12-13']
const GEN = { id: 'NCSIMCC00015', name: 'CC0015 machine shop (simulated)' }, HAUL = { id: 'NCSIMHAUL001', name: 'Hazardous waste hauler (simulated)' }, TSDF = { id: 'NCSIMTSDF001', name: 'Solvent recycler (simulated)' }
const wasteTag = (q, n) => `SIMULATED (doc 14 D1, tagged): CC0015's hazardous waste, ${YEAR} quarter ${q}. Not a record of the plant. Machine shops degrease with solvents and ship the spent solvent as ignitable waste (EPA Sector Notebook, Profile of the Fabricated Metal Products Industry, EPA/310-R-95-007, Exhibit 15, ${SRC.notebook}). `
  + `The year's amount is DOE ITAC SD0640's (NAICS ${w3.naics}, FY${w3.fy}) hazardous liquid waste, ${w3.gal} gal for ${w3.employees} employees, scaled to CC0015's ${employees} (ITAC ASSESS, ${SRC.itac}): ${yearGal.toFixed(1)} gal, shipped as ${drums} full 55-gallon drums over four quarters; this one ships ${n}. `
  + `Site IDs, names and the tracking number are made up for the simulation (the tracking number's format is EPA's). Shape: EPA's own e-Manifest example, ${SRC.emanifest}. Made by scripts/corpus/cc0015-base-docs.mjs.`
let haulCents = 0
const manifestOut = []
byQuarter.forEach((n, i) => {
  const q = i + 1
  const tracking = `00001523${q}ELC`.padStart(12, '0')
  const shipped = SHIPPED[i], received = addDays(shipped, 1)
  const site = (s, extra = {}) => ({ epaSiteId: s.id, name: s.name, ...extra })
  const manifest = {
    manifestTrackingNumber: tracking, status: 'Signed', submissionType: 'FullElectronic', signatureStatus: true, originType: 'Web',
    shippedDate: `${shipped}T14:00:00.000+0000`, receivedDate: `${received}T15:00:00.000+0000`, certifiedDate: `${received}T15:30:00.000+0000`,
    generator: site(GEN, { siteType: 'Generator' }), transporters: [site(HAUL, { siteType: 'Transporter', order: 1 })], designatedFacility: site(TSDF, { siteType: 'Tsdf' }),
    wastes: [{
      dotHazardous: true, epaWaste: true,
      dotInformation: { idNumber: { code: 'UN1268' }, printedDotInformation: 'UN1268, Waste Petroleum distillates, n.o.s., 3, III' },
      quantity: { containerNumber: n, containerType: { code: 'DM', description: 'Metal drums, barrels, kegs' }, quantity: n * DRUM_GAL, unitOfMeasurement: { code: 'G', description: 'Gallons' } },
      hazardousWaste: { federalWasteCodes: [{ code: 'D001', description: 'IGNITABLE WASTE' }], tsdfStateWasteCodes: [], generatorStateWasteCodes: [] },
      additionalInfo: { comments: [], handlingInstructions: 'Spent degreasing solvent from parts cleaning.' },
      lineNumber: 1, br: false, managementMethod: { code: 'H020', description: 'SOLVENTS RECOVERY' }, pcb: false,
      discrepancyResidueInfo: { wasteQuantity: false, wasteType: false, residue: false },
    }],
    additionalInfo: { comments: [], handlingInstructions: wasteTag(q, `${n} drums, ${n * DRUM_GAL} gal`) },
    rejection: false, discrepancy: false, residue: false, import: false,
  }
  manifestOut.push({ q, tracking, shipped, n })
  files.set(`CC0015-waste-manifest-${YEAR}-Q${q}-simulated.json`, Buffer.from(`${JSON.stringify(manifest, null, 2)}\n`))
  const fee = EMANIFEST_FEE(shipped) * 100
  const disposal = n * perDrumCents
  haulCents += disposal + fee
  files.set(`CC0015-waste-invoice-${YEAR}-Q${q}-simulated.pdf`, haulerInvoice({ q, n, shipped, tracking, disposal, fee }))
})
console.log(`\nb) Waste ${YEAR}: ${yearGal.toFixed(1)} gal of spent solvent (SD0640 ${w3.gal} gal x ${employees}/${w3.employees}), ${drums} drums shipped ${byQuarter.join(' + ')}, ${drums * DRUM_GAL} gal; ${(yearGal - drums * DRUM_GAL).toFixed(1)} gal left on site at year end`)
for (const m of manifestOut) console.log(`      Q${m.q}: manifest ${m.tracking}, shipped ${m.shipped}, ${m.n} drums ${m.n * DRUM_GAL} gal; invoice $${usd(m.n * perDrumCents + EMANIFEST_FEE(m.shipped) * 100)}`)
check(haulCents <= pl.get('6130').cents, `hauler invoices $${usd(haulCents)} sit inside account 6130 ${pl.get('6130').name} $${usd(pl.get('6130').cents)} (the rest is ordinary refuse)`)

function haulerInvoice({ q, n, shipped, tracking, disposal, fee }) {
  const number = `HW-${YEAR}-Q${q}`
  const issued = addDays(shipped, 16)
  const tag = `SIMULATED (doc 14 D1, tagged): a hauler's bill for CC0015's spent solvent, ${YEAR} quarter ${q}. Not a record of the plant. `
    + `Transport and disposal at $${usd(perDrumCents)} a 55-gallon drum: DOE ITAC SD0640 (NAICS ${w3.naics}, FY${w3.fy}) hazardous liquid waste, $${w3.dollars.toLocaleString('en-US')} for ${w3.gal} gal (${SRC.itac}). `
    + `EPA e-Manifest user fee for an electronic manifest, $${usd(fee)} (${shipped < '2023-10-01' ? 'FY2022/2023' : 'FY2024/2025'}; ${SRC.fees}), passed on by the hauler. The hauler, its site ID and the number are made up. Made by scripts/corpus/cc0015-base-docs.mjs.`
  return pdf((doc) => {
    small(doc, tag)
    doc.font('Helvetica-Bold').fontSize(16).text('INVOICE', 40, 120)
    let y = 150
    const pair = (label, value) => { doc.font('Helvetica').fontSize(10).text(label, 40, y, { lineBreak: false }); doc.text(value, 190, y, { lineBreak: false }); y += 16 }
    pair('From:', `${HAUL.name}, EPA ID ${HAUL.id}`)
    pair('Bill to:', `${GEN.name}, EPA ID ${GEN.id}`)
    pair('Invoice number:', number)
    pair('Invoice date:', words(issued))
    pair('Manifest tracking number:', tracking)
    pair('Date shipped:', words(shipped))
    pair('Terms:', 'Net 30')
    y += 14
    const cols = { d: 40, q: 330, p: 400, t: 490 }
    doc.font('Helvetica-Bold').fontSize(10)
    doc.text('Description', cols.d, y, { lineBreak: false }); doc.text('Quantity', cols.q, y, { lineBreak: false }); doc.text('Unit price', cols.p, y, { lineBreak: false }); doc.text('Total', cols.t, y, { lineBreak: false })
    y += 18
    doc.font('Helvetica').fontSize(10)
    const row = (d, qty, price, total) => {
      doc.text(d, cols.d, y, { lineBreak: false }); doc.text(String(qty), cols.q, y, { lineBreak: false }); doc.text(usd(price), cols.p, y, { lineBreak: false }); doc.text(usd(total), cols.t, y, { lineBreak: false }); y += 16
    }
    row('Transport and disposal, spent solvent D001, per 55-gal drum', n, perDrumCents, disposal)
    row('EPA e-Manifest user fee, electronic manifest', 1, fee, fee)
    y += 8
    doc.text('Subtotal', cols.p, y, { lineBreak: false }); doc.text(usd(disposal + fee), cols.t, y, { lineBreak: false }); y += 16
    doc.font('Helvetica-Bold').text('Amount due', cols.p, y, { lineBreak: false }); doc.text(`$${usd(disposal + fee)}`, cols.t, y, { lineBreak: false })
    doc.font('Helvetica').fontSize(8).text('All amounts in US dollars.', 40, y + 40)
  })
}

// ── c) Water and wastewater: twelve monthly bills ───────────────────────────────────────────────────────────────────

// The plant's year of water: the median water used per employee by its ITAC peers (NAICS 332710 records that state W0,
// thousand gallons a year), x its employees. The ITAC record of CC0015 gives no water.
const peers = itacRows.slice(1).filter((r) => String(r[icol('NAICS')]) === '332710' && Number(r[icol('W0_plant_usage')]) > 0 && Number(r[icol('EMPLOYEES')]) > 0)
  .map((r) => ({ id: r[icol('ID')], tgal: Number(r[icol('W0_plant_usage')]), employees: Number(r[icol('EMPLOYEES')]) }))
  .map((p) => ({ ...p, per: p.tgal / p.employees })).sort((a, b) => a.per - b.per || String(a.id).localeCompare(String(b.id)))
if (peers.length % 2 !== 1) fail(`${peers.length} peers: the median would be an average of two; say which`)
const median = peers[(peers.length - 1) / 2]
const yearGallons = Math.round(median.per * employees * 1000)
const daysInYear = Array.from({ length: 12 }, (_, i) => dayCount(YEAR, i + 1)).reduce((a, b) => a + b, 0)
const byMonth = Array.from({ length: 12 }, (_, i) => Math.round((yearGallons * dayCount(YEAR, i + 1)) / daysInYear))
byMonth[11] = yearGallons - byMonth.slice(0, 11).reduce((a, b) => a + b, 0)
const UTILITY = 'Fayetteville Public Works Commission'
let read = 4183000 // the meter's first read: a made-up start; every later read adds the month's gallons
let waterCents = 0
const waterOut = []
byMonth.forEach((gal, i) => {
  const m = i + 1
  const start = isoDay(YEAR, m, 1), end = isoDay(YEAR, m, dayCount(YEAR, m))
  const billed = addDays(end, 3)
  const t = m <= 3 ? TARIFF.before : TARIFF.after
  const usage = (u) => Math.round((gal * u) / 10000)
  const charges = [
    ['Water basic facilities charge, 2 inch meter', null, null, t.water.bfc],
    ['Water utility line relocation rider, 2 inch', null, null, t.water.ulr],
    ['Water usage, non-residential inside city', gal, t.water.usage, usage(t.water.usage)],
    ['Wastewater basic facilities charge, 2 inch meter', null, null, t.sewer.bfc],
    ['Wastewater utility line relocation rider, 2 inch', null, null, t.sewer.ulr],
    ['Wastewater usage, non-residential inside city', gal, t.sewer.usage, usage(t.sewer.usage)],
  ]
  const total = charges.reduce((a, c) => a + c[3], 0)
  waterCents += total
  const prev = read
  read += gal
  waterOut.push({ m, gal, total })
  files.set(`CC0015-water-sewer-bill-${YEAR}-${String(m).padStart(2, '0')}-simulated.pdf`, waterBill({ m, start, end, billed, gal, prev, curr: read, charges, total, t }))
})
console.log(`\nc) Water ${YEAR}: ${yearGallons.toLocaleString('en-US')} gal = median ITAC NAICS 332710 peer ${median.id} ${median.tgal} thousand gal / ${median.employees} employees (${peers.length} peers state water) x ${employees} employees`)
for (const w of waterOut) console.log(`      ${MONTH[w.m - 1].slice(0, 3)}: ${w.gal.toLocaleString('en-US')} gal, bill $${usd(w.total)}`)
check(byMonth.reduce((a, b) => a + b, 0) === yearGallons, `twelve bills' gallons ${byMonth.reduce((a, b) => a + b, 0).toLocaleString('en-US')} = the year's ${yearGallons.toLocaleString('en-US')}`)
console.log(`      water and wastewater $${usd(waterCents)} for the year (the P&L has no water account: in 6190 Other expenses, inferred)`)

function waterBill({ m, start, end, billed, gal, prev, curr, charges, total, t }) {
  const due = addDays(billed, 22)
  const tag = `SIMULATED (doc 14 D1, tagged): CC0015's water and wastewater for ${MONTH[m - 1]} ${YEAR}. Not a bill of the plant: the ITAC record (ASSESS row of CC0015, ${SRC.itac}) gives no water and no town. `
    + `Gallons: the median water use per employee of the ${peers.length} NAICS 332710 ITAC records that state it (W0; ${median.id}, ${median.tgal} thousand gal for ${median.employees} employees), x CC0015's ${employees}, split over the year by days in the month. `
    + `Priced on ${UTILITY}'s (NC) published non-residential inside-city tariff, ${t.from} (${t.cite}); billed monthly as its service regulations say (${SRC.regs}). The 2 inch meter, the town, the account, meter and bill numbers and the meter reads are this simulation's choices. Made by scripts/corpus/cc0015-base-docs.mjs.`
  return pdf((doc) => {
    small(doc, tag)
    doc.font('Helvetica-Bold').fontSize(16).text('Water and wastewater bill', 40, 130)
    let y = 160
    const pair = (label, value) => { doc.font('Helvetica').fontSize(10).text(label, 40, y, { lineBreak: false }); doc.text(value, 190, y, { lineBreak: false }); y += 16 }
    pair('Utility:', UTILITY)
    pair('Customer:', GEN.name)
    pair('Service address:', 'Fayetteville, NC (simulated)')
    pair('Account number:', 'SIM-0015-W')
    pair('Bill number:', `W-0015-${String(YEAR).slice(2)}${String(m).padStart(2, '0')}`)
    pair('Bill date:', words(billed))
    pair('Service period:', `${words(start)} to ${words(end)}`)
    pair('Meter number:', 'SIM-0015-2IN')
    pair('Meter size:', METER)
    pair('Previous read:', `${prev.toLocaleString('en-US')} gal`)
    pair('Current read:', `${curr.toLocaleString('en-US')} gal`)
    y += 14
    const cols = { d: 40, g: 330, r: 400, a: 490 }
    doc.font('Helvetica-Bold').fontSize(10)
    doc.text('Description', cols.d, y, { lineBreak: false }); doc.text('Gallons', cols.g, y, { lineBreak: false }); doc.text('Rate', cols.r, y, { lineBreak: false }); doc.text('Amount', cols.a, y, { lineBreak: false })
    y += 18
    doc.font('Helvetica').fontSize(10)
    for (const [d, g, rate, c] of charges) {
      doc.text(d, cols.d, y, { lineBreak: false })
      if (g != null) { doc.text(g.toLocaleString('en-US'), cols.g, y, { lineBreak: false }); doc.text((rate / 1e6).toFixed(5), cols.r, y, { lineBreak: false }) }
      doc.text(usd(c), cols.a, y, { lineBreak: false })
      y += 16
    }
    y += 8
    doc.text('Total current charges', cols.d, y, { lineBreak: false }); doc.text(usd(total), cols.a, y, { lineBreak: false }); y += 16
    doc.font('Helvetica-Bold').text('Amount due', cols.d, y, { lineBreak: false }); doc.text(`$${usd(total)}`, cols.a, y, { lineBreak: false }); y += 16
    doc.font('Helvetica').text('Due date:', cols.d, y, { lineBreak: false }); doc.text(words(due), cols.a - 60, y, { lineBreak: false })
    doc.fontSize(8).text('Amounts in US dollars. Usage rates are dollars a gallon.', 40, y + 40)
  })
}

// ── PDFs: no logo, no colour; the SIMULATED tag on top in small type ───────────────────────────────────────────────

function small(doc, text) { doc.font('Helvetica').fontSize(7).text(text, 40, 36, { width: 530 }) }
function pdf(draw) {
  const doc = new PDFDocument({ size: 'LETTER', margin: 36, info: { Title: 'SIMULATED (doc 14 D1)', Producer: 'scripts/corpus/cc0015-base-docs.mjs', Creator: 'scripts/corpus/cc0015-base-docs.mjs', CreationDate: new Date(Date.UTC(2026, 11, 10)) } })
  const parts = []
  doc.on('data', (b) => parts.push(b))
  const done = new Promise((res) => doc.on('end', () => res(Buffer.concat(parts))))
  draw(doc)
  doc.end()
  return done
}

// ── Write: new files only ───────────────────────────────────────────────────────────────────────────────────────────

const written = []
const there = [...files.keys()].filter((n) => fs.existsSync(path.join(OUT, n)))
if (there.length) fail(`${there.length} file(s) already in ${OUT}, never changed here: ${there.join(', ')}`)
fs.mkdirSync(OUT, { recursive: true })
for (const [name, v] of files) {
  const buf = Buffer.isBuffer(v) ? v : await v
  fs.writeFileSync(path.join(OUT, name), buf)
  written.push([name, buf.length, sha(buf)])
}
console.log(`\nWritten to ${OUT}:`)
for (const [n, b, h] of written) console.log(`  ${n}  ${b} bytes  sha256 ${h}`)
