/**
 * One run rule, in the browser (2026-10-22). A study with no functional unit
 * cannot run from the case, the project's Cases says why, and its "Set it"
 * (2026-11-03: Cases, since a project opens there) opens the case's Goal & scope, where setting the
 * functional unit lets the run go. Before this, the only Goal & scope card was
 * in the retired case editor: once a project was made without a functional
 * unit, there was nowhere to set it.
 */
import { openCase, workedExample } from '../support/editor';
import { expect, test } from '../support/fixtures';
import { open } from '../support/ui';

// A case page can wait on a `next dev` compile under parallel load.
const NAV = { timeout: 90_000 };
const REASON = 'Set the functional unit first (Goal & scope), so the result is per something.';

test('no functional unit: both Run buttons refuse, "Set it" opens Goal & scope, setting it lets the run go', async ({
  api,
  newUser,
  signIn,
}) => {
  const user = await newUser('fu');
  const { projectId, baseCaseId } = await workedExample(api, user);
  await api.as(user.token).put(`/api/projects/${projectId}`, { functional_unit: '' });

  const { page } = await signIn(user);
  await open(page, `/project/${projectId}`);
  await expect(page).toHaveURL(new RegExp(`/project/${projectId}/cases$`), NAV);
  await expect(page.getByText(`Can't run yet. ${REASON}`)).toBeVisible(NAV);

  await page.getByRole('link', { name: 'Set it' }).click();
  await expect(page).toHaveURL(new RegExp(`/case/${baseCaseId}\\?goal=open`), NAV);
  const fu = page.getByRole('textbox', { name: /^Functional unit/ });
  await expect(fu).toBeVisible(NAV);
  await expect(page.getByText(/No functional unit yet: a run needs one/)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Run Assessment', exact: true })).toBeDisabled();

  await fu.fill('1 painted steel bracket');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(fu).toBeHidden(NAV);
  await expect(page.getByText(/No functional unit yet/)).toBeHidden(NAV);

  const posted = page.waitForResponse((r) => /\/api\/cases\/\d+\/assessments/.test(r.url()) && r.request().method() === 'POST', NAV);
  await page.getByRole('button', { name: 'Run Assessment', exact: true }).click();
  expect((await posted).status()).toBe(201);
  await expect(page).toHaveURL(/tab=results/, NAV);

  // And Goal & scope stays one click away to change it later.
  await openCase(page, projectId, baseCaseId);
  await page.getByRole('button', { name: 'Goal & scope' }).click();
  await expect(page.getByRole('textbox', { name: /^Functional unit/ })).toHaveValue('1 painted steel bracket');
});
