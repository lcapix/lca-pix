/**
 * API handlers that authenticate, with what the authz tests need to call them.
 * (The project-scoped list, V1's project, case, component, flow, run,
 * comparison and import routes with their 404 policy, left with V1's study
 * code, doc 18, 2026-12-14. The books and plant routes are held to 401, 403
 * and 404 against a real database in tests/api-real/authz.)
 *
 * `owner: 'other'` marks route files another agent is editing on a parallel
 * branch; this branch does not change them. Tests for those use `it.fails`
 * where the route does not follow the policy yet, so the suite goes red (as a
 * reminder to flip `it.fails` to `it`) once the one-line change lands.
 */
import { NextRequest } from 'next/server';

export type Level = 'viewer' | 'editor' | 'admin' | 'owner';
type Handler = (req: any, ctx: any) => Promise<Response>;

export interface RouteCase {
  name: string;
  load: () => Promise<Handler>;
  method: string;
  url: string;
  params?: Record<string, string>;
  json?: unknown;
  form?: () => FormData;
  /** Required project role; undefined = any member. */
  level?: Level;
  /** error text for a missing resource (and so for a non-member). */
  notFound: string;
  /** Another agent owns the file. */
  owner?: 'other';
  /** The file does not follow the 404 policy yet (other agent to change it). */
  pending404?: boolean;
  /**
   * The file answers 500 instead of 401 for some auth failures (other agent to
   * change it): 'account' = unknown or deactivated account, 'all' = every one.
   */
  pending401?: 'account' | 'all';
}

/** Handlers that authenticate (for the 401 table). */
export const OTHER_AUTHED_ROUTES: Array<Pick<RouteCase, 'name' | 'load' | 'method' | 'url' | 'json' | 'owner' | 'params' | 'pending401'>> = [
  { name: 'GET /api/auth/me', load: async () => (await import('@/app/api/auth/me/route')).GET, method: 'GET', url: '/api/auth/me' },
  { name: 'GET /api/auth/profile', load: async () => (await import('@/app/api/auth/profile/route')).GET, method: 'GET', url: '/api/auth/profile' },
  { name: 'PUT /api/auth/profile', load: async () => (await import('@/app/api/auth/profile/route')).PUT, method: 'PUT', url: '/api/auth/profile', json: { fullName: 'x', company: 'y' } },
  { name: 'GET /api/substances', load: async () => (await import('@/app/api/substances/route')).GET, method: 'GET', url: '/api/substances' },
  { name: 'POST /api/substances', load: async () => (await import('@/app/api/substances/route')).POST, method: 'POST', url: '/api/substances', json: {} },
  { name: 'GET /api/driver-factors', load: async () => (await import('@/app/api/driver-factors/route')).GET, method: 'GET', url: '/api/driver-factors' },
  { name: 'GET /api/impact-categories', load: async () => (await import('@/app/api/impact-categories/route')).GET, method: 'GET', url: '/api/impact-categories' },
  { name: 'GET /api/process-templates', load: async () => (await import('@/app/api/process-templates/route')).GET, method: 'GET', url: '/api/process-templates' },
  { name: 'GET /api/integrations/status', load: async () => (await import('@/app/api/integrations/status/route')).GET, method: 'GET', url: '/api/integrations/status' },
  { name: 'GET /api/integrations/log', load: async () => (await import('@/app/api/integrations/log/route')).GET, method: 'GET', url: '/api/integrations/log' },
  { name: 'GET /api/integrations/openlca/import', load: async () => (await import('@/app/api/integrations/openlca/import/route')).GET, method: 'GET', url: '/api/integrations/openlca/import' },
  { name: 'POST /api/integrations/openlca/import', load: async () => (await import('@/app/api/integrations/openlca/import/route')).POST, method: 'POST', url: '/api/integrations/openlca/import', json: { method: 'TRACI 2.1' } },
  { name: 'POST /api/integrations/bls/fetch-wage', load: async () => (await import('@/app/api/integrations/bls/fetch-wage/route')).POST, method: 'POST', url: '/api/integrations/bls/fetch-wage', json: {} },
  { name: 'POST /api/integrations/eia/fetch-energy-price', load: async () => (await import('@/app/api/integrations/eia/fetch-energy-price/route')).POST, method: 'POST', url: '/api/integrations/eia/fetch-energy-price', json: {} },
  { name: 'POST /api/integrations/metals/fetch-price', load: async () => (await import('@/app/api/integrations/metals/fetch-price/route')).POST, method: 'POST', url: '/api/integrations/metals/fetch-price', json: {} },
  { name: 'POST /api/integrations/pubchem/enrich', load: async () => (await import('@/app/api/integrations/pubchem/enrich/route')).POST, method: 'POST', url: '/api/integrations/pubchem/enrich', json: {} },
];

/** Build the request for a route case with the given bearer token. */
export function requestFor(rc: { method: string; url: string; json?: unknown; form?: () => FormData }, token: string) {
  const headers: Record<string, string> = { authorization: `Bearer ${token}`, 'x-forwarded-for': '203.0.113.77' };
  let body: BodyInit | undefined;
  if (rc.form) body = rc.form();
  else if (rc.json !== undefined) {
    body = JSON.stringify(rc.json);
    headers['content-type'] = 'application/json';
  }
  return new NextRequest(`http://localhost${rc.url}`, { method: rc.method, headers, body });
}

/** Next 15 passes params as a Promise; one legacy handler reads them directly. */
export function contextFor(params?: Record<string, string>) {
  const p = params ?? {};
  return { params: Object.assign(Promise.resolve(p), p) };
}
