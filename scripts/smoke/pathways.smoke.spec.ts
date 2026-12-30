import { expect } from '@playwright/test';
import {
  DATA_TIMEOUT,
  dialogOpened,
  expectHealthy,
  expectNoSidewaysOverflow,
  openPathwayTable,
  pathwayTotal,
  test,
  volcanoPlot,
  watchForProblems,
} from './support';
import { BULK_PATHWAYS } from './viewLinks';

test('the Pathway Explorer narrows its table to its filters and clears them again', async ({
  page,
}) => {
  test.slow();
  const problems = watchForProblems(page);
  const { table, rows, search } = await openPathwayTable(page, BULK_PATHWAYS);
  const all = await pathwayTotal(page);
  expect(all).toBeGreaterThan(100);

  // A search keeps only the pathways it names, on one page.
  await search.fill('ribosom');
  await expect.poll(() => pathwayTotal(page)).toBeLessThan(all);
  const named = await pathwayTotal(page);
  expect(named).toBeGreaterThan(1);
  await expect(rows).toHaveCount(named + 1);
  for (const row of (await rows.allTextContents()).slice(1)) expect(row).toMatch(/ribosom/i);

  // A database switched off takes its rows with it.
  const kegg = page.getByRole('checkbox', { name: 'KEGG', exact: true });
  await expect(table.getByRole('cell', { name: 'KEGG', exact: true }).first()).toBeVisible();
  await kegg.uncheck();
  await expect(table.getByRole('cell', { name: 'KEGG', exact: true })).toHaveCount(0);
  expect(await pathwayTotal(page)).toBeLessThan(named);

  // Filters that leave nothing say so, and one press puts every row back.
  await search.fill('no pathway is named this');
  await expect(table.getByText('No pathways match these filters.')).toBeVisible();
  await table.getByRole('button', { name: 'Clear filters', exact: true }).click();
  await expect.poll(() => pathwayTotal(page)).toBe(all);
  await expect(search).toHaveValue('');
  await expect(kegg).toBeChecked();
  await expectNoSidewaysOverflow(page);
  await expectHealthy(page, problems);
});

test('a pathway opens its detail, and its leading-edge genes carry to the Gene Explorer', async ({
  page,
}) => {
  test.slow();
  const problems = watchForProblems(page);
  const { rows } = await openPathwayTable(page, BULK_PATHWAYS);
  const name = (await rows.nth(1).getByRole('cell').nth(1).textContent()) ?? '';
  expect(name).toMatch(/^(GO_BP|HALLMARK|KEGG|REACTOME)_/);

  await rows.nth(1).click();
  const detail = page.getByRole('dialog', { name: `Pathway detail: ${name}` });
  await expect(detail).toBeVisible();
  await dialogOpened(detail);
  await expect(detail.getByRole('img', { name: 'Leading edge gene heatmap' })).toBeVisible();
  await expect(detail.getByRole('img', { name: 'GSEA running enrichment score plot' })).toBeVisible();
  await expectNoSidewaysOverflow(page);

  await detail
    .getByRole('group', { name: 'Pathway detail view' })
    .getByRole('button', { name: 'Leading-edge genes', exact: true })
    .click();
  await expect(detail.getByText(/Leading-edge gene profiles \([1-9]\d* genes/)).toBeVisible();

  await detail.getByRole('button', { name: 'Close pathway detail' }).click();
  await expect(detail).toBeHidden();

  // Reopened, the pathway hands its leading edge to the Gene Explorer.
  await rows.nth(1).click();
  const add = detail.getByRole('button', { name: /^\+ Add [1-9]\d* → Gene Explorer$/ });
  const count = /\d+/.exec((await add.textContent()) ?? '')?.[0];
  await add.click();
  await expect(page.getByRole('tab', { name: 'Gene Explorer', exact: true })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await expect(page.getByText(`${count} genes selected`, { exact: true })).toBeVisible();
  await expect(volcanoPlot(page)).toBeVisible({ timeout: DATA_TIMEOUT });
  await expectHealthy(page, problems);
});
