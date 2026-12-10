/**
 * Doc 15 R6.12, gap 2: /api/health says whether row-level security binds the app's database connection. As the owner
 * (the ordinary run) it does not, and in production that is a 503; as lcapix_app (TEST_AS_APP_ROLE=1) it does.
 * The role's name is never in the answer.
 */
import { afterEach, describe, expect, inject, it, vi } from 'vitest'
import { call } from '../support/http'
import { loadHandler } from '../support/routes'

afterEach(() => vi.unstubAllEnvs())
const health = async () => call(await loadHandler('/api/health', 'GET'), 'GET', '/api/health')

describe('/api/health and row-level security', () => {
  it('says whether row-level security binds, and never names the role', async () => {
    const r = await health()
    expect(r.status).toBe(200)
    expect(r.json).toMatchObject({ status: 'ok', db: 'ok', rls: Boolean(inject('appRole')) })
    expect(JSON.stringify(r.json)).not.toMatch(/lcapix_app|owner|postgres/)
  })

  it.skipIf(inject('appRole'))('in production, a connection that skips row-level security answers 503 unsafe', async () => {
    vi.stubEnv('NODE_ENV', 'production')
    const r = await health()
    expect(r.status).toBe(503)
    expect(r.json).toMatchObject({ status: 'unsafe', db: 'ok', rls: false })
  })

  it.skipIf(!inject('appRole'))('in production, as lcapix_app, it answers 200', async () => {
    vi.stubEnv('NODE_ENV', 'production')
    const r = await health()
    expect(r.status).toBe(200)
    expect(r.json).toMatchObject({ status: 'ok', rls: true })
  })
})

describe('/api/health?live=1 (R6.13)', () => {
  it('answers 200 without the database, for the container check every 30 s', async () => {
    const handler = await loadHandler('/api/health', 'GET')
    const r = await call(handler, 'GET', '/api/health?live=1')
    expect(r.status).toBe(200)
    expect(r.json).toEqual({ status: 'live' })
  })
})
