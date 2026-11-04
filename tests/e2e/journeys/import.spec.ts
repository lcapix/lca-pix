/**
 * F13: add a small routing CSV → check what we read → save → open the tree.
 * docs/flows/USER_FLOWS.md §F13, on the education screens (F2.2, F2.3,
 * F2.4). Deterministic connector only (no AI, no network).
 */
import path from 'node:path';
import { expect, test } from '../support/fixtures';
import { E2E_DIR } from '../support/paths';
import { open } from '../support/ui';

const CSV = path.join(E2E_DIR, 'fixtures', 'import', 'small-routing.csv');
const NAV = { timeout: 90_000 };
const OPS = ['10. Cut tube', '20. Weld frame', '30. Pack'];

test('F13 add a routing → check what we read → save 3 steps → open the tree', async ({ api, newUser, signIn }) => {
  const user = await newUser('import');
  const as = api.as(user.token);
  const projectId = (await as.post<{ project: { project_id: number } }>('/api/projects', { project_name: 'Tube frame study', description: 'Import check' }))
    .project.project_id;
  await as.put(`/api/projects/${projectId}`, { lcia_method: 'TRACI 2.1', region_code: 'US', functional_unit: '1 tube frame' });

  const { page } = await signIn(user);
  await open(page, `/project/${projectId}/import`, { ready: 'What kind of file is it?' });
  await page.getByRole('radio', { name: 'Routing' }).click();
  await page.locator('input[type="file"]').setInputFiles(CSV);

  const preview = page.waitForResponse((r) => r.url().includes('/api/ingest/preview'), NAV);
  await page.getByRole('button', { name: /^Check what we read/ }).click();
  expect((await preview).status()).toBe(200);

  // Nothing is written before Save: every step is listed and ticked first.
  await expect(page.getByRole('heading', { name: 'Check what we read' })).toBeVisible(NAV);
  await expect(page.getByText('Nothing is saved until you press Save.', { exact: false })).toBeVisible();
  for (const op of OPS) await expect(page.getByRole('checkbox', { name: `Keep ${op}` })).toBeChecked();
  await page.getByLabel('Case name').fill('Tube frame');

  const apply = page.waitForResponse((r) => r.url().includes('/api/ingest/apply'), NAV);
  await page.getByRole('button', { name: 'Save 3 steps to a new case' }).click();
  const applied = await apply;
  expect(applied.status()).toBe(201);
  const { case_id: caseId, components_created: created } = (await applied.json()) as { case_id: number; components_created: number };
  expect(created).toBeGreaterThanOrEqual(4); // the product + three operations

  await expect(page.getByText(/^Saved\./)).toBeVisible(NAV);
  await page.getByRole('button', { name: 'Open the tree' }).click();
  await expect(page).toHaveURL(new RegExp(`/project/${projectId}/case/${caseId}`), NAV);
  await expect(page.getByRole('tree')).toBeVisible(NAV);
  for (const op of OPS) await expect(page.getByRole('treeitem', { name: new RegExp(`^${op.replace('.', '\\.')}, `) })).toBeVisible();
});

// 2d: a real published parts list (NASA JPL's Open Source Rover) whose headers
// the BOM reader mostly does not know. A person names the columns' roles,
// reads it again, saves with Remember; the next upload of the same layout
// reads with the saved map, and the Digi-Key export (another layout) does not.
// The review notes kept on Save show on the case's Inventory tab (2f).
const OSR = path.join(E2E_DIR, '..', 'fixtures', 'import', 'nasa-jpl-osr');
const ROLES: Array<[string, string]> = [
  ['long name', 'description'],
  ['# req in assy', 'quantity'],
  ['assembly multiplier', 'multiplier'],
  ['cost pp', 'unitCost'],
  ['assembly', 'keep'],
  ['link', 'keep'],
  ['short name', 'ignore'],
];

test('F13d name the columns of a parts list once → its next upload reads with the saved map', async ({ api, newUser, signIn }) => {
  const user = await newUser('columns');
  const as = api.as(user.token);
  const projectId = (await as.post<{ project: { project_id: number } }>('/api/projects', { project_name: 'Rover study', description: 'Column map check' }))
    .project.project_id;

  const { page } = await signIn(user);
  const read = async (file: string) => {
    await page.locator('input[type="file"]').setInputFiles(path.join(OSR, file));
    const preview = page.waitForResponse((r) => r.url().includes('/api/ingest/preview'), NAV);
    await page.getByRole('button', { name: /^Check what we read/ }).click();
    expect((await preview).status()).toBe(200);
    await expect(page.getByRole('heading', { name: 'Check what we read' })).toBeVisible(NAV);
  };

  await open(page, `/project/${projectId}/import`, { ready: 'What kind of file is it?' });
  await page.getByRole('radio', { name: 'Bill of materials' }).click();
  await read('parts_list.csv');
  // One header known ("part #"): the other seven are offered to be named.
  await expect(page.getByText('COLUMNS · 8 IN THE FILE · 7 NOT READ')).toBeVisible();
  const again = page.getByRole('button', { name: 'Read again with these roles' });
  await expect(again).toBeDisabled();
  for (const [column, role] of ROLES) await page.getByLabel(`Role for column ${column}`, { exact: true }).selectOption(role);
  // Changing a role reads nothing: only the button does.
  const reread = page.waitForResponse((r) => r.url().includes('/api/ingest/preview'), NAV);
  await again.click();
  expect((await reread).status()).toBe(200);
  await expect(page.getByText('HELD · 60 LINES WAIT FOR A MASS')).toBeVisible(NAV);
  await expect(page.getByText('COSTS · 60 LINES')).toBeVisible();
  await expect(page.getByText('drive wheel', { exact: false }).first()).toBeVisible();
  const remember = page.getByRole('checkbox', { name: /Remember these roles/ });
  await expect(remember).toBeChecked();

  const apply = page.waitForResponse((r) => r.url().includes('/api/ingest/apply'), NAV);
  const saveMap = page.waitForResponse((r) => r.url().includes(`/api/projects/${projectId}/column-maps`) && r.request().method() === 'PUT', NAV);
  await page.getByRole('button', { name: 'Save 1 step to a new case' }).click();
  const applied = await apply;
  expect(applied.status()).toBe(201);
  const saved = (await applied.json()) as { held_lines_kept: number; notes_kept: number; case_id: number };
  expect(saved.held_lines_kept).toBe(60);
  expect(saved.notes_kept).toBeGreaterThan(0);
  expect((await saveMap).status()).toBe(200);
  await expect(page.getByText(/^Saved\./)).toBeVisible(NAV);

  // The same layout again: read with the saved map, no role to give.
  await page.getByRole('button', { name: 'Start another case' }).click();
  await read('parts_list.csv');
  await expect(page.getByText(/Read with the column map saved from parts_list\.csv/).first()).toBeVisible();
  await expect(page.getByText('HELD · 60 LINES WAIT FOR A MASS')).toBeVisible();
  await expect(page.getByText('COLUMNS · 8 IN THE FILE', { exact: true })).toBeVisible();

  // Another layout (the Digi-Key export) is not read with it.
  await page.getByRole('button', { name: 'Back' }).click();
  await read('digikey_bom.csv');
  await expect(page.getByText('COLUMNS · 10 IN THE FILE · 6 NOT READ')).toBeVisible();
  await expect(page.getByText(/Read with the column map saved/)).toHaveCount(0);

  // 2f: the notes kept at review stay on the case the first file made; its Inventory lists the file with them.
  await open(page, `/project/${projectId}/case/${saved.case_id}?tab=inventory`, { ready: 'From the files' });
  const files = page.getByRole('region', { name: /^From the files/ });
  await expect(files.getByText('parts_list.csv')).toBeVisible();
  await expect(files.getByText('Not read, by your column roles: "short name".')).toBeVisible();
  // Read the file (migrate-231): the text the import kept from parts_list.csv opens under its entry.
  await files.getByRole('button', { name: 'Read the file' }).click();
  const text = files.getByRole('region', { name: 'Text read from parts_list.csv' });
  await expect(text.getByText(/Wasteland Wheel \(144mm Diameter, 52mm Width\)/).first()).toBeVisible();
  await files.getByRole('button', { name: 'Hide the file' }).click();
  await expect(text).toHaveCount(0);
});
