// The floor (doc 17 §4): every screen a person can reach opens, on the base plant, with no error in place of the screen,
// no error in the browser and no broken word ("NaN", "undefined", "cannot be ..."). Screens come from two places, so a
// new screen is covered without editing this file: every page under app/w on disk, and every /w link a screen shows.
// Each product's five tabs are clicked too. A word on the allow list is recorded with its reason, never hidden.
import fs from 'node:fs'
import path from 'node:path'
import { BASE, ROOT, brokenScreen, dropFiles, go, openFile, screenText, settle, words } from '../lib/browser.mjs'

/** Words that mean a screen failed a person. */
const BAD = [
  [/\bNaN\b/, 'NaN'], [/\bundefined\b/, 'undefined'], [/\[object Object\]/, '[object Object]'], [/Invalid Date/, 'Invalid Date'],
  [/\bcannot be\b/i, 'cannot be'], [/\bcould not\b/i, 'could not'], [/something went wrong/i, 'something went wrong'], [/\bInfinity\b/, 'Infinity'],
]
/** A bad word a screen may say on purpose, with the sentence it sits in and why. Each is checked by hand before it is added. */
const ALLOW = [
  // Read on 2026-12-10, first floor run: the warning before a person deletes the company. It is meant to say this.
  { word: 'cannot be', where: /^\/w\/settings\/people$/, sentence: /^Deleting removes it all and cannot be undone/, why: 'the warning before deleting the company' },
]

/** Every page under app/w, as a URL; a [param] page once per id the base plant gives it. */
function screensOnDisk(base) {
  const root = path.join(ROOT, 'app', 'w')
  const out = []
  const walk = (dir) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name)
      if (e.isDirectory()) walk(p)
      else if (e.name === 'page.tsx') out.push('/w' + path.relative(root, dir).split(path.sep).map((s) => s && `/${s}`).join(''))
    }
  }
  walk(root)
  const ids = Object.values(base.id)
  return out.flatMap((u) => (/\[id\]/.test(u) ? ids.map((id) => u.replace('[id]', encodeURIComponent(id))) : [u])).map((u) => u.replace(/\/$/, '') || '/w')
}

function sentenceAround(text, index) {
  const from = Math.max(text.lastIndexOf('\n', index), text.lastIndexOf('. ', index)) + 1
  let to = text.slice(index).search(/\n|\. /)
  to = to < 0 ? text.length : index + to + 1
  return words(text.slice(from, to)).slice(0, 220)
}

function badWords(text, where) {
  const found = []
  for (const [re, name] of BAD) {
    const g = new RegExp(re.source, re.flags.includes('g') ? re.flags : re.flags + 'g')
    for (const m of text.matchAll(g)) {
      const sentence = sentenceAround(text, m.index)
      const allowed = ALLOW.find((a) => a.word === name && (!a.where || a.where.test(where)) && a.sentence.test(sentence))
      found.push({ word: name, sentence, allowed: allowed?.why ?? null })
    }
  }
  return found
}

/**
 * On a phone the page scrolls as a whole, so the end of every screen can be brought above the bar along the bottom.
 * Found on 2026-12-25: since the design of 2026-12-04 no screen scrolled on a phone, and a picture of the first view did not show it.
 */
export async function phoneEnd(page) {
  const was = page.viewportSize()
  await page.setViewportSize({ width: 390, height: 844 })
  await page.waitForTimeout(250)
  await page.mouse.move(195, 420)
  for (let i = 0, y = -1; i < 60; i++) {
    await page.mouse.wheel(0, 4000)
    await page.waitForTimeout(60)
    const now = await page.evaluate(() => scrollY)
    if (now === y) break
    y = now
  }
  const got = await page.evaluate(() => {
    const parts = [...document.querySelectorAll('.ws-body > *')].map((e) => e.getBoundingClientRect()).filter((r) => r.height > 0)
    const bar = document.querySelector('.ds-tabbar')?.getBoundingClientRect()
    scrollTo(0, 0)
    // Nothing may stick out sideways either: the shell hides it, so it would be cut off without a word.
    const shell = document.querySelector('.ds-shell')
    return parts.length && bar?.height ? { end: Math.round(Math.max(...parts.map((r) => r.bottom))), bar: Math.round(bar.top), out: shell ? shell.scrollWidth - shell.clientWidth : 0 } : null
  })
  if (was) await page.setViewportSize(was)
  return got
}

export default async function floor({ page, w, r, base }) {
  const onDisk = screensOnDisk(base)
  const queue = [...onDisk]
  const seen = new Set()
  const fromLinks = []
  const MAX = 120
  let opened = 0
  while (queue.length && seen.size < MAX) {
    const url = queue.shift()
    if (seen.has(url)) continue
    seen.add(url)
    w.mark()
    const res = await go(page, url)
    await settle(page, 1500)
    opened++
    const status = res?.status?.() ?? 0
    const broken = await brokenScreen(page)
    const text = await screenText(page)
    const errors = w.since().filter((e) => e.k === 'console' || e.k === 'pageerror' || (e.k === 'bad' && e.status >= 500) || e.k === 'failed')
    const bad404 = w.since().filter((e) => e.k === 'bad' && e.status === 404)
    const found = badWords(text, url)
    const hard = found.filter((f) => !f.allowed)
    const pass = status === 200 && !broken && !errors.length && !bad404.length && !hard.length && words(text).length > 20
    r.check(`${url} opens`, pass, {
      screen: `${status}${broken ? `, ${broken}` : ''}`,
      detail: [
        ...errors.map((e) => `${e.k}: ${e.text ?? `${e.method} ${e.url} ${e.status ?? ''}`}`),
        ...bad404.map((e) => `404 from ${e.method} ${e.url}`),
        ...hard.map((f) => `"${f.word}" in: ${f.sentence}`),
        words(text).length > 20 ? '' : 'the screen has almost no words',
      ].filter(Boolean).join(' | ') || undefined,
    })
    for (const f of found.filter((x) => x.allowed)) r.log(`allowed on ${url}: "${f.word}" in "${f.sentence}" (${f.allowed})`)
    if (!pass) await r.shot(page, `floor${url}`)
    const phone = await phoneEnd(page)
    if (phone) r.check(`${url} scrolls to its end on a phone`, phone.end <= phone.bar && phone.out <= 0, { screen: `ends at ${phone.end}, the bar starts at ${phone.bar}, ${phone.out} px cut off at the side` })
    // Every /w link the screen shows, without its query, is a screen a person can reach.
    const links = await page.$$eval('a[href]', (as) => as.map((a) => a.getAttribute('href')))
    for (const h of links) {
      if (!h || !h.startsWith('/w')) continue
      const u = new URL(h, BASE)
      const p = u.pathname.replace(/\/$/, '') || '/w'
      if (!seen.has(p) && !queue.includes(p)) { queue.push(p); if (!onDisk.includes(p)) fromLinks.push(`${p} (linked from ${url})`) }
    }
  }
  r.log(`${opened} screens opened: ${onDisk.length} pages on disk, ${fromLinks.length} more reached by links${fromLinks.length ? `: ${fromLinks.join(', ')}` : ''}`)
  r.check('every screen was reached within the cap', !queue.length, { detail: queue.length ? `${queue.length} not opened: ${queue.slice(0, 10).join(', ')}` : undefined })

  // Each product's five tabs, by their own buttons.
  for (const [name, id] of Object.entries(base.id)) {
    await go(page, `/w/products/${encodeURIComponent(id)}`)
    await settle(page, 1500)
    for (const t of ['As made', 'Inventory', 'Results', 'Recipe', 'History']) {
      w.mark()
      await page.getByRole('tab', { name: new RegExp(`^${t}`) }).click()
      await settle(page, 1200)
      const text = await screenText(page)
      const errors = w.since().filter((e) => e.k === 'console' || e.k === 'pageerror' || (e.k === 'bad' && e.status >= 500))
      const found = badWords(text, `${id}#${t}`)
      const hard = found.filter((f) => !f.allowed)
      const pass = !errors.length && !hard.length
      r.check(`${name}: the ${t} tab opens`, pass, { detail: [...errors.map((e) => `${e.k}: ${e.text ?? `${e.method} ${e.url} ${e.status}`}`), ...hard.map((f) => `"${f.word}" in: ${f.sentence}`)].join(' | ') || undefined })
      for (const f of found.filter((x) => x.allowed)) r.log(`allowed on ${name} ${t}: "${f.word}" in "${f.sentence}" (${f.allowed})`)
      if (!pass) await r.shot(page, `floor-${t}`)
    }
  }
}

/**
 * T8: a weight from a 3D file is worked in a panel that opens on Records and on the Library's card, so the pages above do
 * not show it. A small simulated part is dropped and the panel opened in both places, each to its end on a phone. After
 * every other check, since it adds a file to the plant.
 */
export async function last({ page, r }) {
  const name = 'plate-and-pins-mm.step'
  await dropFiles(page, [path.join(ROOT, 'tests', 'fixtures', 'shapes', name)])
  await openFile(page, name)
  await page.getByTestId('part-shape').waitFor({ timeout: 60000 }); await settle(page, 500)
  const end = async (what) => { const p = await phoneEnd(page); r.check(`${what} scrolls to its end on a phone`, !!p && p.end <= p.bar && p.out <= 0, { screen: p ? `ends at ${p.end}, the bar starts at ${p.bar}, ${p.out} px cut off at the side` : 'not measured' }) }
  await end('/w/records with a 3D file open')
  await go(page, '/w/library')
  await page.getByTestId('shape-card').getByLabel('Or one kept before').selectOption({ label: name })
  await page.getByTestId('part-shape').waitFor({ timeout: 60000 }); await settle(page, 500)
  await end('/w/library with a 3D file open')
}
