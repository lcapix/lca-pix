#!/usr/bin/env node
/**
 * Read one workspace API path as a signed-in person of a check company (the sign-in from a gitignored .env*.local file,
 * never printed) and write its JSON to --out. For checking what a screen was given.
 *   node scripts/demo/api-read.mjs --env .env.stage-1-sap.local --path /api/w/products --out FILE
 *   node scripts/demo/api-read.mjs --env .env.stage-z-recorded.local --prefix STAGE_Z_SAP --path /api/w/products --out FILE
 * --prefix names the sign-in keys in the env file (STAGE_1 by default).
 */
import { chromium } from 'playwright'
import fs from 'node:fs'
import path from 'node:path'

const arg = (k, d) => { const i = process.argv.indexOf(`--${k}`); return i > 0 ? process.argv[i + 1] : d }
const BASE = arg('base', 'http://localhost:3281')
const ENV_FILE = path.resolve(arg('env', '.env.stage-1.local'))
if (!/\.env[^/]*\.local$/.test(path.basename(ENV_FILE))) throw new Error('--env must be a gitignored .env*.local file')
const PREFIX = arg('prefix', 'STAGE_1')
const env = Object.fromEntries(fs.readFileSync(ENV_FILE, 'utf8').split('\n').filter(Boolean).map((l) => l.split(/=(.*)/s).slice(0, 2)))
const browser = await chromium.launch({ channel: 'chrome', headless: true })
const page = await (await browser.newContext()).newPage()
await page.goto(BASE + '/auth/login')
await page.getByLabel('Email').fill(env[`${PREFIX}_EMAIL`])
await page.getByLabel('Password', { exact: true }).fill(env[`${PREFIX}_PASSWORD`])
await page.getByRole('button', { name: 'Log in' }).click()
await page.waitForURL(/\/(home|w\/|w$|books)/, { timeout: 60000 })
const json = await page.evaluate(async (p) => { const r = await fetch(p, { headers: { Authorization: `Bearer ${localStorage.getItem('auth_token')}` } }); return { status: r.status, body: await r.json().catch(() => null) } }, arg('path'))
fs.writeFileSync(path.resolve(arg('out')), JSON.stringify(json, null, 2))
await browser.close()
console.log('status', json.status)
