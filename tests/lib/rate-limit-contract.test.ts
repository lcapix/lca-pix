/**
 * SECURITY_PLAN S7's contract (doc 15 R6.3): every app/api route is limited, or sits on a written exempt list.
 * middleware.ts counts every /api request against the defaults (reads and writes per person, per address when
 * signed out), so a route file is limited unless middleware exempts its path with a reason. The routes that need a
 * class of their own name it: sign-in, sign-up, Google, adding people (uploads and exports have their own test,
 * rate-limit-coverage). Sign-in, sign-up and Google fail closed; the defaults fail open.
 */
import { readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { RATE_LIMITS } from '@/lib/rate-limit';
import { EXEMPT, config } from '@/middleware';

const ROOT = path.resolve(__dirname, '../..');

function routeFiles(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) out.push(...routeFiles(full));
    else if (name === 'route.ts') out.push(full);
  }
  return out;
}
const urlOf = (file: string) => '/' + path.relative(path.join(ROOT, 'app'), path.dirname(file)).split(path.sep).join('/');

describe('every API route is rate limited', () => {
  const files = routeFiles(path.join(ROOT, 'app', 'api'));

  it('middleware runs on every /api path, on Node (so the counter can be the database)', () => {
    // Its first pattern; the second (R6.10) covers the pages, for their CSP nonce (tests/api-real/security/headers.test.ts).
    expect((config.matcher as string[])[0]).toBe('/api/:path*');
    expect(config.runtime).toBe('nodejs');
    expect(files.length).toBeGreaterThan(50);
    for (const f of files) expect(urlOf(f).startsWith('/api/'), f).toBe(true);
  });

  it('each exemption is a real route with a written reason', () => {
    const urls = new Set(files.map(urlOf));
    for (const [url, reason] of Object.entries(EXEMPT)) {
      expect(urls.has(url), url).toBe(true);
      expect(reason.trim().length, url).toBeGreaterThan(20);
    }
  });

  it.each([
    ['app/api/auth/login/route.ts', ['login', 'loginAddress', 'loginAccount']],
    ['app/api/auth/signup/route.ts', ['signup', 'emailTo']],
    // R6.5: the emailed links and the password change.
    ['app/api/auth/verify-email/route.ts', ['loginAddress', 'loginAccount']],
    ['app/api/auth/password/forgot/route.ts', ['passwordLinks', 'emailTo']],
    ['app/api/auth/password/reset/route.ts', ['passwordLinks']],
    ['app/api/auth/password/change/route.ts', ['loginAccount']],
    ['app/api/auth/google/route.ts', ['google']],
    // R6.6: an invitation is an email, so the per-recipient limit applies too.
    ['app/api/orgs/members/route.ts', ['memberLookups', 'emailTo']],
    ['app/api/projects/[projectId]/members/route.ts', ['memberLookups']],
    // R6.11: the second step counts wrong codes against the account.
    ['app/api/auth/second-step/route.ts', ['secondStep']],
  ])('%s applies its own class', (file, keys) => {
    const src = readFileSync(path.join(ROOT, file), 'utf8');
    for (const k of keys) expect(src, `${file} ${k}`).toMatch(new RegExp(`RATE_LIMITS\\.${k}\\b`));
  });

  it('sign-in, sign-up, Google, the emailed links and the second step (R6.11) fail closed; nothing else does', () => {
    const closed = Object.entries(RATE_LIMITS).filter(([, p]) => (p as { failClosed?: boolean }).failClosed).map(([k]) => k).sort();
    expect(closed).toEqual(['emailTo', 'google', 'login', 'loginAccount', 'loginAddress', 'passwordLinks', 'secondStep', 'signup']);
  });
});
