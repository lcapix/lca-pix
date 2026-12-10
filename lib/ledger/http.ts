// What every /api/books route shares (V2 Phase 2c): who is calling and for
// which organisation (their current one, from the session, never from the
// request: RIGOUR.md rule 12), the rule that only its owner, an admin or its
// accountant (Phase 8) opens the books, and the database's refusals turned
// into answers.
//
// The books hold payroll, margins and debts, so reading them takes the same
// role as changing them: a person who joined an organisation through a
// project invitation sees that project, not the books. The accountant works
// in the books (entries, the close, the opening, year-end exports) but does
// not set them up or change their settings; wage-level detail is for the
// roles the owner names (lib/ledger/settings.ts, D8).

import { NextRequest, NextResponse } from 'next/server'
import { requireAuth } from '@/lib/auth'
import { internalError } from '@/lib/http'
import { ensureOrg, type OrgMembership } from '@/lib/org'
import { secondFactorRefusal } from '@/lib/auth/second-factor'
import { isAuthError } from '@/lib/route-guard'
import { BooksError, withBooks } from './books'
import { booksSettings } from './settings'
import { erpLocked as isErpLocked } from './erp-lock'

export const ONLY_BOOKS_ROLES = "Only the organisation's owner, an admin or its accountant can open its books"
export const ONLY_OWNER_OR_ADMIN = "Only the organisation's owner or an admin can do this"
/** R6.8: a company's first /w visit sets its books up; that is the owner's or an admin's, never the accountant's. */
export const BOOKS_NOT_OPEN = "The company's owner or an admin opens its books first; then its accountant works in them"
export type BooksRole = 'owner' | 'admin' | 'accountant'
const BOOKS_ROLES: readonly BooksRole[] = ['owner', 'admin', 'accountant']

/** The caller and their current organisation, or the response that refuses them. `roles` narrows who may (owner and admin: setting the books up). */
export async function booksCaller(request: NextRequest, roles: readonly BooksRole[] = BOOKS_ROLES): Promise<{ userId: number; org: OrgMembership } | { response: NextResponse }> {
  const userId = await requireAuth(request)
  const org = await ensureOrg(userId)
  if (!(roles as readonly string[]).includes(org.org_role)) {
    const books = (BOOKS_ROLES as readonly string[]).includes(org.org_role)
    return { response: NextResponse.json({ error: books ? ONLY_OWNER_OR_ADMIN : ONLY_BOOKS_ROLES }, { status: 403 }) }
  }
  // R6.11 (S-D3): an owner, admin or accountant of a company whose rule is on sets up a second factor before the books open.
  const needed = await secondFactorRefusal(userId, org)
  if (needed) return { response: needed }
  const locked = await erpLocked(request, userId, org.org_id)
  if (locked) return { response: NextResponse.json({ error: locked }, { status: 409 }) }
  return { userId, org }
}

/** A change the company makes in its ERP, refused here when it keeps its books there (lib/ledger/erp-lock.ts). */
async function erpLocked(request: NextRequest, userId: number, orgId: number): Promise<string | null> {
  if (request.method === 'GET' || request.method === 'HEAD') return null
  const path = request.nextUrl?.pathname ?? new URL(request.url).pathname
  if (!isErpLocked(path)) return null
  const s = await withBooks(userId, orgId, (c) => booksSettings(c, orgId))
  return s?.books_kept_in === 'erp' ? `The books are kept in ${s.books_erp}: this is changed there, and read here` : null
}

export const bad = (error: string, status = 400) => NextResponse.json({ error }, { status })

/**
 * A refusal as an answer. The ledger triggers raise sentences meant for a
 * person (an unbalanced entry, a closed period, an edit to a posted entry);
 * a table constraint names itself, so it gets a sentence here instead.
 */
export function booksError(error: any, what: string): NextResponse {
  if (isAuthError(error)) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  // A refusal that carries its own status (UploadRefused, R6.7: 413) keeps it.
  if (error instanceof BooksError) return bad(error.message, typeof (error as any).status === 'number' ? (error as any).status : 400)
  const state = error?.sqlState
  if (state === '23505') return bad('That is in the books already (the same document line, account number or file).', 409)
  if (state === '23503') return bad('An account, period or document in the request is not in these books.')
  if (state === '23001' || state === '23P01') return bad(String(error.message), 409)
  if (state === '23514') {
    // Which rule refused it, for whoever reads the server's log (names only: no values from the request).
    console.error(`[books] ${what}: check ${error.constraint ?? '(unnamed)'} on ${error.table ?? '(unknown table)'} refused the write`)
    if (error.constraint === 'gl_accounts__cost_category') {
      return bad('A cost category belongs on an income or expense account, and it is one of the books\' categories.')
    }
    // A posting dated before (or after) the open years: say where the year is opened.
    if (/^no fiscal period covers/.test(String(error.message))) return bad(`${error.message}: open that year under Records, Months and history, then post again.`)
    // The journal's line rules have their sentence; any other table's rule is named, so a refusal is never misread.
    if (error.table === 'journal_lines') return bad('A line is a debit or a credit, not both, and a line with no amount carries kg CO2e; a quantity needs its unit.')
    return bad(error.constraint ? `A value broke a rule of the ${String(error.table ?? 'books').replace(/_/g, ' ')} (${error.constraint}).` : String(error.message))
  }
  if (state === '22P02' || state === '22007' || state === '22008') return bad('A date or number in the request is not valid.')
  return internalError('books', `Could not ${what}`, error)
}

/** "2026-03-15", a real calendar date. */
export const isDate = (s: unknown): s is string =>
  typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`)) && new Date(`${s}T00:00:00Z`).toISOString().startsWith(s)
