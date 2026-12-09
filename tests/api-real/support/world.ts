/**
 * The standard world (docs/flows/TEST_PLAN.md §2.3), built through the API,
 * with SQL only where no API exists (platform admin, deactivation, a legacy
 * comparison row, a password-hash change).
 *
 *   P      "E2E Coffee Mug LCA" owned by `owner`; members editor / viewer /
 *          adminm (admin), plus `deactivated` and `revoked` as editors (so a
 *          401 for them can only come from authentication)
 *   P.base "Standard Production": Ceramic Coffee Mug (350ml) → Forming Line →
 *          Slip Casting → Mold Filling (Natural Gas 1.8 m3) → Mold Cleaning
 *          (Electricity 2.5 kWh); one completed CML 2001 / US run
 *   P.comp "Recycled Clay Variant": duplicate of base, Electricity 1.6,
 *          Natural Gas 1.1, one run
 *   Q      userB's project "Bamboo Bikes (B)": one case, a product, a flow, a
 *          run; userB's private custom substance "Bamboo fibre (B)"
 *
 * Every name carries the run tag, so a body can be searched for another
 * tenant's names.
 */
import { api, expectStatus } from './api';
import { sql, sqlOne } from './db';
import {
  changePasswordHash,
  createUser,
  deactivate,
  makePlatformAdmin,
  RUN,
  wrongSecretToken,
  type TestUser,
} from './users';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { ORDER_UC1, BASE_EXAMPLE, billLines, VAT_CATEGORY_S } from '../../fixtures/standards/peppol-examples';
import { parkedOfxStatement, parkedPost } from './parked';


export const ROLES = ['anon', 'nonmem', 'viewer', 'editor', 'adminm', 'owner', 'padmin'] as const;
export type Role = (typeof ROLES)[number];
export const EXTRA_CALLERS = ['deactivated', 'revoked', 'tampered'] as const;
export type ExtraCaller = (typeof EXTRA_CALLERS)[number];
/** userB owns Q and is not a member of P: the cross-tenant caller. */
export type Caller = Role | ExtraCaller | 'userB';

export async function substanceId(name: string): Promise<number> {
  const row = await sqlOne<{ substance_id: number }>(
    'SELECT substance_id FROM substances WHERE substance_name = ? AND (is_custom = 0 OR is_custom IS NULL) LIMIT 1',
    [name],
  );
  if (!row) throw new Error(`Seed substance "${name}" is missing from the fresh database`);
  return Number(row.substance_id);
}

export async function createProject(user: TestUser, name: string, put?: Record<string, unknown>): Promise<number> {
  const res = expectStatus(
    await api.post('/api/projects', { token: user.token, json: { project_name: name, description: `${name} goal` } }),
    201,
    `create project ${name}`,
  );
  const id = Number(res.json.project.project_id);
  // A run needs the study's functional unit (lib/workspace/run-gate), so every
  // test study names one, as a real study does; `put` may set its own.
  const body = { functional_unit: '1 product', ...put };
  expectStatus(await api.put(`/api/projects/${id}`, { token: user.token, json: body }), 200, `PUT project ${name}`);
  return id;
}

export async function addMember(owner: TestUser, projectId: number, member: TestUser, role: 'viewer' | 'editor' | 'admin') {
  expectStatus(
    await api.post(`/api/projects/${projectId}/members`, { token: owner.token, json: { email: member.email, role } }),
    200,
    `add ${member.label} as ${role}`,
  );
}

export async function createCase(user: TestUser, projectId: number, name: string, type: 'base' | 'comparative' = 'base') {
  const res = expectStatus(
    await api.post(`/api/projects/${projectId}/cases`, { token: user.token, json: { case_name: name, case_type: type } }),
    201,
    `create case ${name}`,
  );
  return Number(res.json.case.case_id);
}

export async function createComponent(user: TestUser, caseId: number, body: Record<string, unknown>) {
  const res = expectStatus(
    await api.post(`/api/cases/${caseId}/components`, { token: user.token, json: body }),
    201,
    `create component ${String(body.component_name)}`,
  );
  return Number(res.json.component.component_id);
}

export async function addFlow(user: TestUser, componentId: number, body: Record<string, unknown>) {
  const res = expectStatus(
    await api.post(`/api/components/${componentId}/flows`, { token: user.token, json: body }),
    201,
    `add flow to ${componentId}`,
  );
  return Number(res.json.flow.flow_id);
}

export async function runAssessment(user: TestUser, caseId: number, body: Record<string, unknown> = {}) {
  const res = expectStatus(
    await api.post(`/api/cases/${caseId}/assessments`, {
      token: user.token,
      json: { calculation_method: 'CML 2001', region_code: 'US', run_name: 'Test run', ...body },
    }),
    201,
    `run case ${caseId}`,
  );
  return res.json;
}

const TIERS = ['product', 'machine_line', 'subprocess', 'operation', 'elemental_task'] as const;

/** Five tiers under one another; returns the ids top-down. */
export async function buildTree(user: TestUser, caseId: number, names: string[]): Promise<number[]> {
  const ids: number[] = [];
  for (const [i, type] of TIERS.entries()) {
    ids.push(
      await createComponent(user, caseId, {
        component_name: names[i],
        component_type: type,
        parent_component_id: i === 0 ? null : ids[i - 1],
        ...(i === 0 ? { quantity: 1, unit: 'unit' } : {}),
      }),
    );
  }
  return ids;
}

/** One organisation's books as the world sets them up (POST /api/books, then one entry). */
export interface Books {
  account: number;
  payable: number;
  entry: number;
  /** The entry's posting date (today), inside an open period. */
  date: string;
  period: number;
  /** migrate-203: the first facility, its general cost centre, one meter, one plant account. */
  facility: number;
  costCenter: number;
  meter: number;
  plantAccount: number;
  /** migrate-204, on the standards' examples: accounts, parties, bank accounts, documents, payments, a bank line. */
  cash: number;
  revenue: number;
  salesTax: number;
  vendor: number;
  customer: number;
  eurBank: number;
  usdBank: number;
  /** Peppol base-example (1,656.25 EUR), open. */
  bill: number;
  /** Peppol Vat-category-S (8,550 EUR), open, for the void probe. */
  voidBill: number;
  invoice: number;
  /** A euro prepayment of 1,656.25, unallocated. */
  payment: number;
  /** Cheque 1000 for 200.00, recorded and unmatched; the OFX statement's line for it. */
  chequePayment: number;
  bankLine: number;
  /** migrate-206: the Green Button guide's example utility, and its bill on the world's electricity meter. */
  utilityVendor: number;
  utilityBill: number;
  /** migrate-207: a welder's loaded rate (BLS OEWS May 2025 wage, BLS ECEC burden), its first version ending 2026-05-31. */
  rateCard: number;
  /** migrate-209: Odoo's AVCO example product, received 8 for $10/unit on 2024-03-01 into the world's location. */
  item: number;
  location: number;
  /** migrate-210: IRS Pub 946's office furniture, $10,000, 7-year property, placed in service 2025-08-11, nothing posted. */
  asset: number;
  /** migrate-211: a job opened 2024-03-01 with nothing on it; a cost run over 2024 (no capacities, so no activity rates). */
  job: number;
  run: number;
  /** migrate-212: a should-cost sheet pricing one kWh at EIA's US industrial average. */
  sheet: number;
  /** migrate-214: DOE ITAC WV0661 recommendation 5 as a candidate; Peppol order UC1 (The Supplier AB) on its own; WVDEP's top annual permit fee. */
  initiative: number;
  orderVendor: number;
  po: number;
  obligation: number;
  /** migrate-215: an operating budget revision, not yet approved (a probe line). */
  opBudget: number;
  /** migrate-222: one kept original, not posted. */
  original: number;
  /** migrate-226: one held draft (Peppol base-example), not approved. */
  draft: number;
}

/** Set up `u`'s books and post one entry; `memo` is a secret of that tenant. */
async function setUpBooks(u: TestUser, memo: string): Promise<Books> {
  await parkedPost(u.token, '/api/books');
  const accounts = expectStatus(await api.get('/api/books/accounts', { token: u.token }), 200, 'chart').json.accounts;
  const acc = (n: string) => Number(accounts.find((a: any) => a.account_number === n).account_id);
  const date = new Date().toISOString().slice(0, 10);
  const entry = expectStatus(
    await api.post('/api/books/entries', {
      token: u.token,
      json: { posting_date: date, memo, lines: [{ account_id: acc('5200'), debit: '120.40' }, { account_id: acc('2000'), credit: '120.40' }] },
    }),
    201,
    'post an entry',
  ).json.entry.entry_id;
  const periods = expectStatus(await api.get('/api/books/periods', { token: u.token }), 200, 'periods').json.periods;
  const centre = expectStatus(await api.get('/api/books/cost-centers', { token: u.token }), 200, 'centres').json.cost_centers[0];
  const meter = expectStatus(
    await api.post('/api/books/meters', { token: u.token, json: { facility_id: centre.facility_id, service_kind: 'electricity', unit: 'kWh', meter_number: 'E-1' } }),
    201,
    'meter',
  ).json.meter.meter_id;
  const plant = (await parkedPost(u.token, '/api/books/plant-accounts', {
    source_system: 'quickbooks', accounts: [{ name: 'Utilities:Electric', type: 'Expenses', detail_type: 'Utilities' }],
  })).plant_accounts[0].plant_account_id;
  // Payables and the bank on the standards' examples (migrate-204): their own years.
  for (const year of [2017, 1999, 2024, 2025]) expectStatus(await api.post('/api/books/periods', { token: u.token, json: { year } }), 200, `year ${year}`);
  const created = async (url: string, json: unknown, key: string) =>
    expectStatus(await api.post(url, { token: u.token, json }), 201, url).json[key];
  // A books route no screen calls (R6.1, branch v2-parked): its write, as its handler made it (support/parked.ts).
  const parked = async (url: string, json: unknown, key: string) => (await parkedPost(u.token, url, json))[key];
  const vendor = (await created('/api/books/vendors', { name: BASE_EXAMPLE.supplier }, 'vendor')).id;
  const customer = (await created('/api/books/customers', { name: BASE_EXAMPLE.customer }, 'customer')).id;
  const eurBank = (await created('/api/books/bank-accounts', { account_name: 'Euro account', gl_account_id: acc('1000'), currency: 'EUR' }, 'bank_account')).bank_account_id;
  const usdBank = (await created('/api/books/bank-accounts', { account_name: 'Checking', gl_account_id: acc('1000') }, 'bank_account')).bank_account_id;
  const asBill = (doc: typeof BASE_EXAMPLE) => ({
    vendor_id: vendor, bill_number: doc.id, bill_date: doc.issueDate, due_date: doc.dueDate, currency: doc.currency,
    lines: billLines(doc, { goods: acc('5000'), charges: acc('6200'), tax: acc('5000') }),
  });
  const bill = (await created('/api/books/bills', asBill(BASE_EXAMPLE), 'bill')).bill_id;
  const voidBill = (await created('/api/books/bills', asBill(VAT_CATEGORY_S), 'bill')).bill_id;
  const invoice = (await created('/api/books/invoices', {
    customer_id: customer, invoice_number: BASE_EXAMPLE.id, invoice_date: BASE_EXAMPLE.issueDate, currency: BASE_EXAMPLE.currency,
    lines: billLines(BASE_EXAMPLE, { goods: acc('4000'), charges: acc('4000'), tax: acc('2300') }).map(({ account_id, amount, description }) => ({ account_id, amount, description })),
  }, 'invoice')).invoice_id;
  const payment = (await created('/api/books/payments', {
    direction: 'out', vendor_id: vendor, bank_account_id: eurBank, payment_date: '2017-11-20', amount: BASE_EXAMPLE.payableAmount,
  }, 'payment')).payment_id;
  const chequePayment = (await created('/api/books/payments', {
    direction: 'out', vendor_id: vendor, bank_account_id: usdBank, payment_date: '1999-10-04', amount: '200.00', reference: '1000',
  }, 'payment')).payment_id;
  await parkedOfxStatement(u.token, Number(usdBank), {
    name: 'statement.ofx',
    bytes: readFileSync(path.join(process.cwd(), 'tests', 'fixtures', 'standards', 'ofx-2.0.1-stmtrs-example.xml')),
  });
  const lines = expectStatus(await api.get(`/api/books/bank-accounts/${usdBank}/lines`, { token: u.token }), 200, 'bank lines').json.lines;
  const bankLine = lines.find((l: any) => l.check_number === '1000').statement_line_id;
  // The Green Button Alliance's example bill (migrate-206), entered by hand with its own figures.
  const utilityVendor = (await created('/api/books/vendors', { name: 'Imaginary Power & Light' }, 'vendor')).id;
  const utilityBill = (await created('/api/books/utility-bills', {
    vendor_id: utilityVendor, meter_id: Number(meter), bill_number: 'GBA example', bill_date: '2024-12-10',
    service_start: '2024-11-09', service_end: '2024-12-10',
    lines: [
      { charge_type: 'energy', amount: '56.52', quantity: 347, unit: 'kWh', description: 'Current Service' },
      { charge_type: 'fee', amount: '4.82', description: 'Environmental Compliance Cost' },
      { charge_type: 'fee', amount: '1.88', description: 'Municipal Franchise Fee' },
      { charge_type: 'tax', amount: '5.05', description: 'Sales Tax' },
    ],
  }, 'utility_bill')).bill_id;
  const rateCard = (await parked('/api/books/rate-cards', {
    card_kind: 'labor', card_name: 'Welders', occupation_code: '51-4121',
    version: {
      valid_from: '2025-05-01', valid_to: '2026-05-31',
      source: 'BLS OEWS May 2025 national mean (51-4121); burden from BLS ECEC, manufacturing',
      parts: [
        { part_kind: 'wage', price: '27.29', per_unit: 'h' },
        { part_kind: 'burden', price: '0.496', per_unit: 'fraction' },
      ],
    },
  }, 'rate_card')).rate_card_id;
  // Odoo's AVCO example (Odoo 18 documentation, inventory valuation): its first receipt, 8 for $10/unit.
  const item = (await parked('/api/books/stock-items', { item_name: 'Odoo AVCO example product', stock_unit: 'each' }, 'item')).item_id;
  const location = (await parked('/api/books/stock-locations', { location_name: 'Stores' }, 'locations'))[0].location_id;
  await parked('/api/books/stock-receipts', { move_date: '2024-03-01', location_id: location, lines: [{ item_id: item, quantity: 8, amount: '80.00' }] }, 'receipt');
  // IRS Publication 946's worked example: office furniture, 7-year property, $10,000, August 11, 2025.
  const asset = (await created('/api/books/assets', {
    asset_name: 'Office furniture (IRS Pub 946 example)', acquired_on: '2025-08-11', cost: '10000.00', method: 'straight_line', life_months: 84, macrs_class: '7-year',
  }, 'asset')).asset_id;
  const job = (await created('/api/books/jobs', { job_number: 'J-1', opened_on: '2024-03-01' }, 'job')).job_id;
  const run = (await created('/api/books/allocation-runs', { period_from: '2024-01-01', period_to: '2024-12-31' }, 'run')).run_id;
  const sheet = (await parked('/api/books/should-cost', {
    name: 'One kWh at the US industrial average', unit: '1 kWh', as_of: '2024-12-31',
    lines: [{ section: 'energy', name: 'Electricity', quantity: 1, unit: 'kWh', price_from: { kind: 'market', what: 'electricity' } }],
  }, 'sheet')).sheet_id;
  const [initiative] = (await parked('/api/books/initiatives/itac', {
    assessment: 'WV0661',
    recommendations: [{ superId: 'WV066105', arc: 2.4236, implemented: true, costCents: 47300, capitalCents: 35000, otherCents: 12300, resources: [{ code: 'EC', conserved: 7138, savedCents: 73700 }, { code: 'ED', conserved: 41, savedCents: 44700 }] }],
  }, 'loaded')).map((l: any) => l.initiative_id);
  const orderVendor = (await created('/api/books/vendors', { name: ORDER_UC1.seller }, 'vendor')).id;
  const po = (await parked('/api/books/purchase-orders', {
    vendor_id: orderVendor, po_number: ORDER_UC1.id, po_date: ORDER_UC1.issueDate, currency: ORDER_UC1.currency,
    lines: ORDER_UC1.lines.map((l) => ({ description: l.itemName, account_id: acc('5000'), kind: 'other', quantity: l.quantity, unit: l.unitCode, amount: l.amount })),
  }, 'purchase_order')).po_id;
  const obligation = (await parked('/api/books/obligations', {
    obligation_name: 'WV/NPDES individual permit, annual fee', kind: 'permit', authority: 'WVDEP', amount: '5000.00', every_months: 12,
    starts_on: '2024-07-01', ends_on: '2029-06-30', end_basis: 'NPDES permit term, at most five years (40 CFR 122.46(a))',
    source: 'WVDEP: annual permit fees $50 to $5,000 (the top of the range)',
  }, 'obligation')).obligation_id;
  const originalFd = new FormData();
  originalFd.append('file', new File(['world original\n'], 'world.txt', { type: 'text/plain' }));
  const original = expectStatus(await api.post('/api/books/documents', { token: u.token, form: originalFd }), 201, 'original').json.document.document_id;
  // Peppol BIS Billing 3.0's base-example, kept and held as a draft (Phase 11.7): not approved, so nothing posts twice.
  const draftFd = new FormData();
  draftFd.append('file', new File([readFileSync(path.join(process.cwd(), 'tests', 'fixtures', 'standards', 'peppol', 'base-example.xml'))], 'base-example.xml', { type: 'application/xml' }));
  const draft = expectStatus(await api.post('/api/books/documents', { token: u.token, form: draftFd }), 201, 'draft').json.draft.draft_id;
  const opBudget = (await created('/api/books/operating-budgets', {
    budget_name: 'World budget', source: 'world probe (not approved)', lines: [{ month: '2025-01', account_id: acc('5200'), amount: '1.00' }],
  }, 'budgets'))[0].budget_id;
  return {
    opBudget: Number(opBudget),
    original: Number(original),
    draft: Number(draft),
    initiative: Number(initiative),
    orderVendor: Number(orderVendor),
    po: Number(po),
    obligation: Number(obligation),
    sheet: Number(sheet),
    job: Number(job),
    run: Number(run),
    asset: Number(asset),
    item: Number(item),
    location: Number(location),
    rateCard: Number(rateCard),
    utilityVendor: Number(utilityVendor),
    utilityBill: Number(utilityBill),
    cash: acc('1000'),
    revenue: acc('4000'),
    salesTax: acc('2300'),
    vendor: Number(vendor),
    customer: Number(customer),
    eurBank: Number(eurBank),
    usdBank: Number(usdBank),
    bill: Number(bill),
    voidBill: Number(voidBill),
    invoice: Number(invoice),
    payment: Number(payment),
    chequePayment: Number(chequePayment),
    bankLine: Number(bankLine),
    account: acc('5200'),
    payable: acc('2000'),
    entry: Number(entry),
    date,
    period: Number(periods[0].period_id),
    facility: Number(centre.facility_id),
    costCenter: Number(centre.cost_center_id),
    meter: Number(meter),
    plantAccount: Number(plant),
  };
}

export interface World {
  tag: string;
  users: Record<
    'owner' | 'editor' | 'viewer' | 'adminm' | 'nonmem' | 'userB' | 'padmin' | 'deactivated' | 'revoked' | 'invitee',
    TestUser
  >;
  /** Bearer token per caller (null for anon). */
  token: (caller: Caller) => string | null;
  user: (caller: Caller) => TestUser | null;
  substances: { electricity: number; naturalGas: number; steel: number };
  P: {
    id: number;
    /** P's organisation (migrate-200): its owner's. */
    org: number;
    /** The owner's books (migrate-202): an expense and a payable account, one posted entry, the year's first period. */
    books: Books;
    name: string;
    base: { id: number; name: string; product: number; machine: number; subprocess: number; op: number; task: number; flow: number; gasFlow: number; run: number };
    comp: { id: number; name: string; run: number };
  };
  Q: { books: Books; id: number; name: string; caseId: number; caseName: string; component: number; componentName: string; flow: number; run: number; substance: number; substanceName: string };
  legacyComparison: number;
  /** Names of P's and Q's resources, for "no data in the body" checks. */
  secretsOfP: string[];
  secretsOfQ: string[];
  fresh: {
    project: () => Promise<number>;
    emptyCase: () => Promise<number>;
    invitee: () => Promise<number>;
    document: () => Promise<number>;
    caseCopy: () => Promise<number>;
    leaf: () => Promise<number>;
    flow: () => Promise<number>;
    legacyComparison: () => Promise<number>;
    /** An import line held for review on P.base (migrate-040). */
    heldLine: () => Promise<number>;
  };
}

export async function buildWorld(opts: { runs?: boolean } = {}): Promise<World> {
  const tag = `${RUN}${Math.random().toString(36).slice(2, 6)}`;
  const [owner, editor, viewer, adminm, nonmem, userB, padmin, deactivated, revoked, invitee] = await Promise.all(
    ['owner', 'editor', 'viewer', 'adminm', 'nonmem', 'userB', 'padmin', 'dee', 'revoked', 'invitee'].map((l) =>
      createUser(l, { fullName: `${l} ${tag}` }),
    ),
  );
  await makePlatformAdmin(padmin);

  const electricity = await substanceId('Electricity');
  const naturalGas = await substanceId('Natural Gas');
  const steel = await substanceId('Steel');

  // ── P ────────────────────────────────────────────────────────────────────
  const pName = `E2E Coffee Mug LCA ${tag}`;
  const pId = await createProject(owner, pName, {
    functional_unit: '1 ceramic mug (350 ml), at the factory gate',
    system_boundary: 'cradle-to-gate',
    lcia_method: 'CML 2001',
    region_code: 'US',
  });
  await addMember(owner, pId, editor, 'editor');
  await addMember(owner, pId, viewer, 'viewer');
  await addMember(owner, pId, adminm, 'admin');
  await addMember(owner, pId, deactivated, 'editor');
  await addMember(owner, pId, revoked, 'editor');

  const baseName = `Standard Production ${tag}`;
  const baseId = await createCase(owner, pId, baseName, 'base');
  const [product, machine, subprocess, op, task] = await buildTree(owner, baseId, [
    `Ceramic Coffee Mug (350ml) ${tag}`,
    `Forming Line ${tag}`,
    `Slip Casting ${tag}`,
    `Mold Filling ${tag}`,
    `Mold Cleaning ${tag}`,
  ]);
  const gasFlow = await addFlow(owner, op, { substance_id: naturalGas, flow_type: 'input', quantity: 1.8, unit: 'm3' });
  const flow = await addFlow(owner, task, { substance_id: electricity, flow_type: 'input', quantity: 2.5, unit: 'kWh' });
  const baseRun = opts.runs === false ? 0 : Number((await runAssessment(owner, baseId)).run_id);

  const compName = `Recycled Clay Variant ${tag}`;
  const dup = expectStatus(
    await api.post(`/api/cases/${baseId}/duplicate`, { token: owner.token, json: { case_name: compName } }),
    201,
    'duplicate base',
  );
  const compId = Number(dup.json.case_id);
  const compFlows = await sql<{ flow_id: number; substance_id: number }>(
    `SELECT f.flow_id, f.substance_id FROM flows f JOIN component c ON c.component_id = f.component_id WHERE c.case_id = ?`,
    [compId],
  );
  for (const f of compFlows) {
    const quantity = Number(f.substance_id) === electricity ? 1.6 : 1.1;
    expectStatus(await api.put(`/api/flows/${f.flow_id}`, { token: owner.token, json: { quantity } }), 200, 'lower comp flow');
  }
  const compRun = opts.runs === false ? 0 : Number((await runAssessment(owner, compId)).run_id);

  // ── Q (userB) ────────────────────────────────────────────────────────────
  const qName = `Bamboo Bikes (B) ${tag}`;
  const qId = await createProject(userB, qName, { functional_unit: '1 bike frame', lcia_method: 'CML 2001', region_code: 'US' });
  const qCaseName = `Bamboo Frame Case (B) ${tag}`;
  const qCase = await createCase(userB, qId, qCaseName, 'base');
  const qComponentName = `Secret Bamboo Frame (B) ${tag}`;
  const qComponent = await createComponent(userB, qCase, { component_name: qComponentName, component_type: 'product' });
  const qSubstanceName = `Bamboo fibre (B) ${tag}`;
  const sub = expectStatus(
    await api.post('/api/substances', {
      token: userB.token,
      json: {
        name: qSubstanceName,
        kind: 'input',
        unit: 'kg',
        method: 'CML 2001',
        impactCategory: 'Global Warming',
        factorValue: 0.42,
        source: 'Supplier EPD 2025 (B private)',
      },
    }),
    201,
    'userB custom substance',
  );
  const qSubstance = Number(sub.json.substance.substance_id);
  const qFlow = await addFlow(userB, qComponent, { substance_id: qSubstance, flow_type: 'input', quantity: 3, unit: 'kg' });
  const qRun = opts.runs === false ? 0 : Number((await runAssessment(userB, qCase)).run_id);

  // Each tenant's books (migrate-202), with a memo only that tenant may see.
  const pBooks = await setUpBooks(owner, `P books ${tag}`);
  const qBooks = await setUpBooks(userB, `Q books ${tag}`);

  // Tokens that must be refused: minted while valid, then invalidated.
  const deactivatedToken = deactivated.token;
  await deactivate(deactivated);
  const revokedToken = revoked.token;
  await changePasswordHash(revoked);
  const tampered = wrongSecretToken(owner);

  const legacyComparisonRow = async () => {
    const r: any = await sql(
      `INSERT INTO comparison_runs (comparison_name, project_id, case_ids, base_case_id, created_by)
       VALUES (?, ?, ?, ?, ?)`,
      [`Legacy comparison ${tag}`, pId, JSON.stringify([baseId, compId]), baseId, owner.id],
    );
    return Number(r.insertId);
  };
  const legacyComparison = await legacyComparisonRow();

  const users = { owner, editor, viewer, adminm, nonmem, userB, padmin, deactivated, revoked, invitee };
  const byCaller: Record<Caller, TestUser | null> = {
    anon: null,
    nonmem,
    viewer,
    editor,
    adminm,
    owner,
    padmin,
    deactivated,
    revoked,
    tampered: owner,
    userB,
  };
  let seq = 0;
  const next = () => `${tag}-${++seq}`;

  return {
    tag,
    users,
    user: (c) => byCaller[c],
    token: (c) =>
      c === 'anon' ? null : c === 'deactivated' ? deactivatedToken : c === 'revoked' ? revokedToken : c === 'tampered' ? tampered : byCaller[c]!.token,
    substances: { electricity, naturalGas, steel },
    P: {
      id: pId,
      org: Number((await sqlOne('SELECT org_id FROM project WHERE project_id = ?', [pId])).org_id),
      books: pBooks,
      name: pName,
      base: { id: baseId, name: baseName, product, machine, subprocess, op, task, flow, gasFlow, run: baseRun },
      comp: { id: compId, name: compName, run: compRun },
    },
    Q: {
      books: qBooks,
      id: qId,
      name: qName,
      caseId: qCase,
      caseName: qCaseName,
      component: qComponent,
      componentName: qComponentName,
      flow: qFlow,
      run: qRun,
      substance: qSubstance,
      substanceName: qSubstanceName,
    },
    legacyComparison,
    secretsOfP: [pName, baseName, compName, `Mold Cleaning ${tag}`, `Ceramic Coffee Mug (350ml) ${tag}`, `P books ${tag}`],
    secretsOfQ: [qName, qCaseName, qComponentName, qSubstanceName, `Q books ${tag}`],
    fresh: {
      project: async () => {
        const id = await createProject(owner, `Fresh project ${next()}`);
        await addMember(owner, id, editor, 'editor');
        await addMember(owner, id, viewer, 'viewer');
        await addMember(owner, id, adminm, 'admin');
        await sql(
          `INSERT INTO project_members (project_id, user_id, permission_id)
           SELECT ?, a.id, p.permission_id FROM account a, permissions p
            WHERE a.id IN (?, ?) AND p.permission_name = 'editor'`,
          [id, deactivated.id, revoked.id],
        );
        return id;
      },
      emptyCase: async () => createCase(owner, pId, `Empty ${next()}`, 'comparative'),
      invitee: async () => {
        await addMember(owner, pId, invitee, 'viewer');
        return invitee.id;
      },
      document: async () => {
        const fd = new FormData();
        fd.append('file', new File([`Reference notes ${next()}\nkiln at 1200 C\n`], 'notes.txt', { type: 'text/plain' }));
        fd.append('doc_type', 'other');
        const res = expectStatus(await api.post(`/api/cases/${baseId}/documents`, { token: owner.token, form: fd }), 200, 'attach document');
        return Number(res.json.document.document_id);
      },
      caseCopy: async () => {
        const res = expectStatus(
          await api.post(`/api/cases/${baseId}/duplicate`, { token: owner.token, json: { case_name: `Copy ${next()}` } }),
          201,
          'fresh case copy',
        );
        return Number(res.json.case_id);
      },
      leaf: async () =>
        createComponent(owner, baseId, { component_name: `Glaze ${next()}`, component_type: 'operation', parent_component_id: subprocess }),
      flow: async () => addFlow(owner, task, { substance_id: electricity, flow_type: 'input', quantity: 0.25, unit: 'kWh' }),
      legacyComparison: legacyComparisonRow,
      heldLine: async () => {
        const res: any = await sql(
          `INSERT INTO import_held_lines (case_id, line_kind, reason, step_name, substance_text, substance_id, direction, quantity, unit, created_by)
           VALUES (?, 'flow', 'no_step', 'Kiln', ?, ?, 'input', 0.5, 'kWh', ?)`,
          [baseId, `Electricity ${next()}`, electricity, owner.id],
        );
        return Number(res.insertId);
      },
    },
  };
}
