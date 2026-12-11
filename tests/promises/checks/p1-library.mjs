// P1, its second journey (doc 17 §3): a product a person builds by clicks from the Library, not from a file. Products'
// "New product", one step, one Library input, Save, then its Recipe tab. b9750a7 fixed this journey: every product
// built this way said "cannot be exploded", because its parts are Library items its model does not list.
import { go, settle, words } from '../lib/browser.mjs'
import { cell, tablesWith } from '../lib/screen.mjs'

const NAME = 'Built from the Library'
const STEP = 'Cut'
const QTY = '2'

export async function libraryProduct({ page, r }) {
  await go(page, '/w/products')
  await settle(page, 1000)
  await page.getByRole('button', { name: 'New product', exact: true }).click()
  const ways = page.getByTestId('product-ways')
  await ways.getByRole('textbox', { name: 'Name' }).fill(NAME)
  await ways.getByRole('button', { name: 'Make the product' }).click()
  const link = page.getByRole('link', { name: NAME, exact: true })
  await link.waitFor({ timeout: 60000 })
  await link.click()
  await page.waitForURL(/\/w\/products\/[^/?]+/, { timeout: 60000 })
  await settle(page, 1500)

  // One step, by the form under "Add an operation".
  const form = page.getByRole('heading', { name: 'Add an operation' }).locator('xpath=following-sibling::div[1]')
  await form.getByRole('textbox', { name: 'Name' }).fill(STEP)
  await form.getByRole('button', { name: 'Add', exact: true }).click()
  const box = page.getByTestId('as-made-step').filter({ hasText: STEP }).first()
  await box.waitFor({ timeout: 60000 })
  await box.click()
  const panel = page.getByTestId('operation-editor')
  await panel.waitFor({ timeout: 30000 })

  // One Library input: the first item the Library offers, at the unit it carries.
  await panel.getByRole('button', { name: '+ Add an input from the Library' }).click()
  const select = panel.getByRole('combobox', { name: 'Library item' })
  const options = (await select.locator('option').allTextContents()).map((t) => t.trim()).filter((t) => t && t !== 'Choose an item')
  if (!options.length) throw new Error('the Library offers no item to add')
  const item = options[0]
  await select.selectOption({ label: item })
  await panel.getByRole('textbox', { name: 'How much' }).fill(QTY)
  const unit = (await panel.getByRole('textbox', { name: 'Unit' }).inputValue()).trim()
  await panel.getByRole('button', { name: 'Add', exact: true }).click()
  const bar = page.getByTestId('draft-bar')
  await bar.waitFor({ timeout: 30000 })
  await bar.getByRole('button', { name: /^Save/ }).click()
  await bar.waitFor({ state: 'detached', timeout: 60000 })
  await settle(page, 1000)
  r.log(`${NAME}: step ${STEP}, ${QTY} ${unit} of ${item} from the Library, saved`)

  await page.getByRole('tab', { name: /^Recipe/ }).click()
  await settle(page, 800)
  const said = words(await page.getByRole('main').innerText())
  r.check(`${NAME}: the Recipe tab explodes`, !/cannot be exploded/i.test(said), { screen: said.match(/[^.]*cannot be exploded[^.]*/i)?.[0] })
  const recipe = (await tablesWith(page, 'Component', 'Quantity', 'Unit'))[0] ?? []
  const got = recipe.map((x) => `${cell(x, 'Component')} ${cell(x, 'Quantity')} ${cell(x, 'Unit')}`)
  r.check(`${NAME}: Recipe lists the Library item added`, got.length === 1 && got[0] === `${item} ${QTY} ${unit}`, { screen: got.join('; ') || 'none', hand: `${item} ${QTY} ${unit}` })
}

export default libraryProduct
