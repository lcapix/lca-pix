/**
 * T9: Next.js hands a route only the first 10 MB of a request that passed middleware unless next.config.mjs says more.
 * Records says one file can be 40 MB, and a 16.7 MB ledger was refused as unreadable. The two are held together here.
 */
import { describe, expect, it } from 'vitest'
import nextConfig from '../../../next.config.mjs'
import { FILE_MAX_BYTES, UPLOAD_OVERHEAD_BYTES } from '@/lib/uploads/limits'

describe('the size of a request', () => {
  it('lets through the largest file Records says it takes', () => {
    expect((nextConfig as any).experimental?.middlewareClientMaxBodySize ?? 0).toBeGreaterThanOrEqual(FILE_MAX_BYTES + UPLOAD_OVERHEAD_BYTES)
  })
})
