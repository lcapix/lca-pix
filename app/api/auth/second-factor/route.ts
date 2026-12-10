/**
 * GET /api/auth/second-factor: your second factors, in the words the Security page shows (doc 15 R6.11). Your
 * authenticator app and passkeys (never a secret or a key), recovery codes left, whether your current company asks you
 * for one, and the password length your account needs (S-D3).
 */
import { NextRequest, NextResponse } from 'next/server'
import { isPasswordLogin, requireAuth } from '@/lib/auth'
import { isAuthError } from '@/lib/route-guard'
import { internalError } from '@/lib/http'
import { queryOne } from '@/lib/db-helpers'
import { currentOrg } from '@/lib/org'
import { signedInRecently } from '@/lib/auth/confirm'
import { factorState, mustHaveSecondFactor, orgRequiresSecondFactor, passwordMinimum } from '@/lib/auth/second-factor'

export async function GET(request: NextRequest) {
  try {
    const userId = await requireAuth(request)
    const account = await queryOne<any>('SELECT password_hash FROM account WHERE id = ?', [userId])
    const state = await factorState(userId)
    const org = await currentOrg(userId)
    return NextResponse.json(
      {
        ...state,
        signs_in_with: isPasswordLogin(account?.password_hash) ? 'password' : 'google',
        signed_in_recently: await signedInRecently(request),
        company: org
          ? { name: org.org_name, role: org.org_role, rule: await orgRequiresSecondFactor(org.org_id), asks_you: await mustHaveSecondFactor(org) }
          : null,
        password_minimum: await passwordMinimum(userId),
      },
      { headers: { 'Cache-Control': 'no-store' } },
    )
  } catch (error) {
    if (isAuthError(error)) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    return internalError('second factor', 'Could not read your second factors', error)
  }
}
