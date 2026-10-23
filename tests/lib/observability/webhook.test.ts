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
