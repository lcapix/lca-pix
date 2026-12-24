/** The answers shared by the routes a supplier uses with no sign-in: one body for every link that does not work. */
import { NextResponse } from 'next/server'
import { internalError } from '@/lib/http'
import { PayloadTooLargeError } from '@/lib/rate-limit'
import { UploadRefused } from '@/lib/uploads/room'
import { CalcError } from './calculator'
import { AnswerRefused, LINK_DEAD, LinkDead } from './requests'

export const NO_STORE = { 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' }

export function supplierError(error: unknown, context: string): NextResponse {
  if (error instanceof LinkDead) return NextResponse.json({ error: LINK_DEAD, code: 'link_dead' }, { status: 400, headers: NO_STORE })
  if (error instanceof AnswerRefused) return NextResponse.json({ error: error.message }, { status: error.status, headers: NO_STORE })
  if (error instanceof CalcError) return NextResponse.json({ error: error.message }, { status: 400, headers: NO_STORE })
  if (error instanceof PayloadTooLargeError) return NextResponse.json({ error: 'The file is too large. Send one of up to 10 MB.' }, { status: 413, headers: NO_STORE })
  // The company's own room is its business: the supplier is told only that it cannot be taken.
  if (error instanceof UploadRefused) return NextResponse.json({ error: 'The company cannot take this file now. Tell them, and try again later.' }, { status: 413, headers: NO_STORE })
  return internalError(context, 'This did not go through. Try again.', error as Error)
}
