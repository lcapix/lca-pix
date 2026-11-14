/**
 * An owner's books (V2 Phase 2h), built through the API from real records
 * only, for the API flows F54 to F56 (moved here from the retired browser
 * suite's support folder, 2026-11-13):
 *   the Green Button Alliance's example electricity bill (32 days, $68.27);
 *   WV0661's annual streams as utility bills and its annual sales (DOE ITAC);
 *   Peppol BIS Billing 3.0's base-example invoice as a supplier's bill (EUR);
 *   the OFX specification's bank statement on a checking account;
 *   and, for Phases 3 to 7, the records of the API flows F43 to F50
 *   (buildCostingAndPlans below).
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { streamCents, WV0661 } from '../../fixtures/wv0661';
import { BASE_EXAMPLE, billLines } from '../../fixtures/standards/peppol-examples';

/** What the builder needs from a client: each flow passes its own, over HTTP. */
export interface Api {
  token?: string;
  baseURL: string;
  get<T = any>(path: string): Promise<T>;
  post<T = any>(path: string, body?: unknown): Promise<T>;
  put<T = any>(path: string, body: unknown): Promise<T>;
  request: {
    fetch(url: string, init?: unknown): Promise<{ ok(): boolean; status(): number; text(): Promise<string> }>;
  };
}

const dollars = (c: number | null) => (Number(c) / 100).toFixed(2);
const usage = (code: string) => WV0661.streams.find((s) => s.code === code)!.usage!;
const ITAC = 'DOE ITAC WV0661';

export async function buildBooks(api: Api): Promise<void> {
  await api.post('/api/books');
  for (const year of [2017, 2024, 1999]) await api.post('/api/books/periods', { year });
  const accounts = (await api.get<{ accounts: Array<{ account_id: number; account_number: string }> }>('/api/books/accounts')).accounts;
  const acc = (n: string) => accounts.find((a) => a.account_number === n)!.account_id;
  const facility = (await api.get<{ facilities: Array<{ facility_id: number }> }>('/api/books/facilities')).facilities[0].facility_id;
  const meter = async (service_kind: string, unit: string) =>
    (await api.post<{ meter: { meter_id: number } }>('/api/books/meters', { facility_id: facility, service_kind, unit })).meter.meter_id;
  const electric = await meter('electricity', 'kWh');
  const gas = await meter('naturalGas', 'MMBtu');
  const vendor = async (name: string) => (await api.post<{ vendor: { id: number } }>('/api/books/vendors', { name })).vendor.id;

  const utility = await vendor('Imaginary Power & Light');
  await api.post('/api/books/utility-bills', {
    vendor_id: utility, meter_id: electric, bill_number: 'GBA example', bill_date: '2024-12-10', service_start: '2024-11-09', service_end: '2024-12-10',
    lines: [
      { charge_type: 'energy', amount: '56.52', quantity: 347, unit: 'kWh', description: 'Current Service' },
      { charge_type: 'fee', amount: '4.82', description: 'Environmental Compliance Cost' },
      { charge_type: 'fee', amount: '1.88', description: 'Municipal Franchise Fee' },
      { charge_type: 'tax', amount: '5.05', description: 'Sales Tax' },
    ],
  });
  await api.post('/api/books/utility-bills', {
    vendor_id: utility, meter_id: electric, bill_number: 'WV0661 FY2024 electricity', bill_date: '2024-12-31',
    memo: 'Annual totals from DOE ITAC WV0661',
    lines: [
      { charge_type: 'energy', amount: dollars(streamCents(WV0661, 'EC')), quantity: usage('EC'), unit: 'kWh' },
      { charge_type: 'demand', amount: dollars(streamCents(WV0661, 'ED')), quantity: usage('ED'), unit: 'kW-month' },
      { charge_type: 'fixed', amount: dollars(streamCents(WV0661, 'EF')) },
    ],
  });
  await api.post('/api/books/utility-bills', {
    vendor_id: utility, meter_id: gas, bill_number: 'WV0661 FY2024 gas', bill_date: '2024-12-31',
    lines: [{ charge_type: 'energy', amount: dollars(streamCents(WV0661, 'E2')), quantity: usage('E2'), unit: 'MMBtu' }],
  });
  const job = (await api.post<{ job: { job_id: number } }>('/api/books/jobs', {
    job_number: 'WV0661 FY2024', description: `${ITAC}: the year's production`, opened_on: '2024-01-01', quantity: WV0661.plant.productionLevel.value, unit: 'units',
  })).job.job_id;
  await api.post('/api/books/entries', {
    posting_date: '2024-12-31', memo: 'WV0661 annual sales (DOE ITAC, FY2024)',
    lines: [{ account_id: acc('1100'), debit: dollars(WV0661.plant.salesCents.value) }, { account_id: acc('4000'), job_id: job, credit: dollars(WV0661.plant.salesCents.value) }],
  });

  const supplier = await vendor(BASE_EXAMPLE.supplier);
  await api.post('/api/books/bills', {
    vendor_id: supplier, bill_number: BASE_EXAMPLE.id, bill_date: BASE_EXAMPLE.issueDate, due_date: BASE_EXAMPLE.dueDate, currency: BASE_EXAMPLE.currency,
    lines: billLines(BASE_EXAMPLE, { goods: acc('5000'), charges: acc('6200'), tax: acc('5000') }),
  });

  const bank = (await api.post<{ bank_account: { bank_account_id: number } }>('/api/books/bank-accounts', { account_name: 'Checking', gl_account_id: acc('1000') })).bank_account
    .bank_account_id;
  const ofx = readFileSync(path.join(process.cwd(), 'tests', 'fixtures', 'standards', 'ofx-2.0.1-stmtrs-example.xml'));
  const res = await api.request.fetch(`${api.baseURL}/api/books/bank-accounts/${bank}/statements`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${api.token}`, Connection: 'close' },
    multipart: { file: { name: 'statement.ofx', mimeType: 'application/x-ofx', buffer: ofx }, format: 'ofx' },
    timeout: 120_000,
  });
  if (!res.ok()) throw new Error(`seed: the OFX statement did not import (${res.status()}): ${await res.text()}`);

  await buildCostingAndPlans(api, acc, facility, job);
}

/**
 * Phases 3 to 7 on the same books, as the API flows F43 to F50 build them:
 * WV0661's streams allocated by the record's own bounds and its production
 * hours charged to its job; a BLS labour rate card; Odoo's AVCO example in
 * stock; IRS Publication 946's $5,100 asset depreciated through 2024; the
 * EPA hub's factors at eGRID's RFC West; WV0661's eleven recommendations and
 * recommendation 1 as a scenario; a WVDEP permit fee over one NPDES term.
 */
async function buildCostingAndPlans(api: Api, acc: (n: string) => number, facility: number, job: number): Promise<void> {
  await api.put(`/api/books/facilities/${facility}`, { region_code: 'RFCW', naics_code: '332813' });
  const gen = (await api.get<{ cost_centers: Array<{ cost_center_id: number }> }>('/api/books/cost-centers')).cost_centers[0].cost_center_id;
  const prod = (await api.post<{ cost_center: { cost_center_id: number } }>('/api/books/cost-centers', { facility_id: facility, code: 'PROD', center_name: 'Production' }))
    .cost_center.cost_center_id;

  await api.post('/api/books/rate-cards', {
    card_kind: 'labor', card_name: 'Welders', occupation_code: '51-4121',
    version: {
      valid_from: '2025-05-01', valid_to: '2026-05-31', source: 'BLS OEWS May 2025 (51-4121); burden from BLS ECEC June 2026, manufacturing',
      parts: [{ part_kind: 'wage', price: '27.29', per_unit: 'h' }, { part_kind: 'burden', price: '0.496', per_unit: 'fraction' }],
    },
  });

  // Odoo's AVCO example (receive 8 at $10 and 4 at $16, deliver 10, receive 2 at $6), a day apart: it gives no dates.
  const location = (await api.post<{ locations: Array<{ location_id: number }> }>('/api/books/stock-locations', { location_name: 'Stores' })).locations[0].location_id;
  const odooJob = (await api.post<{ job: { job_id: number } }>('/api/books/jobs', { job_number: 'Odoo AVCO example', opened_on: '2024-03-01' })).job.job_id;
  const item = (await api.post<{ item: { item_id: number } }>('/api/books/stock-items', { item_name: 'Odoo AVCO example product', stock_unit: 'each' })).item.item_id;
  const receipt = (date: string, quantity: number, amount: string) =>
    api.post('/api/books/stock-receipts', { move_date: date, location_id: location, lines: [{ item_id: item, quantity, amount }] });
  await receipt('2024-03-01', 8, '80.00');
  await receipt('2024-03-02', 4, '64.00');
  await api.post('/api/books/stock-moves', { kind: 'issue', move_date: '2024-03-03', item_id: item, location_id: location, quantity: 10, job_id: odooJob });
  await receipt('2024-03-04', 2, '12.00');

  // Posted before the allocation, so its pool holds the depreciation.
  await api.post('/api/books/assets', { asset_name: 'Pub 946: $5,100 over 17 years', acquired_on: '2024-01-01', cost: '5100.00', method: 'straight_line', life_months: 204 });
  await api.post('/api/books/entries', {
    posting_date: '2024-01-01', is_opening: true, memo: 'Opening balance: the asset (IRS Publication 946)',
    lines: [{ account_id: acc('1500'), debit: '5100.00' }, { account_id: acc('3000'), credit: '5100.00' }],
  });
  await api.post('/api/books/depreciation-runs', { through: '2024-12-31' });

  const productionKwh = (usage('ED') / 12) * WV0661.plant.productionHours.value!;
  await api.post('/api/books/allocation-rules', {
    basis: 'cost', run_order: 1, rule_name: 'Energy by kWh', from_center_id: gen, account_ids: [acc('5200')], key_kind: 'kWh',
    key_source: `${ITAC}: production at most (kW-months / 12) x production hours; the rest is base load`,
    shares: [{ to_center_id: prod, key_quantity: productionKwh }, { to_center_id: gen, key_quantity: usage('EC') - productionKwh }],
  });
  await api.post('/api/books/allocation-rules', {
    basis: 'cost', run_order: 2, rule_name: 'Demand by the peak', from_center_id: gen, account_ids: [acc('5210')], key_kind: 'peak_share',
    key_source: 'The one production centre sets the monthly peak', shares: [{ to_center_id: prod, key_quantity: 1 }],
  });
  await api.post('/api/books/capacity', {
    cost_center_id: prod, driver: 'h', valid_from: '2024-01-01', valid_to: '2024-12-31', practical_capacity: WV0661.plant.productionHours.value, per_months: 12,
    source: `${ITAC}: annual production hours`,
  });
  const runId = (await api.post<{ run: { run_id: number } }>('/api/books/allocation-runs', { period_from: '2024-01-01', period_to: '2024-12-31' })).run.run_id;
  await api.post('/api/books/job-hours', { job_id: job, cost_center_id: prod, work_date: '2024-12-31', quantity: WV0661.plant.productionHours.value, source: `${ITAC}: annual production hours` });
  await api.post('/api/books/job-charges', { run_id: runId });
  await api.post(`/api/books/jobs/${job}/close`, { date: '2024-12-31' });
  const per = (v: number) => (v / WV0661.plant.productionLevel.value!).toFixed(8);
  await api.post('/api/books/should-cost', {
    name: 'WV0661 energy per unit', unit: '1 unit', as_of: '2024-12-31', job_id: job,
    lines: [
      { section: 'energy', name: 'Electricity', quantity: per(usage('EC')), unit: 'kWh', price_from: { kind: 'market', what: 'electricity' } },
      { section: 'energy', name: 'Natural gas', quantity: per(usage('E2')), unit: 'MMBtu', price_from: { kind: 'market', what: 'natural_gas' } },
    ],
  });

  await api.post('/api/books/emission-runs', { period_from: '2024-01-01', period_to: '2024-12-31' });

  const loaded = (await api.post<{ loaded: Array<{ itac_ref: string; initiative_id: number }> }>('/api/books/initiatives/itac', { assessment: 'WV0661', recommendations: WV0661.recommendations })).loaded;
  await api.post('/api/books/scenarios/from-initiative', { initiative_id: loaded.find((l) => l.itac_ref === 'WV066101')!.initiative_id });
  await api.post('/api/books/obligations', {
    obligation_name: 'WV/NPDES individual permit, annual fee', kind: 'permit', authority: 'WVDEP', amount: '5000.00', every_months: 12,
    starts_on: '2024-07-01', ends_on: '2029-06-30', end_basis: 'NPDES permit term, at most five years (40 CFR 122.46(a))',
    source: 'WVDEP: annual permit fees $50 to $5,000 (the top of the range)',
  });
}
