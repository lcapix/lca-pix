// @vitest-environment jsdom
/** Work not saved is not lost by a click inside the app: a link or another tab asks first; what stays on the page does not. */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { useHold } from '@/components/lcapix/workspace/side-form'

function Page({ on, tab }: { on: boolean; tab: () => void }) {
  useHold(on)
  return <><a href="/w/home">Home</a><a href="https://example.org/x" target="_blank">Source</a><button role="tab" aria-selected="false" onClick={tab}>Results</button><button role="tab" aria-selected="true" onClick={tab}>Weight</button><button onClick={tab}>Save</button></>
}
afterEach(() => { cleanup(); vi.restoreAllMocks() })
const click = (name: string) => fireEvent.click(screen.getByText(name))

describe('leaving with something not saved', () => {
  it('asks for a link and another tab, and stays when told to', () => {
    const ask = vi.spyOn(window, 'confirm').mockReturnValue(false), tab = vi.fn()
    render(<Page on tab={tab} />)
    expect(click('Home')).toBe(false)
    click('Results')
    expect([ask.mock.calls.length, tab.mock.calls.length]).toEqual([2, 0])
    ask.mockReturnValue(true); click('Results')
    expect(tab).toHaveBeenCalledTimes(1)
  })
  it('never asks for what stays on the page, or with nothing entered', () => {
    const ask = vi.spyOn(window, 'confirm').mockReturnValue(false), tab = vi.fn()
    const { rerender } = render(<Page on tab={tab} />)
    click('Source'); click('Weight'); click('Save')
    expect([ask.mock.calls.length, tab.mock.calls.length]).toEqual([0, 2])
    rerender(<Page on={false} tab={tab} />); click('Results')
    expect([ask.mock.calls.length, tab.mock.calls.length]).toEqual([0, 3])
  })
})
