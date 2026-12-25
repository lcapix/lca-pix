/**
 * Keeps the matrix honest: every exported handler in app/api/**\/route.ts has
 * a row in docs/flows/flows.yaml `permissions:`, and every row names a
 * handler that exists. A new route (or method) fails here until someone
 * decides who may call it.
 */
import { describe, expect, it } from 'vitest';
import { listRoutes } from '../support/routes';
import { loadPermissions } from '../support/permissions';

describe('route coverage', () => {
  const routes = listRoutes();
  const { rows } = loadPermissions();
  const inCode = new Set(routes.flatMap((r) => r.methods.map((m) => `${m} ${r.template}`)));
  const inMatrix = new Set(rows.map((r) => `${r.method} ${r.path.split('?')[0]}`));

  // R6.1 (doc 15): the 42 books routes no screen calls and the Electricity Maps sync are on branch v2-parked.
  // R6.4 adds one: GET /api/auth/security-events, a person's own security log.
  // R6.11 adds nine: the second step, your second factors (app, its confirm, recovery codes, one factor, passkey options,
  // passkey) and the company's rule.
  // Doc 18 (2026-12-14) took the 35 route files of V1's study (projects, cases, components, flows, runs,
  // comparisons, insights, the study import).
  // T9 (v2 sprint) brought back the 20 the ledger's screens call.
  // T5 (migrate-301) adds nine: a supplier's link (open, answer), Suppliers, Connections and the PACT exchange (five).
  // T7 (migrate-307) adds one: Suggestions on Plan.
  it('finds the 151 route files', () => {
    expect(routes).toHaveLength(151);
  });

  it('every route x method in the code has a permissions row', () => {
    expect([...inCode].filter((k) => !inMatrix.has(k)).sort()).toEqual([]);
  });

  it('every permissions row names a route x method the code exports', () => {
    expect([...inMatrix].filter((k) => !inCode.has(k)).sort()).toEqual([]);
  });
});
