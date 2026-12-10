import { describe, expect, it } from 'vitest';
import { NextResponse } from 'next/server';
import { SESSION_COOKIE_MAX_AGE, clearSessionCookie, cookieSecure, sessionTokenFromCookie, setSessionCookie } from '@/lib/auth/session-cookie';
import { crossSiteWrite, ownOrigins } from '@/lib/auth/same-origin';

// lib/auth/session-cookie.ts and lib/auth/same-origin.ts (doc 15 R6.10; SECURITY_PLAN S3b).
const at = (url: string, headers: Record<string, string> = {}, method = 'GET') => new Request(url, { method, headers });

describe('the session cookie', () => {
  it('is httpOnly, SameSite=Lax, path /, lives no longer than the session, and Secure but on plain-http localhost', () => {
    const res = NextResponse.json({});
    setSessionCookie(res, 'tok.en.value', at('https://app.example.test/api/auth/login'));
    const set = res.headers.get('set-cookie')!;
    expect(set).toMatch(/^lcapix_session=tok\.en\.value;/);
    for (const part of ['HttpOnly', 'Secure', 'SameSite=lax', 'Path=/', `Max-Age=${SESSION_COOKIE_MAX_AGE}`]) expect(set).toContain(part);
    expect(SESSION_COOKIE_MAX_AGE).toBe(24 * 60 * 60);
    expect(cookieSecure(at('http://localhost:3293/x'))).toBe(false);
    expect(cookieSecure(at('http://127.0.0.1:3293/x'))).toBe(false);
    expect(cookieSecure(at('http://app.example.test/x'))).toBe(true);
    expect(cookieSecure(at('http://localhost/x', { 'x-forwarded-proto': 'https' }))).toBe(true);
    const gone = NextResponse.json({});
    clearSessionCookie(gone, at('https://app.example.test/'));
    expect(gone.headers.get('set-cookie')).toMatch(/^lcapix_session=;.*Max-Age=0/);
  });

  it('is read from the Cookie header among others, and nothing else counts', () => {
    expect(sessionTokenFromCookie(at('https://a.test/', { cookie: 'theme=dark; lcapix_session=abc.def; x=1' }))).toBe('abc.def');
    expect(sessionTokenFromCookie(at('https://a.test/', { cookie: 'xlcapix_session=abc' }))).toBeNull();
    expect(sessionTokenFromCookie(at('https://a.test/', { cookie: 'lcapix_session=' }))).toBeNull();
    expect(sessionTokenFromCookie(at('https://a.test/'))).toBeNull();
  });
});

describe('same-site writes', () => {
  const cookie = { cookie: 'lcapix_session=t' };
  it('this site is the address it was sent to (behind a proxy too) and the configured app address', () => {
    const own = ownOrigins(at('http://10.0.0.4:3000/api/w', { host: 'app.example.test', 'x-forwarded-proto': 'https' }), 'https://lcapix.example.test');
    expect(own.has('https://app.example.test')).toBe(true);
    expect(own.has('https://lcapix.example.test')).toBe(true);
    expect(crossSiteWrite(at('http://10.0.0.4:3000/api/w', { ...cookie, host: 'app.example.test', 'x-forwarded-proto': 'https', origin: 'https://app.example.test' }, 'POST'), 'https://lcapix.example.test')).toBeNull();
  });

  it('refuses a cookie-signed write with no sign of coming from here, and any write naming another site', () => {
    const u = 'https://app.example.test/api/w';
    expect(crossSiteWrite(at(u, cookie, 'DELETE'), undefined)).toBe('no-origin');
    expect(crossSiteWrite(at(u, { ...cookie, origin: 'https://app.example.test.evil.example' }, 'PUT'), undefined)).toBe('cross-site');
    expect(crossSiteWrite(at(u, { ...cookie, 'sec-fetch-site': 'same-site' }, 'POST'), undefined)).toBe('no-origin');
    expect(crossSiteWrite(at(u, { ...cookie, 'sec-fetch-site': 'same-origin' }, 'POST'), undefined)).toBeNull();
    expect(crossSiteWrite(at(u, { authorization: 'Bearer x' }, 'POST'), undefined)).toBeNull();
    expect(crossSiteWrite(at(u, { authorization: 'Bearer x', origin: 'https://evil.example' }, 'POST'), undefined)).toBe('cross-site');
    for (const m of ['GET', 'HEAD', 'OPTIONS']) expect(crossSiteWrite(at(u, { ...cookie, origin: 'https://evil.example' }, m), undefined)).toBeNull();
  });
});
