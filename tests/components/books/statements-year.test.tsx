// @vitest-environment jsdom
/**
 * T9: choosing another year on Statements showed the year before's answers under the new year's heading until its own
 * arrived: "Close 2024" with "Close 2024 first." (2025's to-do), and 2025's balance sheet headed 31 December 2024.
 * An answer belongs to the address it was read from, and is shown only for that one; one that comes late is dropped.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react'

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn() }), usePathname: () => '/books/reports' }))
const asked = new Map<string, (body: unknown) => void>()
const answers: Record<string, unknown> = {}
vi.mock('@/lib/api-client', () => ({
  apiRequest: (url: string) => new Promise((k) => {
    const give = (body: unknown) => k(new Response(JSON.stringify(body), { status: 200 }))
    if (url in answers) give(answers[url])
    else asked.set(url, give)
  }),
}))

import { StatementsPage } from '@/components/lcapix/books/statements-page'
import { useBooksApi } from '@/components/lcapix/books/use-books-api'

beforeEach(() => { asked.clear(); for (const k of Object.keys(answers)) delete answers[k] })
afterEach(cleanup)
const give = (url: string, body: unknown) => act(async () => { asked.get(url)!(body) })

describe('useBooksApi, when its address changes', () => {
  it('gives nothing until the new address answers, and says it is loading', async () => {
    const { result, rerender } = renderHook(({ url }) => useBooksApi<{ year: number }>(url), { initialProps: { url: '/y/2025' } })
    await give('/y/2025', { year: 2025 })
    expect(result.current).toMatchObject({ data: { year: 2025 }, loading: false })
    rerender({ url: '/y/2024' })
    expect(result.current).toMatchObject({ data: null, loading: true })
    await give('/y/2024', { year: 2024 })
    expect(result.current).toMatchObject({ data: { year: 2024 }, loading: false })
  })
  it('drops an answer that comes after another address was asked', async () => {
    const { result, rerender } = renderHook(({ url }) => useBooksApi<{ year: number }>(url), { initialProps: { url: '/y/2025' } })
    rerender({ url: '/y/2024' })
    await give('/y/2024', { year: 2024 })
    await give('/y/2025', { year: 2025 })
    expect(result.current).toMatchObject({ data: { year: 2024 }, loading: false })
  })
  it('keeps what it shows while the same address is read again', async () => {
    const { result } = renderHook(() => useBooksApi<{ n: number }>('/same'))
    await give('/same', { n: 1 })
    act(() => { void result.current.reload() })
    expect(result.current).toMatchObject({ data: { n: 1 }, loading: true })
    await give('/same', { n: 2 })
    expect(result.current).toMatchObject({ data: { n: 2 }, loading: false })
  })
})

describe('Statements, another year chosen', () => {
  const months = (y: number) => Array.from({ length: 12 }, (_, i) => ({ period_id: y * 100 + i, starts_on: `${y}-${String(i + 1).padStart(2, '0')}-01`, is_closed: false }))
  const sheet = (total: string) => ({ statements: [{ currency: 'USD', assets: [], liabilities: [], equity: [], total_assets: total, retained_earnings: '0.00', current_year_earnings: '0.00', total_liabilities_and_equity: total, difference: '0.00' }] })
  const preview = (y: number, blockers: string[]) => ({ fiscal_year: y, closed: false, blockers, warnings: [], entries: [] })
  it('never says a year has to be closed before itself, nor heads one year with the figures of another', async () => {
    Object.assign(answers, {
      '/api/books/periods': { periods: [...months(2024), ...months(2025)] }, '/api/books/entries': { entries: [{ posting_date: '2025-06-01' }] },
      '/api/books/settings': { settings: { fiscal_year_start_month: 1 } }, '/api/books': { org: { org_role: 'owner' } },
      '/api/books/year-close?fiscal_year=2025': preview(2025, ['Close 2024 first.']), '/api/books/reports/balance-sheet?as_of=2025-12-31': sheet('2025.25'),
    })
    render(<StatementsPage />)
    await screen.findByText('Close 2024 first.')
    expect(screen.getByRole('heading', { name: /at .*2025/ })).toBeTruthy()
    fireEvent.change(screen.getByLabelText('Year'), { target: { value: '2024' } })
    expect(screen.queryByText('Close 2024 first.')).toBeNull()
    expect(screen.queryAllByText(/2,025\.25/)).toEqual([])
    await waitFor(() => expect(asked.has('/api/books/year-close?fiscal_year=2024')).toBe(true))
    await give('/api/books/year-close?fiscal_year=2024', preview(2024, []))
    expect(await screen.findByText(/12 months are still open: January 2024/)).toBeTruthy()
    expect(screen.queryByText('Close 2024 first.')).toBeNull()
  })
})
