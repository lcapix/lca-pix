// T5 Suppliers, by clicks: two new companies ask three suppliers; each supplier sees its own request and nothing else;
// a file and the short calculator come back, one figure is used, and a withdrawn link reads as an unknown one.
//
//   PROMISES_BASE=http://localhost:PORT MAIL_OUTBOX_DIR=... node tests/promises/checks/suppliers.mjs
//
// The hand answer (docs/testing/v2-sprint/T5.md): 12,000 kWh in SRVC, 800 therms of gas, 5,500 kg of hot rolled steel and
// 250 kg of polypropylene for 10,000 pieces is 16,522.60351966732 kg CO2e, 1.652260351966732 a piece. The file is a
// simulated PACT footprint, and says so inside itself: 3.5 kg CO2e per 2 kg, so 1.75 per kg.
import { chromium } from 'playwright'
import { BASE, go, newCred, newPage, saveSite, settle, signUp } from '../lib/browser.mjs'

const POWDER = 'Polyester powder coating', STEEL = 'Steel sheet, 2 mm cold-rolled'
const FILE = Buffer.from(JSON.stringify({
  id: 'd9be4477-e351-45b3-acd9-e1da05e6f633', specVersion: '3.0.0', status: 'Active', created: '2025-06-01T00:00:00Z', companyName: 'SIMULATED Example Metals', companyIds: ['urn:example:metals'],
  productNameCompany: 'SIMULATED powder', productDescription: 'SIMULATED for a test', productIds: ['urn:example:powder'],
  pcf: {
    declaredUnitOfMeasurement: 'kilogram', declaredUnitAmount: '2', productMassPerDeclaredUnit: '2', referencePeriodStart: '2024-01-01T00:00:00Z', referencePeriodEnd: '2025-01-01T00:00:00Z', geographyCountry: 'US',
    pcfExcludingBiogenicUptake: '3.5', pcfIncludingBiogenicUptake: '3.5', fossilGhgEmissions: '3.5', fossilCarbonContent: '0', ipccCharacterizationFactors: ['AR6'], crossSectoralStandards: ['PACT-3.0'], exemptedEmissionsPercent: '0', primaryDataShare: '40', packagingEmissionsIncluded: false,
  },
}))
let failed = 0
const check = (ok, what) => { console.log(`${ok ? 'pass' : 'FAIL'}  ${what}`); if (!ok) failed++ }
const text = (p) => p.locator('body').innerText()
const has = (t, yes, no) => yes.every((w) => t.includes(w)) && !no.some((w) => t.includes(w))

// CHROMIUM_PATH names a browser already on the machine; without it, Playwright's own.
const browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {})
async function company(name) {
  const { page } = await newPage(browser)
  await signUp(page, { name: 'Test Person', company: name }, newCred(`suppliers-${name.split(' ')[0]}`))
  await saveSite(page, { name: `${name} site`, state: 'North Carolina', region: 'SRVC' })
  return page
}
async function ask(page, item, supplier, unit) {
  await go(page, '/w/library')
  await page.getByRole('link', { name: `Ask the supplier of ${item}`, exact: true }).click()
  await page.getByLabel("Supplier's name").fill(supplier)
  if (unit) await page.getByLabel('Figure per').selectOption(unit)
  await page.getByRole('button', { name: 'Make the link' }).click()
  return page.getByLabel(`Link for ${supplier}`).inputValue()
}
async function supplier(link) {
  const { page } = await newPage(browser)
  await page.goto(link)
  await page.getByLabel('Your file').waitFor()
  return page
}
const next = (p) => p.getByRole('button', { name: 'Next question' }).click()
const material = async (p, n, words, kg) => {
  const box = p.getByLabel(`Material ${n}`, { exact: true })
  await box.selectOption({ label: await box.locator('option', { hasText: words }).first().innerText() })
  await p.getByLabel(`Kilograms of material ${n}`).fill(kg)
}

try {
  const a = await company('Alpha Plant'), b = await company('Beta Plant')
  const links = [await ask(a, POWDER, 'First Supplier'), await ask(a, STEEL, 'Second Supplier', 'piece'), await ask(b, POWDER, 'Third Supplier')]
  const [one, two, three] = [await supplier(links[0]), await supplier(links[1]), await supplier(links[2])]
  check(!one.url().includes('#'), 'the link leaves the address bar')
  check(has(await text(one), ['Alpha Plant', POWDER, 'First Supplier'], ['Steel sheet', 'Second', 'Third', 'Beta']), 'the first supplier sees its own request and nothing else')
  check(has(await text(two), ['Alpha Plant', STEEL, 'Second Supplier'], ['powder', 'First', 'Third', 'Beta']), 'the second supplier of the same company sees its own request and nothing else')
  check(has(await text(three), ['Beta Plant', POWDER, 'Third Supplier'], ['Alpha', 'First', 'Second', 'Steel sheet']), "the other company's supplier sees its own request and nothing else")

  await one.getByLabel('Your file').setInputFiles({ name: 'simulated.json', mimeType: 'application/json', buffer: FILE })
  await one.getByRole('button', { name: 'Send the file' }).click()
  await one.getByText('Sent to Alpha Plant').waitFor()

  await two.getByRole('radio', { name: 'Answer a few questions' }).click()
  await two.getByLabel(/^Made from/).fill('10,000'); await next(two)
  await two.getByLabel('Kilowatt hours').fill('12000'); await next(two)
  await two.getByLabel('Grid region').selectOption('SRVC'); await next(two)
  await two.getByLabel('Fuel', { exact: true }).selectOption({ label: 'Natural gas' })
  await two.getByLabel('How much, for this item').fill('800'); await two.getByLabel('Unit on the bill').selectOption('therm'); await next(two)
  await material(two, 1, /hot rolled/i, '5500'); await two.getByRole('button', { name: 'Add a material' }).click(); await material(two, 2, /polypropylene/i, '250'); await next(two)
  await two.getByLabel('Every fuel and every material is listed').selectOption('yes')
  await two.getByRole('button', { name: 'Send my answers' }).click()
  await two.getByText('Sent to Alpha Plant').waitFor()
  const said = await two.getByRole('region', { name: 'What we read' }).innerText()
  check(said.includes('1.652 kg CO2e') && said.includes('16,522.604 kg CO2e'), 'the calculator gives the hand answer')

  await go(a, '/w/library/suppliers')
  check(has(await text(a), ['First Supplier', 'Second Supplier'], ['Third Supplier']), 'a company lists its own requests only')
  await a.getByRole('button', { name: 'First Supplier' }).click()
  const answer = a.getByRole('region', { name: /^Answer of/ })
  await answer.getByText('3.5 kg CO2e').waitFor()
  await go(b, '/w/library')
  const before = await b.getByRole('row', { name: new RegExp(POWDER) }).first().innerText()
  await answer.getByRole('button', { name: 'Use this figure' }).click()
  await a.getByText('now uses this figure').waitFor()
  await go(a, '/w/library'); await go(b, '/w/library')
  check((await a.getByRole('row', { name: new RegExp(POWDER) }).first().innerText()).includes('1.75 / kg'), 'the item carries 3.5 per 2 kg, 1.75 per kg')
  check((await b.getByRole('row', { name: new RegExp(POWDER) }).first().innerText()) === before, "the other company's item is unchanged")

  await go(a, '/w/library/suppliers')
  await a.getByRole('button', { name: 'Second Supplier' }).click()
  await a.getByRole('button', { name: 'Withdraw the request' }).click()
  await a.getByRole('dialog').or(a.getByRole('alertdialog')).getByRole('button', { name: 'Withdraw the request' }).click()
  await a.getByText('Withdrawn. The link').waitFor()
  const { page: unknown } = await newPage(browser)
  await unknown.goto(`${BASE}/supplier#not-a-link`)
  for (const p of [two, one]) await p.reload()
  for (const p of [unknown, two, one]) await p.getByRole('heading', { name: 'This link does not work' }).waitFor()
  const dead = await text(unknown)
  check((await text(two)) === dead && (await text(one)) === dead, 'a withdrawn link and one whose answer was used read as an unknown one')
  await settle(a)
} catch (e) {
  check(false, e.message.split('\n')[0])
} finally {
  await browser.close()
}
process.exitCode = failed ? 1 : 0
