/** What the supplier and connection tests share: companies with items and a product, asked and answered through the routes. */
import { api as plain, expectStatus } from './api';
import { call, freshIp } from './http';
import { loadHandler } from './routes';
import { createUser, type TestUser } from './users';

/** /api/w's routes take the rest of the address as a list, which the shared helper does not match: called by name here. */
const at = async (method: 'GET' | 'POST', url: string, opts: any = {}) => {
  const [, w, first, ...rest] = url.split('?')[0].split('/').filter(Boolean);
  if (w !== 'w') return method === 'GET' ? plain.get(url, opts) : plain.post(url, opts);
  const own = first === 'suppliers' || first === 'connections';
  return call(await loadHandler(own ? `/api/w/${first}/[[...path]]` : '/api/w/[[...path]]', method), method, url, { ...opts, params: { path: own ? rest : first ? [first, ...rest] : [] } });
};
export const api = { get: (url: string, o?: any) => at('GET', url, o), post: (url: string, o?: any) => at('POST', url, o) };

export const PERIOD = { from: '2025-01-01', to: '2025-12-31' };
export const open = (token: unknown, ip = freshIp()) => api.post('/api/supplier/open', { json: { token }, ip });
export const send = (token: string, body: string, name: string) => {
  const form = new FormData();
  form.append('token', token);
  form.append('file', new File([body], name));
  return api.post('/api/supplier/answer', { form, ip: freshIp() } as any);
};
/** A PACT footprint made for a test; it says so inside itself. */
export const pact = (o: Record<string, unknown> = {}, p: Record<string, unknown> = {}) => JSON.stringify({
  id: 'd9be4477-e351-45b3-acd9-e1da05e6f633', specVersion: '3.0.0', status: 'Active', created: '2025-06-01T00:00:00Z', companyName: 'SIMULATED Example Metals', companyIds: ['urn:example:metals'],
  productNameCompany: 'SIMULATED bracket', productDescription: 'SIMULATED for a test', productIds: ['urn:example:bracket'], ...o,
  pcf: {
    declaredUnitOfMeasurement: 'kilogram', declaredUnitAmount: '2', productMassPerDeclaredUnit: '2', referencePeriodStart: '2024-01-01T00:00:00Z', referencePeriodEnd: '2025-01-01T00:00:00Z', geographyCountry: 'US',
    pcfExcludingBiogenicUptake: '3.5', pcfIncludingBiogenicUptake: '3.5', fossilGhgEmissions: '3.5', fossilCarbonContent: '0', ipccCharacterizationFactors: ['AR6'], crossSectoralStandards: ['PACT-3.0'], exemptedEmissionsPercent: '0',
    primaryDataShare: '40', packagingEmissionsIncluded: false, ...p,
  },
});

export async function company(label: string, name: string, items: [string, string] = ['bracket', 'sheet']) {
  const u = await createUser(label, { company: name });
  expectStatus(await api.get('/api/w', { token: u.token }), 200, 'open the books');
  const add = async (item: string) => expectStatus(await api.post('/api/w/library/items', { token: u.token, json: { name: item, category: 'material' } }), 200, 'item').json.item.id as string;
  return { u, items: [await add(`${name} ${items[0]}`), await add(`${name} ${items[1]}`)] };
}
export const ask = async (u: TestUser, itemId: string, supplier: string, unit = 'piece', extra: object = {}) =>
  expectStatus(await api.post('/api/w/suppliers/requests', { token: u.token, json: { itemId, supplier, unit, ...PERIOD, days: 30, ...extra } }), 201, 'ask').json as { id: number; token: string };
export const detail = async (u: TestUser, id: number) => expectStatus(await api.get(`/api/w/suppliers/requests/${id}`, { token: u.token }), 200, 'detail').json;
export const accept = (u: TestUser, id: number, json: object) => api.post(`/api/w/suppliers/answers/${id}/accept`, { token: u.token, json });

/** Ask, have the supplier send this file, and accept its first figure: the item then carries it. */
export async function answered(u: TestUser, itemId: string, supplier: string, file: string) {
  const r = await ask(u, itemId, supplier, 'kg');
  expectStatus(await send(r.token, file, 'answer.json'), 201, 'answer');
  expectStatus(await accept(u, (await detail(u, r.id)).replies[0].id, { figure: 0, year: '2025', geography: 'US' }), 200, 'accept');
}

/** A product of these items (kg of each per piece), saved. */
export async function product(u: TestUser, name: string, uses: Array<[itemId: string, kg: string]>): Promise<string> {
  const post = async (path: string, json: object) => expectStatus(await api.post(`/api/w${path}`, { token: u.token, json }), 200, path).json;
  const id = (await post('/products', { from: 'blank', name })).products[0].id as string;
  const d = await post(`/products/${id}/edit`, { action: 'addOperation', args: { name: 'Press', seq: 10 } });
  const op = d.model.recipes[d.recipeId].operations[0].id as string;
  for (const [itemId, kg] of uses) await post(`/products/${id}/edit`, { action: 'addFromLibrary', args: { itemId, operationId: op, quantity: kg, unit: 'kg' } });
  await post(`/products/${id}/save`, { note: 'SIMULATED for a test' });
  return id;
}
export const STATED = { fossilCarbonContent: '0', ipccCharacterizationFactors: ['AR6'], crossSectoralStandards: ['PACT-3.0'], productCode: 'BRK-100' };
