// The base plant CC0015 from an empty company (doc 17 §5), as R5 and R5a built it: the plant's four files and its
// profit and loss and payroll (SIMULATED under D1, tagged in each file) dropped on Records, both products "From BOMs and
// routings", the Library, the map's line and five drivers, then Pools: each file's proposals confirmed and each proposed
// practical capacity used.
//
//   mode 'clicks'  (before a release) every step by the screen's own buttons, the Library included.
//   mode 'routes'  (per change, T2) sign-up and site by clicks, then the same steps through the real HTTP routes the
//                  screens call (/api/w, /api/w/plant-map), signed in as the person. Never a library function, never SQL.
import path from 'node:path'
import { CORPUS, VENDOR, dropFiles, go, newCred, ok, pick, said, saveSite, settle, signUp, upload, workFile } from '../lib/browser.mjs'
import { P1, P2 } from '../lib/hand.mjs'

const DIR = path.join(CORPUS, 'base-plant-cc0015')
export const FILES = ['CC0015-bills-monthly-simulated.xlsx', 'CC0015-recommendations.xlsx', 'CC0015-production-simulated.xlsx', 'CC0015-routing-parts-simulated.xlsx', 'CC0015-profit-and-loss-simulated.xlsx', 'CC0015-payroll-simulated.xlsx']
export const BOOK = 'CC0015-routing-parts-simulated.xlsx'
export const SITE = { name: 'ITAC CC0015', state: 'North Carolina', region: 'SRVC' }
const SIMSRC = 'SIMULATED: CC0015 FY2023 kWh x MECS 2018 NAICS 332'
const DRIVERS = [
  { place: 'Machining', label: 'Machine power', basis: ['per hour of a step here', 'hour'], item: ['Electricity', 'electricity'], quantity: '43.4', unit: 'kWh', source: `${SIMSRC} machine drive 51/124, over 18,240 machining hours`, kind: 'simulated' },
  { place: 'Machining', label: 'Machinist', basis: ['per hour of a step here', 'hour'], amount: '26.38', source: 'BLS OEWS May 2025, North Carolina, machinists (51-4041), mean hourly', kind: 'published', year: '2025' },
  { place: 'Assembly and test', label: 'Assembler', basis: ['per hour of a step here', 'hour'], amount: '20.71', source: 'BLS OEWS May 2025, North Carolina, assemblers and fabricators (51-2090), mean hourly', kind: 'published', year: '2025' },
  { place: 'site', label: 'Lighting', basis: ['per year, standing (no step)', 'year'], item: ['Electricity', 'electricity'], quantity: '201887', unit: 'kWh', source: `${SIMSRC} lighting 13/124`, kind: 'simulated' },
  { place: 'site', label: 'Space heating', basis: ['per year, standing (no step)', 'year'], item: ['Natural gas', 'gas'], quantity: '2081.75', unit: 'MMBtu', source: 'SIMULATED: CC0015 FY2023 MMBtu x MECS 2018 NAICS 332 HVAC 31/124', kind: 'simulated' },
]
const ELEC = ['0.0727', 'kWh', 'CC0015 FY2023 record: $140,048.17 / 1,925,687 kWh']
const GAS = ['12.26', 'MMBtu', 'CC0015 FY2023 record: $102,130 / 8,327 MMBtu']
const GAS_FACTOR = { value: '53.1143', perUnit: 'MMBtu', source: 'EPA GHG Emission Factors Hub, Jan 2025, Table 1 natural gas, AR6', year: '2025', geography: 'US', kind: 'secondary' }
const whole = (x) => Number(x).toLocaleString('en-US')

export async function buildCC0015(page, { mode, tag, r }) {
  const log = (s) => r.log(s)
  // 1. An empty company and its site, always by the screens.
  await signUp(page, { name: `${tag} check`, company: `${tag} base plant CC0015` }, newCred(`${tag}_${Date.now().toString(36).toUpperCase()}`))
  log('signed up a new company (emailed link, second factor)')
  await saveSite(page, SITE)
  log('site saved: North Carolina, SRVC')
  if (mode === 'clicks') await byClicks(page, log)
  else await byRoutes(page, log)
  const list = (await ok(page, 'GET', '/products')).products
  const id = Object.fromEntries(list.map((p) => [p.name, p.id]))
  if (!id[P1] || !id[P2]) throw new Error(`the base plant has no ${!id[P1] ? P1 : P2}: ${list.map((p) => p.name).join(', ')}`)
  return { id }
}

// ---------- by clicks (the release run) ----------
async function byClicks(page, log) {
  await dropFiles(page, FILES.map((f) => path.join(DIR, f)))
  log(`dropped ${FILES.length} files on Records`)
  for (const f of (await ok(page, 'GET', '/files')).files) await workFile(page, f.name, { log: (s) => log(`records: ${s}`) })

  await go(page, '/w/products'); await settle(page, 1500)
  await page.getByRole('button', { name: 'From BOMs and routings' }).click()
  const ways = page.getByTestId('product-ways')
  await pick(ways.getByLabel('BOMs (with a product column)'), `${BOOK} › Parts.csv`)
  await pick(ways.getByLabel('Operations (optional)'), `${BOOK} › Routing.csv`)
  await ways.getByRole('button', { name: 'Make the product' }).click()
  await page.getByText('2 products').first().waitFor({ timeout: 120000 })
  await settle(page, 1500)
  log('products: both made from the plant\'s own sheet')

  await go(page, '/w/library')
  const priceItem = page.getByLabel('Item for the price')
  await priceItem.waitFor({ timeout: 60000 })
  await settle(page, 1000)
  if (!(await priceItem.locator('option').allInnerTexts()).some((o) => /^Natural gas\b/.test(o.trim()))) {
    const add = page.locator('form', { hasText: 'Add an item the company buys' })
    await add.getByPlaceholder('Name').fill('Natural gas')
    await add.locator('select').selectOption('energy')
    await add.getByRole('button', { name: 'Add it' }).click()
    await said(page, 'Natural gas added to the Library.')
    await settle(page, 800)
  }
  for (const [item, [value, per, source]] of [['Electricity', ELEC], ['Natural gas', GAS]]) {
    await pick(page.getByLabel('Item for the price'), item)
    await page.getByLabel('Price ($)').fill(value)
    await page.getByLabel('Price per unit').fill(per)
    await page.getByLabel('Where the price comes from').fill(source)
    await page.getByRole('button', { name: 'Save the rate' }).click()
    await said(page, `Rate ${value} per ${per} set`)
    await settle(page, 800)
  }
  await pick(page.getByLabel('Item for the factor'), 'Natural gas')
  await page.getByLabel('Factor (kg CO2e)').fill(GAS_FACTOR.value)
  await page.getByLabel('Factor per unit').fill(GAS_FACTOR.perUnit)
  await page.getByLabel('Primary or secondary').selectOption(GAS_FACTOR.kind)
  await page.getByLabel('Where the factor holds').fill(GAS_FACTOR.geography)
  await page.getByLabel("Year of the factor's source").fill(GAS_FACTOR.year)
  await page.getByLabel('Where the factor comes from').fill(GAS_FACTOR.source)
  await page.getByRole('button', { name: 'Save the factor' }).click()
  await said(page, `Factor ${GAS_FACTOR.value} kg CO2e per MMBtu set`)
  await settle(page, 800)
  await page.getByRole('button', { name: 'Use the first match for all 3 items whose material is stated' }).click()
  await said(page, '3 suggested datasets used')
  await settle(page, 1000)
  log('library: two prices, the gas factor and the three suggested datasets, by its buttons')

  await go(page, '/w/site/plant')
  await page.getByTestId('add-place').waitFor({ timeout: 60000 })
  await settle(page, 1000)
  await addPlace(page, 'Filter line', 'Line')
  for (const n of ['Machining', 'Assembly and test']) {
    await pickPlace(page, n)
    const edit = page.getByTestId('place-edit')
    await edit.getByLabel('It is a').selectOption('operation')
    await edit.getByLabel('Under').selectOption({ label: 'Filter line' })
    await edit.getByRole('button', { name: 'Save changes' }).click()
    await said(page, `${n} is changed.`)
    await settle(page, 800)
  }
  for (const d of DRIVERS) await setDriverByClicks(page, d)
  log('map: Filter line, its two operations and five drivers, by clicks')

  const pools = await ok(page, 'GET', '/plant-map/pools')
  for (const f of pools.files) {
    const card = page.getByTestId('pool-file').filter({ hasText: f.name }).first()
    await card.getByRole('button', { name: 'Confirm the proposals' }).click()
    await said(page, `${f.name}: proposals confirmed.`)
    await settle(page, 1500)
  }
  for (const p of pools.proposals) {
    const row = page.getByTestId('capacity-proposals').locator('div').filter({ hasText: `${p.place}: practical capacity` }).last()
    await row.getByRole('button', { name: 'Use it' }).click()
    await said(page, `${p.place}'s practical capacity is ${whole(p.hours)} h a year.`)
    await settle(page, 1500)
  }
  log('pools: each file\'s proposals confirmed and each proposed capacity used, by clicks')
}

export async function pickPlace(page, name) {
  const list = page.getByRole('list', { name: 'Places on the map' })
  const btn = name === 'site' ? list.getByRole('button').first() : page.getByTestId('plant-place-row').filter({ hasText: name }).first()
  if ((await btn.getAttribute('aria-pressed')) !== 'true') await btn.click()
  await page.getByTestId('set-driver').waitFor({ timeout: 30000 })
}
async function addPlace(page, name, kind) {
  const box = page.getByTestId('add-place')
  if ((await box.getAttribute('open')) === null) await box.locator('summary').first().click()
  await box.getByRole('textbox', { name: 'Name', exact: true }).fill(name)
  await box.getByLabel('It is a').selectOption({ label: kind })
  await box.getByRole('button', { name: 'Save place' }).click()
  await said(page, `${name} is on the map.`)
  await settle(page, 500)
}
async function setDriverByClicks(page, d) {
  await pickPlace(page, d.place)
  const box = page.getByTestId('set-driver')
  await box.getByRole('textbox', { name: 'Name', exact: true }).fill(d.label)
  await box.getByLabel('Basis').selectOption({ label: d.basis[0] })
  await box.getByLabel('It is').selectOption({ value: d.item ? 'resource' : 'rate' })
  if (d.item) {
    const sel = box.getByLabel('Item')
    const value = await sel.locator('option').evaluateAll((os, n) => os.find((o) => o.textContent.startsWith(n))?.value ?? null, d.item[0])
    if (!value) throw new Error(`no Library item ${d.item[0]} in the driver's list`)
    await sel.selectOption(value)
    await box.getByRole('textbox', { name: 'How much', exact: true }).fill(d.quantity)
    await box.getByRole('textbox', { name: 'Unit', exact: true }).fill(d.unit)
  } else {
    await box.getByRole('textbox', { name: 'Rate', exact: true }).fill(d.amount)
  }
  await box.getByRole('textbox', { name: 'Where it comes from', exact: true }).fill(d.source)
  await box.getByLabel('Kind').selectOption({ value: d.kind })
  if (d.year) await box.getByRole('textbox', { name: 'Year', exact: true }).fill(d.year)
  await box.getByRole('button', { name: 'Save driver' }).click()
  await said(page, `${d.label} is set at ${d.place === 'site' ? SITE.name : d.place}.`)
  await settle(page, 500)
}

// ---------- through the real routes (per change) ----------
async function byRoutes(page, log) {
  for (const f of FILES) await upload(page, path.join(DIR, f))
  log(`uploaded ${FILES.length} files to /api/w/files`)
  // Each file answered as proposed (what "Confirm the reading" and "Confirm as read" send), then the bills posted.
  for (let pass = 0; pass < 3; pass++) {
    for (const f of (await ok(page, 'GET', '/files')).files) {
      const one = await ok(page, 'GET', `/files/${f.id}`)
      if (one.result?.asked?.length) await ok(page, 'POST', `/files/${f.id}/answers`, { answers: Object.fromEntries(one.result.asked.map((q) => [q.code, q.proposed])) })
    }
  }
  const files = (await ok(page, 'GET', '/files')).files
  const bills = files.find((f) => f.name.startsWith(FILES[0]))
  if (!bills) throw new Error('the monthly bills are not on Records')
  if (bills.stage !== 'in the numbers') await ok(page, 'POST', `/files/${bills.id}/post`, { vendor: VENDOR })
  log('records: every file answered as proposed; the bills posted')

  const tab = (t) => files.find((f) => f.name === `${BOOK} › ${t}.csv`)?.id
  await ok(page, 'POST', '/products', { from: 'odoo', boms: tab('Parts'), operations: tab('Routing') })
  log('products: both made from the plant\'s own sheet')

  const gas = (await ok(page, 'POST', '/library/items', { name: 'Natural gas', category: 'energy' })).item
  await ok(page, 'POST', '/library/price', { itemId: 'electricity', value: ELEC[0], perUnit: ELEC[1], source: ELEC[2] })
  await ok(page, 'POST', '/library/price', { itemId: gas.id, value: GAS[0], perUnit: GAS[1], source: GAS[2] })
  await ok(page, 'POST', '/library/cited-factor', { itemId: gas.id, ...GAS_FACTOR })
  const lib = await ok(page, 'GET', '/library')
  const open = (lib.suggestions ?? []).filter((s) => s.dataset && s.status === 'held').map((s) => s.itemId)
  if (open.length !== 3) throw new Error(`the Library suggests ${open.length} datasets, not 3`)
  await ok(page, 'POST', '/library/suggestion', { itemIds: open, use: true })
  log('library: two prices, the gas factor and the three suggested datasets')

  const map = await ok(page, 'GET', '/plant-map')
  const places = map.plant.places
  const placeId = (n) => places.find((p) => p.name === n)?.id
  const line = (await mapOk(page, 'POST', '/places', { name: 'Filter line', kind: 'line' }))
  const lineId = line.made ?? line.id ?? (await ok(page, 'GET', '/plant-map')).plant.places.find((p) => p.name === 'Filter line')?.id
  for (const n of ['Machining', 'Assembly and test']) await mapOk(page, 'POST', `/places/${placeId(n)}`, { kind: 'operation', parentId: lineId })
  const site = places.find((p) => p.kind === 'site')
  for (const d of DRIVERS) {
    const at = d.place === 'site' ? site.id : placeId(d.place)
    await mapOk(page, 'POST', `/places/${at}/drivers`, {
      basis: d.basis[1], label: d.label, itemId: d.item ? (d.item[1] === 'gas' ? gas.id : d.item[1]) : null,
      quantity: d.quantity, unit: d.unit, amount: d.amount, currency: d.amount ? 'USD' : undefined, source: d.source, sourceKind: d.kind, sourceYear: d.year ? Number(d.year) : undefined,
    })
  }
  log('map: Filter line, its two operations and five drivers')

  const pools = await mapOk(page, 'GET', '/pools')
  for (const f of pools.files) await mapOk(page, 'POST', `/pools/${f.documentId}/confirm`, {})
  for (const p of pools.proposals) await mapOk(page, 'POST', `/places/${p.placeId}/capacity`, { hours: p.hours, source: p.source })
  log('pools: each file\'s proposals confirmed and each proposed capacity used')
}

async function mapOk(page, method, p, body) {
  const r = await page.evaluate(async ({ method, p, body }) => {
    const res = await fetch('/api/w/plant-map' + p, { method, headers: body ? { 'content-type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined })
    return { status: res.status, json: await res.json().catch(() => null) }
  }, { method, p, body })
  if (r.status !== 200) throw new Error(`${method} /plant-map${p}: ${r.status} ${JSON.stringify(r.json).slice(0, 300)}`)
  return r.json
}
export { mapOk }
