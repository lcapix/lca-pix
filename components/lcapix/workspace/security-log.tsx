'use client'

// Your security log (doc 15 R6.4; SECURITY_PLAN S8): your sign-ins and failed ones, sign-outs, sessions ended, a limit
// that stopped you, and changes to who belongs to an organisation, made by you or about you. Read from
// GET /api/auth/security-events; nobody else's events are ever shown.
import { useEffect, useState } from 'react'
import { apiRequest } from '@/lib/api-client'
import { Callout, Card, ErrorCard } from '@/components/lcapix/ds'
import { BooksTable } from '@/components/lcapix/books/books-table'
import { HeadParts } from './head-slots'

/** Sent when something on the Security page changed your account (a second factor added or removed, new recovery codes), so the log reads again. */
export const SECURITY_CHANGED = 'lcapix:security-changed'

type Shown = {
  event_id: number
  occurred_at: string
  kind: string
  about_you: boolean
  address: string | null
  user_agent: string | null
  details: Record<string, any>
  other_person: string | null
  organisation: string | null
}

const METHOD: Record<string, string> = { password: 'with your password', google: 'with Google' }
const REASON: Record<string, string> = {
  wrong_password: 'the password was wrong',
  inactive: 'the account is switched off',
  unverified: 'the email was not confirmed yet',
  factor_locked: 'the second factor is turned off and no recovery code is left',
}
// The second step of a sign-in (R6.11), by what was used.
const SECOND: Record<string, string> = { app: 'a code from your authenticator app', recovery: 'a recovery code', passkey: 'a passkey' }
const FACTOR: Record<string, string> = { app: 'An authenticator app', passkey: 'A passkey' }
// By policy id, as the log stores them (lib/rate-limit.ts RATE_LIMITS[...].id).
const LIMIT: Record<string, string> = {
  login: 'sign-in attempts from one place',
  'login-address': 'sign-in attempts from one address',
  'login-account': 'failed sign-ins on your account',
  signup: 'sign-ups from one address',
  google: 'Google sign-ins from one address',
  'email-to': 'emails to one address in an hour',
  'password-links': 'password links asked for from one address',
  'second-step': 'wrong codes at a sign-in',
  insights: 'insight write-ups asked for in an hour',
  'ingest-preview': 'files read for a preview in an hour',
  assessments: 'assessments run in an hour',
  changes: 'what-if changes tried in an hour',
  'pubchem-enrich': 'substance look-ups at PubChem in an hour',
  'cost-rates': 'wage, energy and metal price look-ups in an hour',
  'member-lookups': 'people looked up in an hour',
  uploads: 'files uploaded in an hour',
  exports: 'files built for download in an hour',
  'supplier-link': "a supplier's link opened",
  'supplier-answer': "answers sent to one supplier's link in an hour",
  'pact-token': "a partner system's sign-ins",
  'pact-calls': "a partner system's calls",
  reads: 'pages and data read in a minute',
  writes: 'changes saved in a minute',
  anonymous: 'requests while signed out',
}
const ROLE: Record<string, string> = { owner: 'owner', admin: 'admin', accountant: 'accountant', member: 'member' }
const org = (e: Shown) => e.organisation ?? 'an organisation that no longer exists'
const person = (e: Shown) => e.other_person ?? 'someone whose account is gone'

/** One event in words, from the reader's side. */
export function eventWords(e: Shown): string {
  const d = e.details ?? {}
  switch (e.kind) {
    case 'sign_in': return `Signed in ${METHOD[d.method] ?? ''}${d.second ? ` and ${SECOND[d.second] ?? 'a second factor'}` : ''}`.trim()
    case 'sign_in.failed':
      return d.during === 'password_change'
        ? 'A password change was refused: the current password was wrong'
        : d.during === 'delete_company'
          ? 'Deleting the company was refused: the password typed to confirm was wrong'
          : d.during === 'export_company'
            ? "Exporting the company's data was refused: the password typed to confirm was wrong"
            : d.during
              ? `A change to your second factor was refused: the password typed to confirm was wrong`
              : d.reason === 'wrong_code'
                ? `A sign-in failed at its second step: ${d.second === 'recovery' ? 'the recovery code was wrong' : d.second === 'passkey' ? 'the passkey was not accepted' : 'the code was wrong'}`
                : `A sign-in failed: ${REASON[d.reason] ?? 'it was refused'}`
    case 'sign_in.method_changed': return 'Your account now signs in with Google only; the password stopped working'
    case 'sign_up': return `Account created ${METHOD[d.method] ?? ''}`.trim()
    case 'sign_out': return 'Signed out'
    case 'sessions.ended':
      return d.reason === 'others'
        ? `Signed out everywhere else (${d.sessions} session${d.sessions === 1 ? '' : 's'})`
        : `Every session ended: the account was switched off`
    case 'email.verified': return 'Email confirmed from its link'
    case 'factor.added':
      return `${FACTOR[d.kind] ?? 'A second factor'} was added${d.label && d.kind === 'passkey' ? ` (${d.label})` : ''}${d.sessions_ended ? `; signed out everywhere else (${d.sessions_ended} session${d.sessions_ended === 1 ? '' : 's'})` : ''}`
    case 'factor.removed': return `${FACTOR[d.kind] ?? 'A second factor'} was removed${d.label && d.kind === 'passkey' ? ` (${d.label})` : ''}`
    case 'factor.disabled': return 'Your authenticator app was turned off after 100 wrong codes in a row'
    case 'recovery_codes.made': return 'Ten new recovery codes were made; the old ones stopped working'
    case 'recovery_code.used': return `Signed in with a recovery code; ${d.left ?? 'some'} left`
    case 'org.factor_rule':
      return d.required
        ? `You turned on ${org(e)}'s rule: owners, admins and accountants need a second factor`
        : `You turned off ${org(e)}'s rule: owners, admins and accountants no longer need a second factor`
    case 'password.changed':
      return d.sessions_ended ? `Password changed; signed out everywhere else (${d.sessions_ended} session${d.sessions_ended === 1 ? '' : 's'})` : 'Password changed'
    case 'password.reset_requested':
      return d.method === 'google' ? 'A password reset was asked for; your account signs in with Google, so none was sent' : 'A link to reset your password was emailed'
    case 'password.reset': return 'Password reset from an emailed link; every session was signed out'
    case 'rate_limit.hit': return `Paused for going too fast: ${LIMIT[d.policy] ?? 'too many requests'}`
    case 'member.invited': return `You invited ${d.email ?? 'someone'} to ${org(e)} as ${ROLE[d.role] ?? d.role}`
    case 'invitation.cancelled': return `You cancelled the invitation for ${d.email ?? 'someone'} to ${org(e)}`
    case 'invitation.accepted':
      return e.about_you
        ? `${person(e)} accepted your invitation and joined ${org(e)} as ${ROLE[d.role] ?? d.role}`
        : `You accepted ${e.other_person ? `${e.other_person}'s` : 'an'} invitation and joined ${org(e)} as ${ROLE[d.role] ?? d.role}`
    case 'invitation.declined': return `${d.email ?? 'Someone'} declined your invitation to ${org(e)}`
    case 'member.added':
      return e.about_you ? `${person(e)} added you to ${org(e)} as ${ROLE[d.role] ?? d.role}` : `You added ${person(e)} to ${org(e)} as ${ROLE[d.role] ?? d.role}`
    case 'member.removed':
      return e.about_you ? `${person(e)} removed you from ${org(e)}` : `You removed ${person(e)} from ${org(e)}`
    case 'member.role_changed':
      return e.about_you
        ? `${person(e)} changed your role in ${org(e)} from ${ROLE[d.from] ?? d.from} to ${ROLE[d.to] ?? d.to}`
        : `You changed ${person(e)}'s role in ${org(e)} from ${ROLE[d.from] ?? d.from} to ${ROLE[d.to] ?? d.to}`
    default: return e.kind
  }
}

/** The browser in a few words: the user agent's product, not its whole string. */
function browserOf(agent: string | null): string {
  if (!agent) return ''
  const a = agent
  const name = /Edg\//.test(a) ? 'Edge' : /Firefox\//.test(a) ? 'Firefox' : /Chrome\//.test(a) ? 'Chrome' : /Safari\//.test(a) ? 'Safari' : /node|undici|curl/i.test(a) ? 'a script' : 'a browser'
  const os = /Windows/.test(a) ? 'Windows' : /Mac OS X|Macintosh/.test(a) ? 'Mac' : /Android/.test(a) ? 'Android' : /iPhone|iPad/.test(a) ? 'iPhone or iPad' : /Linux/.test(a) ? 'Linux' : ''
  return os ? `${name} on ${os}` : name
}

const when = (iso: string) =>
  new Date(iso).toLocaleString('en-US', { year: 'numeric', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })

export function SecurityLog() {
  const [events, setEvents] = useState<Shown[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const load = () => {
    setError(null)
    apiRequest('/api/auth/security-events')
      .then(async (r) => {
        const b = await r.json().catch(() => ({}))
        if (!r.ok) throw new Error(b?.error ?? 'Could not read your security log')
        setEvents(b.events ?? [])
      })
      .catch((e) => setError(e.message))
  }
  useEffect(load, [])
  useEffect(() => {
    window.addEventListener(SECURITY_CHANGED, load)
    return () => window.removeEventListener(SECURITY_CHANGED, load)
  }, [])
  return (
    <>
      <HeadParts title="Security" />
      <Callout tone="info">
        Your last 50 events: sign-ins (and failed ones), sign-outs, password changes and resets, second factors and recovery codes, a pause for going too fast, invitations, and changes to which companies you belong to.
        If you see one you do not recognise, tell the company&apos;s owner.
      </Callout>
      {error ? (
        <ErrorCard title="Could not read your security log" cause={error} onRetry={load} />
      ) : (
        <Card>
          <BooksTable
            label="Your security log"
            head={['When', 'What', 'From']}
            rows={(events ?? []).map((e) => [
              when(e.occurred_at),
              eventWords(e),
              [e.address, browserOf(e.user_agent)].filter(Boolean).join(' · ') || 'not recorded',
            ])}
            empty={events === null ? 'Reading…' : 'Nothing yet.'}
          />
        </Card>
      )}
    </>
  )
}
