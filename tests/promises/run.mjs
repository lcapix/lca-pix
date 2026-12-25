#!/usr/bin/env node
// The promise checks (doc 17): one check per promise of the plan, read off the rendered screen against the hand work.
//
//   node tests/promises/run.mjs --checks floor,P1,P3 [--setup routes|clicks] [--company cc0015] [--out DIR] [--headed]
//   node tests/promises/run.mjs --checks dump        save every screen's text for the base plant (to write a check)
//
// Needs a server (tests/promises/stack.mjs starts one on 3310 on its own throwaway database), the local outbox the
// server writes to (MAIL_OUTBOX_DIR) and, for P5, the local services on 8765. Per change: --setup routes and the one
// check the change touches. Before a release: --setup clicks and every check (doc 17 §5).
import fs from 'node:fs'
import path from 'node:path'
import { execSync } from 'node:child_process'
import { BASE, ROOT, launch, newPage, watch } from './lib/browser.mjs'
import { makeReport } from './lib/report.mjs'
import { buildCC0015 } from './setup/cc0015.mjs'

const arg = (k, d) => { const i = process.argv.indexOf(`--${k}`); return i > 0 ? process.argv[i + 1] : d }
const checks = String(arg('checks', 'floor')).split(',').map((s) => s.trim()).filter(Boolean)
const setup = arg('setup', 'routes')
const started = new Date().toISOString()
const run = started.replace(/[:.]/g, '-')
const outDir = path.resolve(arg('out', path.join(ROOT, 'tests', 'promises', 'out', run)))
let tree = 'unknown'
try { tree = execSync('git rev-parse --short HEAD', { cwd: ROOT, encoding: 'utf8' }).trim() } catch {}
const r = makeReport(outDir, { label: checks.join(', '), started, base: BASE, setup, tree: arg('tree', tree) })

const MODULES = { floor: './checks/floor.mjs', P1: './checks/p1.mjs', P2: './checks/p2.mjs', P3: './checks/p3.mjs', P4: './checks/p4.mjs', P5: './checks/p5.mjs', P6: './checks/p6.mjs', T4: './checks/t4.mjs', T7: './checks/t7.mjs', T8: './checks/t8.mjs', dump: './checks/dump.mjs' }
for (const c of checks) if (!MODULES[c]) throw new Error(`no check named ${c} (known: ${Object.keys(MODULES).join(', ')})`)

const browser = await launch()
const { page } = await newPage(browser)
const w = watch(page)
let failed = null
try {
  // P5, T4, T7 and T8 make their own empty companies; every other check reads the base plant.
  const OWN = ['P5', 'T4', 'T7', 'T8']
  let base = null
  if (checks.some((c) => !OWN.includes(c))) {
    r.section('setup: the base plant CC0015')
    const t0 = Date.now()
    base = await buildCC0015(page, { mode: setup, tag: `PROMISE_${setup.toUpperCase()}`, r })
    r.log(`built by ${setup} in ${Math.round((Date.now() - t0) / 1000)} s`)
    await r.shot(page, 'setup-done')
  }
  async function runLast(c, last) {
    r.section(c)
    r.log('its last journey, run after the other checks on the base plant')
    try {
      await last({ page, w, r, base, browser, setup })
    } catch (e) {
      r.check(`${c}'s last journey ran to its end`, false, { detail: String(e?.stack ?? e).slice(0, 600) })
      await r.shot(page, `${c}-last-threw`)
    }
  }
  // A check's `last` journey adds to the company (P1's product built from the Library), so it runs after every other
  // check has read the plant as the hand work has it, and counts under its own check.
  const lasts = []
  // P5, T4, T7 and T8 sign up their own companies, and the page stays signed in as the last of them, so they run after every
  // check (and every last journey) that reads the base plant.
  const ordered = [...checks.filter((c) => !OWN.includes(c)), ...checks.filter((c) => OWN.includes(c))]
  for (const c of ordered) {
    if (OWN.includes(c)) {
      for (const [lc, last] of lasts.splice(0)) await runLast(lc, last)
    }
    r.section(c)
    const mod = await import(MODULES[c])
    if (mod.last) lasts.push([c, mod.last])
    try {
      await mod.default({ page, w, r, base, browser, setup })
    } catch (e) {
      // A check that throws is red, with what it was doing; the run goes on to the next check.
      r.check(`${c} ran to its end`, false, { detail: String(e?.stack ?? e).slice(0, 600) })
      await r.shot(page, `${c}-threw`)
    }
  }
  for (const [c, last] of lasts) await runLast(c, last)
} catch (e) {
  failed = e
  r.check('the setup ran to its end', false, { detail: String(e?.stack ?? e).slice(0, 600) })
  await r.shot(page, 'setup-threw')
} finally {
  const out = r.finish({ events: w.all().filter((e) => e.k !== 'save').slice(-200) })
  await browser.close()
  console.log(`\nverdict: ${JSON.stringify(out.verdict)}\nwritten: ${path.relative(process.cwd(), path.join(outDir, 'summary.md'))}`)
  const red = Object.values(out.verdict).some((v) => v === 'red')
  process.exit(failed || red ? 1 : 0)
}
