// @vitest-environment jsdom
/**
 * V1's fix 02499d3 (1.3), carried to V2 (2026-11-03): Rename opens with the
 * current name selected, so typing replaces it instead of adding to it.
 */
import { describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import { TextDialog } from '@/components/lcapix/ds'

describe('the rename box', () => {
  it('opens with the current name selected', async () => {
    render(<TextDialog open title="Rename the step" label="Name" initial="Deburr edges" confirmLabel="Rename" onSubmit={vi.fn()} onCancel={vi.fn()} />)
    const box = screen.getByLabelText('Name') as HTMLInputElement
    await waitFor(() => expect([box.selectionStart, box.selectionEnd]).toEqual([0, 'Deburr edges'.length]))
  })
})
