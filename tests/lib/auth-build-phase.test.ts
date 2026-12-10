import { afterEach, describe, expect, it, vi } from 'vitest'

// R6.13: the image is built without production secrets, so `next build` (NEXT_PHASE) imports lib/auth without
// JWT_SECRET; a running server without it still refuses.
describe('lib/auth without JWT_SECRET', () => {
  afterEach(() => {
    vi.unstubAllEnvs()
    vi.resetModules()
  })

  it('loads during next build', async () => {
    vi.stubEnv('JWT_SECRET', '')
    vi.stubEnv('NODE_ENV', 'production')
    vi.stubEnv('NEXT_PHASE', 'phase-production-build')
    vi.resetModules()
    await expect(import('@/lib/auth')).resolves.toBeTruthy()
  })

  it('refuses in a running production server', async () => {
    vi.stubEnv('JWT_SECRET', '')
    vi.stubEnv('NODE_ENV', 'production')
    vi.stubEnv('NEXT_PHASE', '')
    vi.resetModules()
    await expect(import('@/lib/auth')).rejects.toThrow(/JWT_SECRET is not set/)
  })
})
