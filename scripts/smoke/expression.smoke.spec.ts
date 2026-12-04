import { expect, type Locator, test } from '@playwright/test';
import {
  DATA_TIMEOUT,
  expectHealthy,
  expectNoSidewaysOverflow,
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
  // The NeuroSeq lane ranks the gene's own neurons first.
  await expect(
    expressed.getByRole('list', { name: /^Highest mean expression of Pomc/ }).getByRole('listitem').first(),
  ).toHaveText(/^ARC POMC\s*[1-9]/, { timeout: DATA_TIMEOUT });

  // A lane opens every one of its source groups in place, with the survey's filters.
  const every = expressed.getByRole('button', { name: 'Every source group', exact: true });
  await every.click();
  await expect(every).toHaveAttribute('aria-expanded', 'true');
  const full = expressed.getByRole('region', {
    name: /^NeuroSeq sorted populations POMC in each cohort and sample/,
  });
  const selected = full.getByRole('status').filter({ hasText: /source records selected$/ });
  await expect(selected).toHaveText(/^[1-9]\d* source records selected$/, { timeout: DATA_TIMEOUT });
  const all = await leadingCount(selected);
  await full.getByRole('combobox', { name: 'Anatomical region' }).selectOption({ label: 'ARC' });
  await expect.poll(() => leadingCount(selected)).toBeLessThan(all);
  expect(await leadingCount(selected)).toBeGreaterThan(0);

  const display = full.getByRole('group', { name: 'Result display' });
  await display.getByRole('button', { name: 'Gene matrix', exact: true }).click();
  await expect(display.getByRole('button', { name: 'Gene matrix', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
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
