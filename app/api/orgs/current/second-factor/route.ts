/**
 * GET, PUT /api/orgs/current/second-factor: the company's rule "owners, admins and accountants need a second factor"
 * (doc 15 R6.11, S-D3). Any member reads it; only the owner changes it. Turning it on takes effect at once (anyone in
 * those roles without one is sent to set one up); turning it off asks for the owner's password again.
 */
import { NextRequest, NextResponse } from 'next/server'
import { requireAuth } from '@/lib/auth'
import { isAuthError } from '@/lib/route-guard'
import { internalError, readJson } from '@/lib/http'
import { ensureOrg } from '@/lib/org'
import { recordSecurityEvent } from '@/lib/security-events'
import { confirmIdentity } from '@/lib/auth/confirm'
import { orgRequiresSecondFactor, secondFactorRefusal, setOrgRule } from '@/lib/auth/second-factor'

export async function GET(request: NextRequest) {
  try {
    const userId = await requireAuth(request)
    const org = await ensureOrg(userId)
    return NextResponse.json({ required: await orgRequiresSecondFactor(org.org_id) })
  } catch (error) {
    if (isAuthError(error)) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    return internalError('org second factor', "Could not read the company's rule", error)
  }
}

export async function PUT(request: NextRequest) {
  try {
    const userId = await requireAuth(request)
    const org = await ensureOrg(userId)
    if (org.org_role !== 'owner') return NextResponse.json({ error: "Only the company's owner sets this rule" }, { status: 403 })
    const needed = await secondFactorRefusal(userId, org)
    if (needed) return needed
    const json = await readJson(request)
    if (!json.ok) return json.response
    const required = json.body?.required
    if (typeof required !== 'boolean') return NextResponse.json({ error: 'required: true or false' }, { status: 400 })
    if ((await orgRequiresSecondFactor(org.org_id)) === required) return NextResponse.json({ success: true, required })
    if (!required) {
      const refused = await confirmIdentity(request, userId, json.body?.password, 'factor_rule')
      if (refused) return refused
    }
    await setOrgRule(org.org_id, required)
    await recordSecurityEvent('org.factor_rule', { userId, request, details: { org_id: org.org_id, required } })
    return NextResponse.json({ success: true, required })
  } catch (error) {
    if (isAuthError(error)) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    return internalError('org second factor', "Could not change the company's rule", error)
  }
}
