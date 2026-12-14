// The browser side of the promise checks (doc 17): a person's sign-up, Records, and what a screen says. Ported from the
// UAT helpers (lca-v2-look/scripts/uat/lib.mjs and scripts/uat/lib.mjs, which passed the R2 to R5a gates) so that no
// check depends on another checkout. Controls are found by role and label, as a person finds them; test ids only where
// no label names the thing. Nothing here prints a password, a token or a link from an email.
import { chromium } from 'playwright'
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { confirmIfAsked } from '../../../scripts/uat/confirm.mjs'
import { totpNow } from '../../../scripts/ops/totp.mjs'

const HERE = path.dirname(fileURLToPath(import.meta.url))
export const ROOT = path.resolve(HERE, '..', '..', '..')
export const BASE = process.env.PROMISES_BASE || 'http://localhost:3310'
export const CORPUS = process.env.ANSWERS_CORPUS_DIR || path.resolve(ROOT, '..', 'corpus')
/** Generated sign-ins, gitignored (.env*.local), never printed. */
export const CREDS = path.join(ROOT, '.env.promises.local')
export const VENDOR = 'Utility (the ITAC record does not name it)'

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
export const words = (t) => String(t ?? '').replace(/\s+/g, ' ').trim()

// ---------- sign-ins ----------
export function newCred(prefix) {
  const email = `promise-${prefix.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${crypto.randomBytes(3).toString('hex')}@example.com`
  const password = `${crypto.randomBytes(9).toString('base64url')}7a`
  fs.appendFileSync(CREDS, `${prefix}_EMAIL=${email}\n${prefix}_PASSWORD=${password}\n`, { mode: 0o600 })
  return { email, password }
}

// ---------- the browser ----------
export async function launch({ headed = process.argv.includes('--headed'), args = [] } = {}) {
  return chromium.launch({ channel: 'chrome', headless: !headed, args })
}
/** viewport null: the page is the window's own size (a person's demo window), so dropdowns open at their field. */
export async function newPage(browser, { viewport = { width: 1440, height: 900 } } = {}) {
  const context = await browser.newContext({ viewport, acceptDownloads: true })
  // Nothing leaves the machine: a request to another site is refused and noted, never followed.
  await context.route((url) => !/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?\//.test(url.href) && !url.href.startsWith('data:') && !url.href.startsWith('blob:'), (route) => route.abort('blockedbyclient'))
  return { context, page: await context.newPage() }
}
export async function settle(page, ms = 350) {
  await page.waitForLoadState('domcontentloaded', { timeout: 60000 }).catch(() => {})
  await page.waitForLoadState('networkidle', { timeout: 10000 }).catch(() => {})
  await page.waitForTimeout(ms)
  if (!FOLDED.has(page)) await openWhy(page)
}
/**
 * Doc 14 item 4: a section's working sits behind "Why?". A check that reads the working opens it as a person does,
 * by clicking each "Why?" on the screen; P6, which counts the words a person sees before asking, keeps them folded.
 */
const FOLDED = new WeakSet()
export function keepFolded(page, on = true) { if (on) FOLDED.add(page); else FOLDED.delete(page) }
export async function openWhy(page) {
  for (let i = 0; i < 40; i++) {
    const closed = page.locator('details.ds-why:not([open]) > summary.ds-why-summary')
    if (!(await closed.count().catch(() => 0))) break
    await closed.first().click({ timeout: 5000 }).catch(() => {})
  }
}
export async function go(page, p) {
  const res = await page.goto(BASE + p, { timeout: 120000 }).catch((e) => ({ status: () => 0, err: e }))
  await settle(page)
  return res
}
/** A status line the app shows after an action (role="status"). */
export const said = (page, text, timeout = 90000) => page.getByRole('status').filter({ hasText: text }).first().waitFor({ timeout })

/** The page's own API call, signed by the session cookie the browser holds. Used to set up (per change) and to find ids. */
export const api = (page, method, p, body) => page.evaluate(async ({ method, p, body }) => {
  const r = await fetch('/api/w' + p, { method, headers: body ? { 'content-type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined })
  return { status: r.status, json: await r.json().catch(() => null) }
}, { method, p, body })
export async function ok(page, method, p, body) {
  const r = await api(page, method, p, body)
  if (r.status !== 200) throw new Error(`${method} ${p}: ${r.status} ${JSON.stringify(r.json).slice(0, 300)}`)
  return r.json
}
/** A file sent to /api/w/files as Records' drop zone sends it (multipart, field "file"). */
export async function upload(page, file) {
  const b64 = fs.readFileSync(file).toString('base64')
  const r = await page.evaluate(async ({ b64, name }) => {
    const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))
    const f = new FormData()
    f.append('file', new File([bytes], name))
    const res = await fetch('/api/w/files', { method: 'POST', body: f })
    return { status: res.status, json: await res.json().catch(() => null) }
  }, { b64, name: path.basename(file) })
  if (r.status !== 200) throw new Error(`upload ${path.basename(file)}: ${r.status} ${JSON.stringify(r.json).slice(0, 300)}`)
  return r.json
}

// ---------- signing up, as a person does ----------
/** Each test account signs up from its own test address, as separate plants would (the sign-up limit is per address). */
async function ownAddress(page, email) {
  let h = 0
  for (const ch of email) h = (h * 31 + ch.charCodeAt(0)) >>> 0
  await page.context().setExtraHTTPHeaders({ 'x-forwarded-for': `10.${(h >>> 16) & 255}.${(h >>> 8) & 255}.${(h & 255) || 1}` })
}
async function setUpSecondFactor(page, c) {
  const asks = await page.evaluate(() => fetch('/api/auth/second-factor').then((r) => (r.ok ? r.json() : null)).catch(() => null))
  if (!asks?.company?.asks_you || asks.has) return
  const heading = page.getByRole('heading', { name: 'Set up a second factor' })
  await heading.waitFor({ timeout: 30000 })
  await page.getByRole('button', { name: 'Show the QR code' }).click()
  const key = ((await page.getByLabel('Key for your authenticator app').textContent()) ?? '').trim()
  await page.getByRole('textbox', { name: 'Code from the app' }).fill(totpNow(key))
  await page.getByRole('button', { name: 'Confirm' }).click()
  const codes = page.getByRole('list', { name: 'Recovery codes' })
  await codes.waitFor({ timeout: 30000 })
  await page.getByRole('checkbox', { name: /kept these codes/ }).check()
  await page.getByRole('button', { name: 'Done' }).click()
  await heading.waitFor({ state: 'detached', timeout: 30000 })
  await settle(page, 1000)
}
/** The form, the emailed link with the password, About you, then the second factor. */
export async function signUp(page, { name, company }, c) {
  await ownAddress(page, c.email)
  await go(page, '/auth/signup')
  await page.getByRole('textbox', { name: 'Your name' }).fill(name)
  await page.getByRole('textbox', { name: 'Email' }).fill(c.email)
  await page.getByRole('textbox', { name: 'Password' }).fill(c.password)
  const asked = Date.now() - 1000
  await page.getByRole('button', { name: 'Create account' }).click()
  await confirmIfAsked(page, c.email, c.password, { asked })
  await settle(page)
  await page.getByRole('textbox', { name: /^Company/ }).fill(company)
  await page.getByRole('button', { name: /^Continue/ }).click()
  await page.waitForURL(/\/w(\/|$)/, { timeout: 60000 })
  await settle(page, 1000)
  await setUpSecondFactor(page, c)
}
/** The site step, a new company's first screen. */
export async function saveSite(page, site) {
  const step = page.getByRole('region', { name: 'Where is your site?' })
  await step.waitFor({ timeout: 60000 })
  await step.getByLabel('Site name').fill(site.name)
  await step.getByLabel('State').selectOption({ label: site.state })
  await page.waitForTimeout(400)
  await step.getByLabel('Grid region').selectOption(site.region)
  await step.getByRole('button', { name: 'Save the site' }).click()
  await step.waitFor({ state: 'detached', timeout: 60000 })
  await settle(page, 800)
}

// ---------- Records ----------
/** Files dropped as a person drops them: the drop zone clicked, the files picked in its own chooser. */
export async function dropFiles(page, files) {
  if (!/\/w\/records$/.test(new URL(page.url()).pathname)) await go(page, '/w/records')
  const zone = page.getByText(/^Drop files here, or click/)
  for (const f of files) {
    let chooser = null
    for (let attempt = 0; attempt < 2 && !chooser; attempt++) {
      await zone.waitFor({ timeout: 120000 })
      await settle(page, 500)
      const [c] = await Promise.all([page.waitForEvent('filechooser', { timeout: 45000 }).catch(() => null), zone.click().catch(() => null)])
      chooser = c
      if (!chooser) await go(page, '/w/records')
    }
    if (!chooser) throw new Error(`the drop zone opened no file chooser for ${path.basename(f)}`)
    await chooser.setFiles(f)
    await page.getByRole('cell', { name: path.basename(f), exact: false }).first().waitFor({ timeout: 180000 })
    await page.getByText(/^Drop files here, or click/).waitFor({ timeout: 180000 })
    await settle(page, 800)
  }
}
const exactly = (s) => new RegExp(`^${String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`)
function nameParts(name) {
  const at = name.lastIndexOf(' › ')
  return at > 0 ? { of: `${name.slice(0, at)} ›`, main: name.slice(at + 3) } : { of: null, main: name }
}
/** A file's row on Records, opened by its own button, its reading in the pane beside the list. */
export async function openFile(page, name) {
  await go(page, '/w/records')
  const { of, main } = nameParts(name)
  const named = page.locator('.rec-name').filter({ has: page.locator('.rec-name-main', { hasText: exactly(main) }) })
  const cell = of ? named.filter({ has: page.locator('.rec-name-of', { hasText: exactly(of) }) }) : named.filter({ hasNot: page.locator('.rec-name-of') })
  const row = page.getByRole('row').filter({ has: cell }).first()
  await row.waitFor({ timeout: 60000 })
  await row.getByRole('button', { name: /^(Answer|Go on|Open)$/ }).click()
  const pane = page.getByTestId('file-panel')
  await pane.getByRole('heading', { level: 2, name: main, exact: true }).waitFor({ timeout: 60000 })
  await settle(page, 500)
  return pane
}
/** Each step a file asks for, by its buttons: confirm the reading, then post (naming the utility when the log does not). */
export async function workFile(page, name, { vendor = VENDOR, log = () => {} } = {}) {
  await openFile(page, name)
  const deadline = Date.now() + 360000
  let acted = false, idle = 0
  while (Date.now() < deadline) {
    const confirm = page.getByRole('button', { name: 'Confirm the reading' })
    const asRead = page.getByRole('button', { name: 'Confirm as read' })
    const post = page.getByRole('button', { name: /^Post \d+ (rows?|bills?)$/ })
    const step = (await confirm.count()) ? confirm.first() : (await asRead.count()) ? asRead.first() : null
    if (step) {
      if (await step.isDisabled()) { await page.waitForTimeout(1000); continue }
      const label = words(await step.innerText())
      await step.click(); log(`${name}: ${label}`)
      await step.waitFor({ state: 'detached', timeout: 180000 }).catch(() => {})
      await settle(page, 800)
      acted = true; idle = 0
      continue
    }
    if (await post.count()) {
      const utility = page.getByRole('textbox', { name: /^The utility/ })
      if (await utility.count()) await utility.fill(vendor)
      for (const label of ['What the meter measures', 'The unit the bills read in']) {
        const sel = page.getByRole('combobox', { name: label })
        if ((await sel.count()) && !(await sel.inputValue())) {
          const opts = (await sel.locator('option').allInnerTexts()).filter((o) => o !== 'Choose')
          if (opts.length) await sel.selectOption({ label: opts[0] })
        }
      }
      if (await post.isDisabled()) throw new Error(`${name}: the post button stays disabled`)
      const label = words(await post.innerText().catch(() => 'Post'))
      await post.click()
      log(`${name}: ${label}`)
      await page.getByText(/^Posted/).first().waitFor({ timeout: 240000 })
      await settle(page, 1500)
      return true
    }
    if (acted && idle >= 5) return true
    if (!acted && idle >= 20) return true
    idle++
    await page.waitForTimeout(1000)
  }
  throw new Error(`${name}: its steps did not finish`)
}

/** An option of a select whose text starts with the words given. */
export async function pick(sel, startsWith) {
  const value = await sel.locator('option').evaluateAll((os, n) => os.find((o) => (o.textContent ?? '').trim().startsWith(n))?.value ?? null, startsWith)
  if (value == null) throw new Error(`no option starting "${startsWith}" in ${await sel.getAttribute('aria-label')}`)
  await sel.selectOption(value)
}

// ---------- watching a page ----------
/** Console errors, page errors, failed requests and every write, since mark(). */
export function watch(page) {
  const ev = []
  const push = (e) => ev.push({ t: Date.now(), ...e })
  page.on('console', (m) => { if (m.type() === 'error' && !/^Failed to load resource: (the server responded with a status of|net::ERR_BLOCKED_BY_CLIENT)/.test(m.text())) push({ k: 'console', text: words(m.text()).slice(0, 300) }) })
  page.on('pageerror', (e) => push({ k: 'pageerror', text: words(String(e.message ?? e)).slice(0, 300) }))
  page.on('requestfailed', (r) => {
    const why = r.failure()?.errorText ?? ''
    if (why.includes('ERR_ABORTED')) return
    push({ k: why.includes('BLOCKED_BY_CLIENT') ? 'external' : 'failed', url: r.url(), method: r.method(), text: why })
  })
  page.on('response', (r) => {
    const u = r.url()
    if (!u.startsWith(BASE)) return
    const m = r.request().method()
    if (r.status() >= 400) push({ k: 'bad', url: u.replace(BASE, ''), method: m, status: r.status() })
    if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(m) && u.includes('/api/')) push({ k: 'save', url: u.replace(BASE, ''), method: m, status: r.status() })
  })
  page.on('dialog', async (d) => { push({ k: 'dialog', text: `${d.type()}: ${words(d.message()).slice(0, 200)}` }); await d.dismiss().catch(() => {}) })
  let from = Date.now()
  return { mark() { from = Date.now() }, since() { return ev.filter((e) => e.t >= from) }, all() { return ev } }
}

// ---------- what a screen says ----------
/** What a person reads: the main area and any dialog, else the whole page. */
export async function screenText(page) {
  const main = page.getByRole('main')
  const t = (await main.count()) ? await main.first().innerText().catch(() => '') : await page.locator('body').innerText().catch(() => '')
  const dialogs = await page.getByRole('dialog').allInnerTexts().catch(() => [])
  return [t, ...dialogs].join('\n')
}
/** An error the app shows instead of a screen. */
export async function brokenScreen(page) {
  const body = await page.locator('body').innerText().catch(() => '')
  if (/This page could not be found/.test(body)) return '404: this page could not be found'
  if (/Application error: a (client|server)-side exception/.test(body)) return 'error boundary: application error'
  if (/Internal Server Error|^500\b/m.test(body)) return '500: internal server error'
  if (/Unhandled Runtime Error|Build Error|Failed to compile/.test(body)) return 'error overlay'
  return null
}
