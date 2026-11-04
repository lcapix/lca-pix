/**
 * F58. Saved column maps for the study import (V2 pilot step 2d,
 * migrate-229), on two real published bills of materials: NASA JPL's Open
 * Source Rover parts list, whose headers the BOM reader mostly does not know,
 * and its Digi-Key order export (tests/fixtures/import/nasa-jpl-osr).
 *
 *   1. The parts list reads with one header known: no AI reader here, so the
 *      columns are offered for a person to name, and every line is held.
 *   2. Read again with the roles a person gives: quantity x multiplier, the
 *      price per part ($1,330.38 for 172 parts), kept columns on each line.
 *   3. Apply: the 60 lines wait in Held lines with their kept values; the
 *      review notes stay on the case with the file (migrate-230); the roles
 *      are saved for the project's organisation.
 *   4. The same header row reads with the saved map, with no roles sent; the
 *      Digi-Key layout does not; another organisation's project does not.
 *   5. Forget: the next read has no map.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { api } from '../support/api';
import { sql } from '../support/db';
import { buildWorld, type World } from '../support/world';

const DIR = path.join(__dirname, '..', '..', 'fixtures', 'import', 'nasa-jpl-osr');
const PARTS = readFileSync(path.join(DIR, 'parts_list.csv'));
const DIGIKEY = readFileSync(path.join(DIR, 'digikey_bom.csv'));
const ROLES = {
  'long name': 'description',
  '# req in assy': 'quantity',
  'assembly multiplier': 'multiplier',
  'cost pp': 'unitCost',
  assembly: 'keep',
  link: 'keep',
  'short name': 'ignore',
};

let w: World;
beforeAll(async () => {
  w = await buildWorld({ runs: false });
});

const csv = (buf: Buffer, name: string) => new File([new Uint8Array(buf)], name, { type: 'text/csv' });
function upload(file: File, fields: Record<string, string>) {
  const fd = new FormData();
  fd.append('file', file);
  for (const [k, v] of Object.entries(fields)) fd.append(k, v);
  return fd;
}
const preview = (token: string, file: File, fields: Record<string, string>) =>
  api.post('/api/ingest/preview', { token, form: upload(file, { connector: 'bom', ...fields }) });
const cents = (costs: Array<{ amount: number }>) => costs.reduce((n, c) => n + Math.round(c.amount * 100), 0);

describe('F58 saved column maps', () => {
  let headers: string[];

  it('F58.1 the parts list: one header known, the columns offered, every line held', async () => {
    const r = await preview(w.users.editor.token, csv(PARTS, 'parts_list.csv'), { project_id: String(w.P.id) });
    expect(r.status, r.text).toBe(200);
    expect(r.json.column_map).toMatchObject({ source: null, recognised: 1 });
    headers = r.json.column_map.headers;
    expect(headers).toEqual(['assembly', 'short name', 'part', 'long name', 'link', 'cost pp', '# req in assy', 'assembly multiplier']);
    const plan = r.json.plan;
    expect(plan.columns.filter((c: any) => c.how === 'none')).toHaveLength(7);
    expect(plan.held).toHaveLength(60);
    expect(plan.costs).toEqual([]);
    expect(plan.notes.join(' ')).toMatch(/Give each column its role under Columns/);
  });

  it('F58.2 read again with the roles: 172 parts, $1,330.38, kept columns on each line', async () => {
    const r = await preview(w.users.editor.token, csv(PARTS, 'parts_list.csv'), {
      project_id: String(w.P.id),
      column_roles: JSON.stringify(ROLES),
    });
    expect(r.status, r.text).toBe(200);
    expect(r.json.column_map.source).toBe('review');
    const plan = r.json.plan;
    expect(cents(plan.costs)).toBe(133038);
    expect(plan.held.reduce((n: number, h: any) => n + h.quantity, 0)).toBe(172);
    expect(plan.held[0]).toMatchObject({ quantity: 6, unit: 'ea', kept: { assembly: 'drive wheel' } });
    expect(plan.notes.filter((n: string) => /was read but not mapped/.test(n))).toEqual([]);
  });

  it('refuses roles for a column the file does not have, and one field given twice', async () => {
    const missing = await preview(w.users.editor.token, csv(PARTS, 'parts_list.csv'), { column_roles: JSON.stringify({ Qty: 'quantity' }) });
    expect(missing.status).toBe(400);
    expect(missing.json.error).toMatch(/not a column of this file/);
    const twice = await preview(w.users.editor.token, csv(PARTS, 'parts_list.csv'), {
      column_roles: JSON.stringify({ 'cost pp': 'unitCost', link: 'unitCost' }),
    });
    expect(twice.status).toBe(400);
  });

  it('F58.3 apply: the 60 lines wait in Held lines with their kept values; the map is saved', async () => {
    const r = await preview(w.users.editor.token, csv(PARTS, 'parts_list.csv'), { project_id: String(w.P.id), column_roles: JSON.stringify(ROLES) });
    const plan = r.json.plan;
    const apply = await api.post('/api/ingest/apply', {
      token: w.users.editor.token,
      json: {
        project_id: w.P.id, case_name: `Rover ${w.tag}`, nodes: plan.nodes, flows: plan.flows, costs: plan.costs, notes: plan.notes, held: plan.held,
        connector: 'bom', source_file: 'parts_list.csv',
      },
    });
    expect(apply.status, apply.text).toBe(201);
    expect(apply.json.held_lines_kept).toBe(60);
    const caseId = Number(apply.json.case_id);
    // The review notes the reader wrote stay on the case, with the file; any member reads them.
    expect(plan.notes).toContain('Not read, by your column roles: "short name".');
    expect(apply.json.notes_kept).toBe(plan.notes.length);
    const imports = await api.get(`/api/cases/${caseId}/imports`, { token: w.users.viewer.token });
    expect(imports.status, imports.text).toBe(200);
    expect(imports.json.imports).toHaveLength(1);
    expect(imports.json.imports[0]).toMatchObject({ connector: 'bom', source_file: 'parts_list.csv', appended: false, notes: plan.notes });
    expect(imports.json.imports[0].created_by_name).toBeTruthy();
    expect((await api.get(`/api/cases/${caseId}/imports`, { token: w.users.userB.token })).status).toBe(404);
    // The file's text is tied to its import (migrate-231), so "Read the file" shows it to any member.
    expect(apply.json.run_id).toBe(imports.json.imports[0].run_id);
    expect(imports.json.imports[0].document_id).toBeNull();
    const keep = (token: string, runId: string, onCase = caseId) =>
      api.post(`/api/cases/${onCase}/documents`, { token, form: upload(csv(PARTS, 'parts_list.csv'), { doc_type: 'bom', run_id: runId }) });
    const kept = await keep(w.users.editor.token, String(apply.json.run_id));
    expect(kept.status, kept.text).toBe(200);
    const listed = (await api.get(`/api/cases/${caseId}/imports`, { token: w.users.viewer.token })).json.imports[0];
    expect(listed.document_id).toBe(kept.json.document.document_id);
    expect(listed.document_chars).toBe(kept.json.document.char_count);
    const doc = await api.get(`/api/cases/${caseId}/documents?id=${listed.document_id}`, { token: w.users.viewer.token });
    expect(doc.status, doc.text).toBe(200);
    expect(doc.json.document.content).toContain('Wasteland Wheel (144mm Diameter, 52mm Width)');
    // Once, and only for this case's import; a refused link keeps no text.
    const docs = async () =>
      (await sql<any>(`SELECT count(*)::int AS n FROM case_documents WHERE case_id IN (?, ?)`, [caseId, w.P.base.id]))[0].n;
    const before = await docs();
    expect((await keep(w.users.editor.token, String(apply.json.run_id))).status).toBe(409);
    expect((await keep(w.users.editor.token, String(apply.json.run_id), w.P.base.id)).status).toBe(404);
    expect((await keep(w.users.editor.token, 'x')).status).toBe(400);
    expect((await keep(w.users.viewer.token, String(apply.json.run_id))).status).toBe(403);
    expect(await docs()).toBe(before);
    const held = await sql<any>(
      `SELECT reason, step_name, substance_text, quantity, unit, source_values FROM import_held_lines WHERE case_id = ? ORDER BY held_id`,
      [caseId],
    );
    expect(held).toHaveLength(60);
    expect(held[0]).toMatchObject({
      reason: 'no_mass',
      step_name: 'Purchased materials',
      substance_text: 'Wasteland Wheel (144mm Diameter, 52mm Width)',
      quantity: 6,
      unit: 'ea',
      source_values: { assembly: 'drive wheel', link: 'https://www.gobilda.com/wasteland-wheel-144mm-diameter-52mm-width/' },
    });
    const cost = await sql<any>(`SELECT material_cost::text AS m FROM component WHERE case_id = ? AND component_name = 'Purchased materials'`, [caseId]);
    expect(cost[0].m).toMatch(/^1330\.380*$/);
    const lines = await api.get(`/api/cases/${caseId}/held-lines`, { token: w.users.viewer.token });
    expect(lines.json.lines[0].reason_text).toBe('no mass per part (a count only)');

    // A header with no role in the body is saved as Ignore...
    const partial = await api.put(`/api/projects/${w.P.id}/column-maps`, {
      token: w.users.editor.token,
      json: { connector: 'bom', headers, roles: ROLES, source_file: 'parts_list.csv' },
    });
    expect(partial.status, partial.text).toBe(200);
    expect(partial.json.roles).toEqual({ ...ROLES, part: 'ignore' });
    // ...and the screen sends every column as read, "part" by its own name: saved again over it.
    const save = await api.put(`/api/projects/${w.P.id}/column-maps`, {
      token: w.users.editor.token,
      json: { connector: 'bom', headers, roles: { ...ROLES, part: 'part' }, source_file: 'parts_list.csv' },
    });
    expect(save.status, save.text).toBe(200);
    expect(save.json.map_id).toBe(partial.json.map_id);
    expect(save.json.roles).toEqual({ ...ROLES, part: 'part' });
  });

  it('a viewer may not save a map; the saved roles are checked against the readers', async () => {
    const viewer = await api.put(`/api/projects/${w.P.id}/column-maps`, {
      token: w.users.viewer.token,
      json: { connector: 'bom', headers, roles: ROLES },
    });
    expect(viewer.status).toBe(403);
    const bad = await api.put(`/api/projects/${w.P.id}/column-maps`, {
      token: w.users.editor.token,
      json: { connector: 'bom', headers, roles: { link: 'workCenter' } },
    });
    expect(bad.status).toBe(400);
  });

  it('F58.4 the same header row reads with the saved map; the Digi-Key layout and another organisation do not', async () => {
    const again = await preview(w.users.owner.token, csv(PARTS, 'parts_list_copy.csv'), { project_id: String(w.P.id) });
    expect(again.status, again.text).toBe(200);
    expect(again.json.column_map).toMatchObject({ source: 'saved', saved_from: 'parts_list.csv' });
    expect(cents(again.json.plan.costs)).toBe(133038);
    expect(again.json.plan.notes.join(' ')).toMatch(/Read with the column map saved from parts_list\.csv/);
    expect(again.json.plan.columns.find((c: any) => c.header === 'part')).toMatchObject({ role: 'part', how: 'saved' });

    const digikey = await preview(w.users.editor.token, csv(DIGIKEY, 'digikey_bom.csv'), { project_id: String(w.P.id) });
    expect(digikey.status, digikey.text).toBe(200);
    expect(digikey.json.column_map.source).toBeNull();
    expect(cents(digikey.json.plan.costs)).toBe(9080);

    const otherOrg = await preview(w.users.userB.token, csv(PARTS, 'parts_list.csv'), { project_id: String(w.Q.id) });
    expect(otherOrg.status, otherOrg.text).toBe(200);
    expect(otherOrg.json.column_map.source).toBeNull();
    // A project the caller cannot edit is refused, not read with its map.
    const notTheirs = await preview(w.users.userB.token, csv(PARTS, 'parts_list.csv'), { project_id: String(w.P.id) });
    expect(notTheirs.status).toBe(404);
  });

  it('F58.5 forget: the next read has no map', async () => {
    const forget = await api.delete(`/api/projects/${w.P.id}/column-maps`, { token: w.users.editor.token, json: { connector: 'bom', headers } });
    expect(forget.status, forget.text).toBe(200);
    expect(forget.json.forgotten).toBe(true);
    const r = await preview(w.users.editor.token, csv(PARTS, 'parts_list.csv'), { project_id: String(w.P.id) });
    expect(r.json.column_map.source).toBeNull();
    const twice = await api.delete(`/api/projects/${w.P.id}/column-maps`, { token: w.users.editor.token, json: { connector: 'bom', headers } });
    expect(twice.json.forgotten).toBe(false);
  });
});
