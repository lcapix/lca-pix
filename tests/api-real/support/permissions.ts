/**
 * The `permissions:` section of docs/flows/flows.yaml, and how to turn one
 * row into a real request for a given caller of the standard world.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import yaml from 'js-yaml';
import { call, freshIp, type CallOptions } from './http';
import { newPassword, secondStepBody, type TestUser } from './users';
import { ROOT, loadHandler, pathParams } from './routes';
import type { Caller, World } from './world';

const OFX_EXAMPLE = readFileSync(path.join(ROOT, 'tests', 'fixtures', 'standards', 'ofx-2.0.1-stmtrs-example.xml'));
const GREEN_BUTTON_EXAMPLE = readFileSync(path.join(ROOT, 'tests', 'fixtures', 'standards', 'green-button-usage-summary-example.xml'));

export interface PermissionRow {
  id: string;
  method: string;
  path: string;
  rule: string;
  params?: Record<string, string>;
  body?: unknown;
  multipart?: 'notes_txt' | 'bom_csv' | 'equipment_csv' | 'ofx_statement' | 'payroll_rfc4180' | 'green_button';
  expect: Record<string, number>;
  callers?: Record<string, number>;
  fresh?: keyof World['fresh'];
  not_found?: string;
  primary?: string;
  env?: Record<string, string>;
  now?: Record<string, number>;
  bug?: string;
  legacy?: boolean;
  mode?: string;
  assert?: string;
  note?: string;
  /**
   * `fresh`: sign in again for this row and send that token, never the shared
   * world token. Anon still sends none. Used when the row ends the session.
   */
  session?: 'fresh';
}

export const FLOWS_YAML = path.join(ROOT, 'docs', 'flows', 'flows.yaml');

export function loadFlowsYaml(): any {
  return yaml.load(readFileSync(FLOWS_YAML, 'utf8'));
}

export function loadPermissions(): { rows: PermissionRow[]; authFailures: Record<string, number> } {
  const doc = loadFlowsYaml();
  return { rows: doc.permissions as PermissionRow[], authFailures: doc.x_expect.auth_failures as Record<string, number> };
}

/** Public rows (no token needed) get no automatic deactivated/revoked/tampered callers. */
export function isPublic(row: PermissionRow): boolean {
  return row.rule === 'public' || row.rule === 'hand-off cookie';
}

/** An id that exists in no table of the fresh database. */
export const MISSING_ID = 2147480000;

export interface BuiltRequest {
  url: string;
  template: string;
  opts: CallOptions;
}

export interface BuildContext {
  w: World;
  caller: Caller;
  fresh: Record<string, number>;
  /** Replace the primary id with MISSING_ID (the "missing resource" twin of the request). */
  missing?: boolean;
  /** Handle -> id overrides (e.g. P's handles pointed at Q's resources). */
  overrides?: Record<string, string | number>;
  /** Token from a sign-in made for this row (`session: fresh`). Null sends none. */
  sessionToken?: string | null;
}

let runSeq = 0;

function resolveHandle(ref: string, ctx: BuildContext): string | number {
  const { w } = ctx;
  if (ctx.overrides && Object.prototype.hasOwnProperty.call(ctx.overrides, ref)) return ctx.overrides[ref];
  const u = w.user(ctx.caller);
  const table: Record<string, () => string | number> = {
    $P: () => w.P.id,
    '$P.org': () => w.P.org,
    '$P.books.account': () => w.P.books.account,
    '$P.books.payable': () => w.P.books.payable,
    '$P.books.entry': () => w.P.books.entry,
    '$P.books.date': () => w.P.books.date,
    '$P.books.period': () => w.P.books.period,
    '$P.books.facility': () => w.P.books.facility,
    '$P.books.costCenter': () => w.P.books.costCenter,
    '$P.books.meter': () => w.P.books.meter,
    '$P.books.plantAccount': () => w.P.books.plantAccount,
    '$P.books.cash': () => w.P.books.cash,
    '$P.books.salesTax': () => w.P.books.salesTax,
    '$P.books.revenue': () => w.P.books.revenue,
    '$P.books.vendor': () => w.P.books.vendor,
    '$P.books.customer': () => w.P.books.customer,
    '$P.books.eurBank': () => w.P.books.eurBank,
    '$P.books.usdBank': () => w.P.books.usdBank,
    '$P.books.bill': () => w.P.books.bill,
    '$P.books.voidBill': () => w.P.books.voidBill,
    '$P.books.invoice': () => w.P.books.invoice,
    '$P.books.payment': () => w.P.books.payment,
    '$P.books.chequePayment': () => w.P.books.chequePayment,
    '$P.books.bankLine': () => w.P.books.bankLine,
    '$P.books.utilityVendor': () => w.P.books.utilityVendor,
    '$P.books.utilityBill': () => w.P.books.utilityBill,
    '$P.books.rateCard': () => w.P.books.rateCard,
    '$P.books.item': () => w.P.books.item,
    '$P.books.location': () => w.P.books.location,
    '$P.books.asset': () => w.P.books.asset,
    '$P.books.job': () => w.P.books.job,
    '$P.books.run': () => w.P.books.run,
    '$P.books.sheet': () => w.P.books.sheet,
    '$P.books.initiative': () => w.P.books.initiative,
    '$P.books.orderVendor': () => w.P.books.orderVendor,
    '$P.books.po': () => w.P.books.po,
    '$P.books.obligation': () => w.P.books.obligation,
    '$P.books.opBudget': () => w.P.books.opBudget,
    '$P.books.original': () => w.P.books.original,
    '$P.books.draft': () => w.P.books.draft,
    '$P.base': () => w.P.base.id,
    $missing: () => MISSING_ID,
    '$P.base.product': () => w.P.base.product,
    '$P.base.machine': () => w.P.base.machine,
    '$P.base.subprocess': () => w.P.base.subprocess,
    '$P.base.op': () => w.P.base.op,
    '$P.base.task': () => w.P.base.task,
    '$P.base.flow': () => w.P.base.flow,
    '$P.base.run': () => w.P.base.run,
    '$P.comp': () => w.P.comp.id,
    '$legacy.comparison': () => w.legacyComparison,
    '$substance.electricity': () => w.substances.electricity,
    '$user.invitee.email': () => w.users.invitee.email,
    // anon logs in with a real address and a wrong password.
    '$caller.email': () => (u ?? w.users.nonmem).email,
    '$caller.password': () => (u ? u.password : 'Wrong-password-123'),
    $password: () => newPassword(),
  };
  if (ref.startsWith('$fresh.')) {
    const v = ctx.fresh[ref.slice('$fresh.'.length)];
    if (v === undefined) throw new Error(`${ref} was not built`);
    return v;
  }
  const f = table[ref];
  if (!f) throw new Error(`Unknown handle ${ref}`);
  return f();
}

function fill(value: unknown, ctx: BuildContext, run: string): unknown {
  if (typeof value === 'string') {
    if (value.startsWith('$')) return resolveHandle(value, ctx);
    return value.replace(/\{run\}/g, run).replace(/\{role\}/g, ctx.caller);
  }
  if (Array.isArray(value)) return value.map((v) => fill(v, ctx, run));
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, fill(v, ctx, run)]));
  }
  return value;
}

function multipart(name: NonNullable<PermissionRow['multipart']>, ctx: BuildContext): FormData {
  const fd = new FormData();
  if (name === 'notes_txt') {
    fd.append('file', new File([`Kiln log ${ctx.caller}\nfiring at 1200 C for 8 h\n`], 'notes.txt', { type: 'text/plain' }));
    fd.append('doc_type', 'other');
  } else if (name === 'bom_csv') {
    fd.append('file', new File(['Part,Material,Mass (kg)\nBody,Steel,0.35\nHandle,Steel,0.05\n'], 'bom.csv', { type: 'text/csv' }));
    fd.append('connector', 'bom');
  } else if (name === 'green_button') {
    // The Green Button Alliance's example UsageSummary (tests/fixtures/standards), on P's meter.
    fd.append('file', new File([GREEN_BUTTON_EXAMPLE], 'usage-summary.xml', { type: 'application/xml' }));
    fd.append('vendor_id', String(resolveHandle('$P.books.utilityVendor', ctx)));
    fd.append('meter_id', String(resolveHandle('$P.books.meter', ctx)));
    fd.append('bill_number', `GB-${ctx.caller}`);
    fd.append('bill_date', '2024-12-10');
  } else if (name === 'payroll_rfc4180') {
    // RFC 4180's own example CSV, which has no amounts: the importer refuses it
    // (400) for anyone who reaches it. No payroll journal is made up.
    fd.append('file', new File(['field_name,field_name,field_name\r\naaa,bbb,ccc\r\nzzz,yyy,xxx\r\n'], 'journal.csv', { type: 'text/csv' }));
    fd.append('map', JSON.stringify({ account: 'field_name', debit: 'field_name', credit: 'field_name' }));
    fd.append('pay_date', '2017-11-30');
  } else if (name === 'ofx_statement') {
    // The OFX 2.0.1 specification's statement example (tests/fixtures/standards).
    fd.append('file', new File([OFX_EXAMPLE], 'statement.ofx', { type: 'application/x-ofx' }));
    fd.append('format', 'ofx');
  } else {
    fd.append('file', new File(['Work center,Machine,kW\nWC1,Kiln,5\n'], 'equipment.csv', { type: 'text/csv' }));
    fd.append('connector', 'equipment');
    fd.append('target_case_id', String(ctx.missing ? MISSING_ID : resolveHandle('$P.base', ctx)));
  }
  return fd;
}

/** The request one caller makes for one row. */
export function buildRowRequest(row: PermissionRow, ctx: BuildContext): BuiltRequest {
  const run = `${ctx.w.tag}${++runSeq}`;
  const template = row.path;
  const primary = row.primary ?? `path.${pathParams(template)[0] ?? ''}`;
  const values: Record<string, string> = {};
  for (const [name, ref] of Object.entries(row.params ?? {})) values[name] = String(resolveHandle(ref, ctx));
  if (ctx.missing) {
    const [where, key] = primary.split('.');
    if (where === 'path' || where === 'query') values[key] = String(MISSING_ID);
  }
  const url = template.replace(/\{(\w+)\}/g, (_m, n) => values[n] ?? `{${n}}`);
  const params: Record<string, string> = {};
  for (const n of pathParams(template)) params[n] = values[n];

  const token = row.session === 'fresh' ? (ctx.sessionToken ?? null) : ctx.w.token(ctx.caller);
  const opts: CallOptions = { params, token, ip: freshIp() };
  if (row.multipart) opts.form = multipart(row.multipart, ctx);
  else if (row.body !== undefined) {
    const body = fill(row.body, ctx, run) as Record<string, unknown>;
    if (ctx.missing && primary.startsWith('body.')) body[primary.slice(5)] = MISSING_ID;
    opts.json = body;
  }
  return { url, template, opts };
}

/**
 * A sign-in that exists only for this row. The world's tokens are not used,
 * so a row that ends its session cannot sign the rest of the suite out.
 * Anon has no account: returns null and the request carries no token.
 */
export async function freshSessionToken(row: PermissionRow, ctx: BuildContext): Promise<string | null> {
  if (row.session !== 'fresh') return ctx.w.token(ctx.caller);
  const user = ctx.w.user(ctx.caller);
  if (!user) return null;
  const handler = await loadHandler('/api/auth/login', 'POST');
  let res = await call(handler, 'POST', '/api/auth/login', {
    json: { email: user.email, password: user.password },
    ip: freshIp(),
  });
  // R6.11: the world's people have a second factor, so a right password asks for it; the second step opens the session.
  if (res.status === 200 && res.json?.second_step) {
    const step = await loadHandler('/api/auth/second-step', 'POST');
    res = await call(step, 'POST', '/api/auth/second-step', { json: await secondStepBody(user as TestUser, res.json), ip: freshIp() });
  }
  if (res.status !== 200 || typeof res.json?.token !== 'string') {
    throw new Error(`${row.id}: fresh sign-in for ${ctx.caller} answered ${res.status}`);
  }
  return res.json.token;
}
