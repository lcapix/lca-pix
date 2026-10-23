// @vitest-environment jsdom
/**
 * Goal & scope inside the case workspace (2026-10-22): a case whose study has
 * no functional unit says so in the header with a way to set it, and the
 * panel saves it. Before this, the only Goal & scope card lived in the retired
 * case editor, so a functional unit could not be set or changed after the
 * project was made, while the project page refused to run without one.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'

vi.mock('@/lib/api-client', () => ({ apiRequest: vi.fn() }))
vi.mock('sonner', () => ({ toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }) }))
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn() }) }))

import { CaseHeader, caseFacts } from '@/components/lcapix/workspace/case-header'
import { GoalScopePanel } from '@/components/lcapix/workspace/goal-scope-panel'
import { apiRequest } from '@/lib/api-client'
import { FU_REASON } from '@/lib/workspace/run-gate'

const json = (body: unknown, status = 200) =>
  ({ ok: status < 400, status, json: async () => body, text: async () => JSON.stringify(body) }) as any

const kase = (fu: string | null) =>
  ({
    case_id: 10,
    project_id: 7,
    case_name: 'Base',
    case_type: 'base',
    copied_from: null,
    reference_flow: 1,
    reference_flow_unit: null,
    project_functional_unit: fu,
    project_lcia_method: 'TRACI 2.1',
  }) as any

const header = (fu: string | null, onGoalScope = vi.fn()) =>
  render(
    <CaseHeader
      kase={kase(fu)}
      inventory={null}
      siblings={[]}
      readOnly={false}
      canRun={!!fu}
      onRun={vi.fn()}
      running={false}
      runSeconds={0}
      runError={null}
      runReason={fu ? undefined : FU_REASON}
      fuSet={!!fu}
      onGoalScope={onGoalScope}
    />,
  )

describe('the workspace header', () => {
  it('says there is no functional unit, with a way to set it, and Run says why it is off', () => {
    const onGoalScope = vi.fn()
    header(null, onGoalScope)
    expect(screen.getByText(/No functional unit yet: a run needs one/)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Set it' }))
    expect(onGoalScope).toHaveBeenCalled()
    expect(screen.getByRole('button', { name: /Run Assessment/ })).toBeDisabled()
    expect(screen.getByText(FU_REASON)).toBeInTheDocument()
  })

  it('with a functional unit, Goal & scope is still one click away to change it', () => {
    const onGoalScope = vi.fn()
    header('1 bike frame', onGoalScope)
    expect(screen.queryByText(/No functional unit yet/)).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Goal & scope' }))
    expect(onGoalScope).toHaveBeenCalled()
  })

  it('the facts line says "no functional unit" instead of a made-up "1 unit"', () => {
    expect(caseFacts(kase(null), null)).toContain('no functional unit')
    expect(caseFacts(kase(null), null)).not.toContain('1 unit')
    expect(caseFacts(kase('1 bike frame'), null)).toContain('1 bike frame')
  })
})

describe('the Goal & scope panel', () => {
  const PROJECT = { functional_unit: '', system_boundary: 'cradle-to-gate', goal_statement: '', boundary_notes: '' }
  const CASE = { reference_flow: '1', reference_flow_unit: 'frame', modeled_output: '1' }

  beforeEach(() => {
    vi.clearAllMocks()
    // jsdom has no layout: the panel scrolls itself into view when it opens.
    Element.prototype.scrollIntoView = vi.fn()
    vi.mocked(apiRequest).mockImplementation(async (url: string, init?: any) => {
      if (init?.method === 'PUT') return json({ success: true })
      if (url === '/api/projects/7') return json({ success: true, project: PROJECT })
      return json({ success: true, case: CASE })
    })
  })

  it('sets the functional unit, saves it on the project, and closes', async () => {
    const onSaved = vi.fn()
    const onClose = vi.fn()
    render(<GoalScopePanel projectId={7} caseId={10} onClose={onClose} onRetry={vi.fn()} onSaved={onSaved} />)
    const fu = await screen.findByRole('textbox', { name: /^Functional unit/ })
    fireEvent.change(fu, { target: { value: '1 bike frame' } })
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    })
    const put = vi.mocked(apiRequest).mock.calls.find(([u, i]) => u === '/api/projects/7' && (i as any)?.method === 'PUT')
    expect(JSON.parse((put![1] as any).body).functional_unit).toBe('1 bike frame')
    await waitFor(() => expect(onSaved).toHaveBeenCalled())
    await waitFor(() => expect(onClose).toHaveBeenCalled())
  })

  it('Cancel closes without saving', async () => {
    const onClose = vi.fn()
    render(<GoalScopePanel projectId={7} caseId={10} onClose={onClose} onRetry={vi.fn()} onSaved={vi.fn()} />)
    await screen.findByRole('textbox', { name: /^Functional unit/ })
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(onClose).toHaveBeenCalled())
    expect(vi.mocked(apiRequest).mock.calls.some(([, i]) => (i as any)?.method === 'PUT')).toBe(false)
  })

  it('a failed read says so, instead of showing nothing (Phase 1 rule)', async () => {
    vi.mocked(apiRequest).mockImplementation(async (url: string) =>
      url === '/api/projects/7' ? json({ error: 'Database unavailable' }, 500) : json({ success: true, case: CASE }),
    )
    const onRetry = vi.fn()
    render(<GoalScopePanel projectId={7} caseId={10} onClose={vi.fn()} onRetry={onRetry} onSaved={vi.fn()} />)
    expect(await screen.findByText('Goal & scope did not load')).toBeInTheDocument()
    expect(screen.getByText('Database unavailable')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /Try again|Retry/ }))
    expect(onRetry).toHaveBeenCalled()
  })
})
