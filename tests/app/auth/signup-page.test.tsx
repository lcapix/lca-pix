// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

// Sign-up (F1.2, with doc 15 R6.5's email confirmation): errors on their line, never in a toast; the typed name goes
// as full_name; then "Check your email", the same whether or not the email has an account (the page never says), no
// session and no move to About you until the emailed link is opened (/auth/verify). One password rule, the server's.
const push = vi.fn();
vi.mock('next/navigation', () => ({ useRouter: () => ({ push, replace: vi.fn() }) }));

import SignupPage from '@/app/auth/signup/page';

const CHECK = { success: true, check_email: true, message: 'Check your email.' };
const answer = (status: number, body: unknown) =>
  vi.fn(async () => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } }));

describe('Signup page', () => {
  beforeEach(() => {
    push.mockReset();
    localStorage.clear();
  });

  function fillAndSubmit(password = 'longenough1') {
    render(<SignupPage />);
    fireEvent.change(screen.getByLabelText('Your name'), { target: { value: 'Jo Smith' } });
    fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'jo@corp.com' } });
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: password } });
    fireEvent.submit(screen.getByLabelText('Email').closest('form')!);
  }

  it('sends the typed name as full_name, lets the server pick the username (AUTH-4), then says to check the email', async () => {
    const fetchMock = answer(202, CHECK);
    vi.stubGlobal('fetch', fetchMock);
    fillAndSubmit();
    await waitFor(() => expect(screen.getByRole('heading', { name: 'Check your email' })).toBeTruthy());
    const [, init] = fetchMock.mock.calls[0] as any[];
    expect(JSON.parse(init.body)).toEqual({ full_name: 'Jo Smith', email: 'jo@corp.com', password: 'longenough1' });
    expect(screen.getByText('jo@corp.com')).toBeTruthy();
    // No session and no About you yet.
    expect(push).not.toHaveBeenCalled();
    expect(localStorage.getItem('auth_token')).toBeNull();
    vi.unstubAllGlobals();
  });

  it('"Send the link again" posts the same sign-up and says to use the newest email; "Start again" brings the form back', async () => {
    const fetchMock = answer(202, CHECK);
    vi.stubGlobal('fetch', fetchMock);
    fillAndSubmit();
    fireEvent.click(await screen.findByRole('button', { name: 'Send the link again' }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    expect(await screen.findByText(/Use the newest email/)).toBeTruthy();
    expect((fetchMock.mock.calls[1] as any[])[1].body).toBe((fetchMock.mock.calls[0] as any[])[1].body);
    fireEvent.click(screen.getByRole('button', { name: 'Start again' }));
    expect(screen.getByLabelText('Email')).toBeTruthy();
    vi.unstubAllGlobals();
  });

  it("shows the server's password refusal (the common list) under the password", async () => {
    vi.stubGlobal('fetch', answer(400, { error: 'That password is on a list of passwords seen most often in breaches. Pick another.', field: 'password' }));
    fillAndSubmit('password123');
    expect(await screen.findByText(/seen most often in breaches/)).toBeTruthy();
    expect(screen.getByLabelText('Password').getAttribute('aria-invalid')).toBe('true');
    expect(screen.queryByRole('heading', { name: 'Check your email' })).toBeNull();
    vi.unstubAllGlobals();
  });

  it('checks the one rule before sending: 8 characters, not the email; no "add a number"', async () => {
    const fetchMock = answer(202, CHECK);
    vi.stubGlobal('fetch', fetchMock);
    render(<SignupPage />);
    fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'jo@corp.com' } });
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'short' } });
    fireEvent.submit(screen.getByLabelText('Email').closest('form')!);
    expect(screen.getByText('Use at least 8 characters.')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'jo@corp.com' } });
    fireEvent.submit(screen.getByLabelText('Email').closest('form')!);
    expect(screen.getByText('Do not use your email as your password.')).toBeTruthy();
    expect(fetchMock).not.toHaveBeenCalled();
    // A long password with no digit goes through.
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'longenough' } });
    fireEvent.submit(screen.getByLabelText('Email').closest('form')!);
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(screen.queryByText('Add at least one number.')).toBeNull();
    vi.unstubAllGlobals();
  });
});
