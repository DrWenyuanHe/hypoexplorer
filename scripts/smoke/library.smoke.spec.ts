import { expect, type Locator } from '@playwright/test';
import {
  DATA_TIMEOUT,
  expectHealthy,
  expectNoSidewaysOverflow,
  test,
  volcanoPlot,
  watchForProblems,
} from './support';
import { BULK_STUDY } from './viewLinks';

/** Wait for a menu's entrance to end. Playwright scrolls a control that is still
 *  moving into view before it clicks, and the library closes a menu when the page scrolls. */
const settled = (menu: Locator) =>
  menu.evaluate((box) =>
    Promise.all(
      box
        .getAnimations({ subtree: true })
        .filter((animation) => animation.effect?.getComputedTiming().endTime !== Infinity)
        .map((animation) => animation.finished.catch(() => undefined)),
    ),
  );

test('library filters narrow the studies, and Clear filters brings them back', async ({ page }) => {
  test.slow();
  const problems = watchForProblems(page);
  await page.goto('/#/library', { waitUntil: 'domcontentloaded' });
  const bar = page.getByRole('region', { name: 'Filter studies' });
  const shown = bar.getByText(/ of \d+ studies$/);
  // Every study is listed before a filter is set.
  await expect(shown).toHaveText(/^(\d+) of \1 studies$/, { timeout: DATA_TIMEOUT });
  const all = /^\d+/.exec((await shown.textContent()) ?? '')?.[0];
  // The registry lists the studies at once. The list is marked busy until the
  // catalog's measured counts arrive, and a menu opened before then is redrawn.
  await expect(page.locator('[data-view-scroller]')).not.toHaveAttribute('aria-busy', 'true', {
    timeout: DATA_TIMEOUT,
  });

  // A facet value says how many studies it holds, and leaves that many.
  await bar.getByRole('button', { name: /^(Filter|Add filter)$/ }).click();
  const facets = bar.getByRole('dialog', { name: 'Add filter' });
  await settled(facets);
  await facets.getByRole('button', { name: 'Region', exact: true }).click();
  const values = bar.getByRole('dialog', { name: 'Filter by Region' });
  const value = values.getByRole('button', { name: / [1-9]\d*$/ }).first();
  const held = /(\d+)$/.exec((await value.textContent()) ?? '')?.[1];
  expect(Number(held)).toBeLessThan(Number(all));
  await value.click();
  await expect(value).toHaveAttribute('aria-pressed', 'true');
  await expect(shown).toHaveText(`${held} of ${all} studies`);
  await page.keyboard.press('Escape');
  await expect(values).toBeHidden();

  await bar.getByRole('button', { name: 'Clear filters', exact: true }).click();
  await expect(shown).toHaveText(`${all} of ${all} studies`);

  // A search that matches nothing says so, and offers the same way back.
  const search = page.getByRole('searchbox', { name: 'Search studies' });
  await search.fill('no study is named this');
  await expect(shown).toHaveText(`0 of ${all} studies`);
  const empty = page.getByRole('main');
  await expect(empty.getByText('No studies match these filters.')).toBeVisible();
  await empty.getByRole('button', { name: 'Clear filters', exact: true }).last().click();
  await expect(shown).toHaveText(`${all} of ${all} studies`);
  await expect(search).toHaveValue('');
  await expectHealthy(page, problems);
});

test('a study found in the library opens its record, and from there the explorer', async ({ page }) => {
  test.slow();
  const problems = watchForProblems(page);
  await page.goto('/#/library', { waitUntil: 'domcontentloaded' });
  await page.getByRole('searchbox', { name: 'Search studies' }).fill('GSE225038');
  await expect(
    page.getByRole('region', { name: 'Filter studies' }).getByText(/ of \d+ studies$/),
  ).toHaveText(/^1 of /, { timeout: DATA_TIMEOUT });
  await page.getByRole('main').getByRole('button', { name: /^Mouse arcuate nucleus \(bulk RNA-seq\)/ }).first().click();

  // The record has its own link, and says what the study found and how far it is verified.
  await expect(page).toHaveURL(new RegExp(`#/library/${BULK_STUDY}$`));
  const record = page.getByRole('article', { name: 'Mouse arcuate nucleus (bulk RNA-seq)' });
  await expect(record.getByRole('region', { name: 'Verification summary' })).toBeVisible();
  await record.getByRole('button', { name: 'Show volcano plot', exact: true }).click();
  await expect(volcanoPlot(page)).toBeVisible({ timeout: DATA_TIMEOUT });
  const sections = record.getByRole('tablist', { name: 'Study record sections' });
  await sections.getByRole('tab', { name: 'Verification', exact: true }).click();
  await expect(sections.getByRole('tab', { name: 'Verification', exact: true })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await expect(page.getByText(/This (view|page) stopped working/)).toHaveCount(0);
  await expectNoSidewaysOverflow(page);

  await record.getByRole('button', { name: /^Open in explorer/ }).click();
  await expect(page).toHaveURL(new RegExp(`#/dataset/${BULK_STUDY}(?:[/?]|$)`));
  await expect(volcanoPlot(page)).toBeVisible({ timeout: DATA_TIMEOUT });
  await expectHealthy(page, problems);
});
