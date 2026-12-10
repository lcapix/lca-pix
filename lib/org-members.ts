// Who belongs to an organisation, and in which role (V2 Phase 8). Four
// roles: the owner (one, never changed or removed here), admins, the
// accountant (the books, not the organisation: lib/ledger/http.ts) and
// members (projects only). A person joins by accepting an emailed invitation
// (lib/org-invitations.ts, doc 15 R6.6): nobody is put in without saying yes.
// Only the owner makes or unmakes an admin; the owner or an admin invites and
// removes accountants and members. Each change is in the audit log, and in the security log of both
// people (lib/security-events.ts, R6.4).

import { query, queryOne } from '@/lib/db-helpers'
import { recordAudit } from '@/lib/audit'
import { recordSecurityEvent } from '@/lib/security-events'
import type { OrgRole } from '@/lib/org'

export class MemberError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message)
    this.name = 'MemberError'
  }
}

export type GrantableRole = Exclude<OrgRole, 'owner'>

/** May `actor` give or take away `role`? */
export function mayManage(actor: OrgRole, role: OrgRole): boolean {
  if (role === 'owner') return false
  if (actor === 'owner') return true
  return actor === 'admin' && (role === 'accountant' || role === 'member')
}

export async function listMembers(orgId: number) {
  const rows = await query<any>(
    `SELECT m.user_id, a.full_name, a.username, a.email, m.org_role, m.added_at
       FROM org_members m JOIN account a ON a.id = m.user_id WHERE m.org_id = ? ORDER BY CASE m.org_role WHEN 'owner' THEN 0 WHEN 'admin' THEN 1 WHEN 'accountant' THEN 2 ELSE 3 END, a.id`,
    [orgId],
  )
  return rows.map((r: any) => ({
    user_id: Number(r.user_id),
    name: r.full_name ?? r.username,
    email: String(r.email),
    org_role: String(r.org_role) as OrgRole,
    added_at: r.added_at,
  }))
}

type Req = { headers: { get(name: string): string | null } }

async function roleOf(orgId: number, userId: number): Promise<OrgRole | null> {
  const r = await queryOne<any>(`SELECT org_role FROM org_members WHERE org_id = ? AND user_id = ?`, [orgId, userId])
  return r ? (String(r.org_role) as OrgRole) : null
}

export async function changeRole(orgId: number, actor: { userId: number; role: OrgRole }, userId: number, role: GrantableRole, request?: Req) {
  const current = await roleOf(orgId, userId)
  if (!current) throw new MemberError('Not a member of this organisation', 404)
  if (current === 'owner') throw new MemberError("The owner's role does not change here", 403)
  if (!mayManage(actor.role, current) || !mayManage(actor.role, role)) throw new MemberError('Only the owner makes or unmakes an admin', 403)
  await query(`UPDATE org_members SET org_role = ? WHERE org_id = ? AND user_id = ?`, [role, orgId, userId])
  if (role !== current) await recordSecurityEvent('member.role_changed', { userId: actor.userId, subjectUserId: userId, request, details: { org_id: orgId, from: current, to: role } })
  await recordAudit({ userId: actor.userId, action: 'update', table: 'org_members', recordId: userId, before: { org_id: orgId, org_role: current }, after: { org_id: orgId, org_role: role }, request })
  return (await listMembers(orgId)).find((m) => m.user_id === userId)!
}

export async function removeMember(orgId: number, actor: { userId: number; role: OrgRole }, userId: number, request?: Req) {
  const current = await roleOf(orgId, userId)
  if (!current) throw new MemberError('Not a member of this organisation', 404)
  if (current === 'owner') throw new MemberError('The owner is not removed', 403)
  if (!mayManage(actor.role, current)) throw new MemberError('Only the owner removes an admin', 403)
  await query(`DELETE FROM org_members WHERE org_id = ? AND user_id = ?`, [orgId, userId])
  // Acting for an organisation they left is over: lib/org.ts picks another next time.
  await query(`UPDATE account SET current_org_id = NULL WHERE id = ? AND current_org_id = ?`, [userId, orgId])
  await recordAudit({ userId: actor.userId, action: 'delete', table: 'org_members', recordId: userId, before: { org_id: orgId, org_role: current }, request })
  await recordSecurityEvent('member.removed', { userId: actor.userId, subjectUserId: userId, request, details: { org_id: orgId, role: current } })
}
