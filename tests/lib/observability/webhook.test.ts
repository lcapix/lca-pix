// Error monitoring's webhook (lib/observability/webhook.ts): what it sends,
// where it refuses to send, and that a failing monitor never throws.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { webhookSink } from '@/lib/observability/webhook'

afterEach(() => vi.restoreAllMocks())

describe('the error webhook', () => {
  it('posts the event, the route and the error, emails masked, nothing else from the request', async () => {
    const sent: Array<{ url: string; body: any }> = []
    const fake = (async (url: string, init: RequestInit) => {
      sent.push({ url, body: JSON.parse(String(init.body)) })
      return new Response('ok')
    }) as unknown as typeof fetch
    webhookSink('https://hooks.example.test/lcapix', fake)(new Error('duplicate key for ann@example.com'), { event: 'uncaught', route: '/api/books/opening', method: 'POST', body: { secret: 1 } })
    await new Promise((r) => setTimeout(r, 0))
    expect(sent).toHaveLength(1)
    expect(sent[0].url).toBe('https://hooks.example.test/lcapix')
    expect(sent[0].body).toMatchObject({ service: 'lcapix-v2', event: 'uncaught', context: { route: '/api/books/opening', method: 'POST' }, error: { name: 'Error', message: 'duplicate key for [email]' } })
    expect(sent[0].body.context.body).toBeUndefined()
  })

  it('refuses a plain-http address off this machine', () => {
    expect(() => webhookSink('http://hooks.example.test/x')).toThrow(/must be https/)
    expect(() => webhookSink('http://127.0.0.1:9999/x')).not.toThrow()
  })

  it('a monitor that fails is logged, never thrown into the request', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const failing = (async () => {
      throw new TypeError('fetch failed')
    }) as unknown as typeof fetch
    expect(() => webhookSink('https://hooks.example.test/x', failing)(new Error('x'), {})).not.toThrow()
    await new Promise((r) => setTimeout(r, 0))
    expect(warn).toHaveBeenCalledWith('[monitor] the error webhook did not take the report: TypeError')
  })
})

describe('the error webhook, R6.12', () => {
  const capture = () => {
    const sent: any[] = []
    const fake = (async (_url: string, init: RequestInit) => {
      sent.push(JSON.parse(String(init.body)))
      return new Response('ok')
    }) as unknown as typeof fetch
    return { sent, fake }
  }
  const tick = () => new Promise((r) => setTimeout(r, 0))

  it('carries one plain line as text and content (what Slack and Discord webhooks post), emails masked', async () => {
    const { sent, fake } = capture()
    webhookSink('https://hooks.example.test/x', fake)(new Error('no row for ann@example.com'), { event: 'uncaught', method: 'GET', route: '/api/w/[[...path]]' })
    await tick()
    expect(sent[0].text).toBe('LCAPIX error (uncaught) GET /api/w/[[...path]]: Error: no row for [email]')
    expect(sent[0].content).toBe(sent[0].text)
  })

  it('the same error goes once every 5 minutes; what was held back is counted on the next report', async () => {
    const { sent, fake } = capture()
    let t = 1_000_000
    const sink = webhookSink('https://hooks.example.test/x', fake, () => t)
    for (let i = 0; i < 50; i++) sink(new Error('database is down'), { event: 'uncaught' })
    await tick()
    expect(sent).toHaveLength(1)
    t += 5 * 60 * 1000
    sink(new Error('database is down'), { event: 'uncaught' })
    await tick()
    expect(sent).toHaveLength(2)
    expect(sent[1].held_back).toBe(49)
    expect(sent[1].text).toMatch(/\(49 more held back since the last report\)$/)
  })

  it('at most 30 different reports a minute; the next minute sends again', async () => {
    const { sent, fake } = capture()
    let t = 2_000_000
    const sink = webhookSink('https://hooks.example.test/x', fake, () => t)
    for (let i = 0; i < 40; i++) sink(new Error(`failure ${i}`), { event: 'uncaught' })
    await tick()
    expect(sent).toHaveLength(30)
    t += 60_000
    sink(new Error('failure 40'), { event: 'uncaught' })
    await tick()
    expect(sent).toHaveLength(31)
    expect(sent[30].held_back).toBe(10)
  })
})
