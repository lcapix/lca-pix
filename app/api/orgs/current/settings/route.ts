// GET, PUT /api/orgs/current/settings: the current organisation's currency,
// discount rate and fiscal-year start (V2 Phase 2a). Read and written inside
// withOrg, so Postgres row-level security checks the organisation a second
// time. Any member reads them; an owner or admin changes them. A change is
// kept in the books' history under who made it, and once the books hold an
// entry the currency and fiscal-year start no longer change (migrate-217).

import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { requireAuth } from '@/lib/auth';
import { isAuthError } from '@/lib/route-guard';
import { internalError, readJson } from '@/lib/http';
import { ensureOrg, withOrg } from '@/lib/org';
import { withBooks } from '@/lib/ledger/books';

const Body = z
  .object({
    currency: z.string().regex(/^[A-Z]{3}$/, 'a three-letter currency code').optional(),
    /** A 0 to 1 fraction (RIGOUR.md rule 8), e.g. 0.07 for 7%. */
    discount_rate: z.number().min(0).lt(1).nullable().optional(),
    fiscal_year_start_month: z.number().int().min(1).max(12).optional(),
    /** Equity account a year closes into. Absent: account 3100. */
    retained_earnings_account_id: z.number().int().positive().optional(),
  })
  .strict();

const read = (orgId: number) =>
  withOrg(orgId, async (conn) => {
    const [[row]]: any = await conn.query(
      `SELECT org_id, currency, discount_rate, fiscal_year_start_month, retained_earnings_account_id FROM org_settings WHERE org_id = ?`,
      [orgId],
    );
    return row
      ? {
          ...row,
          discount_rate: row.discount_rate === null ? null : Number(row.discount_rate),
          retained_earnings_account_id: row.retained_earnings_account_id === null ? null : Number(row.retained_earnings_account_id),
        }
      : null;
  });

export async function GET(request: NextRequest) {
  try {
    const userId = await requireAuth(request);
    const org = await ensureOrg(userId);
    const settings = await read(org.org_id);
    if (!settings) return NextResponse.json({ error: 'This organisation has no settings row' }, { status: 409 });
    return NextResponse.json({ success: true, org, settings });
  } catch (error: any) {
    if (isAuthError(error)) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    return internalError('org settings', 'Could not read the organisation settings', error);
  }
}

export async function PUT(request: NextRequest) {
  try {
    const userId = await requireAuth(request);
    const org = await ensureOrg(userId);
    if (org.org_role !== 'owner' && org.org_role !== 'admin') {
      return NextResponse.json({ error: 'Only an owner or admin of the organisation can change its settings' }, { status: 403 });
    }
    const json = await readJson(request);
    if (!json.ok) return json.response;
    const parsed = Body.safeParse(json.body);
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      return NextResponse.json({ error: `${issue?.path.join('.') || 'body'}: ${issue?.message ?? 'invalid'}` }, { status: 400 });
    }
    const nextRe = parsed.data.retained_earnings_account_id;
    if (nextRe !== undefined) {
      const refused = await withBooks(userId, org.org_id, async (conn) => {
        const [[account]]: any = await conn.query(
          `SELECT account_type FROM gl_accounts WHERE org_id = ? AND account_id = ?`,
          [org.org_id, nextRe],
        );
        if (!account || account.account_type !== 'equity') return 'The retained-earnings account must be an equity account in these books.';
        const [[held]]: any = await conn.query(
          `SELECT coalesce(s.retained_earnings_account_id, a.account_id) AS account_id,
                  EXISTS (
                    SELECT 1 FROM year_closes c
                      JOIN journal_lines l ON l.entry_id = c.entry_id AND l.org_id = c.org_id
                     WHERE c.org_id = s.org_id AND c.kind = 'close' AND l.account_id = coalesce(s.retained_earnings_account_id, a.account_id)
                       AND NOT EXISTS (SELECT 1 FROM year_closes r WHERE r.org_id = c.org_id AND r.reverses_close_id = c.year_close_id)
                  ) AS closed
             FROM org_settings s
             LEFT JOIN gl_accounts a ON a.org_id = s.org_id AND a.account_number = '3100'
            WHERE s.org_id = ?`,
          [org.org_id],
        );
        if (held?.closed && Number(held.account_id) !== nextRe) return 'A year has already closed into the retained-earnings account, so it no longer changes.';
        return null;
      });
      if (refused) return NextResponse.json({ error: refused }, { status: refused.startsWith('A year') ? 409 : 400 });
    }
    const set = Object.entries(parsed.data).filter(([, v]) => v !== undefined);
    if (set.length) {
      await withBooks(userId, org.org_id, (conn) =>
        conn.query(`UPDATE org_settings SET ${set.map(([k]) => `${k} = ?`).join(', ')} WHERE org_id = ?`, [
          ...set.map(([, v]) => v),
          org.org_id,
        ]),
      );
    }
    return NextResponse.json({ success: true, org, settings: await read(org.org_id) });
  } catch (error: any) {
    if (isAuthError(error)) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    // The settings lock (migrate-217): its sentence says why.
    if (error?.sqlState === '23514' && !error.constraint) return NextResponse.json({ error: String(error.message) }, { status: 409 });
    return internalError('org settings', 'Could not change the organisation settings', error);
  }
}
