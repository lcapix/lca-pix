// @vitest-environment jsdom
/**
 * The project page's journey block (2026-10-22): a study with no functional
 * unit blocks Run with the same reason the case workspace gives, and links
 * straight to the case's Goal & scope, which opens on arrival (?goal=open).
 */
import { describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'

vi.mock('@/lib/api-client', () => ({ apiRequest: vi.fn() }))

import { CaseJourney } from '@/components/lcapix/case/case-journey'
import { apiRequest } from '@/lib/api-client'
import { FU_REASON } from '@/lib/workspace/run-gate'

const json = (body: unknown) => ({ ok: true, status: 200, json: async () => body }) as any

describe('CaseJourney and the functional unit', () => {
  it('blocks Run with the shared reason and links to the case Goal & scope', async () => {
    vi.mocked(apiRequest).mockImplementation(async (url: string) => {
      if (url === '/api/projects/7') return json({ success: true, project: { functional_unit: '' } })
      if (url === '/api/cases/5/completeness') return json({ success: true, report: { present: ['energy'], missing: [] } })
      return json({ success: true, assessments: [] })
    })
    const onReadiness = vi.fn()
    render(<CaseJourney projectId="7" caseId="5" onReadiness={onReadiness} />)
    const link = await screen.findByRole('link', { name: 'Set it' })
    expect(link).toHaveAttribute('href', '/project/7/case/5?goal=open')
    expect(screen.getByText(new RegExp(`Can't run yet\\. ${FU_REASON.replace(/[()]/g, '\\$&')}`))).toBeInTheDocument()
    await waitFor(() => expect(onReadiness).toHaveBeenCalledWith({ canRun: false, reason: FU_REASON }))
  })
})
