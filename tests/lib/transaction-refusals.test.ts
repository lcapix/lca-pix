/**
 * A refusal is not an alert (pilot fix, 2026-11-03). Every Books write runs
 * in db-helpers' transaction(); in production every console.error is an alert
 * (lib/observability/console-json.ts). A rule the books keep ("This draft was
 * already approved.") or a constraint the database checks is answered as a
 * 4xx and rolled back quietly; an unexpected error still raises the alert.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const connection = { beginTransaction: vi.fn(), commit: vi.fn(), rollback: vi.fn(), release: vi.fn() }
vi.mock('@/lib/db', () => ({ default: { getConnection: vi.fn(async () => connection), execute: vi.fn() } }))

import { transaction } from '@/lib/db-helpers'
import { BooksError } from '@/lib/ledger/books'

describe('transaction()', () => {
  beforeEach(() => {
    vi.restoreAllMocks()
    for (const f of Object.values(connection)) f.mockReset()
  })

  it('rolls back a books refusal without raising an alert', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    await expect(transaction(async () => { throw new BooksError('This draft was already approved.') })).rejects.toThrow('This draft was already approved.')
    expect(connection.rollback).toHaveBeenCalledOnce()
    expect(error).not.toHaveBeenCalled()
  })

  it('rolls back a database constraint quietly too (a duplicate, a missing reference, a check)', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    for (const sqlState of ['23505', '23503', '23514']) {
      await expect(transaction(async () => { throw Object.assign(new Error('constraint'), { sqlState }) })).rejects.toThrow('constraint')
    }
    expect(error).not.toHaveBeenCalled()
  })

  it('still raises the alert for an unexpected error', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    await expect(transaction(async () => { throw new Error('connection reset') })).rejects.toThrow('connection reset')
    expect(error).toHaveBeenCalledOnce()
  })
})
