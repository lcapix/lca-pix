import { describe, expect, it } from 'vitest';
import { INVITATION_LIFETIME_MS, invitationEmail, plainName } from '@/lib/org-invitations';

// lib/org-invitations.ts (doc 15 R6.6): the invitation email, and the names that may appear in it.
describe('plainName', () => {
  it('keeps an ordinary company or person name as it is', () => {
    expect(plainName('Acme Plating, Inc.', 'x')).toBe('Acme Plating, Inc.');
    expect(plainName('Ana Ruiz', 'x')).toBe('Ana Ruiz');
  });

  it('takes out web and mail addresses, so a name cannot put a link or a reply-to in an LCAPIX email', () => {
    expect(plainName('Free money at https://evil.test/claim now', 'x')).toBe('Free money at now');
    expect(plainName('visit www.evil.test', 'x')).toBe('visit');
    expect(plainName('write to boss@evil.test', 'x')).toBe('write to');
    expect(plainName('ftp://x.test', 'a company')).toBe('a company');
  });

  it('drops control characters and caps the length at 80', () => {
    expect(plainName('Line\r\nBcc: someone', 'x')).toBe('Line Bcc: someone');
    expect(plainName('A'.repeat(200), 'x')).toHaveLength(80);
    expect(plainName(null, 'Someone')).toBe('Someone');
    expect(plainName('   ', 'Someone')).toBe('Someone');
  });
});

describe('invitationEmail', () => {
  it('names who invited, the company and the role, links to /invite with the token, and says it lasts 7 days', () => {
    const e = invitationEmail('jo@corp.test', 'https://app.example.test', 'abc_DEF-123', { orgName: 'Acme Plating', inviterName: 'Ana Ruiz', role: 'accountant' });
    expect(e.to).toBe('jo@corp.test');
    expect(e.purpose).toBe('org_invitation');
    expect(e.subject).toBe('Join Acme Plating on LCAPIX');
    expect(e.text).toContain('Ana Ruiz invited you to join Acme Plating on LCAPIX as the accountant');
    expect(e.text).toContain('https://app.example.test/invite?token=abc_DEF-123');
    expect(e.text).toContain('works for 7 days');
    expect(e.html).toContain('<a href="https://app.example.test/invite?token=abc_DEF-123">');
    expect(INVITATION_LIFETIME_MS).toBe(7 * 24 * 60 * 60 * 1000);
  });

  it('a company named like a link gets no link in the email; its HTML is escaped', () => {
    const e = invitationEmail('jo@corp.test', 'https://app.example.test', 'tok', { orgName: '<b>https://evil.test</b> Ltd', inviterName: '', role: 'member' });
    expect(e.html).not.toContain('evil.test');
    expect(e.text).not.toContain('evil.test');
    expect(e.html).toContain('&lt;b&gt;');
    expect(e.text).toContain('Someone invited you');
  });
});
