import { expect } from '@playwright/test';
import {
  DATA_TIMEOUT,
  dialogOpened,
  expectHealthy,
  expectNoSidewaysOverflow,
  selectedGene,
  test,
  volcanoPlot,
  watchForProblems,
} from './support';
import { BULK_STUDY, COMPARE_POPULATIONS, COMPARE_STUDY, SECOND_BULK_STUDY } from './viewLinks';

test("Compare's pathway matrix holds each selected population and opens a pathway", async ({
  page,
}) => {
  test.slow();
  const problems = watchForProblems(page);
  await page.goto(
    `/#/dataset/${COMPARE_STUDY}/compare/pathways?pops=${COMPARE_POPULATIONS.join(',')}`,
    { waitUntil: 'domcontentloaded' },
  );
  const matrix = page.getByRole('tabpanel', { name: 'Pathways' });
  // A column joins the matrix once its own enrichment table has been read.
  for (const population of COMPARE_POPULATIONS)
    await expect(
      matrix.getByRole('columnheader', { name: `${population} NES`, exact: true }),
    ).toBeVisible({ timeout: DATA_TIMEOUT });
  // A table that could not be read is named beside the matrix, with a retry.
  await expect(page.getByRole('button', { name: /^Try reading .* again$/ })).toHaveCount(0);

  await matrix.getByRole('row').nth(1).click();
  const chart = matrix.getByRole('img', { name: 'Pathway NES comparison chart' });
  await expect(chart).toBeVisible();
  for (const population of COMPARE_POPULATIONS) await expect(chart).toContainText(population);

  await matrix.getByRole('tab', { name: 'Gene profiles', exact: true }).click();
  const profiles = matrix.getByRole('tabpanel', { name: 'Gene profiles' });
  for (const population of COMPARE_POPULATIONS)
    await expect(
      profiles.getByRole('columnheader', { name: `${population} log₂FC`, exact: true }),
    ).toBeVisible();
  await expectNoSidewaysOverflow(page);

  await matrix.getByRole('button', { name: 'Close pathway detail' }).click();
  await expect(chart).toBeHidden();
  await expectHealthy(page, problems);
});

test('studies picked in the library open side by side, each with the gene searched', async ({
  page,
  isMobile,
}) => {
  test.slow();
  const problems = watchForProblems(page);
  await page.goto('/#/library', { waitUntil: 'domcontentloaded' });
  const search = page.getByRole('searchbox', { name: 'Search studies' });
  const shown = page.getByRole('region', { name: 'Filter studies' }).getByText(/ of \d+ studies$/);
  const add = page.getByRole('button', { name: /^Add .* to compare set$/ });
  // Each accession names one study; its row offers the compare set.
  for (const accession of ['GSE225038', 'GSE284408']) {
    await search.fill(accession);
    await expect(shown).toHaveText(/^1 of /, { timeout: DATA_TIMEOUT });
    await add.click();
  }

  // The header counts the set from any page and opens it.
  await page.getByRole('button', { name: 'Compare set, 2 studies', exact: true }).click();
  const drawer = page.getByRole('dialog', { name: 'Compare set' });
  await expect(drawer.getByRole('listitem')).toHaveCount(2);
  await dialogOpened(drawer);
  await drawer.getByRole('button', { name: /^Compare 2\b/ }).click();
  await expect(page).toHaveURL(new RegExp(`#/compare-set/${BULK_STUDY},${SECOND_BULK_STUDY}$`));

  // The studies sit in a side panel; a phone folds them under a button that
  // counts them and opens the same list as a dialog.
  if (isMobile) await page.getByRole('button', { name: /^Studies in this compare set 2 studies/ }).click();
  const studies = page.getByRole(isMobile ? 'dialog' : 'complementary', {
    name: 'Studies in this compare set',
  });
  await expect(studies.getByRole('status').filter({ hasText: /^Ready · [1-9][\d,]* genes$/ })).toHaveCount(
    2,
    // Two study bundles, each a cold fetch from the data origin.
    { timeout: 2 * DATA_TIMEOUT },
  );
  if (isMobile) {
    await studies.getByRole('button', { name: 'Close', exact: true }).click();
    await expect(studies).toBeHidden();
  }
  await expect(volcanoPlot(page)).toBeVisible({ timeout: DATA_TIMEOUT });

  // One search, one result per study. The set shows the symbol as typed.
  const gene = page.getByRole('combobox', { name: 'Search gene', exact: true });
  await gene.fill('POMC');
  await gene.press('Enter');
  await expect(selectedGene(page, 'POMC')).toBeVisible();
  // Each study's chart is captioned with its own unit and P value.
  const genes = page.getByRole('tabpanel', { name: 'Genes' });
  await expect(genes.getByText(/ · P = \S+$/)).toHaveCount(2);
  await expectNoSidewaysOverflow(page);

  // The same studies, as pathway columns.
  await page.getByRole('tab', { name: 'Pathways', exact: true }).click();
  const matrix = page.getByRole('tabpanel', { name: 'Pathways' });
  await expect(matrix.getByRole('columnheader', { name: / NES$/ })).toHaveCount(2, {
    timeout: DATA_TIMEOUT,
  });
  await expect(matrix.getByRole('row').nth(1)).toBeVisible();
  await expectHealthy(page, problems);
});
