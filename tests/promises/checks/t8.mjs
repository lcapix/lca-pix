// T8 (V2 sprint, a part's weight from its 3D file): from an empty company, by clicks. Simple shapes whose volumes were
// worked out on paper (tests/fixtures/shapes, simulated and saying so inside) are dropped on the Library and on Records; the
// item and the material are picked, the sum is read off the screen, the weight saved and read off the Library's own table;
// a product that uses the item is read before and after. Nothing is ever picked for the person, a weight already there is
// replaced only by their own tick, and each view scrolls to its end on a phone.
//
// With T8_LIST (part, grams published, material published, tab separated) and T8_FILES (a folder with one folder a part)
// it then does the same for real parts (scripts/shapes/fetch-parts.sh fetches the thirty), and writes what the page said
// beside what the maker publishes to T8_OUT. T8_TAKEN adds what a published word is taken as (the start of its line in the
// list, or a name, density and source to type), and T8_BODIES what a body whose own name starts so is made of.
import fs from 'node:fs'
import path from 'node:path'
import { ROOT, dropFiles, go, newCred, openFile, pick, saveSite, screenText, settle, signUp, words } from '../lib/browser.mjs'
import { phoneEnd } from './floor.mjs'
import { RULES } from './p6.mjs'

const SHAPES = path.join(ROOT, 'tests', 'fixtures', 'shapes')
/** What a published word is taken as (docs/testing/v2-sprint/T8-choice.md), by the start of its line in the list. */
const TAKEN = { Aluminum: 'aluminum 6061', Steel: 'low carbon steel 1008', 'Stainless Steel': 'stainless steel 304', 'ABS Plastic': 'ABS', ...JSON.parse(process.env.T8_TAKEN || '{}') }

const BODIES = JSON.parse(process.env.T8_BODIES || '{}')

const card = (page) => page.getByTestId('shape-card')
const panel = (page) => page.getByTestId('part-shape')
async function addItem(page, name) {
  await page.getByPlaceholder('Name', { exact: true }).fill(name)
  await page.locator('form').filter({ hasText: 'Add an item the company buys' }).locator('select').selectOption('part')
  await page.getByRole('button', { name: 'Add it' }).click()
  await page.getByRole('status').filter({ hasText: `${name} added to the Library.` }).waitFor({ timeout: 60000 })
}
/** A file dropped on the Library's card through its own chooser; what the card then says. */
async function dropOn3d(page, file) {
  const [chooser] = await Promise.all([page.waitForEvent('filechooser', { timeout: 45000 }), card(page).getByText('Drop a STEP file here, or click.').click()])
  await chooser.setFiles(file)
  await Promise.race([card(page).locator('strong').getByText(path.basename(file), { exact: true }).waitFor({ timeout: 120000 }), card(page).getByRole('alert').first().waitFor({ timeout: 120000 })])
  if (!(await card(page).getByRole('alert').count())) await panel(page).waitFor({ timeout: 60000 })
  await settle(page, 200)
}
/** What the Library's table says an item weighs. */
async function libraryWeight(page, name) {
  const row = page.getByRole('row').filter({ has: page.getByRole('cell', { name, exact: true }) }).filter({ hasText: /kg a piece|Weigh it from/ }).first()
  return words(await row.innerText().catch(() => ''))
}
/** A material picked in the list, or one of the person's own typed. */
async function sayMaterial(page, box, said) {
  if (typeof said === 'string') return pick(box, said)
  await pick(box, 'Another material')
  await panel(page).getByLabel('Its name').fill(said.name)
  await panel(page).getByLabel('Density, in g/cm³').fill(said.density)
  await panel(page).getByLabel('Where the density comes from').fill(said.source)
}
const kgIn = (t) => t.match(/([\d.]+) kg a piece/)?.[1] ?? null

export default async function t8({ page, r }) {
  const tag = `PROMISE_T8_${Date.now().toString(36).toUpperCase()}`
  await signUp(page, { name: `${tag} check`, company: `${tag} shop` }, newCred(tag))
  await saveSite(page, { name: 'Parts shop', state: 'North Carolina', region: 'SRVC' })

  if (process.env.T8_ONLY !== 'list') await simple(page, r)
  if (process.env.T8_LIST) await list(page, r)
}

async function simple(page, r) {
  await go(page, '/w/library')
  await addItem(page, 'Drilled block')
  r.check('an item with no weight offers to be weighed from a 3D file', /Weigh it from a 3D file/.test(await libraryWeight(page, 'Drilled block')))
  await page.getByRole('button', { name: 'Weigh Drilled block from a 3D file' }).click()
  await dropOn3d(page, path.join(SHAPES, 'drilled-block-mm.step'))
  const item = panel(page).getByLabel('Which item is this?'), made = panel(page).getByLabel('What is it made of?'), save = panel(page).getByRole('button', { name: 'Save this weight' })
  r.check('the item whose row was pressed is the one chosen', (await item.locator('option:checked').innerText()) === 'Drilled block')
  r.check('no material is filled in, and nothing can be saved until one is picked', (await made.inputValue()) === '' && (await save.isDisabled()) && /Say what it is made of/.test(await panel(page).innerText()))
  r.check('no weight is shown before the material is picked', !(await panel(page).getByTestId('part-shape-grams').count()))
  r.check('the file says it is simulated, and so does the screen', /simulated, not a real part/.test(await panel(page).innerText()))
  await pick(made, 'aluminum 6061')
  const sum = words(await panel(page).getByTestId('part-shape-sum').innerText())
  // 60 x 40 x 10 less a hole 12 across: 24,000 - 360 pi = 22,869.03 mm3; x 2.70 g/cm3 = 61.746 g.
  r.check('the sum on the screen is the one worked on paper', /22\.869 cm³ x 2\.70 g\/cm³ \(aluminum 6061\) = 61\.75 g/.test(sum) && /One piece weighs 61\.75 g/.test(sum), { screen: sum, hand: '22.869 cm³ x 2.70 = 61.75 g' })
  r.check('the density says where it comes from', /2\.70 g\/cm³, from PNNL-15870 Rev\. 2/.test(words(await panel(page).innerText())))
  await r.shot(page, 't8-library')
  await save.click()
  await panel(page).getByRole('status').filter({ hasText: 'Saved. Drilled block weighs 0.061746 kg a piece' }).waitFor({ timeout: 60000 }); await settle(page, 800)
  const at = await libraryWeight(page, 'Drilled block')
  r.check('the Library says the weight and where it came from', at.includes('0.061746 kg a piece') && at.includes('Weight from a 3D file, drilled-block-mm.step: 22.869 cm³ x 2.70 g/cm³ (aluminum 6061, PNNL-15870 Rev. 2)'), { screen: at.slice(0, 260) })

  // The same item again, from Records, with a part of several bodies: the weight there is shown and kept until it is ticked.
  await dropFiles(page, [path.join(SHAPES, 'plate-and-pins-mm.step')])
  const pane = await openFile(page, 'plate-and-pins-mm.step')
  const read = words(await pane.innerText())
  r.check('Records says what the file is and what it waits for', /Read as 3D part \(STEP\): say which item it is and what it is made of\. 4 bodies, 25\.696 cm³ in all, drawn in millimeters/.test(read), { screen: read.slice(0, 220) })
  await pick(panel(page).getByLabel('Which item is this?'), 'Drilled block')
  // A file of several bodies asks whether they are one material: neither is picked, and no material is offered before.
  const kinds = await panel(page).getByRole('radio').evaluateAll((l) => l.map((x) => x.getAttribute('aria-checked')))
  r.check('a file of several bodies asks whether it is all one material, and takes neither answer for granted', kinds.length === 2 && kinds.every((x) => x === 'false') && !(await panel(page).getByLabel('What is it made of?').count()) && /This file holds 4 bodies\. Is all of it one material\?/.test(words(await panel(page).innerText())) && /Say whether it is all one material/.test(await panel(page).innerText()), { screen: words(await panel(page).getByTestId('part-shape-bodies').innerText()) })
  await panel(page).getByRole('radio', { name: 'Not all the same' }).click()
  const bodies = panel(page).locator('select').filter({ has: page.locator('option', { hasText: 'Choose the material' }) }), n = await bodies.count()
  for (let i = 0; i < n; i++) {
    const label = words(await bodies.nth(i).evaluate((e) => e.closest('label').firstChild.textContent))
    await pick(bodies.nth(i), / 24 cm³/.test(label) ? 'aluminum 6061' : 'low carbon steel 1008')
  }
  // The plate 24 cm3 x 2.70 = 64.80 g; three pins pi x 3^2 x 20 = 1.6965 cm3 x 7.872 = 13.35 g; 78.15 g.
  const two = words(await panel(page).getByTestId('part-shape-sum').innerText())
  r.check('bodies of two materials add up as on paper', /24 cm³ x 2\.70 .*= 64\.80? g/.test(two) && /1\.696 cm³ x 7\.872 .*= 13\.35 g/.test(two) && /One piece weighs 78\.15 g/.test(two), { screen: two, hand: '64.80 + 13.35 = 78.15 g' })
  const was = words(await panel(page).getByTestId('part-shape-was').innerText())
  r.check('the weight already there and the difference are both shown', /already weighs 0\.061746 kg .*This file makes it 0\.078155 kg, 26\.6% more/.test(was), { screen: was })
  const again = panel(page).getByRole('button', { name: 'Save this weight' })
  r.check('it cannot be saved over the one there until the person says so', await again.isDisabled())
  await r.shot(page, 't8-records')
  await phone(page, r, 'Records with the 3D file open')
  await panel(page).getByLabel('Replace the weight there with this one').check()
  await again.click()
  await panel(page).getByRole('status').filter({ hasText: 'Saved.' }).waitFor({ timeout: 60000 }); await settle(page, 800)
  await go(page, '/w/library')
  r.check('the Library has the new weight', kgIn(await libraryWeight(page, 'Drilled block')) === '0.078155', { screen: await libraryWeight(page, 'Drilled block') })

  const zip = path.join(path.dirname(process.env.T8_OUT || path.join(ROOT, 'tests', 'promises', 'out', 'x')), 'part.zip')
  fs.mkdirSync(path.dirname(zip), { recursive: true }); fs.writeFileSync(zip, Buffer.from('504b0506000000000000000000000000000000000000', 'hex'))
  await dropOn3d(page, zip)
  r.check('a zip is told to be unzipped, and is not kept', /part\.zip is not a STEP file, so it was not kept\. Unzip it/.test(await card(page).innerText()), { screen: words(await card(page).getByRole('alert').innerText()) })
  await card(page).getByRole('button', { name: 'Close' }).click()

  await card(page).getByLabel('Or one kept before').selectOption({ label: 'plate-and-pins-mm.step' })
  await panel(page).waitFor(); await settle(page, 500)
  await phone(page, r, 'the Library with the 3D file open')
  const text = await screenText(page), hits = RULES.flatMap(([rule, re]) => [...text.matchAll(re)].map((m) => `${rule}: ${words(text.slice(Math.max(0, m.index - 40), m.index + 40))}`))
  r.check('the words scan\'s rules hold with every fold open', !hits.length, { detail: hits.slice(0, 6).join(' | ') || undefined })
  r.check('no em dash on the card', !/\u2014/.test(await card(page).innerText()))
}

async function phone(page, r, what) {
  const p = await phoneEnd(page)
  r.check(`${what} scrolls to its end on a phone`, !!p && p.end <= p.bar && p.out <= 0, { screen: p ? `ends at ${p.end}, the bar starts at ${p.bar}, ${p.out} px cut off at the side` : 'not measured' })
}

/** Real parts, each by clicks: an item added, its file dropped, its published material picked, saved, read off the table. */
async function list(page, r) {
  const rows = fs.readFileSync(process.env.T8_LIST, 'utf8').trim().split('\n').slice(1).map((l) => l.split('\t'))
  const out = [['part', 'material published', 'taken as', 'g published', 'g on the page', 'difference %', 'what the page said'].join('\t')]
  let within = 0
  await go(page, '/w/library')
  for (const [part, published, material] of rows) {
    const dir = path.join(process.env.T8_FILES, part), file = path.join(dir, fs.readdirSync(dir).find((f) => /\.(step|stp)$/i.test(f)))
    let page_g = null, said = ''
    try {
      await addItem(page, `Part ${part}`)
      await dropOn3d(page, file)
      const refused = card(page).getByRole('alert')
      if (await refused.count()) { said = words(await refused.first().innerText()); await card(page).getByRole('button', { name: 'Close' }).click() }
      else if (!(await panel(page).getByLabel('Which item is this?').count())) said = words(await panel(page).innerText())
      else {
        await panel(page).getByLabel('Which item is this?').selectOption({ label: `Part ${part}` })
        const each = panel(page).getByRole('radio', { name: 'Not all the same' })
        if (Object.keys(BODIES).length && (await each.count())) {
          await each.click()
          const boxes = panel(page).locator('select').filter({ has: page.locator('option', { hasText: 'Choose the material' }) })
          for (let i = 0; i < (await boxes.count()); i++) {
            const label = await boxes.nth(i).evaluate((e) => e.closest('label').firstChild.textContent)
            await pick(boxes.nth(i), BODIES[Object.keys(BODIES).find((k) => label.includes(`, ${k}`))] ?? TAKEN[material])
          }
        } else {
          // The maker's page names one material for the whole, so that is what a person reading it says (T8-choice.md).
          if (await each.count()) await panel(page).getByRole('radio', { name: 'All one material' }).click()
          await sayMaterial(page, panel(page).getByLabel('What is it made of?'), TAKEN[material])
        }
        await panel(page).getByRole('button', { name: 'Save this weight' }).click()
        await panel(page).getByRole('status').filter({ hasText: `Part ${part} weighs` }).waitFor({ timeout: 60000 }); await settle(page, 300)
        said = await libraryWeight(page, `Part ${part}`)
        page_g = kgIn(said) == null ? null : Number(kgIn(said)) * 1000
      }
    } catch (e) { said = `the click path broke: ${words(String(e.message)).slice(0, 200)}`; await go(page, '/w/library') }
    const diff = page_g == null ? null : (page_g / Number(published) - 1) * 100
    if (diff != null && Math.abs(diff) <= 5) within++
    out.push([part, material, TAKEN[material].name ?? TAKEN[material], published, page_g == null ? 'none' : page_g.toFixed(3), diff == null ? '' : diff.toFixed(1), said].join('\t'))
    r.log(`${part}: ${published} g published, ${page_g == null ? `no weight (${said.slice(0, 120)})` : `${page_g.toFixed(2)} g on the page, ${diff.toFixed(1)}%`}`)
    if (process.env.T8_OUT) fs.writeFileSync(process.env.T8_OUT, out.join('\n') + '\n')
  }
  r.check(`${within} of ${rows.length} within 5% of the published weight`, within >= Math.ceil(rows.length * 0.9), { screen: `${within} of ${rows.length}`, hand: `at least ${Math.ceil(rows.length * 0.9)}` })
  await r.shot(page, 't8-list')
}
