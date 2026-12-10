// The gate helpers for this tree (doc 15 R6.5). Everything comes from the shared UAT library in lca-v2-look, except
// signUp: here a sign-up answers "Check your email", and the account opens only from the emailed link with the typed
// password (scripts/uat/confirm.mjs reads it from the local outbox). Against a tree from before R6.5 it does what it
// always did, so one gate runs against either.
import { go, ownAddress, settle } from '/Users/shreyamendi/lca/lca-v2-look/scripts/uat/lib.mjs'
import { confirmIfAsked } from './confirm.mjs'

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
}
