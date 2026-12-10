// Confirming a sign-up the way a person does (doc 15 R6.5): after "Create account" the page says "Check your email";
// the emailed link opens /auth/verify, where the sign-up password is typed and "Confirm and continue" opens the
// account and goes on to About you. Outside production the email lands in the local outbox (MAIL_OUTBOX_DIR,
// lib/email.ts), read here as a person reads their inbox. On a tree from before R6.5 the page goes straight to About
// you, and this only waits for it, so a script using it runs against either.
//
// The outbox files hold working links: nothing here prints a link or its token.
import fs from 'node:fs'
import path from 'node:path'

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

/** The newest email of `purpose` to `to` in the outbox, sent at or after `after` (ms), waiting up to `ms`. */
export async function outboxEmail(to, purpose, { ms = 20000, after = 0 } = {}) {
  const dir = process.env.MAIL_OUTBOX_DIR
  if (!dir) throw new Error('MAIL_OUTBOX_DIR is not set: point it at the outbox the server under test writes to')
  const want = String(to).toLowerCase()
  const end = Date.now() + ms
  while (Date.now() < end) {
    const names = fs.existsSync(dir) ? fs.readdirSync(dir).filter((n) => n.endsWith('.json')).sort().reverse() : []
    for (const n of names) {
      if (Number(n.split('-')[0]) < after) break
      const mail = JSON.parse(fs.readFileSync(path.join(dir, n), 'utf8'))
      if (String(mail.to).toLowerCase() === want && mail.purpose === purpose) return mail
    }
    await sleep(250)
  }
  throw new Error(`no ${purpose} email to the account arrived in the outbox within ${ms / 1000} s`)
}

/**
 * Call right after clicking "Create account" (pass the time just before the click as `asked`). Resolves on About you
 * (/auth/onboarding), having confirmed from the emailed link when the page asked for it.
 */
export async function confirmIfAsked(page, email, password, { asked = Date.now() - 5000, timeout = 60000 } = {}) {
  const check = page.getByRole('heading', { name: 'Check your email' })
  // Whichever comes first; the other waiter is caught so its later timeout cannot crash the run.
  await Promise.race([
    page.waitForURL(/\/auth\/onboarding/, { timeout }).catch(() => {}),
    check.waitFor({ timeout }).catch(() => {}),
  ])
  if (/\/auth\/onboarding/.test(page.url())) return
  const mail = await outboxEmail(email, 'verify_email', { after: asked })
  const link = (mail.links ?? []).find((l) => /\/auth\/verify\?token=/.test(l))
  if (!link) throw new Error('the confirmation email has no /auth/verify link')
  // The link's path and token, on the server this page is on.
  const u = new URL(link)
  await page.goto(new URL(u.pathname + u.search, new URL(page.url()).origin).href)
  await page.getByLabel('Password', { exact: true }).fill(password)
  await page.getByRole('button', { name: 'Confirm and continue' }).click()
  await page.waitForURL(/\/auth\/onboarding/, { timeout })
}
