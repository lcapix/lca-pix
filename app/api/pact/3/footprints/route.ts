// GET /api/pact/3/footprints: the footprints this company shares with the partner calling (PACT v3 ListFootprints),
// by the specification's filters, a page at a time (limit, and the next page in the Link header).
import { NextRequest, NextResponse } from 'next/server'
import { filtersFrom, listFootprints, ownBase, PactError } from '@/lib/suppliers/pact'
import { asPartner } from '@/lib/suppliers/pact-http'

export const runtime = 'nodejs'
const PAGE = 200

export const GET = (request: NextRequest) => asPartner(request, async (p) => {
  const q = request.nextUrl.searchParams
  const whole = (name: string, otherwise: number, min: number) => {
    const v = q.get(name)
    if (v == null || v === '') return otherwise
    if (!/^\d{1,7}$/.test(v) || Number(v) < min) throw new PactError(400, 'BadRequest', `${name} is a whole number, ${min} or more.`)
    return Number(v)
  }
  const limit = Math.min(whole('limit', PAGE, 1), PAGE), offset = whole('offset', 0, 0)
  const { data, next } = await listFootprints(p, filtersFrom((k) => q.getAll(k)), limit, offset)
  const res = NextResponse.json({ data })
  if (next != null) {
    const more = new URLSearchParams(q)
    more.set('limit', String(limit)); more.set('offset', String(next))
    res.headers.set('Link', `<${ownBase()}/3/footprints?${more}>; rel="next"`)
  }
  return res
})
