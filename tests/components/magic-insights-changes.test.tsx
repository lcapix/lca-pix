// @vitest-environment jsdom
/**
 * Magic Insights' changes (2026-10-22): ranked by climate or money saved, a
 * cost that cannot be said says why, "Try it" shows the run's number, and a
 * failed read is an error, never an empty list.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen, within } from '@testing-library/react'

vi.mock('@/lib/api-client', () => ({ apiRequest: vi.fn() }))

import { ChangesList } from '@/components/lcapix/magic-insights/changes-list'
import { sortChanges } from '@/lib/insights/use-changes'
import { apiRequest } from '@/lib/api-client'

const json = (body: unknown, status = 200) => ({ ok: status < 400, status, json: async () => body }) as any

const change = (over: Record<string, unknown>) =>
  ({
    kind: 'cut',
    flow_id: 1,
    share: 0.1,
    label: 'Use 10% less Aluminum, primary in 10. Cut blank',
    step: { id: 9, name: '10. Cut blank' },
    substance: 'Aluminum, primary',
    impact: { before: 18.2, after: 16.551, delta: -1.649, unit: 'kg CO2 eq', category: 'Global warming' },
    cost: { before: 7.94, after: 7.14, delta: -0.79, note: null },
    per_tonne: -479.1,
    ...over,
  }) as any

const SWAP = change({
  kind: 'swap',
  to_substance_id: 3298,
  to_substance: 'Aluminum, recycled ingot',
  share: undefined,
  label: 'Swap Aluminum, primary for Aluminum, recycled ingot in 10. Cut blank',
  impact: { before: 18.2, after: 2.305, delta: -15.8948, unit: 'kg CO2 eq', category: 'Global warming' },
  cost: { before: 7.94, after: null, delta: null, note: 'Aluminum, recycled ingot: no published price for this material: use your purchase price' },
  per_tonne: null,
})
const CUT = change({})

beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(apiRequest).mockImplementation(async (url: string, init?: any) => {
    if (init?.method === 'POST') return json({ success: true, case_id: 77, run_id: 501, climate: { value: 2.305, unit: 'kg CO2 eq' } }, 201)
    return json({ success: true, before: { total: 18.2, unit: 'kg CO2 eq' }, changes: [CUT, SWAP], skipped: [{ label: 'Swap X for Y in Z', reason: 'no climate factor for Y in CML 2001' }] })
  })
})

describe('sortChanges', () => {
  it('by carbon: most saved first; by money: priced changes first, then the rest by carbon', () => {
    expect(sortChanges([CUT, SWAP], 'impact').map((c) => c.kind)).toEqual(['swap', 'cut'])
    expect(sortChanges([SWAP, CUT], 'cost').map((c) => c.kind)).toEqual(['cut', 'swap'])
  })
})

describe('ChangesList', () => {
  it('lists the changes, most carbon saved first, and says why a cost is not known', async () => {
    render(<ChangesList projectId="7" caseId="10" open canTry={false} />)
    const items = await screen.findAllByRole('listitem')
    expect(items[0]).toHaveTextContent('Swap Aluminum, primary for Aluminum, recycled ingot')
    expect(items[0]).toHaveTextContent('−15.895 kg CO2 eq')
    expect(items[0]).toHaveTextContent('cost not known: Aluminum, recycled ingot: no published price')
    expect(items[1]).toHaveTextContent('−$0.79')
    expect(screen.getByText(/Not offered \(1\)/)).toBeInTheDocument()
    // A "Can read" member sees the changes, not Try it.
    expect(screen.queryByRole('button', { name: /Try it/ })).toBeNull()
  })

  it('sorts by money saved on request', async () => {
    render(<ChangesList projectId="7" caseId="10" open canTry={false} />)
    await screen.findAllByRole('listitem')
    fireEvent.click(screen.getByRole('button', { name: 'Most money saved' }))
    expect(screen.getAllByRole('listitem')[0]).toHaveTextContent('Use 10% less Aluminum, primary')
  })

  it('Try it copies and runs, then shows the run and a Compare link', async () => {
    render(<ChangesList projectId="7" caseId="10" open canTry />)
    const first = (await screen.findAllByRole('listitem'))[0]
    await act(async () => {
      fireEvent.click(within(first).getByRole('button', { name: /Try it/ }))
    })
    const post = vi.mocked(apiRequest).mock.calls.find(([, i]) => (i as any)?.method === 'POST')!
    expect(post[0]).toBe('/api/cases/10/changes/try')
    expect(JSON.parse((post[1] as any).body)).toEqual({ kind: 'swap', flow_id: 1, to_substance_id: 3298 })
    expect(await within(first).findByText('Run #501 on the copy: 2.305 kg CO2 eq.')).toBeInTheDocument()
    expect(within(first).getByRole('link', { name: 'Compare' })).toHaveAttribute('href', '/project/7/comparison?cases=10,77')
  })

  it('a failed read says so, never an empty list', async () => {
    vi.mocked(apiRequest).mockImplementation(async () => json({ error: 'Database unavailable' }, 500))
    render(<ChangesList projectId="7" caseId="10" open canTry />)
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not work out the changes: Database unavailable.')
    expect(screen.queryByText(/No change to offer/)).toBeNull()
  })

  it('reads nothing while the modal is closed', () => {
    render(<ChangesList projectId="7" caseId="10" open={false} canTry />)
    expect(apiRequest).not.toHaveBeenCalled()
  })
})
