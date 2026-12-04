import { expect, type Page, test } from '@playwright/test';
import {
  DATA_TIMEOUT,
  expectHealthy,
  expectNoSidewaysOverflow,
  watchForProblems,
} from './support';

/** Open the survey and wait for its source records. */
async function openSurvey(page: Page) {
  await page.goto('/#/expression', { waitUntil: 'domcontentloaded' });
  const selected = page.getByRole('status').filter({ hasText: /source records selected$/ });
  await expect(selected).toHaveText(/^[1-9]\d* source records selected$/, { timeout: DATA_TIMEOUT });
  return {
    selected,
    gene: page.getByRole('textbox', { name: 'Gene symbol or Ensembl ID' }),
    survey: page.getByRole('button', { name: 'Survey →', exact: true }),
  };
}

const recordCount = async (page: Page, text: RegExp) =>
  Number(/\d+/.exec((await page.getByText(text).first().textContent()) ?? '')?.[0]);

test('the expression survey compares genes across its sources', async ({ page }) => {
  test.slow();
  const problems = watchForProblems(page);
  const { selected, gene, survey } = await openSurvey(page);

  // Several genes are compared on this page, one column each.
  await gene.fill('Pomc, Agrp');
  await survey.click();
  await expect(page.getByRole('heading', { level: 2, name: 'Pomc · Agrp' })).toBeVisible({
    timeout: DATA_TIMEOUT,
  });
  const matrix = page.getByRole('table').filter({
    has: page.getByRole('columnheader', { name: 'Population / cohort', exact: true }),
  });
  for (const symbol of ['Pomc', 'Agrp'])
    await expect(matrix.first().getByRole('columnheader', { name: symbol, exact: true })).toBeVisible();
  // POMC neurons express Pomc: a stored value, not a placeholder.
  const pomc = matrix.first().getByRole('row', { name: /^ARC POMC / }).first();
  expect(Number(((await pomc.getByRole('cell').nth(1).textContent()) ?? '').replace(/,/g, ''))).toBeGreaterThan(100);

  const display = page.getByRole('group', { name: 'Result display' });
  await display.getByRole('button', { name: 'Ranked bars', exact: true }).click();
  await expect(display.getByRole('button', { name: 'Ranked bars', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  );

  // A wider source collection selects more records.
  const before = await recordCount(page, /source records selected$/);
  await page.getByRole('combobox', { name: 'Source collection' }).selectOption({ label: 'All population sources' });
  await expect.poll(() => recordCount(page, /source records selected$/)).toBeGreaterThan(before);
  await expect(selected).toBeVisible();
  await expectNoSidewaysOverflow(page);

  // The catalog lists the populations, and its search narrows them.
  await page.getByRole('tab', { name: 'Population catalog', exact: true }).click();
  const listed = await recordCount(page, /visible records/);
  expect(listed).toBeGreaterThan(1);
  await page.getByRole('searchbox', { name: 'Search catalog' }).fill('POMC');
  await expect.poll(() => recordCount(page, /visible records?/)).toBeLessThan(listed);

  await page.getByRole('tab', { name: 'Sources & validation', exact: true }).click();
  await expect(page.getByRole('heading', { level: 2, name: 'Sources & validation' })).toBeVisible();
  await expectHealthy(page, problems);
});

test('one surveyed gene opens its gene page, with its expression in each source', async ({ page }) => {
  test.slow();
  const problems = watchForProblems(page);
  const { gene, survey } = await openSurvey(page);
  await gene.fill('Pomc');
  await survey.click();
  await expect(page).toHaveURL(/#\/gene\/Pomc$/i);

  const expressed = page.getByRole('region', { name: 'Where POMC is expressed' });
  await expect(expressed).toBeVisible({ timeout: DATA_TIMEOUT });
  // The NeuroSeq lane ranks the gene's own neurons first.
  await expect(
    expressed.getByRole('list', { name: /^Highest mean expression of Pomc/ }).getByRole('listitem').first(),
  ).toHaveText(/^ARC POMC\s*[1-9]/, { timeout: DATA_TIMEOUT });
  await expectNoSidewaysOverflow(page);
  await expectHealthy(page, problems);
});
