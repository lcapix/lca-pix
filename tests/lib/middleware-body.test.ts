/**
 * T9: a file of about 1 MB or more dropped on Records was answered 500 by a production server ("Response body object
 * should not be disturbed or locked"). Next.js hands the middleware a copy of the body and, once the middleware answers,
 * puts the original back without waiting for the rest of it to arrive. So the middleware answers a write only once its
 * body has arrived. This uses Next.js's own copying (body-streams) and a real request, in the order Next.js calls them.
 */
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { NextRequest } from 'next/server'
import { getCloneableBody } from 'next/dist/server/body-streams'
import { middleware } from '@/middleware'
import { MemoryRateLimitStore, setRateLimitStore } from '@/lib/rate-limit'

let server: http.Server
let url = ''
beforeAll(async () => {
  setRateLimitStore(new MemoryRateLimitStore())
  server = http.createServer(async (req, res) => {
    const body = getCloneableBody(req, 41 * 1024 * 1024)
    const passed = await middleware(new NextRequest('http://localhost/api/w/files', { method: 'POST', headers: { 'x-forwarded-for': '198.51.100.9' }, body: body.cloneBodyStream() as any, duplex: 'half' } as any))
    void body.finalize()
    await new Promise((k) => setTimeout(k, 0))
    try {
      const got = await new Request('http://localhost/', { method: 'POST', body: req as any, duplex: 'half' } as any).arrayBuffer()
      res.end(`${passed.status} ${got.byteLength}`)
    } catch (e: any) { res.end(String(e.message)) }
  })
  await new Promise<void>((k) => server.listen(0, '127.0.0.1', k))
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`
})
afterAll(() => { server.close() })

describe('the body of a write behind the middleware', () => {
  it.each([1_000, 200_000, 1_000_000, 16_700_000])('of %i bytes reaches the route whole', async (n) => {
    expect(await (await fetch(url, { method: 'POST', body: Buffer.alloc(n, 97) })).text()).toBe(`200 ${n}`)
  })
})
