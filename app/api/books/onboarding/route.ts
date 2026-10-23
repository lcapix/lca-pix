// GET /api/books/onboarding: where the organisation stands on the way to
// closing its first month in V2 (V2 Phase 8): the books set up; a facility
// with its NAICS code and grid subregion; its people; the opening (D17); the
// first month's bills, payroll and bank statement, closed; a first product;
// and what its records are ready for. Each step is read from the books, with
// what to do next.

import { NextRequest, NextResponse } from 'next/server';
import { withBooks } from '@/lib/ledger/books';
import { booksCaller, booksError } from '@/lib/ledger/http';
import { onboardingStatus } from '@/lib/ledger/onboarding';

export async function GET(request: NextRequest) {
  try {
    const caller = await booksCaller(request);
    if ('response' in caller) return caller.response;
    const onboarding = await withBooks(caller.userId, caller.org.org_id, (conn) => onboardingStatus(conn, caller.org.org_id));
    return NextResponse.json({ success: true, onboarding });
  } catch (error: any) {
    return booksError(error, 'read the onboarding');
  }
}
