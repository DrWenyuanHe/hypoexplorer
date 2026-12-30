import { expect, type Locator, type Page } from '@playwright/test';
import {
  DATA_TIMEOUT,
  dialogOpened,
  expectHealthy,
  expectNoSidewaysOverflow,
  test,
  volcanoPlot,
  watchForProblems,
} from './support';
import { COMPARE_POPULATIONS, COMPARE_STUDY } from './viewLinks';

// The Quality control tab of a many-population study: its section links,
// searchable and sortable summaries, sample lists, composition values, a QA
// report, and a row that opens its population in the Gene Explorer.

const [OPENED, OTHER] = COMPARE_POPULATIONS;

async function openQc(page: Page) {
  await page.goto(`/#/dataset/${COMPARE_STUDY}/${OPENED}/qc`, { waitUntil: 'domcontentloaded' });
  const qc = page.getByRole('tabpanel', { name: 'Quality control' });
  await expect(qc.getByRole('heading', { name: 'Run status', level: 3 })).toBeVisible({ timeout: DATA_TIMEOUT });
  return qc;
}

/** The table that follows a section heading. */
function tableAfter(qc: Locator, heading: string) {
  return qc
    .getByRole('heading', { name: heading, level: 3 })
    .locator('xpath=following::table[1]');
}

/** The first cell of every body row. */
const firstColumn = (table: Locator) => table.locator('tbody tr td:first-child').allTextContents();

test('the QC tab searches, sorts and expands its summaries', async ({ page }) => {
  test.slow();
  const problems = watchForProblems(page);
  const qc = await openQc(page);

  // The section links move the reader to the section.
  await qc.getByRole('button', { name: 'DE', exact: true }).click();
  await expect(qc.getByRole('heading', { name: 'DE summary', level: 3 })).toBeInViewport();

  // Searching the DE summary keeps only the matching population.
  const de = tableAfter(qc, 'DE summary');
  const all = (await firstColumn(de)).length;
  expect(all).toBeGreaterThan(10);
  await qc.getByRole('searchbox', { name: 'Search the DE summary' }).fill(OTHER);
  await expect.poll(() => firstColumn(de)).toEqual([OTHER]);
  await qc.getByRole('searchbox', { name: 'Search the DE summary' }).fill('');
  await expect.poll(async () => (await firstColumn(de)).length).toBe(all);

  // A column header sorts the run table, and a second press reverses it.
  const runs = tableAfter(qc, 'Run status');
  const header = runs.getByRole('button', { name: 'Elapsed (s)', exact: true });
  const elapsed = async () =>
    (await runs.locator('tbody tr td:nth-child(4)').allTextContents()).map(Number).filter((n) => !Number.isNaN(n));
  await header.click();
  const once = await elapsed();
  const ascending = [...once].sort((a, b) => a - b);
  expect([ascending, [...ascending].reverse()]).toContainEqual(once);
  await header.click();
  await expect.poll(elapsed).toEqual([...once].reverse());

  // The opened population lists its replicate samples on request.
  const sizes = tableAfter(qc, 'Per-population sample sizes');
  const samples = sizes
    .getByRole('row')
    .filter({ has: page.getByRole('cell', { name: OPENED, exact: true }) })
    .getByRole('button', { name: /^\d+(\/\d+ kept| samples?)$/ });
  await samples.click();
  await expect(samples).toHaveAttribute('aria-expanded', 'true');
  await expect(sizes.getByText('Normal', { exact: true }).first()).toBeVisible();

  // The FGSEA summary widens to its FDR < 0.25 columns.
  const wider = qc.getByRole('button', { name: 'Show FDR < 0.25 columns', exact: true });
  const fgsea = tableAfter(qc, 'FGSEA summary');
  const columns = await fgsea.getByRole('columnheader').count();
  await wider.click();
  await expect.poll(() => fgsea.getByRole('columnheader').count()).toBeGreaterThan(columns);

  // Composition switches from counts to proportions.
  const values = qc.getByRole('group', { name: 'Composition values' });
  await values.getByRole('button', { name: 'Proportions', exact: true }).click();
  await expect(values.getByRole('button', { name: 'Proportions', exact: true })).toHaveAttribute('aria-pressed', 'true');
  const composition = tableAfter(qc, 'Cell composition');
  for (const cell of (await composition.locator('tbody tr td:nth-child(2)').allTextContents()).slice(0, 5))
    expect(Number(cell.replace('%', ''))).toBeLessThanOrEqual(100);

  await expectNoSidewaysOverflow(page);
  await expectHealthy(page, problems);
});

test('a QA report opens, and a QC row opens its population in the Gene Explorer', async ({ page }) => {
  test.slow();
  const problems = watchForProblems(page);
  const qc = await openQc(page);

  const reports = tableAfter(qc, 'QA reports');
  await reports
    .getByRole('row')
    .filter({ has: page.getByRole('cell', { name: OTHER, exact: true }) })
    .getByRole('button', { name: 'View report', exact: true })
    .click();
  const report = page.getByRole('dialog', { name: new RegExp(OTHER) });
  await expect(report).toBeVisible();
  await dialogOpened(report);
  await report.getByRole('button', { name: /^Close/ }).first().click();
  await expect(report).toBeHidden();

  await tableAfter(qc, 'Run status')
    .getByRole('row')
    .filter({ has: page.getByRole('cell', { name: OTHER, exact: true }) })
    .click();
  await expect(page.getByRole('tab', { name: 'Gene Explorer', exact: true })).toHaveAttribute('aria-selected', 'true');
  await expect(page).toHaveURL(new RegExp(`/${COMPARE_STUDY}/${OTHER}(?:\\?|$)`));
  await expect(volcanoPlot(page)).toBeVisible({ timeout: DATA_TIMEOUT });
  await expectHealthy(page, problems);
});
