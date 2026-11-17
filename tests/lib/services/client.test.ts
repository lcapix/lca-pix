import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  DEFAULT_SERVICES_URL, ServicesError, ServicesUnavailableError, choose, embed, ocrPdf, servicesUrl,
} from '@/lib/services/client'

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status })

afterEach(() => {
  vi.unstubAllGlobals()
  delete process.env.LCAPIX_SERVICES_URL
})

describe('local services client (stage C2)', () => {
  it('uses LCAPIX_SERVICES_URL when set, the local address otherwise', () => {
    expect(servicesUrl()).toBe(DEFAULT_SERVICES_URL)
    process.env.LCAPIX_SERVICES_URL = 'http://backend.internal:9000/'
    expect(servicesUrl()).toBe('http://backend.internal:9000')
  })

  it('says the services are not running, and that nothing was read, when they cannot be reached', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('fetch failed') }))
    const err = await ocrPdf(new Uint8Array([37, 80, 68, 70, 45])).catch((e) => e)
    expect(err).toBeInstanceOf(ServicesUnavailableError)
    expect(err.message).toContain(DEFAULT_SERVICES_URL)
    expect(err.message).toContain('nothing was read')
  })

  it('passes a refusal on with its status and reason', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => json({ detail: 'send the PDF itself' }, 415)))
    const err = await ocrPdf(new Uint8Array([1, 2, 3])).catch((e) => e)
    expect(err).toBeInstanceOf(ServicesError)
    expect(err.status).toBe(415)
    expect(err.message).toContain('send the PDF itself')
  })

  it('refuses a model answer that is not one of the options', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => json({ choice: '24.99', model: 'm', ms: 1 })))
    await expect(choose('role?', 'cost pp: $24.99', ['unit_price', 'part_number'])).rejects.toThrow(/not one of the options/)
  })

  it('accepts an option or "unsure", and sends only the question, evidence and options', async () => {
    const fetchMock = vi.fn(async () => json({ choice: 'unsure', model: 'm', ms: 1 }))
    vi.stubGlobal('fetch', fetchMock)
    expect((await choose('role?', 'header', ['a', 'b'])).choice).toBe('unsure')
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe(`${DEFAULT_SERVICES_URL}/choose`)
    expect(JSON.parse(String(init.body))).toEqual({ question: 'role?', evidence: 'header', options: ['a', 'b'] })
  })

  it('does not offer "unsure" as an option (it is always allowed)', async () => {
    vi.stubGlobal('fetch', vi.fn())
    await expect(choose('q', 'e', ['a', 'unsure'] as string[])).rejects.toThrow(/always allowed/)
  })

  it('sends the PDF bytes themselves to /ocr', async () => {
    const fetchMock = vi.fn(async () => json({ pages: [], page_count: 1, scale: 2, engine: 'x', ms: 1 }))
    vi.stubGlobal('fetch', fetchMock)
    const bytes = new Uint8Array([37, 80, 68, 70, 45])
    await ocrPdf(bytes, { lastPage: 1 })
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe(`${DEFAULT_SERVICES_URL}/ocr?scale=2&first_page=1&last_page=1`)
    expect((init.headers as Record<string, string>)['content-type']).toBe('application/pdf')
    expect(init.body).toBe(bytes)
  })

  it('refuses an embedding answer with the wrong number of vectors', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => json({ vectors: [[1]], dimensions: 1 })))
    await expect(embed(['a', 'b'])).rejects.toThrow(/different number/)
  })
})
