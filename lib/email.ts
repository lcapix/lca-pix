/**
 * Sending email (doc 15 R6.5; decided 2026-12-09: Resend, and "the code sends through a small interface with a local
 * test outbox"). The way is chosen from the environment, never from a request:
 *
 * - RESEND_API_KEY and MAIL_FROM set: sent through Resend (POST https://api.resend.com/emails, the key as a Bearer
 *   header, a User-Agent, and an Idempotency-Key; resend.com/docs/api-reference, read 2026-12-10).
 * - Otherwise MAIL_OUTBOX_DIR set, or not production: each email is written as one JSON file in the outbox folder
 *   (default .data/outbox, which git ignores). Development, the tests and the gates open their links from there. In
 *   production this warns: nobody receives those emails.
 * - Otherwise (production with neither): no mailer. A route that must send answers 503, "Email is not set up yet",
 *   rather than pretending it sent.
 *
 * Links in an email are built from NEXT_PUBLIC_APP_URL, never from the request's Host header (a forged Host would
 * otherwise put someone else's address in a reset link). Outside production, with it unset, the request's own
 * origin is used, so a local server on any port works.
 *
 * Sending happens after the answer (deliver): the reply to "send me a link" takes the same time whether or not an
 * account exists. The app runs as a long-lived server (not serverless), so the send finishes after the reply;
 * settleMail() waits for them all (tests, and a clean shutdown).
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { randomBytes, randomUUID } from 'node:crypto'
import { reportError } from '@/lib/observability/report'

export type EmailPurpose = 'verify_email' | 'account_exists' | 'reset_password' | 'reset_google' | 'password_changed' | 'org_invitation' | 'second_factor'

export interface OutgoingEmail {
  to: string
  subject: string
  text: string
  html: string
  purpose: EmailPurpose
}

export interface Mailer {
  readonly kind: 'resend' | 'outbox'
  send(email: OutgoingEmail): Promise<void>
}

type Env = Record<string, string | undefined>

const RESEND_URL = 'https://api.resend.com/emails'

class ResendMailer implements Mailer {
  readonly kind = 'resend'
  constructor(private readonly key: string, private readonly from: string) {}
  async send(e: OutgoingEmail): Promise<void> {
    const res = await fetch(RESEND_URL, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${this.key}`,
        'Content-Type': 'application/json',
        'User-Agent': 'lcapix/1.0',
        'Idempotency-Key': randomUUID(),
      },
      body: JSON.stringify({ from: this.from, to: [e.to], subject: e.subject, text: e.text, html: e.html }),
      signal: AbortSignal.timeout(15_000),
    })
    if (!res.ok) {
      // The status and Resend's own words; never the key.
      const why = await res.text().catch(() => '')
      throw new Error(`Resend answered ${res.status}: ${why.slice(0, 200)}`)
    }
  }
}

/** Every link in a text, for the outbox's readers. */
const LINKS = /https?:\/\/[^\s<>"')]+/g

class OutboxMailer implements Mailer {
  readonly kind = 'outbox'
  constructor(readonly dir: string) {}
  async send(e: OutgoingEmail): Promise<void> {
    mkdirSync(this.dir, { recursive: true, mode: 0o700 })
    const name = `${Date.now()}-${randomBytes(4).toString('hex')}.json`
    const body = { ...e, links: e.text.match(LINKS) ?? [], sent_at: new Date().toISOString() }
    writeFileSync(path.join(this.dir, name), JSON.stringify(body, null, 2), { mode: 0o600 })
  }
}

let warned = false

/** The mailer this environment sends with, or null when it has none (production without Resend or an outbox). */
export function getMailer(env: Env = process.env): Mailer | null {
  const key = env.RESEND_API_KEY?.trim()
  const from = env.MAIL_FROM?.trim()
  if (key && from) return new ResendMailer(key, from)
  const production = env.NODE_ENV === 'production'
  const dir = env.MAIL_OUTBOX_DIR?.trim()
  if (dir || !production) {
    if (production && !warned) {
      warned = true
      console.warn('[email] MAIL_OUTBOX_DIR is set in production: emails are written to a folder, nobody receives them; set RESEND_API_KEY and MAIL_FROM')
    }
    return new OutboxMailer(path.resolve(dir || path.join(process.cwd(), '.data', 'outbox')))
  }
  return null
}

/** The address links point at: NEXT_PUBLIC_APP_URL, else (outside production) the request's own origin. */
export function appUrl(request: { url: string }, env: Env = process.env): string | null {
  const set = env.NEXT_PUBLIC_APP_URL?.trim()
  if (set) return set.replace(/\/+$/, '')
  if (env.NODE_ENV === 'production') return null
  try {
    return new URL(request.url).origin
  } catch {
    return null
  }
}

/** The answer when email cannot be sent here at all. */
export const EMAIL_NOT_SET_UP = 'Email is not set up on this server yet, so sign-up and password resets are paused. Tell whoever runs LCAPIX.'

const pending = new Set<Promise<void>>()

/** Send after the reply. A failure is reported, never thrown at the person who asked. */
export function deliver(mailer: Mailer, email: OutgoingEmail): void {
  const p = mailer
    .send(email)
    .catch((err) => reportError(err, { event: 'email.send_failed', purpose: email.purpose, mailer: mailer.kind }))
    .finally(() => pending.delete(p))
  pending.add(p)
}

/** Wait for every email still being sent. */
export async function settleMail(): Promise<void> {
  while (pending.size) await Promise.allSettled([...pending])
}

const escapeHtml = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

/** An email from paragraphs: the text version as written, the HTML with each link made clickable. */
export function composeEmail(to: string, purpose: EmailPurpose, subject: string, paragraphs: string[]): OutgoingEmail {
  const text = paragraphs.join('\n\n') + '\n\nLCAPIX\n'
  const html =
    paragraphs
      .map((p) => `<p>${escapeHtml(p).replace(/https?:\/\/[^\s<>"')]+/g, (u) => `<a href="${u}">${u}</a>`)}</p>`)
      .join('\n') + '\n<p>LCAPIX</p>\n'
  return { to, purpose, subject, text, html }
}
