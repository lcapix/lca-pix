/**
 * F36. Step-level changes ranked by climate and cost, for Magic Insights
 * (2026-10-22), against the real database and engine. A case with 2 kg of
 * primary aluminum and 50 kWh of electricity on one step:
 *
 *   swap to recycled ingot  2 x (0.2976 - 8.245) = -15.8948 kg CO2 eq (EPA WARM v16)
 *   10% less aluminum      -0.1 x 2 x 8.245     =  -1.649
 *   swap to "Aluminum"      2 x (8.6 - 8.245)    =  +0.71 (IAI 2019: worse)
 *
 * Working them out writes nothing; trying one makes a comparative copy with
 * that change and runs it, and the run gives the number the list promised.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { api } from '../support/api';
import { sql, sqlOne } from '../support/db';
import { addFlow, createCase, createComponent, createProject, substanceId } from '../support/world';
import { createUser, type TestUser } from '../support/users';

let owner: TestUser;
let outsider: TestUser;
let caseId: number;
let projectId: number;
let alFlow: number;
let primary: number;
let recycled: number;

beforeAll(async () => {
  owner = await createUser('whatif');
  outsider = await createUser('whatif-out');
  projectId = await createProject(owner, `What if ${owner.id}`, { lcia_method: 'CML 2001', region_code: 'US' });
  caseId = await createCase(owner, projectId, 'Base');
  const product = await createComponent(owner, caseId, { component_name: 'Bracket', component_type: 'product' });
  const step = await createComponent(owner, caseId, { component_name: '10. Cut blank', component_type: 'operation', parent_component_id: product });
  primary = await substanceId('Aluminum, primary');
  recycled = await substanceId('Aluminum, recycled ingot');
  alFlow = await addFlow(owner, step, { substance_id: primary, flow_type: 'input', quantity: 2, unit: 'kg' });
  await addFlow(owner, step, { substance_id: await substanceId('Electricity'), flow_type: 'input', quantity: 50, unit: 'kWh' });
});

const changes = async () => {
  const res = await api.get(`/api/cases/${caseId}/changes`, { token: owner.token });
  expect(res.status, res.text).toBe(200);
  return res.json;
};

describe('F36 what-if changes', () => {
  it('ranks the aluminum changes by climate saved, each worked out by the engine', async () => {
    const body = await changes();
    const al = body.changes.filter((c: any) => c.flow_id === alFlow);
    const swap = al.find((c: any) => c.kind === 'swap' && c.to_substance_id === recycled);
    const cut = al.find((c: any) => c.kind === 'cut');
    const parent = al.find((c: any) => c.kind === 'swap' && c.to_substance === 'Aluminum');
    expect(swap.impact.delta).toBeCloseTo(2 * (0.2976 - 8.245), 4);
    expect(cut.impact.delta).toBeCloseTo(-0.1 * 2 * 8.245, 4);
    expect(parent.impact.delta).toBeCloseTo(2 * (8.6 - 8.245), 4);
    expect(swap.label).toBe('Swap Aluminum, primary for Aluminum, recycled ingot in 10. Cut blank');
    // Most saved first.
    expect(body.changes[0]).toMatchObject({ kind: 'swap', to_substance_id: recycled });
    const deltas = body.changes.map((c: any) => c.impact.delta);
    expect([...deltas].sort((a: number, b: number) => a - b)).toEqual(deltas);
  });

  it('cost at published prices: 10% less aluminum saves 10% of its USGS price; recycled has no price, and says so', async () => {
    const body = await changes();
    const al = body.changes.filter((c: any) => c.flow_id === alFlow);
    const cut = al.find((c: any) => c.kind === 'cut');
    const swap = al.find((c: any) => c.kind === 'swap' && c.to_substance_id === recycled);
    expect(cut.cost.delta).toBeCloseTo(-0.1 * 2 * (1.8 / 0.45359237), 6);
    expect(cut.per_tonne).toBeLessThan(0); // saves money and carbon
    expect(swap.cost.delta).toBeNull();
    expect(swap.cost.note).toContain('no published price');
  });

  it('working them out writes nothing', async () => {
    await changes();
    expect(await sqlOne('SELECT substance_id, quantity FROM flows WHERE flow_id = ?', [alFlow])).toEqual({ substance_id: primary, quantity: 2 });
    expect((await sql('SELECT case_id FROM case_table WHERE project_id = ?', [projectId])).length).toBe(1);
    expect((await sql('SELECT run_id FROM assessment_runs WHERE case_id = ?', [caseId])).length).toBe(0);
  });

  it('trying the swap makes a comparative copy, runs it, and the run gives the promised number', async () => {
    const promised = (await changes()).changes.find((c: any) => c.kind === 'swap' && c.to_substance_id === recycled);
    const res = await api.post(`/api/cases/${caseId}/changes/try`, {
      token: owner.token,
      json: { kind: 'swap', flow_id: alFlow, to_substance_id: recycled },
    });
    expect(res.status, res.text).toBe(201);
    expect(res.json.run_id).toBeGreaterThan(0);
    expect(res.json.climate.value).toBeCloseTo(promised.impact.after, 6);
    const copy = await sqlOne('SELECT case_type, parent_case_id, case_name FROM case_table WHERE case_id = ?', [res.json.case_id]);
    expect(copy).toEqual({ case_type: 'comparative', parent_case_id: caseId, case_name: promised.label });
    // The source case is untouched.
    expect((await sqlOne('SELECT substance_id FROM flows WHERE flow_id = ?', [alFlow])).substance_id).toBe(primary);
  });

  it('try refuses a swap outside the family, a flow of another case, and someone outside the project', async () => {
    const steel = await substanceId('Steel');
    const outside = await api.post(`/api/cases/${caseId}/changes/try`, { token: owner.token, json: { kind: 'swap', flow_id: alFlow, to_substance_id: steel } });
    expect(outside.status).toBe(400);
    const notOurs = await api.post(`/api/cases/${caseId}/changes/try`, { token: owner.token, json: { kind: 'cut', flow_id: 999999999 } });
    expect(notOurs.status).toBe(400);
    const stranger = await api.post(`/api/cases/${caseId}/changes/try`, { token: outsider.token, json: { kind: 'cut', flow_id: alFlow } });
    expect(stranger.status).toBe(404);
    expect((await api.get(`/api/cases/${caseId}/changes`, { token: outsider.token })).status).toBe(404);
  });
});
