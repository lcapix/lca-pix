/**
 * Security headers (M3): what next.config.mjs's headers() returns for every
 * path, and that the framework is not advertised.
 */
import { describe, expect, it } from 'vitest';
import nextConfig from '../../../next.config.mjs';
import { contentSecurityPolicy, newNonce } from '@/lib/csp';
import { config as middlewareConfig } from '../../../middleware';

type HeaderRule = { source: string; headers: Array<{ key: string; value: string }> };

async function rules(): Promise<HeaderRule[]> {
  return (await (nextConfig as any).headers()) as HeaderRule[];
}

describe('security headers (next.config.mjs)', () => {
  it('apply to every path; the static files get a fixed CSP on top', async () => {
    const r = await rules();
    expect(r[0].source).toBe('/:path*');
    expect(r.slice(1).every((x) => x.headers.length === 1 && x.headers[0].key === 'Content-Security-Policy')).toBe(true);
  });

  it('set HSTS, nosniff, referrer and permissions policies and frame denial (the CSP comes from the middleware, R6.10)', async () => {
    const [{ headers }] = await rules();
    const h = Object.fromEntries(headers.map((x) => [x.key, x.value]));
    expect(Object.keys(h).sort()).toEqual([
      'Permissions-Policy',
      'Referrer-Policy',
      'Strict-Transport-Security',
      'X-Content-Type-Options',
      'X-Frame-Options',
    ]);
    const maxAge = Number(/max-age=(\d+)/.exec(h['Strict-Transport-Security'])?.[1]);
    expect(maxAge).toBeGreaterThanOrEqual(31536000);
    expect(h['Strict-Transport-Security']).toContain('includeSubDomains');
    expect(h['X-Content-Type-Options']).toBe('nosniff');
    expect(h['Referrer-Policy']).toBe('strict-origin-when-cross-origin');
    expect(h['X-Frame-Options']).toBe('DENY');
    for (const feature of ['camera=()', 'microphone=()', 'geolocation=()']) expect(h['Permissions-Policy']).toContain(feature);
  });

  it('the CSP, enforced, locks down framing, objects, base-uri, connections and form targets', async () => {
    const csp = contentSecurityPolicy(newNonce(), false);
    const directives = Object.fromEntries(
      csp.split(';').map((d) => d.trim().split(/\s+/)).map(([name, ...values]) => [name, values]),
    );
    expect(directives['default-src']).toEqual(["'self'"]);
    expect(directives['frame-ancestors']).toEqual(["'none'"]);
    expect(directives['object-src']).toEqual(["'none'"]);
    expect(directives['base-uri']).toEqual(["'self'"]);
    expect(directives['connect-src']).toEqual(["'self'"]);
    expect(directives['worker-src']).toEqual(["'self'"]);
    expect(directives['form-action']).toEqual(["'self'", 'accounts.google.com']);
    // 'unsafe-eval' only in development.
    expect(directives['script-src']).not.toContain("'unsafe-eval'");
  });

  // R6.10 (SECURITY_PLAN S9): scripts run only with this request's nonce; no inline script runs without one.
  it('script-src: a per-request nonce and strict-dynamic, never unsafe-inline', () => {
    const a = newNonce();
    const b = newNonce();
    expect(a).not.toBe(b);
    expect(Buffer.from(a, 'base64')).toHaveLength(16);
    const script = (csp: string) => csp.split(';').map((d) => d.trim()).find((d) => d.startsWith('script-src '))!.split(/\s+/).slice(1);
    expect(script(contentSecurityPolicy(a, false))).toEqual(["'self'", `'nonce-${a}'`, "'strict-dynamic'"]);
    expect(script(contentSecurityPolicy(a, true))).toEqual(["'self'", `'nonce-${a}'`, "'strict-dynamic'", "'unsafe-eval'"]);
    for (const dev of [false, true]) expect(script(contentSecurityPolicy(a, dev))).not.toContain("'unsafe-inline'");
  });

  it('the middleware runs on every page and /api route, not on the build\'s static files', () => {
    const [api, pages] = middlewareConfig.matcher as string[];
    expect(api).toBe('/api/:path*');
    const re = new RegExp(`^${pages}$`);
    for (const p of ['/', '/w', '/w/people', '/auth/login', '/invite', '/api/w']) expect(re.test(p), p).toBe(true);
    for (const p of ['/_next/static/chunks/main.js', '/_next/image', '/favicon.ico', '/logo.svg']) expect(re.test(p), p).toBe(false);
  });

  // The two lists are one boundary: a path gets the page policy (middleware, with a nonce) or the static one, never
  // both (two CSP headers would both be enforced) and never neither.
  it('the static files the middleware skips get a scriptless CSP; no page gets it', async () => {
    const statics = (await rules()).slice(1);
    const toRe = (source: string) =>
      new RegExp(`^${source.replace(/\/:path\*$/, '(?:/.*)?').replace(/:file\((.*)\)$/, '($1)')}$`);
    const isStatic = (p: string) => statics.some((x) => toRe(x.source).test(p));
    const [, pages] = middlewareConfig.matcher as string[];
    const isPage = (p: string) => new RegExp(`^${pages}$`).test(p);
    const samples = ['/', '/w', '/w/settings/people', '/auth/login', '/invite', '/no-such-page', '/_next/static/chunks/main-1a2b.js',
      '/_next/static/css/app.css', '/_next/image', '/favicon.ico', '/robots.txt', '/placeholder-logo.svg', '/placeholder.jpg', '/screenshots/a.png']
    for (const p of samples) expect(isStatic(p) !== isPage(p), p).toBe(true);
    const csp = statics[0].headers[0].value;
    const d = Object.fromEntries(csp.split(';').map((x) => x.trim().split(/\s+/)).map(([n, ...v]) => [n, v]));
    expect(d['script-src']).toEqual(["'none'"]);
    expect(d['default-src']).toEqual(["'self'"]);
    expect(d['frame-ancestors']).toEqual(["'none'"]);
    expect(d['object-src']).toEqual(["'none'"]);
    expect(new Set(statics.map((x) => x.headers[0].value)).size).toBe(1);
  });

  it('does not advertise the framework (X-Powered-By off)', () => {
    expect((nextConfig as any).poweredByHeader).toBe(false);
  });
});
