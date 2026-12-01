#!/usr/bin/env node
/**
 * Every /w screen read as a person sees it (signed in from a gitignored .env*.local file, never printed), scanned for
 * what stage 1 says never appears: builder words (V2, "case", "project", ITAC wording), internal ids and raw kinds,
 * float noise and unformatted numbers, the 1900 open date. Writes each screen's hits to --out (JSON).
 *   node scripts/demo/screen-words-scan.mjs --env .env.stage-1.local --out FILE [--extra /w/products/table]
 */
import { chromium } from 'playwright'
import fs from 'node:fs'
import path from 'node:path'

const arg = (k, d) => { const i = process.argv.indexOf(`--${k}`); return i > 0 ? process.argv[i + 1] : d }
const BASE = arg('base', 'http://localhost:3281')
const ENV_FILE = path.resolve(arg('env', '.env.stage-1.local'))
if (!/\.env[^/]*\.local$/.test(path.basename(ENV_FILE))) throw new Error('--env must be a gitignored .env*.local file')
const env = Object.fromEntries(fs.readFileSync(ENV_FILE, 'utf8').split('\n').filter(Boolean).map((l) => l.split(/=(.*)/s).slice(0, 2)))
const ROUTES = ['/w', '/w/forecast', '/w/forecast/by-month', '/w/library', '/w/library/public-prices', '/w/library/substances', '/w/plan', '/w/plan/projects', '/w/products', '/w/products/should-cost', '/w/products/studies', '/w/records', '/w/records/bank', '/w/records/bills', '/w/records/documents', '/w/records/history', '/w/records/jobs', '/w/records/ledger', '/w/records/readiness', '/w/records/utilities', '/w/reports', '/w/reports/checks', '/w/reports/statements', '/w/reports/studies', '/w/settings', '/w/settings/accounts', '/w/settings/books', '/w/settings/getting-started', '/w/settings/opening', '/w/settings/people', '/w/site', '/w/site/carbon', '/w/site/costing', '/w/site/machines', '/w/site/stock', ...(arg('extra') ? arg('extra').split(',') : [])]
const RULES = [
  ['builder: V2', /\bV2\b/g], ['builder: case', /\b[Cc]ases?\b/g], ['builder: project', /\b(LCA )?[Pp]rojects?\b/g], ['builder: ITAC', /\bITAC\b/g],
  ['builder: version replaced', /\b[a-z]+\.[a-z]+ (replaced|added|removed)\b/g], ['raw kind', /\b[a-z]+_[a-z_]+\b/g],
  ['float noise', /\d+\.\d*?(\d)\1{5,}\d*|\d+\.\d{7,}/g], ['unformatted number', /(?<![\d,.\-/:A-Za-z])\d{5,}(?![\d,.\-/:])/g], ['money to 4 places', /\$[\d,]*\d{2,}\.\d{4}\b/g], ['1900 date', /\b1900\b/g],
]
const browser = await chromium.launch({ channel: 'chrome', headless: true })
const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage()
await page.goto(BASE + '/auth/login')
await page.getByLabel('Email').fill(env.STAGE_1_EMAIL)
await page.getByLabel('Password', { exact: true }).fill(env.STAGE_1_PASSWORD)
await page.getByRole('button', { name: 'Log in' }).click()
await page.waitForURL(/\/(home|w\/|w$|books)/, { timeout: 60000 })
const out = {}
for (const r of ROUTES) {
  await page.goto(BASE + r)
  await page.waitForLoadState('networkidle', { timeout: 120000 }).catch(() => {})
  await page.waitForTimeout(1200)
  const t = await page.locator('main').first().innerText().catch(() => page.locator('body').innerText())
  const hits = {}
  for (const [name, re] of RULES) {
    const found = [...t.matchAll(re)].map((m) => { const i = m.index ?? 0; return t.slice(Math.max(0, i - 50), i + m[0].length + 50).replace(/\s+/g, ' ') })
    if (found.length) hits[name] = [...new Set(found)].slice(0, 6)
  }
  out[r] = hits
  console.log(r, Object.keys(hits).join(', ') || 'clean')
}
fs.writeFileSync(path.resolve(arg('out')), JSON.stringify(out, null, 2))
await browser.close()
