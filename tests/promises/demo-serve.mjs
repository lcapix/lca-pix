#!/usr/bin/env node
// The demo, up for a person to go through by hand (a tool, not a check). Two Chrome windows, each signed in:
//   1. CC0015 built (files read, products, library, map, pools), the state the walkthrough video reaches after its
//      build: the plan's "Put them in the plan" and the waste journey are left for the person to click.
//   2. An empty company, for practising the build from nothing (its files: corpus/base-plant-cc0015).
// The stack's server stays up while this runs; touching tests/promises/out/demo-stop ends it (the database is kept
// when the stack has --keep).
//
//   node tests/promises/stack.mjs --env .env.tests.local --no-build --keep --runner demo-serve.mjs
import fs from 'node:fs'
import path from 'node:path'
import { BASE, ROOT, launch, newCred, newPage, settle, signUp } from './lib/browser.mjs'
import { buildCC0015 } from './setup/cc0015.mjs'

const OUT = path.join(ROOT, 'tests', 'promises', 'out')
fs.mkdirSync(OUT, { recursive: true })
const STOP = path.join(OUT, 'demo-stop')
const READY = path.join(OUT, 'demo-ready.txt')
fs.rmSync(STOP, { force: true })
const steps = []
const r = { log: (s) => { steps.push(s); console.log(`demo: ${s}`) }, check: () => {}, shot: async () => {}, section: () => {}, waits: () => {} }

// 2026-12-12: the windows are real browser windows (no emulated screen size), so a dropdown opens at its own field.
const browser = await launch({ headed: true, args: ['--window-size=1440,960'] })
const built = await newPage(browser, { viewport: null })
await buildCC0015(built.page, { mode: 'routes', tag: 'DEMO', r })
await built.page.goto(BASE + '/w'); await settle(built.page, 1500)

const empty = await newPage(browser, { viewport: null })
await signUp(empty.page, { name: 'Practice', company: 'Practice plant' }, newCred(`PRACTICE_${Date.now().toString(36).toUpperCase()}`))
await settle(empty.page, 1000)

fs.writeFileSync(READY, `${BASE}\nwindow 1: DEMO base plant CC0015 (built through Pools)\nwindow 2: Practice plant (empty)\nlogins: ${path.join(ROOT, '.env.promises.local')} (DEMO_* and PRACTICE_*)\n`)
console.log(`demo: ready at ${BASE}`)

// Up until the stop file appears. Every 5 minutes each window asks the server one signed-in question, so a pause in
// the demo never reaches the app's 60-minute idle sign-out (the windows' second-factor keys are not kept anywhere).
let last = Date.now()
while (!fs.existsSync(STOP)) {
  await new Promise((ok) => setTimeout(ok, 2000))
  if (Date.now() - last < 5 * 60 * 1000) continue
  last = Date.now()
  for (const p of [built.page, empty.page]) await p.evaluate(() => fetch('/api/w/products').catch(() => null)).catch(() => null)
}
fs.rmSync(STOP, { force: true })
await browser.close()
console.log('demo: stopped')
