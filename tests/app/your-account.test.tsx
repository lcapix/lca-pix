// @vitest-environment jsdom
/**
 * Your account (/w/account, doc 15 R6.5), which took /profile's fields. The checks /profile had (PROF-1, X-API-1):
 * a failed load must not leave a blank form that would save blanks over the real account, and a save's error or
 * success must reach the person (now on the page itself). New with R6.5: Enter never saves; the password change
 * shows the server's refusal on its field, keeps the session with the new token, and says how many other sessions
 * signed out; an account that signs in with Google has no password form.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn() }), usePathname: () => '/w/account' }))

import { YourAccount } from '@/components/lcapix/workspace/your-account'
import { useShellStore } from '@/lib/shell/use-shell'
import { PROFILE_CHANGED } from '@/components/lcapix/workspace/ws'

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

const profile = (signsInWith = 'password') => ({
  success: true,
  profile: {
    email: 'ada@example.com',
    username: 'ada',
    fullName: 'Ada Lovelace',
    company: 'Analytical Engines',
    role: '',
    useCase: '',
    country: '',
    onboardedAt: '2026-09-01T00:00:00Z',
    createdAt: '2026-08-30T00:00:00Z',
    signsInWith,
  },
})

let getStatus = 200
let putStatus = 200
let signsInWith = 'password'
let change: (body: any) => Response
let fetchMock: ReturnType<typeof vi.fn>

beforeEach(() => {
  getStatus = 200
  putStatus = 200
  signsInWith = 'password'
  change = () => json(200, { success: true, token: 'token-new', sessions_ended: 2 })
  // A token an older build left in this browser (before R6.10): the page removes it and never sends it.
  localStorage.setItem('auth_token', 'token-abc')
  fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    const method = init?.method ?? 'GET'
    if (String(url).includes('/api/auth/password/change')) return change(JSON.parse(String(init?.body ?? '{}')))
    if (method === 'PUT') return putStatus >= 400 ? json(putStatus, { error: 'Failed to update profile' }) : json(200, { success: true })
    return getStatus >= 400 ? json(getStatus, { error: 'Database unavailable' }) : json(200, profile(signsInWith))
  })
  vi.stubGlobal('fetch', fetchMock)
})

afterEach(() => {
  vi.unstubAllGlobals()
  localStorage.clear()
})

const puts = () => fetchMock.mock.calls.filter(([, init]) => init?.method === 'PUT')

describe('Your account', () => {
  it('shows a load error with Retry instead of an empty, savable form', async () => {
    getStatus = 500
    render(<YourAccount />)
    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('Could not read your account')
    expect(alert).toHaveTextContent('Database unavailable')
    expect(screen.queryByPlaceholderText('Jane Doe')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Save' })).not.toBeInTheDocument()

    getStatus = 200
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(await screen.findByDisplayValue('Ada Lovelace')).toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('shows the server error on the page when saving fails, and no "Saved"', async () => {
    putStatus = 500
    render(<YourAccount />)
    fireEvent.change(await screen.findByDisplayValue('Ada Lovelace'), { target: { value: 'Ada King' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    expect(await screen.findByText('Failed to update profile')).toBeInTheDocument()
    expect(screen.queryByText('Saved.')).not.toBeInTheDocument()
  })

  it('saves by its button, sends the fields, says Saved, and has the sidebar read the new name', async () => {
    const refresh = vi.fn(async () => {})
    useShellStore.setState({ refresh })
    const heard: Array<string | null> = []
    const hear = (e: Event) => heard.push((e as CustomEvent).detail?.fullName ?? null)
    window.addEventListener(PROFILE_CHANGED, hear)
    render(<YourAccount />)
    fireEvent.change(await screen.findByDisplayValue('Ada Lovelace'), { target: { value: 'Ada King' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    expect(await screen.findByText('Saved.')).toBeInTheDocument()
    const body = JSON.parse(String(puts()[0][1].body))
    expect(body).toMatchObject({ fullName: 'Ada King', company: 'Analytical Engines' })
    expect(refresh).toHaveBeenCalledTimes(1)
    expect(heard).toEqual(['Ada King'])
    window.removeEventListener(PROFILE_CHANGED, hear)
  })

  it('never saves on Enter', async () => {
    render(<YourAccount />)
    const name = await screen.findByDisplayValue('Ada Lovelace')
    fireEvent.change(name, { target: { value: 'Ada King' } })
    fireEvent.keyDown(name, { key: 'Enter' })
    await new Promise((r) => setTimeout(r, 20))
    expect(puts()).toHaveLength(0)
  })

  it('refuses a blank name or company before sending', async () => {
    render(<YourAccount />)
    fireEvent.change(await screen.findByDisplayValue('Analytical Engines'), { target: { value: ' ' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    expect(await screen.findByText('Enter your company.')).toBeInTheDocument()
    expect(puts()).toHaveLength(0)
  })

  // R6.10: the answer sets the session cookie to the new token; the page keeps none (and drops one an older build left).
  it('changes the password: says how many others signed out, and keeps no token in the page', async () => {
    render(<YourAccount />)
    fireEvent.change(await screen.findByLabelText('Current password'), { target: { value: 'the-old-one-1' } })
    fireEvent.change(screen.getByLabelText('New password'), { target: { value: 'a fresh long phrase' } })
    fireEvent.click(screen.getByRole('button', { name: 'Change password' }))
    expect(await screen.findByText('Password changed. 2 other sessions were signed out.')).toBeInTheDocument()
    expect(localStorage.getItem('auth_token')).toBeNull()
    expect(JSON.stringify({ ...localStorage })).not.toContain('token-new')
  })

  it("shows the server's refusal of the current password on its field, and stays signed in", async () => {
    change = () => json(400, { error: 'Your current password is not right.', field: 'current_password' })
    render(<YourAccount />)
    fireEvent.change(await screen.findByLabelText('Current password'), { target: { value: 'wrong-guess-9' } })
    fireEvent.change(screen.getByLabelText('New password'), { target: { value: 'a fresh long phrase' } })
    fireEvent.click(screen.getByRole('button', { name: 'Change password' }))
    expect(await screen.findByText('Your current password is not right.')).toBeInTheDocument()
    // Still on the page (a 400 is not a sign-out), and no request carried a token from the page.
    expect(screen.getByLabelText('Current password')).toBeInTheDocument()
    for (const [, init] of fetchMock.mock.calls) expect(new Headers((init as RequestInit | undefined)?.headers).get('authorization')).toBeNull()
  })

  it('checks the new password with the one rule before sending (no "add a number")', async () => {
    render(<YourAccount />)
    fireEvent.change(await screen.findByLabelText('Current password'), { target: { value: 'the-old-one-1' } })
    fireEvent.change(screen.getByLabelText('New password'), { target: { value: 'short' } })
    fireEvent.click(screen.getByRole('button', { name: 'Change password' }))
    expect(await screen.findByText('Use at least 8 characters.')).toBeInTheDocument()
    expect(fetchMock.mock.calls.some(([u]) => String(u).includes('/password/change'))).toBe(false)
  })

  it('has no password form for an account that signs in with Google', async () => {
    signsInWith = 'google'
    render(<YourAccount />)
    expect(await screen.findByText(/signs in with Google, so it has no LCAPIX password/)).toBeInTheDocument()
    expect(screen.queryByLabelText('Current password')).not.toBeInTheDocument()
  })
})
