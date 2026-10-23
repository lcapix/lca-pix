/**
 * F35. A step's material and energy cost from its own flows (E14, and since
 * 2026-10-22 filled automatically): the costs route says what the flows cost
 * at published prices next to the stored cost, a flow with a published price
 * fills an empty cost as soon as it is added, and one PUT with mode "flows"
 * stores that number with a line per priced flow. The number is worked out on
 * the server; a material with no published price is left out and named,
 * never guessed.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { api } from '../support/api';
import { sum, times, toDb } from '@/lib/exact-money';
import { sqlOne } from '../support/db';
import { addFlow, buildWorld, substanceId, type World } from '../support/world';

// USGS Mineral Commodity Summaries 2026: aluminum ingot 180 cents/lb.
const AL_PER_KG = 1.8 / 0.45359237;
// EIA: industrial natural gas $5.23/Mcf (2025); 1 Mcf = 28.316846592 m3.
const GAS_PER_MCF = 5.23;
const M3_PER_MCF = 28.316846592;

let w: World;
let argon: number;
let aluminum: number;
beforeAll(async () => {
  w = await buildWorld({ runs: false });
  argon = await substanceId('Argon');
  aluminum = await substanceId('Aluminum, primary');
  // The operation gets steel, argon and aluminum; the sub-process gets argon only.
  await addFlow(w.users.owner, w.P.base.op, { substance_id: w.substances.steel, flow_type: 'input', quantity: 0.8, unit: 'kg' });
  await addFlow(w.users.owner, w.P.base.op, { substance_id: argon, flow_type: 'input', quantity: 0.18, unit: 'kg' });
  await addFlow(w.users.owner, w.P.base.op, { substance_id: aluminum, flow_type: 'input', quantity: 0.5, unit: 'kg' });
  await addFlow(w.users.owner, w.P.base.subprocess, { substance_id: argon, flow_type: 'input', quantity: 0.06, unit: 'kg' });
});

const url = (id: number) => `/api/components/${id}/costs`;
const use = { kind: 'material', mode: 'flows' };
const kind = (body: any, k: string) => body.costs.find((c: any) => c.kind === k);

describe('F35 cost from flows', () => {
  it('GET: aluminum priced at the USGS price, steel and argon named, and the empty material cost already filled', async () => {
    const res = await api.get(url(w.P.base.op), { token: w.users.viewer.token });
    expect(res.status, res.text).toBe(200);
    const fromFlows = res.json.from_flows.material;
    expect(fromFlows.amount).toBeCloseTo(0.5 * AL_PER_KG, 6);
    expect(fromFlows.lines).toHaveLength(1);
    expect(fromFlows.lines[0]).toMatchObject({ label: 'Aluminum, primary', quantity: 0.5, unit: 'kg', rate_unit: '$/kg', source_kind: 'reference' });
    expect(fromFlows.lines[0].rate).toBeCloseTo(AL_PER_KG, 9);
    expect(fromFlows.lines[0].source_name).toContain('USGS Mineral Commodity Summaries 2026, Aluminum');
    expect(fromFlows.noPrice).toEqual([
      'Steel (no published price for this material: use your purchase price)',
      'Argon (no published price for this material: use your purchase price)',
    ]);
    // Costs follow the flows: the empty material cost was filled when aluminum was added.
    const material = kind(res.json, 'material');
    expect(material.amount).toBeCloseTo(0.5 * AL_PER_KG, 2);
    expect(material.basis).toMatchObject({ rate_code: 'flows', source_name: "Published prices for the step's flows" });
    // The world's operation also burns 1.8 m3 of natural gas, priced at EIA's
    // industrial price; the line is in Mcf, the unit EIA publishes it in.
    expect(res.json.from_flows.energy.lines).toHaveLength(1);
    expect(res.json.from_flows.energy.lines[0]).toMatchObject({ label: 'Natural Gas', unit: 'Mcf', rate: GAS_PER_MCF, rate_unit: '$/Mcf' });
    expect(res.json.from_flows.energy.lines[0].quantity).toBeCloseTo(1.8 / M3_PER_MCF, 12);
  });

  it('access: a viewer cannot use it (403); outsiders 404; anonymous 401', async () => {
    expect((await api.put(url(w.P.base.op), { token: w.users.viewer.token, json: use })).status).toBe(403);
    expect((await api.put(url(w.P.base.op), { token: w.users.nonmem.token, json: use })).status).toBe(404);
    expect((await api.put(url(w.P.base.op), { token: w.users.userB.token, json: use })).status).toBe(404);
    expect((await api.put(url(w.P.base.op), { json: use })).status).toBe(401);
  });

  it('PUT mode "flows" stores the flows\' number and its lines; an amount in the request is ignored', async () => {
    const res = await api.put(url(w.P.base.op), { token: w.users.editor.token, json: { ...use, amount: 99 } });
    expect(res.status, res.text).toBe(200);
    const material = kind(res.json, 'material');
    expect(material.amount).toBeCloseTo(0.5 * AL_PER_KG, 2);
    expect(material.basis).toMatchObject({
      rate_code: 'flows', source_kind: 'reference', source_name: "Published prices for the step's flows", vintage: '2026-10',
      driver_quantity: null, rate: null,
    });
    expect(material.basis.lines).toHaveLength(1);
    expect(material.basis.lines[0]).toMatchObject({ label: 'Aluminum, primary', quantity: 0.5 });
    expect(Number((await sqlOne<any>('SELECT material_cost FROM component WHERE component_id = ?', [w.P.base.op])).material_cost)).toBeCloseTo(
      0.5 * AL_PER_KG,
      2,
    );
  });

  it('a step whose only material has no published price: 400 naming it, nothing stored', async () => {
    const res = await api.put(url(w.P.base.subprocess), { token: w.users.editor.token, json: use });
    expect(res.status, res.text).toBe(400);
    expect(res.json.error).toBe('No material flow on this step has a published price (Argon): add the cost by hand.');
    expect((await sqlOne<any>('SELECT material_cost FROM component WHERE component_id = ?', [w.P.base.subprocess])).material_cost).toBeNull();
  });

  it('a step with no flows, and a kind flows cannot price: 400', async () => {
    const none = await api.put(url(w.P.base.machine), { token: w.users.editor.token, json: { kind: 'energy', mode: 'flows' } });
    expect(none.status, none.text).toBe(400);
    expect(none.json.error).toBe('This step has no energy flow with an amount to price.');
    const labor = await api.put(url(w.P.base.op), { token: w.users.editor.token, json: { kind: 'labor', mode: 'flows' } });
    expect(labor.status, labor.text).toBe(400);
    expect(labor.json.error).toBe('kind: material or energy, for mode "flows"');
  });

  it("energy from the task's electricity and gas: priced line by line in the published rates' units, exactly", async () => {
    const res = await api.put(url(w.P.base.task), { token: w.users.editor.token, json: { kind: 'energy', mode: 'flows' } });
    expect(res.status, res.text).toBe(200);
    const energy = kind(res.json, 'energy');
    expect(energy.basis.rate_code).toBe('flows');
    expect(energy.basis.lines.map((l: any) => l.label)).toEqual(expect.arrayContaining(['Electricity']));
    // Each line's quantity x rate, to eight places, adds up to the stored amount exactly.
    const exact = toDb(sum(energy.basis.lines.map((l: any) => toDb(times(l.quantity, l.rate)))));
    expect((await sqlOne<any>('SELECT energy_cost FROM component WHERE component_id = ?', [w.P.base.task])).energy_cost).toBe(exact);
    expect(res.json.from_flows.energy.amount).toBe(Number(exact));
  });
});
