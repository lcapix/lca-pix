/**
 * Joining an organisation by invitation (doc 15 R6.6, gap 8; table org_invitations, migrate-291).
 *
 * The owner or an admin invites an email address in a role. The answer is the same whatever the address (an account
 * or none, signed in with Google, switched off), and the email goes after the reply, so nothing tells the inviter
 * who has an LCAPIX account. The person joins only by opening the emailed link while signed in with that same email:
 * the link proves they read that inbox, the sign-in proves the account. (Accounts from before R6.5 count as confirmed
 * without ever having proved their email, so the sign-in alone would not be enough.)
 *
 * An invitation lasts 7 days (her pick, 2026-12-09) and ends once: accepted, declined, cancelled or expired. Inviting
 * the same address again replaces the open invitation: a new link, and the old one stops working.
 * A month after an invitation ends or expires its row (with the address typed) is deleted, the next time that
 * organisation invites someone.
 *
 * In the security log: the inviter's own "invited" and "cancelled" (the email they typed, never an account), the
 * joining in both people's logs ("accepted"), and a refusal in the inviter's ("declined").
 */
import { createHash, randomBytes } from 'node:crypto'
import { execute, query, queryOne } from '@/lib/db-helpers'
import { composeEmail, type OutgoingEmail } from '@/lib/email'
import { recordAudit } from '@/lib/audit'
import { recordSecurityEvent } from '@/lib/security-events'
import { MemberError, mayManage, type GrantableRole } from '@/lib/org-members'
import type { OrgRole } from '@/lib/org'

export const INVITATION_LIFETIME_MS = 7 * 24 * 60 * 60 * 1000

const TOKEN = /^[A-Za-z0-9_-]{43}$/
const hashOf = (raw: string) => createHash('sha256').update(raw).digest('hex')
const OPEN = `accepted_at IS NULL AND declined_at IS NULL AND cancelled_at IS NULL`

type Req = { headers: { get(name: string): string | null } }

export class InvitationError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code: 'link_dead' | 'wrong_account',
  ) {
    super(message)
    this.name = 'InvitationError'
  }
}

export const LINK_DEAD = 'This invitation no longer works: it was used, cancelled, replaced by a newer one, or is more than 7 days old. Ask whoever invited you to send a new one.'

const ROLE_WORDS: Record<GrantableRole, string> = {
  admin: 'an admin (runs the books and manages people)',
  accountant: 'the accountant (works in the books and takes the year-end set)',
  member: 'a member (works on products and studies)',
}

/**
 * A name as it may appear in an email: no web or mail addresses (a company called "visit https://..." must not put a
 * clickable link in an email LCAPIX sends), no control characters, at most 80 characters.
 */
export function plainName(name: string | null | undefined, fallback: string): string {
  const cleaned = String(name ?? '')
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/\b(?:[a-z][a-z0-9+.-]*:\/\/|www\.)\S*/gi, '')
    .replace(/\S+@\S+/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80)
  return cleaned || fallback
}

export function invitationEmail(to: string, base: string, raw: string, w: { orgName: string; inviterName: string; role: GrantableRole }): OutgoingEmail {
  const org = plainName(w.orgName, 'a company')
  const who = plainName(w.inviterName, 'Someone')
  return composeEmail(to, 'org_invitation', `Join ${org} on LCAPIX`, [
    `${who} invited you to join ${org} on LCAPIX as ${ROLE_WORDS[w.role]}.`,
    `To accept, open this link and sign in with this email (${to}), or create an account with it first: ${base}/invite?token=${encodeURIComponent(raw)}`,
    'The link works for 7 days. If you were not expecting this, ignore it: nobody joins without accepting.',
  ])
}

export interface OpenInvitation {
  invitation_id: number
  email: string
  org_role: GrantableRole
  invited_by: string | null
  created_at: string
  expires_at: string
}

/** The open, unexpired invitations of an organisation, newest first. */
export async function listInvitations(orgId: number): Promise<OpenInvitation[]> {
  const rows = await query<any>(
    `SELECT i.invitation_id, i.email, i.org_role, coalesce(a.full_name, a.username) AS invited_by, i.created_at, i.expires_at
       FROM org_invitations i LEFT JOIN account a ON a.id = i.invited_by
      WHERE i.org_id = ? AND i.${OPEN.replace(/ AND /g, ' AND i.')} AND i.expires_at > now()
      ORDER BY i.created_at DESC, i.invitation_id DESC`,
    [orgId],
  )
  return rows.map((r: any) => ({
    invitation_id: Number(r.invitation_id),
    email: String(r.email),
    org_role: String(r.org_role) as GrantableRole,
    invited_by: r.invited_by ?? null,
    created_at: new Date(r.created_at).toISOString(),
    expires_at: new Date(r.expires_at).toISOString(),
  }))
}

/**
 * Invite `email` into the organisation as `org_role`. Returns the link's token (for the email only) and the
 * invitation. Refuses only what the inviter can already see: a role they may not give, or a person already in the
 * organisation (they are on its member list).
 */
export async function invite(orgId: number, actor: { userId: number; role: OrgRole }, b: { email: string; org_role: GrantableRole }, request?: Req) {
  if (!mayManage(actor.role, b.org_role)) throw new MemberError(b.org_role === 'admin' ? 'Only the owner makes an admin' : 'Only the owner or an admin adds people', 403)
  const email = b.email.trim()
  const member = await queryOne<any>(`SELECT 1 AS ok FROM org_members m JOIN account a ON a.id = m.user_id WHERE m.org_id = ? AND a.email = ?`, [orgId, email])
  if (member) throw new MemberError('They belong to this organisation already: change their role instead', 409)
  const raw = randomBytes(32).toString('base64url')
  // One open invitation per address: a new one replaces it (its link stops working).
  await execute(`UPDATE org_invitations SET cancelled_at = now() WHERE org_id = ? AND email = ? AND ${OPEN}`, [orgId, email])
  const row = await queryOne<any>(
    `WITH made AS (
       INSERT INTO org_invitations (org_id, email, org_role, invited_by, token_hash, expires_at)
       VALUES (?, ?, ?, ?, ?, now() + (? * interval '1 millisecond'))
       RETURNING invitation_id, created_at, expires_at)
     SELECT invitation_id, created_at, expires_at FROM made`,
    [orgId, email, b.org_role, actor.userId, hashOf(raw), INVITATION_LIFETIME_MS],
  )
  const invitationId = Number(row.invitation_id)
  // The addresses of invitations that ended or expired a month ago go as new ones come (the logs keep what happened).
  await execute(
    `DELETE FROM org_invitations WHERE org_id = ? AND (expires_at < now() - interval '30 days'
        OR coalesce(accepted_at, declined_at, cancelled_at) < now() - interval '30 days')`,
    [orgId],
  )
  await recordAudit({ userId: actor.userId, action: 'create', table: 'org_invitations', recordId: invitationId, after: { org_id: orgId, email, org_role: b.org_role }, request })
  await recordSecurityEvent('member.invited', { userId: actor.userId, request, details: { org_id: orgId, role: b.org_role, email } })
  return {
    raw,
    invitation: { invitation_id: invitationId, email, org_role: b.org_role, expires_at: new Date(row.expires_at).toISOString() },
  }
}

/** Cancel an open invitation (the owner or an admin; only the owner cancels an admin's). */
export async function cancelInvitation(orgId: number, actor: { userId: number; role: OrgRole }, invitationId: number, request?: Req) {
  const inv = await queryOne<any>(`SELECT email, org_role FROM org_invitations WHERE invitation_id = ? AND org_id = ? AND ${OPEN} AND expires_at > now()`, [invitationId, orgId])
  if (!inv) throw new MemberError('No open invitation with that id', 404)
  if (!mayManage(actor.role, inv.org_role)) throw new MemberError('Only the owner cancels an invitation to be an admin', 403)
  const done = await execute(`UPDATE org_invitations SET cancelled_at = now() WHERE invitation_id = ? AND ${OPEN}`, [invitationId])
  if (!done) throw new MemberError('No open invitation with that id', 404)
  await recordAudit({ userId: actor.userId, action: 'update', table: 'org_invitations', recordId: invitationId, after: { cancelled: true }, request })
  await recordSecurityEvent('invitation.cancelled', { userId: actor.userId, request, details: { org_id: orgId, role: String(inv.org_role), email: String(inv.email) } })
}

export interface InvitationView {
  org_name: string
  org_role: GrantableRole
  email: string
  invited_by: string | null
  expires_at: string
}

/** What an open invitation says, for whoever holds its link (nothing is used up). */
export async function peekInvitation(raw: unknown): Promise<InvitationView | null> {
  if (typeof raw !== 'string' || !TOKEN.test(raw)) return null
  const r = await queryOne<any>(
    `SELECT g.org_name, i.org_role, i.email, coalesce(a.full_name, a.username) AS invited_by, i.expires_at
       FROM org_invitations i JOIN organizations g ON g.org_id = i.org_id LEFT JOIN account a ON a.id = i.invited_by
      WHERE i.token_hash = ? AND i.${OPEN.replace(/ AND /g, ' AND i.')} AND i.expires_at > now()`,
    [hashOf(raw)],
  )
  if (!r) return null
  return { org_name: String(r.org_name), org_role: String(r.org_role) as GrantableRole, email: String(r.email), invited_by: r.invited_by ?? null, expires_at: new Date(r.expires_at).toISOString() }
}

/**
 * Accept: the link must still work and the signed-in account's email must be the invited one. Joins the organisation
 * in the invited role (an existing member keeps their role) and makes it the one they act for.
 */
export async function acceptInvitation(raw: unknown, userId: number, request?: Req) {
  if (typeof raw !== 'string' || !TOKEN.test(raw)) throw new InvitationError(LINK_DEAD, 400, 'link_dead')
  const me = await queryOne<any>(`SELECT email FROM account WHERE id = ? AND is_active = 1`, [userId])
  const inv = await queryOne<any>(
    `SELECT invitation_id, org_id, email, org_role, invited_by FROM org_invitations WHERE token_hash = ? AND ${OPEN} AND expires_at > now()`,
    [hashOf(raw)],
  )
  if (!inv || !me) throw new InvitationError(LINK_DEAD, 400, 'link_dead')
  // account.email compares without case (COLLATE ci), as sign-in does.
  const sameEmail = await queryOne<any>(`SELECT 1 AS ok FROM account WHERE id = ? AND email = ?`, [userId, String(inv.email)])
  if (!sameEmail) {
    throw new InvitationError(`This invitation was sent to ${inv.email}. Sign in with that email to accept it.`, 403, 'wrong_account')
  }
  // Two at once: one wins.
  const won = await execute(`UPDATE org_invitations SET accepted_at = now(), accepted_by = ? WHERE invitation_id = ? AND ${OPEN} AND expires_at > now()`, [userId, inv.invitation_id])
  if (!won) throw new InvitationError(LINK_DEAD, 400, 'link_dead')
  const orgId = Number(inv.org_id)
  const role = String(inv.org_role) as GrantableRole
  const joined = await execute(`INSERT INTO org_members (org_id, user_id, org_role) VALUES (?, ?, ?) ON CONFLICT (org_id, user_id) DO NOTHING`, [orgId, userId, role])
  await execute(`UPDATE account SET current_org_id = ? WHERE id = ?`, [orgId, userId])
  if (joined) {
    await recordAudit({ userId, action: 'create', table: 'org_members', recordId: userId, after: { org_id: orgId, org_role: role, invitation_id: Number(inv.invitation_id) }, request })
  }
  await recordSecurityEvent('invitation.accepted', {
    userId,
    subjectUserId: inv.invited_by == null ? null : Number(inv.invited_by),
    request,
    details: { org_id: orgId, role, joined: Boolean(joined) },
  })
  const org = await queryOne<any>(
    `SELECT g.org_id, g.org_name, m.org_role FROM organizations g JOIN org_members m ON m.org_id = g.org_id AND m.user_id = ? WHERE g.org_id = ?`,
    [userId, orgId],
  )
  return { org_id: orgId, org_name: String(org?.org_name ?? ''), org_role: String(org?.org_role ?? role) as OrgRole }
}

/** Decline: anyone holding the link (no sign-in needed). The inviter's log says so. */
export async function declineInvitation(raw: unknown, request?: Req) {
  if (typeof raw !== 'string' || !TOKEN.test(raw)) throw new InvitationError(LINK_DEAD, 400, 'link_dead')
  const inv = await queryOne<any>(
    `WITH done AS (
       UPDATE org_invitations SET declined_at = now() WHERE token_hash = ? AND ${OPEN} AND expires_at > now()
       RETURNING invitation_id, org_id, email, org_role, invited_by)
     SELECT invitation_id, org_id, email, org_role, invited_by FROM done`,
    [hashOf(raw)],
  )
  if (!inv) throw new InvitationError(LINK_DEAD, 400, 'link_dead')
  await recordSecurityEvent('invitation.declined', {
    subjectUserId: inv.invited_by == null ? null : Number(inv.invited_by),
    request,
    details: { org_id: Number(inv.org_id), role: String(inv.org_role), email: String(inv.email) },
  })
}
