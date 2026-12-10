/**
 * Sign-up confirms by email (doc 15 R6.5): POST /api/auth/signup answers 202 "check your email", and the account opens
 * only when the emailed link's token comes back with the password (POST /api/auth/verify-email). The scripts that make
 * throwaway accounts (smoke, load test, perf seed) read that link from the local outbox the server writes when it has
 * no email service (MAIL_OUTBOX_DIR, lib/email.ts), the way a person reads their inbox.
 *
 * Point MAIL_OUTBOX_DIR at the same folder the server under test uses. Against a live address that sends real email
 * there is no outbox: those runs need accounts confirmed by hand (decided with the host, doc 15 R6.12).
 *
 * The token is a working credential: return it, never print it.
 */
import fs from 'node:fs'
import path from 'node:path'

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

export function outboxReady() {
  return Boolean(process.env.MAIL_OUTBOX_DIR)
}

/** The token in the newest email of `purpose` to `email` whose link matches `link`, waiting up to `ms`. */
async function tokenFrom(email, purpose, link, ms, what) {
  const dir = process.env.MAIL_OUTBOX_DIR
  if (!dir) throw new Error('these emails are read from the outbox: set MAIL_OUTBOX_DIR to the outbox the server under test writes to')
  const want = String(email).toLowerCase()
  const end = Date.now() + ms
  while (Date.now() < end) {
    const names = fs.existsSync(dir) ? fs.readdirSync(dir).filter((n) => n.endsWith('.json')).sort().reverse() : []
    for (const n of names) {
      const mail = JSON.parse(fs.readFileSync(path.join(dir, n), 'utf8'))
      if (String(mail.to).toLowerCase() !== want || mail.purpose !== purpose) continue
      const found = (mail.links ?? []).find((l) => link.test(l))
      if (found) return new URL(found).searchParams.get('token')
    }
    await sleep(200)
  }
  throw new Error(`no ${what} arrived within ${ms / 1000} s`)
}

/** The token in the newest confirmation email to `email`, waiting up to `ms` (the send happens after the reply). */
export function confirmationToken(email, { ms = 20000 } = {}) {
  return tokenFrom(email, 'verify_email', /\/auth\/verify\?token=/, ms, 'confirmation email for a throwaway account')
}

/** The token in the newest invitation email to `email` (doc 15 R6.6): accepting it joins the organisation. */
export function invitationToken(email, { ms = 20000 } = {}) {
  return tokenFrom(email, 'org_invitation', /\/invite\?token=/, ms, 'invitation email')
}
