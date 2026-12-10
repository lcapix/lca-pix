// R6.12: the app sends the services' shared token (lib/services/client.ts) only when it is set.
import { describe, expect, it } from 'vitest'
import { servicesHeaders } from '@/lib/services/client'

describe('the services token', () => {
  it('is sent as a bearer token when set, and not at all when unset or blank', () => {
    expect(servicesHeaders('application/json', { LCAPIX_SERVICES_TOKEN: 't'.repeat(40) })).toEqual({ 'content-type': 'application/json', authorization: `Bearer ${'t'.repeat(40)}` })
    expect(servicesHeaders('application/pdf', {})).toEqual({ 'content-type': 'application/pdf' })
    expect(servicesHeaders('application/pdf', { LCAPIX_SERVICES_TOKEN: '  ' })).toEqual({ 'content-type': 'application/pdf' })
  })
})
