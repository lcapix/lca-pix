/**
 * TEST_AS_APP_ROLE=1 (DEPLOY_RUNBOOK.md part A.2): the app's own connections
 * log in as lcapix_app, not the owner, so row-level security holds as it will
 * in production. Skipped in the ordinary run, where the app is the owner.
 */
import { describe, expect, it } from 'vitest'
import { inject } from 'vitest'
import { queryOne } from '@/lib/db-helpers'

describe.skipIf(!inject('appRole'))('the app role', () => {
  it('is who the app connects as, and it cannot bypass row-level security', async () => {
    const me = await queryOne<any>(`SELECT current_user AS who, (SELECT rolbypassrls FROM pg_roles WHERE rolname = current_user) AS bypass`)
    expect(me.who).toBe('lcapix_app')
    expect(Boolean(me.bypass)).toBe(false)
  })
})
