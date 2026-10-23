// What every /api/books route shares (V2 Phase 2c): who is calling and for
// which organisation (their current one, from the session, never from the
// request: RIGOUR.md rule 12), the rule that only its owner or an admin opens
// the books, and the database's refusals turned into answers.
//
// The books hold payroll, margins and debts, so reading them takes the same
// role as changing them: a person who joined an organisation through a
// project invitation sees that project, not the books.

import { NextRequest, NextResponse } from 'next/server'
import { requireAuth } from '@/lib/auth'
import { internalError } from '@/lib/http'
import { ensureOrg, type OrgMembership } from '@/lib/org'
import { isAuthError } from '@/lib/route-guard'
import { BooksError } from './books'

export const ONLY_OWNER_OR_ADMIN = "Only the organisation's owner or an admin can open its books"

/** The caller and their current organisation, or the response that refuses them. */
export async function booksCaller(request: NextRequest): Promise<{ userId: number; org: OrgMembership } | { response: NextResponse }> {
  const userId = await requireAuth(request)
  const org = await ensureOrg(userId)
  if (org.org_role !== 'owner' && org.org_role !== 'admin') {
    return { response: NextResponse.json({ error: ONLY_OWNER_OR_ADMIN }, { status: 403 }) }
  }
  return { userId, org }
}

export const bad = (error: string, status = 400) => NextResponse.json({ error }, { status })

/**
 * A refusal as an answer. The ledger triggers raise sentences meant for a
 * person (an unbalanced entry, a closed period, an edit to a posted entry);
 * a table constraint names itself, so it gets a sentence here instead.
 */
export function booksError(error: any, what: string): NextResponse {
  if (isAuthError(error)) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  if (error instanceof BooksError) return bad(error.message)
  const state = error?.sqlState
  if (state === '23505') return bad('That is in the books already (the same document line, account number or file).', 409)
  if (state === '23503') return bad('An account, period or document in the request is not in these books.')
  if (state === '23001' || state === '23P01') return bad(String(error.message), 409)
  if (state === '23514') {
    return bad(
      error.constraint
        ? 'A line is a debit or a credit, not both, and a line with no amount carries kg CO2e; a quantity needs its unit.'
        : String(error.message),
    )
  }
  if (state === '22P02' || state === '22007' || state === '22008') return bad('A date or number in the request is not valid.')
  return internalError('books', `Could not ${what}`, error)
}

/** "2026-03-15", a real calendar date. */
export const isDate = (s: unknown): s is string =>
  typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`)) && new Date(`${s}T00:00:00Z`).toISOString().startsWith(s)
