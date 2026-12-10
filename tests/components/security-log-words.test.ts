import { describe, expect, it } from 'vitest';
import { eventWords } from '@/components/lcapix/workspace/security-log';
import { RATE_LIMITS } from '@/lib/rate-limit';
import { SECURITY_EVENT_KINDS } from '@/lib/security-events';

// The Security log (doc 15 R6.4, words added in R6.5) says every event in plain words. A new event kind or limit that
// was never given words would show its raw code ("password.reset") or "too many requests", so every one is checked.
const shown = (kind: string, details: Record<string, unknown> = {}) => ({
  event_id: 1, occurred_at: '2026-12-09T10:00:00Z', kind, about_you: false, address: null, user_agent: null,
  details, other_person: 'Ana Ruiz', organisation: 'Kiln Works',
});

describe('Security log words', () => {
  it('every event kind has its own words, never the raw code', () => {
    for (const kind of SECURITY_EVENT_KINDS) {
      const words = eventWords(shown(kind, { method: 'password', role: 'member', from: 'member', to: 'admin', policy: 'login' }) as any);
      expect(words, kind).not.toBe(kind);
      expect(words.length, kind).toBeGreaterThan(8);
    }
  });

  it('every limit, by the id the log stores, has its own words', () => {
    for (const [key, policy] of Object.entries(RATE_LIMITS)) {
      const words = eventWords(shown('rate_limit.hit', { policy: (policy as { id: string }).id }) as any);
      expect(words, key).not.toMatch(/too many requests/);
    }
  });

  it('says what R6.5 added: a confirmed email, a change, a reset asked for (password or Google), a reset done, an unconfirmed sign-in', () => {
    expect(eventWords(shown('email.verified') as any)).toBe('Email confirmed from its link');
    expect(eventWords(shown('password.changed', { sessions_ended: 2 }) as any)).toBe('Password changed; signed out everywhere else (2 sessions)');
    expect(eventWords(shown('password.changed', { sessions_ended: 0 }) as any)).toBe('Password changed');
    expect(eventWords(shown('password.reset_requested', { method: 'password' }) as any)).toMatch(/emailed/);
    expect(eventWords(shown('password.reset_requested', { method: 'google' }) as any)).toMatch(/signs in with Google/);
    expect(eventWords(shown('password.reset') as any)).toMatch(/every session was signed out/);
    expect(eventWords(shown('sign_in.failed', { reason: 'unverified' }) as any)).toBe('A sign-in failed: the email was not confirmed yet');
    expect(eventWords(shown('sign_in.failed', { during: 'password_change' }) as any)).toMatch(/password change was refused/);
  });
});
