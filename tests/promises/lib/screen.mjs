// Reading what a screen shows: its tables as a person reads them (the header words as written, each cell's text), and
// the product page's header figures. Never the API's JSON.
import { go, settle, words } from './browser.mjs'

/** Every table on the page whose header holds each of the words given, as rows keyed by header (original case). */
export async function tablesWith(page, ...heads) {
  const all = await page.$$eval('table', (ts) => ts.map((t) => {
    const head = [...t.querySelectorAll('thead th')].map((th) => (th.textContent ?? '').replace(/[▲▼↑↓]/g, '').replace(/\s+/g, ' ').trim())
    const rows = [...t.querySelectorAll('tbody tr')].map((tr) => [...tr.querySelectorAll('td')].map((td) => (td.innerText ?? '').replace(/[ \t]+/g, ' ').trim()))
    return { head, rows }
  }))
  const lower = heads.map((h) => h.toLowerCase())
  return all
    .filter((t) => lower.every((h) => t.head.some((x) => x.toLowerCase() === h)))
    .map((t) => t.rows.filter((r) => r.length === t.head.length).map((r) => Object.fromEntries(t.head.map((h, i) => [h, r[i]]))))
}
/** The one table with those headers; throws when there is none. */
export async function tableWith(page, ...heads) {
  const t = await tablesWith(page, ...heads)
  if (!t.length) throw new Error(`no table on ${page.url()} with the headers ${heads.join(', ')}`)
  return t[0]
}
/** A cell by header, matched without case. */
export const cell = (row, head) => row?.[Object.keys(row).find((k) => k.toLowerCase() === head.toLowerCase())]

/** The product page's two header figures as shown: cost (no $) and kg, or the words shown instead of a number. */
export async function productHeader(page, id) {
  await go(page, `/w/products/${encodeURIComponent(id)}`)
  await page.locator('.ds-stats').first().waitFor({ timeout: 60000 })
  await settle(page, 800)
  const stats = await page.locator('.ds-stats > .ds-stat').allInnerTexts()
  const cost = stats[0]?.match(/\$(\d{1,3}(?:,\d{3})*|\d+)(?:\.(\d+))?/)
  const kg = stats[1]?.match(/(\d{1,3}(?:,\d{3})*|\d+)(?:\.(\d+))?\s*kg CO2e/)
  return {
    cost: cost ? `${cost[1].replace(/,/g, '')}${cost[2] ? `.${cost[2]}` : ''}` : null,
    kg: kg ? `${kg[1].replace(/,/g, '')}${kg[2] ? `.${kg[2]}` : ''}` : null,
    said: stats.map(words),
  }
}
/** A figure written on screen ("$1,234.56", "12.180 kg", "19.229") as a plain number string, or null. */
export function figure(text) {
  const m = String(text ?? '').match(/(−|-)?\$?(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d+))?/)
  return m ? `${m[1] ? '-' : ''}${m[2].replace(/,/g, '')}${m[3] ? `.${m[3]}` : ''}` : null
}
