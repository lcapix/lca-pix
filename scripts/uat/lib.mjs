// The gate helpers for this tree (doc 15 R6.5). Everything comes from the shared UAT library in lca-v2-look, except
// signUp: here a sign-up answers "Check your email", and the account opens only from the emailed link with the typed
// password (scripts/uat/confirm.mjs reads it from the local outbox). Against a tree from before R6.5 it does what it
// always did, so one gate runs against either.
import { go, ownAddress, settle } from '/Users/shreyamendi/lca/lca-v2-look/scripts/uat/lib.mjs'
import { confirmIfAsked } from './confirm.mjs'
import { totpNow } from '../ops/totp.mjs'

export * from '/Users/shreyamendi/lca/lca-v2-look/scripts/uat/lib.mjs'
export { confirmIfAsked, outboxEmail } from './confirm.mjs'

/** The sign-up a person makes: the form, then the emailed link with their password, then About you. */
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

/**
 * R6.11: a new company asks its owner (and its admins and accountants) for a second factor before the books open. The
 * person sets up an authenticator app from the key the screen shows, types its code, keeps the recovery codes, and
 * lands where they were. The key (c.appKey) and the recovery codes (c.recoveryCodes) stay on `c` for a later sign-in. A tree from before R6.11 has no such
 * screen, and nothing happens.
 */
export async function setUpSecondFactor(page, c) {
  const asks = await page.evaluate(() => fetch('/api/auth/second-factor').then((r) => (r.ok ? r.json() : null)).catch(() => null))
  if (!asks?.company?.asks_you || asks.has) return
  const heading = page.getByRole('heading', { name: 'Set up a second factor' })
  await heading.waitFor({ timeout: 30000 })
  await page.getByRole('button', { name: 'Show the QR code' }).click()
  const key = ((await page.getByLabel('Key for your authenticator app').textContent()) ?? '').trim()
  c.appKey = key
  await page.getByRole('textbox', { name: 'Code from the app' }).fill(totpNow(key))
  await page.getByRole('button', { name: 'Confirm' }).click()
  const codes = page.getByRole('list', { name: 'Recovery codes' })
  await codes.waitFor({ timeout: 30000 })
  c.recoveryCodes = (await codes.locator('li').allInnerTexts()).map((t) => t.trim())
  await page.getByRole('checkbox', { name: /kept these codes/ }).check()
  await page.getByRole('button', { name: 'Done' }).click()
  await heading.waitFor({ state: 'detached', timeout: 30000 })
  await settle(page, 1000)
}
