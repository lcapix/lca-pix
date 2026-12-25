// POST /api/supplier/answer: a supplier's answer to the one request its link is for (R10). No sign-in. Either a form
// with { token, file }, or JSON { token, calculator }. It is kept as a proposal; a person at the company decides.
import { NextRequest, NextResponse } from 'next/server'
import { readJson } from '@/lib/http'
import { readUploadForm } from '@/lib/ingest/extract-text'
import { clientIp, enforceRateLimit, PayloadTooLargeError, RATE_LIMITS } from '@/lib/rate-limit'
import { NO_STORE, supplierError } from '@/lib/suppliers/http'
import { ANSWER_MAX_BYTES, AnswerRefused, answerWithCalculator, answerWithFile, sha256 } from '@/lib/suppliers/requests'

export const runtime = 'nodejs'
export const maxDuration = 120

export async function POST(request: NextRequest) {
  try {
    const limited = await enforceRateLimit(RATE_LIMITS.supplierLink, [clientIp(request)])
    if (limited) return limited
    // Per link too, whatever address it comes from: reading a file is work.
    const perLink = (token: unknown) => enforceRateLimit(RATE_LIMITS.supplierAnswer, [sha256(String(token ?? '')).slice(0, 32)])
    if ((request.headers.get('content-type') ?? '').startsWith('multipart/form-data')) {
      // And every file by the hour, as a signed-in person's uploads are; nobody is signed in here, so by the address.
      const full = await enforceRateLimit(RATE_LIMITS.uploads, [`supplier ${clientIp(request)}`])
      if (full) return full
      let form: FormData
      try { form = await readUploadForm(request, ANSWER_MAX_BYTES) } catch (e) {
        if (e instanceof PayloadTooLargeError) throw e
        throw new AnswerRefused('The file did not arrive whole. Try again.')
      }
      const over = await perLink(form.get('token'))
      if (over) return over
      const file = form.get('file')
      if (!(file instanceof File)) throw new AnswerRefused('Choose a file to send.')
      const read = await answerWithFile(form.get('token'), { name: file.name || 'answer', buf: Buffer.from(await file.arrayBuffer()) })
      return NextResponse.json({ read }, { status: 201, headers: NO_STORE })
    }
    const json = await readJson(request)
    if (!json.ok) return json.response
    const over = await perLink(json.body?.token)
    if (over) return over
    const c = json.body?.calculator
    const read = await answerWithCalculator(json.body?.token, c && typeof c === 'object' && !Array.isArray(c) ? c : {})
    return NextResponse.json({ read }, { status: 201, headers: NO_STORE })
  } catch (error) {
    return supplierError(error, 'supplier answer')
  }
}
