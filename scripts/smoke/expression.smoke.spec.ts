import { expect, type Locator } from '@playwright/test';
import {
  DATA_TIMEOUT,
  expectHealthy,
  expectNoSidewaysOverflow,
  test,
  watchForProblems,
} from './support';

// The expression survey has no page of its own: a gene page shows where the
// gene is expressed and opens each source in full, and the Methods page holds
// the population catalog those sources are drawn from.

/** The first number in a line such as "13 source records selected". */
const leadingCount = async (line: Locator) =>
  Number(/\d+/.exec((await line.first().textContent()) ?? '')?.[0]);

test('a gene page shows where the gene is expressed, and opens a source in full', async ({
  page,
}) => {
  test.slow();
  const problems = watchForProblems(page);
  await page.goto('/#/gene/POMC', { waitUntil: 'domcontentloaded' });
  const expressed = page.getByRole('region', { name: 'Where POMC is expressed' });
  await expect(expressed).toBeVisible({ timeout: DATA_TIMEOUT });
  // The hosted build's two single-cell atlases, mouse then human.
  const species = expressed.locator('[data-section="species"]');
  const tiles = species.locator('.gene-tile');
  await expect(tiles).toHaveCount(2);
  await expect(tiles.nth(0)).toHaveAttribute('data-tile', 'hypomap-mouse');
  await expect(tiles.nth(1)).toHaveAttribute('data-tile', 'hypomap-human');
  // Each leads with where POMC is, and how many cells say so, from its atlas on the data origin.
  await expect(
    species.getByRole('list', { name: 'Pomc: % of cells detected, by cell type' }).getByRole('listitem').first(),
  ).toHaveText(/^GLU-5 glutamatergic neurons\s*4,791\/8,600 cells\s*55\.71%$/, { timeout: DATA_TIMEOUT });
  await expect(
    species.getByRole('list', { name: 'Pomc: region with the highest % of cells detected' }).getByRole('listitem'),
  ).toHaveText(/^Arcuate hypothalamic nucleus\s*11,098\/37,667 cells\s*29\.46%$/);
  await expect(
    species.getByRole('list', { name: 'POMC: % of nuclei detected, by cell type' }).getByRole('listitem').first(),
  ).toHaveText(/^Mid-2 GABA-GLU-3 POMC PRDM12.*340\/417 nuclei\s*81\.53%$/, { timeout: DATA_TIMEOUT });
  // The human region comes from the Visium sections, in CPM.
  await expect(tiles.nth(1)).toContainText(/Arcuate nucleus \(ARC\)\s*1,208\s*CPM/, { timeout: DATA_TIMEOUT });
  // Whose data a tile shows is behind its (?).
  const about = tiles.nth(0).getByRole('button', { name: 'About the mouse values' });
  await about.click();
  await expect(page.getByRole('tooltip')).toContainText('Steuernagel');
  await about.click();
  await expect(page.getByRole('tooltip')).toBeHidden();
  // The links in a (?) follow its button in the tab order, and Escape goes back to the button.
  const regions = expressed.getByRole('button', { name: 'About the Visium region values' });
  await regions.focus();
  await page.keyboard.press('Tab');
  await expect(page.getByRole('tooltip').getByRole('link').first()).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(regions).toBeFocused();
  await expect(page.getByRole('tooltip')).toBeHidden();
  // A viewer opens under the row with its atlas's cell types.
  const heading = expressed.getByRole('heading', { name: 'Detection by cell type', exact: true });
  await species.getByRole('button', { name: 'Open the human viewer' }).click();
  await expect(heading).toBeVisible({ timeout: DATA_TIMEOUT });
  await expect(
    expressed.getByRole('table', { name: 'POMC detection by HYPOMAP snRNA-seq cell type, most detected first' }).getByRole('row').nth(1),
  ).toContainText('340 of 417');
  await expectNoSidewaysOverflow(page);
  await species.getByRole('button', { name: 'Open the mouse viewer' }).click();
  await expect(expressed.getByRole('table', { name: /^Pomc detection by HypoMap cell type/ })).toBeVisible({ timeout: DATA_TIMEOUT });
  await expect(heading).toBeVisible();
  // The NeuroSeq tile ranks the gene's own neurons first.
  await expect(
    expressed.getByRole('list', { name: /^Highest mean expression of Pomc/ }).getByRole('listitem').first(),
  ).toHaveText(/^ARC POMC\s*[1-9]/, { timeout: DATA_TIMEOUT });

  // A tile opens every one of its source groups in place, with the survey's filters.
  const every = expressed.getByRole('button', { name: 'Every source group', exact: true });
  await every.click();
  await expect(every).toHaveAttribute('aria-expanded', 'true');
  const full = expressed.getByRole('region', {
    name: /^NeuroSeq sorted populations POMC in each cohort and sample/,
  });
  const selected = full.getByRole('status').filter({ hasText: /source records? selected$/ });
  await expect(selected).toHaveText(/^[1-9]\d* source records? selected$/, { timeout: DATA_TIMEOUT });
  const all = await leadingCount(selected);
  await full.getByRole('combobox', { name: 'Anatomical region' }).selectOption({ label: 'ARC' });
  await expect.poll(() => leadingCount(selected)).toBeLessThan(all);
  expect(await leadingCount(selected)).toBeGreaterThan(0);

  await expectNoSidewaysOverflow(page);
  await full.getByRole('button', { name: 'Close NeuroSeq sorted populations', exact: true }).click();
  await expect(full).toBeHidden();
  await expect(every).toHaveAttribute('aria-expanded', 'false');

  // The spatial sections step one at a time.
  const sections = expressed.getByRole('region', { name: 'POMC on the HYPOMAP Visium sections' });
  const shown = sections.getByRole('group', { name: /^Section \d+ of \d+$/ });
  const [, at, of] = /^Section (\d+) of (\d+)$/.exec((await shown.getAttribute('aria-label')) ?? '') ?? [];
  expect(Number(at)).toBeLessThan(Number(of));
  await sections.getByRole('button', { name: 'Next section', exact: true }).click();
  await expect(
    sections.getByRole('group', { name: `Section ${Number(at) + 1} of ${of}`, exact: true }),
  ).toBeVisible();
  await expectHealthy(page, problems);
});

test('the Methods page holds the population catalog, and its controls narrow and widen it', async ({
  page,
}) => {
  test.slow();
  const problems = watchForProblems(page);
  await page.goto('/#/methodology', { waitUntil: 'domcontentloaded' });
  const catalog = page.getByRole('region', { name: 'Expression survey: population catalog' });
  const visible = catalog.getByText(/visible records?/);
  // The line reads "0 visible records" until the catalog arrives.
  await expect(visible).toHaveText(/^[1-9]\d+ visible records$/, { timeout: DATA_TIMEOUT });
  const listed = await leadingCount(visible);

  const search = catalog.getByRole('searchbox', { name: 'Search catalog' });
  await search.fill('POMC');
  await expect.poll(() => leadingCount(visible)).toBeLessThan(listed);
  await expect(catalog.getByRole('button', { name: 'ARC POMC', exact: true }).first()).toBeVisible();

  await search.fill('');
  await catalog.getByRole('combobox', { name: 'Source collection' }).selectOption({ label: 'All sources' });
  await expect.poll(() => leadingCount(visible)).toBeGreaterThan(listed);

  await expect(
    page.getByRole('heading', { level: 2, name: 'Expression survey: sources and validation' }),
  ).toBeVisible();
  await expectNoSidewaysOverflow(page);
  await expectHealthy(page, problems);
});
