// @vitest-environment jsdom
/**
 * The look gate (2026-12-05): "Close the job" pressed with no "Closed on" date did nothing a person could see.
 * It now says what is missing beside the field, and closes once a date is given.
 */
import { describe, it, expect, vi } from 'vitest'
import { render, screen, fireEvent, act } from '@testing-library/react'

const JOB = {
  job_id: 7,
  job_number: 'WH/MO/00012',
  description: null,
  quantity: '10',
  unit: 'Units',
  status: 'open',
  opened_on: '2026-03-02',
  closed_on: null,
  totals: [],
  hours: { charged: '4' },
  carbon_uncounted: false,
  margin_final: false,
}
const run = vi.fn(async () => ({ ok: true }))

vi.mock('@/components/lcapix/books/use-books-api', () => ({
  useBooksApi: (url: string | null) => ({
    data: url === '/api/books/jobs' ? { jobs: [JOB] } : null,
    refused: null,
    error: null,
    loading: false,
    reload: async () => {},
  }),
}))
vi.mock('@/components/lcapix/books/use-books-action', () => ({
  useBooksAction: () => ({ run, busy: false, error: null, clearError: () => {} }),
}))
vi.mock('@/components/lcapix/books/action-form', () => ({ useOptions: () => [], ActionForm: () => null }))
vi.mock('@/components/lcapix/books/books-frame', () => ({ BooksFrame: ({ children }: any) => <>{children}</> }))

import { JobsPage } from '@/components/lcapix/books/jobs-page'

describe('Close the job', () => {
  it('says the date is missing instead of doing nothing, then closes on the date given', async () => {
    render(<JobsPage />)
    fireEvent.click(screen.getByRole('button', { name: 'Close' }))
    const dialog = screen.getByRole('dialog')
    expect(screen.queryByRole('alert')).toBeNull()

    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Close the job' })))
    expect(screen.getByRole('alert').textContent).toBe('Give the date the job closed on first.')
    expect(run).not.toHaveBeenCalled()

    fireEvent.change(dialog.querySelector('#job-close-date')!, { target: { value: '2026-11-30' } })
    expect(screen.queryByRole('alert')).toBeNull()
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Close the job' })))
    expect(run).toHaveBeenCalledWith('/api/books/jobs/7/close', 'POST', { date: '2026-11-30' })
  })
})
