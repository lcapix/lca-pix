/**
 * The authorization matrix, generated from docs/flows/flows.yaml
 * `permissions:` and run against the real database: every route x method x
 * role (anon, nonmem, viewer, editor, adminm, owner, padmin), plus a
 * deactivated account, a revoked token (password hash changed after it was
 * issued) and a token signed with the wrong secret on every row that needs a
 * sign-in.
 *
 * Per cell:
 *   - the status is exactly the one in the row;
 *   - a 404 for a non-member is byte-identical to the 404 the same caller
 *     gets for an id that does not exist (the id reveals nothing);
 *   - a refused write (4xx on POST/PUT/DELETE) leaves every writable table's
 *     CHECKSUM unchanged.
 * A cell whose `now` differs from `expect` is a known bug: it runs as
 * it.fails naming the bug, so the suite goes red when the fix lands.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { call, setCookies } from '../support/http';
import { loadHandler } from '../support/routes';
import { sql, sqlOne, tableChecksums } from '../support/db';
import { buildRowRequest, freshSessionToken, isPublic, loadPermissions, type PermissionRow } from '../support/permissions';
import { buildWorld, ROLES, type Caller, type World } from '../support/world';
import { parkedPost } from '../support/parked';

const { rows, authFailures } = loadPermissions();

let w: World;
beforeAll(async () => {
  w = await buildWorld();
});

function cellsOf(row: PermissionRow): Array<[Caller, number]> {
  const cells: Array<[Caller, number]> = ROLES.map((r) => [r, row.expect[r]]);
  const extras = isPublic(row) ? { ...(row.callers ?? {}) } : { ...authFailures, ...(row.callers ?? {}) };
  for (const [c, s] of Object.entries(extras)) cells.push([c as Caller, s]);
  return cells;
}

async function withEnv<T>(env: Record<string, string> | undefined, fn: () => Promise<T>): Promise<T> {
  if (!env) return fn();
  const before = Object.fromEntries(Object.keys(env).map((k) => [k, process.env[k]]));
  Object.assign(process.env, env);
  try {
    return await fn();
  } finally {
    for (const [k, v] of Object.entries(before)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
}

async function runCell(row: PermissionRow, caller: Caller, expected: number) {
  const fresh: Record<string, number> = {};
  if (row.fresh) fresh[row.fresh] = await w.fresh[row.fresh]();
  const sessionToken = row.session === 'fresh' ? await freshSessionToken(row, { w, caller, fresh }) : undefined;
  const { url, template, opts } = buildRowRequest(row, { w, caller, fresh, sessionToken });
  const handler = await loadHandler(template, row.method);
  const isWrite = row.method !== 'GET';
  const before = isWrite && expected >= 400 ? await tableChecksums() : null;

  const res = await withEnv(row.env, () => call(handler, row.method, url, opts));
  expect(res.status, `${row.id} ${row.method} ${url} as ${caller}: ${res.text.slice(0, 300)}`).toBe(expected);

  if (before) {
    expect(await tableChecksums(), `${row.id}: a refused ${row.method} must not write`).toEqual(before);
  }

  // A non-member's 404 says exactly what a missing id says.
  if (expected === 404 && row.not_found) {
    expect(res.json).toEqual({ error: row.not_found });
    const twin = buildRowRequest(row, { w, caller, fresh, missing: true });
    const missing = await withEnv(row.env, () => call(handler, row.method, twin.url, twin.opts));
    expect(missing.status, `${row.id}: missing-id twin`).toBe(404);
    expect(missing.text, `${row.id}: 404 body for a non-member vs a missing id`).toBe(res.text);
  }

  // Row-specific assertions on the success path.
  if (row.id === 'R07' && res.status === 200) {
    const ids = (res.json.projects as any[]).map((p) => Number(p.project_id));
    if (caller === 'nonmem' || caller === 'padmin') expect(ids).not.toContain(w.P.id);
    else expect(ids).toContain(w.P.id);
  }
  if ((row.id === 'R47' || row.id === 'R49') && res.status === 200) {
    expect(res.text).not.toContain(w.Q.substanceName);
    expect(res.text).not.toMatch(/QUARANTINE/);
  }
  // Every member lists every case of P.
  if ((row.id === 'R12' || row.id === 'R18') && res.status === 200) {
    const ids = (res.json.cases as any[]).map((c) => Number(c.case_id)).sort((a, b) => a - b);
    const all = (await sql<{ case_id: number }>('SELECT case_id FROM case_table WHERE project_id = ? ORDER BY case_id', [w.P.id])) as Array<{ case_id: number }>;
    expect(ids).toEqual(all.map((c) => Number(c.case_id)));
  }
  // Every new case is recorded as the caller's.
  if (['R13', 'R31', 'R53'].includes(row.id) && res.status === 201) {
    const id = Number(res.json.case?.case_id ?? res.json.case_id);
    const made = await sqlOne<{ created_by: number }>('SELECT created_by FROM case_table WHERE case_id = ?', [id]);
    expect(Number(made?.created_by)).toBe(w.user(caller)!.id);
  }
  if (row.id === 'R03') {
    const loc = new URL(res.headers.get('location')!);
    expect(loc.origin).toBe('https://accounts.google.com');
    expect(loc.searchParams.get('state')).toMatch(/^[\w-]{32,}$/);
    expect(loc.searchParams.get('code_challenge_method')).toBe('S256');
    expect(loc.searchParams.has('access_type')).toBe(false);
  }
  if (row.id === 'R03b') {
    expect(new URL(res.headers.get('location')!).searchParams.get('error')).toBe('oauth_state_mismatch');
    expect(setCookies(res.headers).auth_token).toBeUndefined();
  }
  if (row.id === 'R63') {
    const c = setCookies(res.headers);
    for (const name of ['auth_token', 'user_data']) {
      expect(c[name]?.attrs).toMatch(/max-age=0/);
      expect(c[name]?.attrs).toMatch(/httponly/);
      expect(c[name]?.attrs).toMatch(/samesite=lax/);
    }
    if (res.status === 200 && sessionToken) {
      const me = await call(await loadHandler('/api/auth/me', 'GET'), 'GET', '/api/auth/me', { token: sessionToken });
      expect(me.status, `${row.id}: the signed-out token is refused`).toBe(401);
    }
  }
}

describe('permissions matrix (docs/flows/flows.yaml)', () => {
  // Plan 08 P1 step 1 added R249 to R251, the /w area's GET, POST and PUT. R4 parked the books PACT export (R212);
  // R6.1 (doc 15) parked the 42 books routes no screen calls and the Electricity Maps sync: 56 rows, one per method;
  // and added R252 and R253, the plant map's GET and POST.
  // R6.4: one more, GET /api/auth/security-events.
  // R6.6: five more, the invitations (list, cancel, and the link's peek, accept and decline); R222 now invites.
  // R6.10: the organisation export is a POST with the password typed again (R225); its GET answers 405 (R264).
  // R6.11: ten more, the second factor (R265 to R274: the second step, your factors, and the company's rule's GET and PUT).
  it('has 219 rows covering 216 route x method pairs', () => {
    expect(rows).toHaveLength(219);
    expect(new Set(rows.map((r) => `${r.method} ${r.path.split('?')[0]}`)).size).toBe(216);
  });

  let booksSetUp = false;
  for (const row of rows) {
    if (!booksSetUp && row.path.startsWith('/api/books')) {
      booksSetUp = true;
      // R6.1 (doc 15): R86 (POST /api/books, 200 for every signed-in caller) set up each caller's own books just before
      // the first books row ran. It is on branch v2-parked, so this does what it did, at the same point (support/parked.ts).
      it('every signed-in caller sets up their own books, as R86 did', async () => {
        for (const role of ROLES) if (role !== 'anon') await parkedPost(w.users[role].token, '/api/books');
      });
    }
    describe(`${row.id} ${row.method} ${row.path}`, () => {
      for (const [caller, expected] of cellsOf(row)) {
        const now = row.now?.[caller];
        if (now !== undefined && now !== expected) {
          it.fails(`${caller} -> ${expected} (now ${now}; ${row.bug ?? 'known bug'})`, () => runCell(row, caller, expected));
        } else {
          it(`${caller} -> ${expected}`, () => runCell(row, caller, expected));
        }
      }
    });
  }
});
