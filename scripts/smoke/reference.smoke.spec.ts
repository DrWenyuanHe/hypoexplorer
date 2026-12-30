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
import { SECOND_BULK_STUDY } from './viewLinks';

// The reference views: the dataset tracker, the verification guide and the
// nomenclature table. Each is driven through its own controls, not only opened.

/** The figures in a line such as "362 of 558 shown" or "8 of 203,189 symbols". */
async function shownOf(line: Locator): Promise<[number, number]> {
  const text = (await line.textContent()) ?? '';
  const [, shown, total] = /([\d,]+) of ([\d,]+)/.exec(text) ?? [];
  return [Number(shown?.replace(/,/g, '')), Number(total?.replace(/,/g, ''))];
}

/** The tracker's accession for the second bulk study, which is already in the explorer. */
const TRACKED = 'GSE284408';

async function openTracker(page: Page) {
  await page.goto('/#/tracker', { waitUntil: 'domcontentloaded' });
  const shown = page.getByText(/^[1-9]\d* of [1-9]\d* shown$/);
  await expect(shown).toBeVisible({ timeout: DATA_TIMEOUT });
  return shown;
}

test('the dataset tracker narrows its candidates and opens one in the explorer', async ({ page }) => {
  test.slow();
  const problems = watchForProblems(page);
  const shown = await openTracker(page);
  const [start, total] = await shownOf(shown);

  // A status tab narrows the list, and says so on the tab.
  const added = page.getByRole('button', { name: /^[1-9]\d* Added$/ });
  await added.click();
  await expect(added).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(async () => (await shownOf(shown))[0]).toBeLessThan(start);
  const addedCount = Number(/\d+/.exec((await added.textContent()) ?? '')?.[0]);
  expect((await shownOf(shown))[0]).toBeLessThanOrEqual(addedCount);
  for (const status of await page.locator('tbody tr.row td:last-child').allTextContents())
    expect(status).toMatch(/Added/);

  // A filter chip removes itself and widens the list again.
  const species = page.getByRole('combobox', { name: 'Species', exact: true });
  const beforeSpecies = (await shownOf(shown))[0];
  await species.selectOption({ label: 'Rat' });
  await expect.poll(async () => (await shownOf(shown))[0]).toBeLessThan(beforeSpecies);
  await page.getByRole('button', { name: 'Remove filter Species: Rat', exact: true }).click();
  await expect.poll(async () => (await shownOf(shown))[0]).toBe(beforeSpecies);

  // A search that matches nothing says so, and Clear filters restores every candidate.
  const search = page.getByRole('searchbox', { name: 'Search candidates' });
  await search.fill('no candidate is called this');
  await expect(page.getByText('No candidates match these filters.')).toBeVisible();
  await page.getByRole('button', { name: 'Clear filters', exact: true }).first().click();
  await expect(search).toHaveValue('');
  await expect(page.getByText(`${total} shown`, { exact: true })).toBeVisible();

  // The board lays the same candidates out by status.
  await page.getByRole('group', { name: 'Layout' }).getByRole('button', { name: 'Board' }).click();
  await expect(page.getByRole('group', { name: 'Layout' }).getByRole('button', { name: 'Board' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await expect(page.locator('tbody tr.row')).toHaveCount(0);
  await page.getByRole('group', { name: 'Layout' }).getByRole('button', { name: 'Table' }).click();

  // One candidate opens its record, and from there the study in the explorer.
  await search.fill(TRACKED);
  const row = page.locator('tbody tr.row').filter({ hasText: TRACKED });
  await expect(row).toHaveCount(1);
  // The accession cell holds a link to GEO; the modality cell opens the record.
  await row.getByRole('cell').nth(2).click();
  const record = page.getByRole('dialog', { name: new RegExp(TRACKED) });
  await expect(record).toBeVisible();
  await dialogOpened(record);
  await expect(record.getByText(`Already in HypoExplorer as ${SECOND_BULK_STUDY}`, { exact: false })).toBeVisible();
  await expectNoSidewaysOverflow(page);
  await record.getByRole('button', { name: 'Open in explorer →' }).click();
  await expect(page).toHaveURL(new RegExp(`#/dataset/${SECOND_BULK_STUDY}`));
  await expect(volcanoPlot(page)).toBeVisible({ timeout: DATA_TIMEOUT });
  await expectHealthy(page, problems);
});

test('the verification guide jumps to its sections and links each finding to its study', async ({ page }) => {
  const problems = watchForProblems(page);
  await page.goto('/#/verification', { waitUntil: 'domcontentloaded' });
  const coverage = page.getByRole('table', { name: 'Current quality-control coverage' });
  await expect(coverage.getByRole('row', { name: /^Passed [1-9]/ })).toBeVisible({ timeout: DATA_TIMEOUT });

  // Each column of the coverage table counts every registered study once.
  const counts = async (column: number) => {
    let sum = 0;
    for (const row of await coverage.getByRole('row').all()) {
      const cells = row.getByRole('cell');
      if ((await cells.count()) > column) sum += Number(await cells.nth(column).textContent());
    }
    return sum;
  };
  const studies = await counts(0);
  expect(studies).toBeGreaterThan(100);
  expect(await counts(1)).toBe(studies);
  expect(await counts(2)).toBe(studies);

  // The page's own contents move the reader to the section.
  const section = page.getByRole('region', { name: 'Unresolved author-review findings' });
  await page
    .getByRole('navigation', { name: 'On this page' })
    .getByRole('button', { name: 'Unresolved author-review findings', exact: true })
    .click();
  await expect(section.getByRole('heading', { level: 2 })).toBeInViewport();

  // The folded classifications open on request.
  const detailed = page.getByText('Detailed review classifications and coverage');
  await detailed.click();
  await expect(page.getByRole('table', { name: 'Detailed author-review coverage' })).toBeVisible();

  // A finding's accession opens that study's record in the library.
  const finding = section.getByRole('listitem').first().getByRole('link').first();
  const accession = (await finding.textContent()) ?? '';
  expect(accession).toMatch(/^GSE\d+$/);
  await finding.click();
  await expect(page).toHaveURL(/#\/library\/[a-z0-9_]+$/);
  await expect(page.getByRole('article').getByText(accession).first()).toBeVisible({ timeout: DATA_TIMEOUT });
  await expectNoSidewaysOverflow(page);
  await expectHealthy(page, problems);
});

test('the nomenclature table narrows to a symbol and an authority, and opens the gene', async ({ page }) => {
  // The page parses a 17 MB table.
  test.slow();
  const problems = watchForProblems(page);
  await page.goto('/#/nomenclature', { waitUntil: 'domcontentloaded' });
  const count = page.getByText(/^[\d,]+ of [1-9][\d,]* symbols/);
  await expect(count).toBeVisible({ timeout: 75_000 });
  const [, total] = await shownOf(count);

  await page.getByRole('searchbox', { name: 'Search nomenclature' }).fill('Pomc');
  await expect.poll(async () => (await shownOf(count))[0]).toBeLessThan(50);
  const matching = (await shownOf(count))[0];
  expect(matching).toBeGreaterThan(1);
  const rows = page.locator('tbody tr');
  await expect(rows).toHaveCount(matching);

  // One authority: every row left is that authority's, and the chip says it is on.
  const authority = page.getByRole('group', { name: 'Authority' }).getByRole('button', { name: 'MGI', exact: true });
  await authority.click();
  await expect(authority).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(async () => (await shownOf(count))[0]).toBeLessThan(matching);
  await expect(rows).toHaveCount((await shownOf(count))[0]);
  for (const cell of await rows.locator('td:nth-child(2)').allTextContents()) expect(cell).toMatch(/^MGI/);

  // Clear filters restores the whole table.
  await page.getByRole('button', { name: 'Clear filters', exact: true }).click();
  await expect.poll(async () => (await shownOf(count))[0]).toBe(total);
  await expect(authority).toHaveAttribute('aria-pressed', 'false');

  // A symbol opens its gene page.
  await page.getByRole('searchbox', { name: 'Search nomenclature' }).fill('Pomc');
  await expect.poll(async () => (await shownOf(count))[0]).toBe(matching);
  await rows.filter({ hasText: /^Pomc\s*MGI/ }).getByRole('button', { name: 'Pomc', exact: true }).click();
  await expect(page).toHaveURL(/#\/gene\/Pomc$/i);
  await expect(
    page.getByRole('region', { name: 'Differential expression across studies' }).getByRole('link', { name: 'Open →' }).first(),
  ).toBeVisible({ timeout: DATA_TIMEOUT });
  await expectNoSidewaysOverflow(page);
  await expectHealthy(page, problems);
});
