// @vitest-environment jsdom
/**
 * The Site ledger on screen (components/lcapix/site/site-ledger.tsx): it leads with one headline and the four landings,
 * says whether every dollar has a line, gives the unused capacity's insight, and keeps every line behind "See every
 * line". The ledger is the pure one (lib/workspace/ledger.ts) on worked small numbers (a test of the screen, not data).
 */
import { fireEvent, render, screen, within } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { SiteLedger } from '@/components/lcapix/site/site-ledger'
import { costOpen } from '@/lib/workspace/books-year'
import { siteLedger } from '@/lib/workspace/ledger'
import SitePage from '@/app/w/site/page'

// The Site page reads /site through useWs; here it is handed the answer a company with a profit and loss and no bills gets.
const site = vi.hoisted(() => ({ answer: null as any }))
vi.mock('@/components/lcapix/workspace/ws', async (orig) => ({ ...(await orig<any>()), useWs: () => ({ data: site.answer, error: null }) }))

const line = (ref: string, name: string, amount: string, group: string, placed: string | null, placeId: string | null = null) => ({ ref, name, amount, group: group as any, placed, placeId, place: placeId ? 'M' : null })
const books = {
  files: ['pl.csv'], simulated: true, year: 2023, sales: '2000.00', making: '1000.00', groups: {} as any, outside: { amount: '0.00', names: [] },
  lines: [line('4000', 'Sales', '2000.00', 'sales', null), line('5000', 'Materials', '300.00', 'materials', 'parts'), line('5100', 'Electricity', '100.00', 'energy', 'bills'), line('6100', 'Rent', '200.00', 'overhead', 'rest'), line('6110', 'Repairs', '400.00', 'overhead', 'place', '2')],
}
const ws = {
  site: { year: 2023, made: [{ name: 'A', quantity: '10', unit: 'pieces', year: 2023, row: null }], shares: [{ runId: 1, year: 2023, facility: 1, place: 1, placeName: 'Main site', billsCost: '100.00', billsKg: '0', carriedCost: '30.00', carriedKg: '0', spendCost: '200.00', keys: { cost: { kind: 'machine_h', total: '60', unit: 'h' }, carbon: { kind: 'kWh', total: '1', unit: 'kWh' } }, lines: [{ name: 'A', itemId: 1, reason: null, keyQuantity: '10', keyUnit: 'pieces', cost: '270.00', kg: '0' }] }] },
  products: [{ name: 'A' }],
} as any
const flows = {
  year: 2023, others: [], typedRates: '0.00', carried: [{ place: 1, byProduct: [{ product: 'A', cost: '30' }] }],
  places: [{ placeId: '2', place: 'M', pool: '400.00', hours: '100', rate: 'pool' as const, rateValue: '4', usedHours: '60', usedCost: '240.00', unusedHours: '40', unusedCost: '160.00', byProduct: [{ product: 'A', hours: '60' }] }],
}

describe('SiteLedger', () => {
  it('leads with the headline and four landings; every line is behind a click', () => {
    const l = siteLedger(ws, books, { records: '100.00', lines: [] }, flows)!
    render(<SiteLedger l={l} />)
    expect(screen.getByRole('heading', { name: 'Where the $1,000.00 it cost to make things in 2023 went' })).toBeTruthy()
    expect(screen.getByText('from the profit and loss (simulated)')).toBeTruthy()
    const bars = within(screen.getByTestId('site-ledger-landings')).getAllByRole('listitem').map((li) => li.textContent)
    expect(bars).toEqual(['In the products$540.00 · 54.0%', 'Unused capacity$160.00 · 16.0%', 'Materials$300.00 · 30.0%', 'Not placed yet$0.00 · 0.0%'])
    expect(screen.getByText('Every dollar has a line, and the lines add up to the cent.')).toBeTruthy()
    // The finding's first sentence is the headline; how it is worked out sits behind "Why?" (doc 14 item 4).
    expect(screen.getByTestId('site-ledger-insight').textContent).toMatch(/^Unused capacity is \$160\.00, 16\.0% of what making cost in 2023\.Why\?/)
    expect(screen.getByTestId('site-ledger-insight-why').textContent).toMatch(/M used 60 of its 100 practical hours \(60\.0%\)\./)
    // The lines are hidden until the person asks for them.
    const lines = screen.getByTestId('site-ledger-lines')
    expect(lines.hidden).toBe(true)
    const opener = screen.getByRole('button', { name: 'See every line' })
    fireEvent.click(opener)
    expect([lines.hidden, opener.getAttribute('aria-expanded')]).toEqual([false, 'true'])
    expect(within(lines).getByText('Each line of the profit and loss')).toBeTruthy()
    expect(within(lines).getAllByText("M's pool").length).toBeGreaterThan(1)
    expect(within(lines).getByText('Nothing: every dollar is placed.')).toBeTruthy()
  })

  it('shows nothing with no ledger', () => {
    const { container } = render(<SiteLedger l={null} />)
    expect(container.textContent).toBe('')
  })

  it('on the Site page with no bills, the ledger leads and the bills wait below it; with no ledger, the empty state', () => {
    const EMPTY = "Drop the site's utility bills (or a DOE ITAC workbook) on Records and post them."
    site.answer = { question: 'What does this site cost and emit, and what are we missing?', empty: EMPTY, ledger: siteLedger(ws, books, null, flows) }
    const { unmount } = render(<SitePage />)
    const head = screen.getByRole('heading', { name: 'Where the $1,000.00 it cost to make things in 2023 went' })
    const note = screen.getByTestId('site-waits-for-bills')
    expect(note.textContent).toBe(`Energy and carbon wait for the site's bills. ${EMPTY} Go to Records`)
    // The headline comes before the bills' note on the page.
    expect(head.compareDocumentPosition(note) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    unmount()
    site.answer = { question: 'What does this site cost and emit, and what are we missing?', empty: EMPTY }
    render(<SitePage />)
    expect([screen.queryByTestId('site-ledger-landings'), screen.queryByTestId('site-waits-for-bills')]).toEqual([null, null])
    expect(screen.getByText(EMPTY)).toBeTruthy()
  })

  it('with no known cost it says so, how many accounts wait and where, and shows no dollar figure', () => {
    const EMPTY = "Drop the site's utility bills (or a DOE ITAC workbook) on Records and post them."
    const waiting = { ...books, making: null, ledger: true, waiting: { accounts: 6, files: ['journal.csv'] } } as any
    site.answer = { question: 'What does this site cost and emit, and what are we missing?', empty: EMPTY, costOpen: costOpen(waiting) }
    const { container } = render(<SitePage />)
    expect(screen.getByRole('heading', { name: 'What it cost to make things in 2023 is not known yet' })).toBeTruthy()
    expect(screen.getByTestId('site-cost-open').textContent).toBe('journal.csv does not say which accounts are costs, so 6 accounts wait and are not counted. Say where each goes on the Plant map, under Pools.')
    expect(screen.getByRole('link', { name: 'Open the Plant map' }).getAttribute('href')).toBe('/w/site/plant')
    expect(screen.getByTestId('site-waits-for-bills')).toBeTruthy()
    expect(container.textContent).not.toMatch(/\$/)
  })

  it("under a ledger's figure, the accounts that still wait are said; it is called a ledger, not a profit and loss", () => {
    const some = { ...books, ledger: true, waiting: { accounts: 1, files: ['journal.csv'] } } as any
    render(<SiteLedger l={siteLedger(ws, some, { records: '100.00', lines: [] }, flows)} costOpen={costOpen(some)} />)
    expect(screen.getByRole('heading', { name: 'Where the $1,000.00 it cost to make things in 2023 went' })).toBeTruthy()
    expect(screen.getByText('from the ledger (simulated)')).toBeTruthy()
    expect(screen.getByText('Each account of the ledger')).toBeTruthy()
    expect(screen.getByTestId('site-cost-open').textContent).toMatch(/^journal\.csv does not say which accounts are costs, so 1 account waits and is not counted\./)
  })
})
