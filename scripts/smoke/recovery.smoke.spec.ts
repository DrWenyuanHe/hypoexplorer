import { expect, type Page } from '@playwright/test';
import { DATA_TIMEOUT, refuseUntilReleased, test, volcanoPlot } from './support';
import { BULK_STUDY, COMPARE_POPULATIONS, COMPARE_STUDY } from './viewLinks';

// A data file that does not arrive is said so where it was expected, the rest
// of the page stays usable, and the retry beside the message loads it.

/** Nothing crashed: the message is the app's own, not an error boundary's. */
function watchForCrashes(page: Page) {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  return async () => {
    await expect(page.getByText(/This (view|page) stopped working/)).toHaveCount(0);
    expect(errors).toEqual([]);
  };
}

test('a study whose track does not arrive says so, and loads on Try again', async ({ page }) => {
  test.slow();
  const expectNoCrash = watchForCrashes(page);
  const release = await refuseUntilReleased(page, new RegExp(`/datasets/${BULK_STUDY}/(?:[a-f0-9]{16}/)?track_`));
  await page.goto(`/#/dataset/${BULK_STUDY}`, { waitUntil: 'domcontentloaded' });

  const explorer = page.getByRole('tabpanel', { name: 'Gene Explorer' });
  await expect(explorer.getByText(/^Could not load this track\./)).toBeVisible({
    timeout: DATA_TIMEOUT,
  });
  await expect(page.getByRole('alert').filter({ hasText: /^Could not load / })).toBeVisible();
  await expect(volcanoPlot(page)).toHaveCount(0);
  await expectNoCrash();

  release();
  await explorer.getByRole('button', { name: 'Try again', exact: true }).click();
  await expect(volcanoPlot(page)).toBeVisible({ timeout: DATA_TIMEOUT });
  await expect(page.getByRole('alert')).toHaveCount(0);
  await expectNoCrash();
});

test('a Compare population that does not arrive is named, and loads on Try again', async ({
  page,
}) => {
  test.slow();
  const expectNoCrash = watchForCrashes(page);
  const [lost, kept] = COMPARE_POPULATIONS;
  const chart = (population: string) =>
    page.getByRole('button', { name: new RegExp(`^Download POMC chart for ${population} `) });
  const release = await refuseUntilReleased(
    page,
    new RegExp(`/datasets/${COMPARE_STUDY}/(?:[a-f0-9]{16}/)?track_${lost}\\.`),
  );
  await page.goto(
    `/#/dataset/${COMPARE_STUDY}/compare?pops=${COMPARE_POPULATIONS.join(',')}&genes=POMC`,
    { waitUntil: 'domcontentloaded' },
  );

  // The population that failed is named; the one that loaded keeps its chart.
  const failed = page.getByRole('alert').filter({ hasText: `Could not load ${lost}` });
  await expect(failed).toBeVisible({ timeout: DATA_TIMEOUT });
  await expect(chart(kept)).toBeVisible({ timeout: DATA_TIMEOUT });
  // The refusal is immediate; the alert says the others are shown once one is.
  await expect(failed).toContainText('The other populations are shown.');
  await expect(chart(lost)).toHaveCount(0);
  await expectNoCrash();

  release();
  await failed.getByRole('button', { name: `Try loading ${lost} again`, exact: true }).click();
  await expect(chart(lost)).toBeVisible({ timeout: DATA_TIMEOUT });
  await expect(failed).toHaveCount(0);
  await expectNoCrash();
});
