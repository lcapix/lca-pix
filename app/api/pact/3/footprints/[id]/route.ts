// GET /api/pact/3/footprints/{id}: one footprint shared with the partner calling (PACT v3 GetFootprint). One that is
// not theirs is not found, the same as one that does not exist.
import { NextRequest, NextResponse } from 'next/server'
import { getFootprint } from '@/lib/suppliers/pact'
import { asPartner } from '@/lib/suppliers/pact-http'

export const runtime = 'nodejs'

export const GET = (request: NextRequest, c: { params: Promise<{ id: string }> }) =>
  asPartner(request, async (p) => NextResponse.json({ data: await getFootprint(p, (await c.params).id) }))
