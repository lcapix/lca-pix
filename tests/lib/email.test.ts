import { describe, expect, it, vi } from 'vitest';
import { mkdtempSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { appUrl, composeEmail, getMailer } from '@/lib/email';
import { verifyEmail } from '@/lib/auth/email-links';

// lib/email.ts (doc 15 R6.5): which mailer an environment gets, where links point, and what an email holds.
describe('getMailer', () => {
  it('Resend only with both its key and a sender', () => {
    expect(getMailer({ NODE_ENV: 'production', RESEND_API_KEY: 're_x', MAIL_FROM: 'LCAPIX <a@b.test>' })?.kind).toBe('resend');
    expect(getMailer({ NODE_ENV: 'development', RESEND_API_KEY: 're_x' })?.kind).toBe('outbox');
    expect(getMailer({ NODE_ENV: 'production', RESEND_API_KEY: 're_x' })).toBeNull();
  });

  it('production with no way to send gets none (sign-up and reset then answer 503); an outbox folder only if one is named', () => {
    expect(getMailer({ NODE_ENV: 'production' })).toBeNull();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect(getMailer({ NODE_ENV: 'production', MAIL_OUTBOX_DIR: '/tmp/x' })?.kind).toBe('outbox');
    warn.mockRestore();
    expect(getMailer({ NODE_ENV: 'development' })?.kind).toBe('outbox');
    expect(getMailer({ NODE_ENV: 'test' })?.kind).toBe('outbox');
  });

  it('the outbox writes one file per email, readable only by its owner, with the links listed', async () => {
    const dir = path.join(mkdtempSync(path.join(tmpdir(), 'lcapix-email-unit-')), 'outbox');
    const mailer = getMailer({ NODE_ENV: 'test', MAIL_OUTBOX_DIR: dir })!;
    await mailer.send(verifyEmail('jo@corp.test', 'http://localhost:3002', 'abc_DEF-123'));
    const [name] = readdirSync(dir);
    expect(name).toMatch(/^\d+-[0-9a-f]{8}\.json$/);
    expect(statSync(dir).mode & 0o777).toBe(0o700);
    expect(statSync(path.join(dir, name)).mode & 0o777).toBe(0o600);
    const mail = JSON.parse(readFileSync(path.join(dir, name), 'utf8'));
    expect(mail).toMatchObject({ to: 'jo@corp.test', purpose: 'verify_email', links: ['http://localhost:3002/auth/verify?token=abc_DEF-123'] });
  });
});

describe('appUrl', () => {
  const req = { url: 'http://evil.test/api/auth/signup' };
  it('the set address always wins, without a trailing slash', () => {
    expect(appUrl(req, { NODE_ENV: 'production', NEXT_PUBLIC_APP_URL: 'https://app.lcapix.test/' })).toBe('https://app.lcapix.test');
  });
  it('production never builds a link from the request (a forged Host header)', () => {
    expect(appUrl(req, { NODE_ENV: 'production' })).toBeNull();
  });
  it('outside production, the request origin', () => {
    expect(appUrl(req, { NODE_ENV: 'development' })).toBe('http://evil.test');
  });
});

describe('composeEmail', () => {
  it('escapes the HTML and makes links clickable; the text keeps them plain', () => {
    const e = composeEmail('a@b.test', 'account_exists', 'S', ['Hi <script>alert(1)</script> & co', 'Open http://x.test/auth/login now.']);
    expect(e.html).not.toContain('<script>');
    expect(e.html).toContain('&lt;script&gt;');
    expect(e.html).toContain('<a href="http://x.test/auth/login">http://x.test/auth/login</a>');
    expect(e.text).toContain('Open http://x.test/auth/login now.');
  });
});
