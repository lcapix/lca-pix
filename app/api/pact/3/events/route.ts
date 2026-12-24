// POST /api/pact/3/events: an event from a partner system (PACT v3). A request for a footprint is taken with 200, then
// answered to the address registered for that partner, once this answer has gone.
import { after, NextRequest, NextResponse } from 'next/server'
import { PayloadTooLargeError, readBodyCapped } from '@/lib/rate-limit'
import { PactError, receiveEvent } from '@/lib/suppliers/pact'
import { asPartner } from '@/lib/suppliers/pact-http'
import { log } from '@/lib/observability/log'

export const runtime = 'nodejs'
export const maxDuration = 60

export const POST = (request: NextRequest) => asPartner(request, async (p) => {
  let body: unknown
  try { body = JSON.parse(Buffer.from(await readBodyCapped(request, 2 * 1024 * 1024)).toString('utf8')) } catch (e) {
    throw new PactError(400, 'BadRequest', e instanceof PayloadTooLargeError ? 'The event is too large.' : 'The event is not readable.')
  }
  const answer = await receiveEvent(p, body)
  if (answer) after(() => answer().catch((err) => log('error', 'pact_answer_failed', { err })))
  return new NextResponse(null, { status: 200 })
})
