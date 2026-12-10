#!/usr/bin/env node
/**
 * The smoke test for a live address (DEPLOY_RUNBOOK.md part A.3, run at B.8).
 * Through the public routes only, as a person would:
 *
 *   1. /api/health answers, row-level security binds the app's database
 *      connection (it connects as lcapix_app: doc 15 R6.12, gap 2), and the
 *      security headers are there (scripts/security/check-headers.mjs);
 *   2. two throwaway accounts sign up, confirm from the emailed link, and
 *      each sets up its books. The link is read from the local outbox
 *      (MAIL_OUTBOX_DIR; scripts/ops/outbox.mjs), or, on a live address whose
 *      mail goes out through Resend (R6.13), pasted by the person running it:
 *      SMOKE_INBOX is an address they read with {n} in it, for example
 *      you+lcapix-{n}@yourdomain, and smoke asks for each account's link;
 *   3. each enters the Green Button Alliance's published example bill
 *      ($68.27, four charges, the bill-mapping guide's own figures) and reads
 *      its profit and loss for the bill's year;
 *   4. neither can read the other's bill, nor its organisation's export;
 *   5. each exports its organisation, then deletes it.
 *
 *   node scripts/ops/smoke.mjs https://<domain>
 *   SMOKE_INBOX='you+lcapix-{n}@yourdomain' node scripts/ops/smoke.mjs https://<domain>
 *
 * Exits 1 at the first step that fails, saying which. The two accounts stay
 * (there is no route that deletes an account); their organisations do not.
 * Sign-up is limited to 3 accounts an hour from one address: run it at most
 * once an hour.
 */
import { randomBytes } from 'node:crypto'
import readline from 'node:readline'
import { spawnSync } from 'node:child_process'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { confirmationToken, outboxReady } from './outbox.mjs'
import { totpNow } from './totp.mjs'

const BASE = (process.argv[2] ?? '').replace(/\/$/, '')
if (!/^https?:\/\//.test(BASE)) {
  console.error('Usage: node scripts/ops/smoke.mjs https://<domain>')
  process.exit(2)
}
// R6.13: on a live address the emails really go out; the person running smoke pastes each confirmation link.
const INBOX = (process.env.SMOKE_INBOX ?? '').trim()
const PASTE = !outboxReady()
if (PASTE && !/^[^@\s]*\{n\}[^@\s]*@[^@\s]+\.[^@\s]+$/.test(INBOX)) {
  console.error('smoke: sign-up confirms by email (R6.5). Set MAIL_OUTBOX_DIR to the outbox the server writes to, or, on a live')
  console.error("address, SMOKE_INBOX to an address you read with {n} in it (for example 'you+lcapix-{n}@yourdomain').")
  process.exit(2)
}
// Lines typed or piped in, buffered as they come, so a link pasted early is not lost.
const pasted = PASTE ? readline.createInterface({ input: process.stdin, terminal: false })[Symbol.asyncIterator]() : null
async function pastedToken(email) {
  process.stdout.write(`smoke: paste the confirmation link emailed to ${email}, then Enter: `)
  const { value, done } = await pasted.next()
  if (done) fail(`no link was pasted for ${email}`)
  if (!process.stdin.isTTY) process.stdout.write('\n') // piped in: end the prompt's line, as Enter does in a terminal
  const text = String(value).trim()
  let token = null
  try {
    token = new URL(text).searchParams.get('token')
  } catch {
    token = /^[A-Za-z0-9_-]{20,}$/.test(text) ? text : null
  }
  if (!token) fail('that is not the confirmation link (it has ?token= in it)')
  return token
}
const HERE = path.dirname(fileURLToPath(import.meta.url))
const step = (s) => console.log(`smoke: ${s}`)
const fail = (s) => {
  console.error(`smoke: FAILED: ${s}`)
  process.exit(1)
}

async function call(method, url, { token, json } = {}) {
  const res = await fetch(BASE + url, {
    method,
    headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(json ? { 'Content-Type': 'application/json' } : {}) },
    body: json ? JSON.stringify(json) : undefined,
    redirect: 'manual',
  })
  const text = await res.text()
  let body = null
  try {
    body = JSON.parse(text)
  } catch {
    body = null
  }
  return { status: res.status, body, text, bytes: text.length }
}
const expectStatus = (r, status, what) => {
  if (r.status !== status) fail(`${what}: expected ${status}, got ${r.status}: ${r.text.slice(0, 300)}`)
  return r
}

// 1. Health and headers.
const health = expectStatus(await call('GET', '/api/health'), 200, 'health')
if (health.body?.rls !== true) fail('health: row-level security does not bind the app\'s database connection (it must connect as lcapix_app, not the owner)')
const headers = spawnSync(process.execPath, [path.join(HERE, '..', 'security', 'check-headers.mjs'), BASE], { encoding: 'utf8' })
process.stdout.write(headers.stdout)
if (headers.status !== 0) fail('security headers (above)')
step('health, row-level security and security headers pass')

// 2. Two throwaway accounts, each with its books.
const tag = `${Date.now().toString(36)}${randomBytes(2).toString('hex')}`
async function account(n) {
  const email = PASTE ? INBOX.replace('{n}', `${tag}-${n}`) : `smoke-${tag}-${n}@example.invalid`
  const password = randomBytes(18).toString('base64url')
  expectStatus(await call('POST', '/api/auth/signup', { json: { email, password, full_name: `Smoke ${n}` } }), 202, `sign-up ${n}`)
  // R6.5: the account opens from its emailed link, with its password.
  const confirmed = expectStatus(await call('POST', '/api/auth/verify-email', { json: { token: PASTE ? await pastedToken(email) : await confirmationToken(email), password } }), 200, `confirm ${n}`)
  const token = confirmed.body.token
  // R6.11: the company asks its owner for a second factor before the books open: an authenticator app, by its key.
  const app = expectStatus(await call('POST', '/api/auth/second-factor/app', { token, json: {} }), 200, `start app ${n}`).body
  expectStatus(await call('POST', '/api/auth/second-factor/app/confirm', { token, json: { code: totpNow(app.key) } }), 200, `confirm app ${n}`)
  expectStatus(await call('PUT', '/api/auth/profile', { token, json: { fullName: `Smoke ${n}`, company: `Smoke ${tag} ${n}`, useCase: 'product' } }), 200, `profile ${n}`)
  // R6.1 (doc 15): POST /api/books is on branch v2-parked; a company's first /w visit sets its books up, as V2 does.
  expectStatus(await call('GET', '/api/w', { token }), 200, `set up books ${n} (first /w visit)`)
  expectStatus(await call('POST', '/api/books/periods', { token, json: { year: 2024 } }), 200, `open 2024 ${n}`)
  const org = expectStatus(await call('GET', '/api/orgs', { token }), 200, `organisation ${n}`).body.current
  return { token, org, password }
}
const a = await account('a')
const b = await account('b')
step('two accounts signed up and set up their books')

// 3. The Green Button Alliance's example bill, and the profit and loss.
async function enterBill(who, n) {
  const accounts = expectStatus(await call('GET', '/api/books/accounts', { token: who.token }), 200, `accounts ${n}`).body.accounts
  const acc = (number) => accounts.find((x) => x.account_number === number).account_id
  const vendor = expectStatus(await call('POST', '/api/books/vendors', { token: who.token, json: { name: 'Imaginary Power & Light' } }), 201, `vendor ${n}`).body.vendor.id
  const bill = expectStatus(
    await call('POST', '/api/books/bills', {
      token: who.token,
      json: {
        vendor_id: vendor, bill_number: 'Green Button bill-mapping example', bill_date: '2024-12-10',
        lines: [
          { account_id: acc('5200'), amount: '56.52', description: 'Current Service', quantity: 347, unit: 'kWh' },
          { account_id: acc('5220'), amount: '4.82', description: 'Environmental Compliance Cost' },
          { account_id: acc('5220'), amount: '1.88', description: 'Municipal Franchise Fee' },
          { account_id: acc('5220'), amount: '5.05', description: 'Sales Tax' },
        ],
      },
    }),
    201,
    `bill ${n}`,
  ).body.bill
  if (bill.total !== '68.27') fail(`bill ${n}: total ${bill.total}, not 68.27`)
  const pnl = expectStatus(await call('GET', '/api/books/reports/profit-and-loss?from=2024-01-01&to=2024-12-31', { token: who.token }), 200, `profit and loss ${n}`).body
  if (!JSON.stringify(pnl.statements).includes('68.27')) fail(`profit and loss ${n}: the bill's 68.27 is not in it`)
  return bill
}
const billA = await enterBill(a, 'a')
await enterBill(b, 'b')
step('each entered the example bill ($68.27) and read it in its profit and loss')

// 4. Neither sees the other's.
const theirs = await call('GET', `/api/books/bills`, { token: b.token })
if ((theirs.body?.bills ?? []).some((x) => x.bill_id === billA.bill_id)) fail("b's bills list holds a's bill")
// R6.10: exporting and deleting the organisation ask for the password again.
const exportA = expectStatus(await call('POST', '/api/orgs/current/export', { token: a.token, json: { password: a.password } }), 200, 'export a')
const exportB = expectStatus(await call('POST', '/api/orgs/current/export', { token: b.token, json: { password: b.password } }), 200, 'export b')
if (exportB.text.includes(a.org.org_name) || exportA.text.includes(b.org.org_name)) fail("an export holds the other organisation's name")
step('each organisation sees only its own bill and export')

// 5. Delete both organisations.
for (const [who, n] of [[a, 'a'], [b, 'b']]) {
  expectStatus(await call('DELETE', '/api/orgs/current', { token: who.token, json: { confirm_name: who.org.org_name, acknowledge_retention: true, password: who.password } }), 200, `delete organisation ${n}`)
}
step(`both organisations deleted (the accounts ${PASTE ? INBOX.replace('{n}', `${tag}-a`) : `smoke-${tag}-a`} and -b stay)`)
console.log('smoke: PASSED')
process.exit(0)
