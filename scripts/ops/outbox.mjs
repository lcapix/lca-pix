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

/** The token in the newest confirmation email to `email`, waiting up to `ms` (the send happens after the reply). */
export async function confirmationToken(email, { ms = 20000 } = {}) {
  const dir = process.env.MAIL_OUTBOX_DIR
  if (!dir) throw new Error('sign-up confirms by email: set MAIL_OUTBOX_DIR to the outbox the server under test writes to')
  const want = String(email).toLowerCase()
  const end = Date.now() + ms
  while (Date.now() < end) {
    const names = fs.existsSync(dir) ? fs.readdirSync(dir).filter((n) => n.endsWith('.json')).sort().reverse() : []
    for (const n of names) {
      const mail = JSON.parse(fs.readFileSync(path.join(dir, n), 'utf8'))
      if (String(mail.to).toLowerCase() !== want || mail.purpose !== 'verify_email') continue
      const link = (mail.links ?? []).find((l) => /\/auth\/verify\?token=/.test(l))
      if (link) return new URL(link).searchParams.get('token')
    }
    await sleep(200)
  }
  throw new Error(`no confirmation email for a throwaway account arrived within ${ms / 1000} s`)
}
