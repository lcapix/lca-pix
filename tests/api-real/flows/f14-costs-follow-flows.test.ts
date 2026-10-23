/**
 * F14. Costs follow the inventory (2026-10-22), against the real database. A
 * step's energy and material costs are filled from its flows at published
 * prices when they are empty, kept in step as the flows change, cleared when
 * the last priced flow goes, and a cost a person typed is never overwritten.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { api } from '../support/api';
import { sqlOne } from '../support/db';
import { addFlow, createCase, createComponent, createProject, substanceId } from '../support/world';
import { createUser, type TestUser } from '../support/users';

let user: TestUser;
let step: number;
let electricity: number;
let aluminum: number;

const costs = (id: number) =>
  sqlOne(
    `SELECT c.energy_cost, c.material_cost,
            (SELECT rate_code FROM component_cost_basis b WHERE b.component_id = c.component_id AND b.cost_kind = 'energy') AS energy_basis
       FROM component c WHERE c.component_id = ?`,
    [id],
  );

beforeAll(async () => {
  user = await createUser('costflows');
  const projectId = await createProject(user, `Costs follow flows ${user.id}`);
  const caseId = await createCase(user, projectId, 'Base');
  const product = await createComponent(user, caseId, { component_name: 'Bracket', component_type: 'product' });
  step = await createComponent(user, caseId, { component_name: '20. Weld', component_type: 'operation', parent_component_id: product });
  electricity = await substanceId('Electricity');
  aluminum = await substanceId('Aluminum, primary');
});

describe('F14 costs follow the flows', () => {
  let flowId: number;

  it('adding an electricity flow fills the empty energy cost at the EIA industrial price', async () => {
    flowId = await addFlow(user, step, { substance_id: electricity, flow_type: 'input', quantity: 120, unit: 'kWh' });
    const c = await costs(step);
    expect(Number(c.energy_cost)).toBeCloseTo(120 * 0.0862, 2);
    expect(c.energy_basis).toBe('flows');
  });

  it('changing the amount moves the cost with it', async () => {
    const res = await api.put(`/api/flows/${flowId}`, { token: user.token, json: { quantity: 200 } });
    expect(res.status, res.text).toBe(200);
    expect(Number((await costs(step)).energy_cost)).toBeCloseTo(200 * 0.0862, 2);
  });

  it('the Cost view says where the number came from, line by line', async () => {
    const res = await api.get(`/api/components/${step}/costs`, { token: user.token });
    const energy = res.json.costs.find((x: any) => x.kind === 'energy');
    expect(energy.basis.source_name).toBe("Published prices for the step's flows");
    expect(energy.basis.lines[0].source_name).toContain('EIA Electric Power Monthly, Table 5.3');
  });

  it('a typed material cost is never overwritten by a priced material flow', async () => {
    const put = await api.put(`/api/components/${step}/costs`, { token: user.token, json: { kind: 'material', mode: 'entered', amount: 9.99 } });
    expect(put.status, put.text).toBe(200);
    await addFlow(user, step, { substance_id: aluminum, flow_type: 'input', quantity: 2, unit: 'kg' });
    expect(Number((await costs(step)).material_cost)).toBe(9.99);
    // The Cost view still offers the flows' number beside it.
    const view = await api.get(`/api/components/${step}/costs`, { token: user.token });
    expect(view.json.from_flows.material.amount).toBeCloseTo(2 * (1.8 / 0.45359237), 4);
  });

  it('deleting the last priced energy flow clears the cost it built', async () => {
    const res = await api.delete(`/api/flows/${flowId}`, { token: user.token });
    expect(res.status, res.text).toBe(200);
    const c = await costs(step);
    expect(c.energy_cost).toBeNull();
    expect(c.energy_basis).toBeNull();
  });
});
