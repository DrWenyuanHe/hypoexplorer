import { readFileSync } from 'node:fs';
import { expect, type Locator, type Page } from '@playwright/test';
import * as XLSX from 'xlsx';
import {
  addGene,
  DATA_TIMEOUT,
  dialogOpened,
  expectHealthy,
  openPathwayTable,
  pathwayTotal,
  test,
  watchForProblems,
} from './support';
import { BULK_PATHWAYS, BULK_STUDY, COMPARE_POPULATIONS, COMPARE_STUDY } from './viewLinks';

type Row = Record<string, string | number>;

function rows(workbook: XLSX.WorkBook, sheet: string): Row[] {
  expect(workbook.SheetNames).toContain(sheet);
  return XLSX.utils.sheet_to_json<Row>(workbook.Sheets[sheet], { raw: true, defval: '' });
}

/** Click an export and read the file the browser actually saved. */
async function download(page: Page, button: Locator, problems: string[]) {
  try {
    // The first export of a session also fetches the QC ledger and xlsx chunks.
    const [file] = await Promise.all([
      page.waitForEvent('download', { timeout: DATA_TIMEOUT }),
      button.click(),
    ]);
    return { name: file.suggestedFilename(), bytes: readFileSync(await file.path()) };
  } catch (error) {
    // The app says why in an alert; without it this reads as a bare timeout.
    throw new Error(['No file was saved.', ...problems].join('\n'), { cause: error });
  }
}

/** Every sheet but the named data sheets: the provenance record, as one string. */
function provenance(workbook: XLSX.WorkBook, dataSheets: string[]): string {
  const sheets = workbook.SheetNames.filter((sheet) => !dataSheets.includes(sheet));
  expect(sheets.length, 'a provenance sheet').toBeGreaterThan(0);
  return JSON.stringify(sheets.map((sheet) => rows(workbook, sheet)));
}

/** Open Pomc's summary table and read the figures it shows. */
async function openSummary(page: Page) {
  await page.goto(`/#/dataset/${BULK_STUDY}`, { waitUntil: 'domcontentloaded' });
  await addGene(page, 'Pomc');
  await page.getByRole('button', { name: 'Summary table', exact: true }).click();
  const summary = page.getByRole('dialog', { name: /^Summary table/ });
  const cells = summary
    .getByRole('row')
    .filter({ has: page.getByRole('cell', { name: 'Pomc', exact: true }) })
    .getByRole('cell');
  await expect(cells.first()).toBeVisible();
  await dialogOpened(summary);
  // Columns: gene, logFC, P value, FDR.
  const [, logFC, , fdr] = await cells.allTextContents();
  return { summary, shown: { logFC, fdr } };
}

test('the CSV export holds the figures on screen and its provenance', async ({ page }) => {
  test.slow();
  const problems = watchForProblems(page);
  const { summary, shown } = await openSummary(page);
  const { name, bytes } = await download(
    page,
    summary.getByRole('button', { name: 'Download CSV', exact: true }),
    problems,
  );

  expect(name).toMatch(/\.csv$/);
  expect([...bytes.subarray(0, 3)], 'UTF-8 byte-order mark').toEqual([0xef, 0xbb, 0xbf]);
  const book = XLSX.read(bytes, { type: 'buffer', raw: true });
  const table = rows(book, book.SheetNames[0]);
  const pomc = table.find((row) => row.Gene === 'Pomc');
  expect(Number(pomc?.logFC).toFixed(3)).toBe(shown.logFC);
  expect(Number(pomc?.FDR).toFixed(3)).toBe(shown.fdr);
  expect(pomc?.DatasetID).toBe(BULK_STUDY);
  expect(pomc?.SourceAccession).toBe('GSE225038');
  // A long snapshot is split down its column; joined, it must parse.
  const metadata = JSON.parse(table.map((row) => row.ExportMetadataJSON).join(''));
  expect(metadata.exportKind).toBe('genes_summary');
  expect(metadata.evidence, 'the retained QC evidence is recorded').toBeTruthy();
  await expectHealthy(page, problems);
});

test('the Excel export opens with its data and metadata sheets', async ({ page }) => {
  test.slow();
  const problems = watchForProblems(page);
  const { summary, shown } = await openSummary(page);
  const { name, bytes } = await download(
    page,
    summary.getByRole('button', { name: 'Download Excel', exact: true }),
    problems,
  );

  expect(name).toMatch(/\.xlsx$/);
  const book = XLSX.read(bytes, { type: 'buffer' });
  const pomc = rows(book, 'Summary').find((row) => row.Gene === 'Pomc');
  expect(Number(pomc?.logFC).toFixed(3)).toBe(shown.logFC);
  // Seven libraries (3 Chow, 4 HFD) back this gene.
  expect(rows(book, 'RawValues')).toHaveLength(7);
  const metadataSheet = book.SheetNames.find((sheet) => !['Summary', 'RawValues'].includes(sheet));
  expect(JSON.stringify(rows(book, metadataSheet ?? 'Metadata'))).toContain(BULK_STUDY);
  await expectHealthy(page, problems);
});

test('the pathway table workbook holds every row the filters pass, in table order', async ({ page }) => {
  test.slow();
  const problems = watchForProblems(page);
  const { rows: tableRows, search } = await openPathwayTable(page, BULK_PATHWAYS);
  const all = await pathwayTotal(page);
  await search.fill('ribosom');
  await expect.poll(() => pathwayTotal(page)).toBeLessThan(all);
  const passing = await pathwayTotal(page);
  const first = await tableRows.nth(1).getByRole('cell').nth(1).textContent();

  const { name, bytes } = await download(
    page,
    page.getByRole('button', { name: 'Download Excel', exact: true }),
    problems,
  );
  expect(name).toMatch(/pathways_export.*\.xlsx$/);
  const book = XLSX.read(bytes, { type: 'buffer' });
  const pathways = rows(book, 'Pathways');
  expect(pathways).toHaveLength(passing);
  expect(pathways[0].Pathway).toBe(first);
  for (const row of pathways) expect(String(row.Pathway)).toMatch(/ribosom/i);
  // The record names the study and the search that chose the rows.
  const record = provenance(book, ['Pathways']);
  expect(record).toContain(BULK_STUDY);
  expect(record).toContain('ribosom');
  await expectHealthy(page, problems);
});

test('the pathway detail workbook holds the open pathway and its leading edge', async ({ page }) => {
  test.slow();
  const problems = watchForProblems(page);
  const { rows: tableRows } = await openPathwayTable(page, BULK_PATHWAYS);
  const pathway = (await tableRows.nth(1).getByRole('cell').nth(1).textContent()) ?? '';
  await tableRows.nth(1).click();
  const detail = page.getByRole('dialog', { name: `Pathway detail: ${pathway}` });
  const add = detail.getByRole('button', { name: /^\+ Add [1-9]\d* → Gene Explorer$/ });
  const leadingEdge = Number(/\d+/.exec((await add.textContent()) ?? '')?.[0]);
  await dialogOpened(detail);

  const { name, bytes } = await download(
    page,
    detail.getByRole('button', { name: 'Download Excel', exact: true }),
    problems,
  );
  expect(name).toMatch(/pathway_detail.*\.xlsx$/);
  const book = XLSX.read(bytes, { type: 'buffer' });
  const info = rows(book, 'PathwayInfo');
  expect(info).toHaveLength(1);
  expect(info[0].Pathway).toBe(pathway);
  expect(info[0].LeadingEdgeCount).toBe(leadingEdge);
  expect(rows(book, 'LeadingEdge')).toHaveLength(leadingEdge);
  expect(rows(book, 'RawCPM').length).toBeGreaterThan(0);
  expect(provenance(book, ['PathwayInfo', 'LeadingEdge', 'RawCPM'])).toContain(BULK_STUDY);
  await expectHealthy(page, problems);
});

test("Compare's data workbook holds each population's result and every sample", async ({ page }) => {
  test.slow();
  const problems = watchForProblems(page);
  await page.goto(
    `/#/dataset/${COMPARE_STUDY}/compare?pops=${COMPARE_POPULATIONS.join(',')}&genes=POMC`,
    { waitUntil: 'domcontentloaded' },
  );
  for (const population of COMPARE_POPULATIONS)
    await expect(
      page.getByRole('button', { name: new RegExp(`^Download POMC chart for ${population} `) }),
    ).toBeVisible({ timeout: DATA_TIMEOUT });

  // The summary table, folded until asked for, shows one row per population.
  const genes = page.getByRole('tabpanel', { name: 'Genes' });
  await genes.getByRole('button', { name: /^Compare summary / }).click();
  const shown: Record<string, number> = {};
  for (const population of COMPARE_POPULATIONS) {
    const cells = genes
      .getByRole('row')
      .filter({ has: page.getByRole('cell', { name: new RegExp(`^${population} `) }) })
      .getByRole('cell');
    // The row ends log2FC, p, FDR, stars; the gene's cell spans its populations'
    // rows, so only the first of them has it.
    shown[population] = Number((await cells.allTextContents()).at(-4));
  }

  await page.getByRole('button', { name: /^Download\b/ }).first().click();
  const { name, bytes } = await download(
    page,
    page
      .getByRole('menu', { name: 'Download comparison' })
      .getByRole('menuitem', { name: /^Data workbook \(Excel\)/ }),
    problems,
  );
  expect(name).toMatch(/\.xlsx$/);
  const book = XLSX.read(bytes, { type: 'buffer' });
  const summary = rows(book, 'Compare');
  expect(summary.map((row) => row.Population)).toEqual([...COMPARE_POPULATIONS]);
  for (const row of summary) {
    expect(row.Gene).toBe('POMC');
    expect(Number(row.logFC).toFixed(3)).toBe(shown[String(row.Population)].toFixed(3));
  }
  // Three Normal and three Obese libraries back each population.
  const values = rows(book, 'Values');
  for (const population of COMPARE_POPULATIONS)
    expect(values.filter((row) => row.Population === population)).toHaveLength(6);
  expect(provenance(book, ['Compare', 'Values'])).toContain(COMPARE_STUDY);
  await expectHealthy(page, problems);
});

test("Compare's pathway workbook holds the matrix on screen", async ({ page }) => {
  test.slow();
  const problems = watchForProblems(page);
  await page.goto(
    `/#/dataset/${COMPARE_STUDY}/compare/pathways?pops=${COMPARE_POPULATIONS.join(',')}`,
    { waitUntil: 'domcontentloaded' },
  );
  const matrix = page.getByRole('tabpanel', { name: 'Pathways' });
  for (const population of COMPARE_POPULATIONS)
    await expect(
      matrix.getByRole('columnheader', { name: `${population} NES`, exact: true }),
    ).toBeVisible({ timeout: DATA_TIMEOUT });
  const all = await pathwayTotal(matrix);
  await matrix.getByRole('searchbox', { name: 'Search pathways' }).fill('ribosom');
  await expect.poll(() => pathwayTotal(matrix)).toBeLessThan(all);
  const passing = await pathwayTotal(matrix);

  const { name, bytes } = await download(
    page,
    matrix.getByRole('button', { name: 'Download Excel', exact: true }),
    problems,
  );
  expect(name).toMatch(/pathway_compare.*\.xlsx$/);
  const book = XLSX.read(bytes, { type: 'buffer' });
  const compared = rows(book, 'PathwayCompare');
  expect(compared).toHaveLength(passing);
  // Every column asked for is in the file: none was held out unread.
  const record = provenance(book, ['PathwayCompare']);
  expect(record).toContain(COMPARE_STUDY);
  expect(record).not.toContain('columnsNotInMatrix');
  for (const population of COMPARE_POPULATIONS)
    expect(compared[0]).toHaveProperty(`${population}_NES`);
  await expectHealthy(page, problems);
});

test("Compare's leading-edge workbook holds the open pathway's leading edge", async ({ page }) => {
  test.slow();
  const problems = watchForProblems(page);
  await page.goto(
    `/#/dataset/${COMPARE_STUDY}/compare/pathways?pops=${COMPARE_POPULATIONS.join(',')}`,
    { waitUntil: 'domcontentloaded' },
  );
  const matrix = page.getByRole('tabpanel', { name: 'Pathways' });
  await expect(
    matrix.getByRole('columnheader', { name: `${COMPARE_POPULATIONS[0]} NES`, exact: true }),
  ).toBeVisible({ timeout: DATA_TIMEOUT });
  const first = matrix.getByRole('row').nth(1);
  // The name cell starts with its row's disclosure chevron.
  const pathway = ((await first.getByRole('cell').first().textContent()) ?? '').replace(/^▾\s*/, '');
  expect(pathway).toMatch(/^[A-Z0-9_]+$/);
  await first.click();
  // The detail opens as the row after the pathway's own.
  const detail = matrix.getByRole('cell').filter({ has: page.getByRole('tablist', { name: 'Leading-edge view' }) });
  const heading = detail.getByText(/^Leading-edge genes \(\d+\)$/);
  await expect(heading).toBeVisible({ timeout: DATA_TIMEOUT });
  const leadingEdge = Number(/\((\d+)\)/.exec((await heading.textContent()) ?? '')?.[1]);

  const { name, bytes } = await download(
    page,
    detail.getByRole('button', { name: 'Download Excel', exact: true }),
    problems,
  );
  expect(name).toMatch(/compare_leadingedge.*\.xlsx$/);
  const book = XLSX.read(bytes, { type: 'buffer' });
  expect(rows(book, 'LeadingEdgeGenes')).toHaveLength(leadingEdge);
  expect(rows(book, 'RawValues').length).toBeGreaterThan(0);
  const record = provenance(book, ['LeadingEdgeGenes', 'RawValues']);
  expect(record).toContain(COMPARE_STUDY);
  expect(record).toContain(pathway);
  await expectHealthy(page, problems);
});

/**
 * The files in a ZIP archive, by path. The app writes stored entries with their
 * sizes in each local header (src/utils/zip.ts), so the headers are walked in turn.
 */
function zipEntries(bytes: Buffer): Map<string, Uint8Array> {
  const files = new Map<string, Uint8Array>();
  let at = 0;
  while (bytes.readUInt32LE(at) === 0x04034b50) {
    expect(bytes.readUInt16LE(at + 8), 'a stored entry').toBe(0);
    const size = bytes.readUInt32LE(at + 18);
    const nameLength = bytes.readUInt16LE(at + 26);
    const start = at + 30 + nameLength + bytes.readUInt16LE(at + 28);
    files.set(bytes.toString('utf8', at + 30, at + 30 + nameLength), bytes.subarray(start, start + size));
    at = start + size;
  }
  // The central directory follows the last entry.
  expect(bytes.readUInt32LE(at)).toBe(0x02014b50);
  return files;
}

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

test("Compare's figures download as one image and as a ZIP of each chart", async ({ page }) => {
  test.slow();
  const problems = watchForProblems(page);
  await page.goto(
    `/#/dataset/${COMPARE_STUDY}/compare?pops=${COMPARE_POPULATIONS.join(',')}&genes=POMC`,
    { waitUntil: 'domcontentloaded' },
  );
  for (const population of COMPARE_POPULATIONS)
    await expect(
      page.getByRole('button', { name: new RegExp(`^Download POMC chart for ${population} `) }),
    ).toBeVisible({ timeout: DATA_TIMEOUT });
  // After a download the trigger reads "✓ Downloaded" for a moment.
  const trigger = page.getByRole('button', { name: /^(Download|✓ Downloaded)$/ });
  const menu = page.getByRole('menu', { name: 'Download comparison' });
  const menuItem = async (item: RegExp) => {
    await trigger.click();
    await expect(menu).toBeVisible();
    return menu.getByRole('menuitem', { name: item });
  };

  const image = await download(page, await menuItem(/^All charts in one image \(PNG\)/), problems);
  expect(image.name).toMatch(/\.png$/);
  expect([...image.bytes.subarray(0, 8)]).toEqual(PNG_SIGNATURE);

  for (const format of ['svg', 'png'] as const) {
    const zip = await download(
      page,
      await menuItem(new RegExp(`^Individual charts \\(ZIP of ${format.toUpperCase()}\\)`)),
      problems,
    );
    expect(zip.name).toMatch(/bar_charts.*\.zip$/);
    const files = zipEntries(zip.bytes);
    // One chart per population, in the gene's folder, and the provenance beside them.
    const charts = [...files.keys()].filter((path) => path.endsWith(`.${format}`));
    expect(charts).toHaveLength(COMPARE_POPULATIONS.length);
    for (const path of charts) expect(path).toMatch(/^POMC\//);
    for (const population of COMPARE_POPULATIONS)
      expect(charts.some((path) => path.includes(population))).toBe(true);
    const chart = files.get(charts[0]) ?? new Uint8Array();
    if (format === 'png') expect([...chart.subarray(0, 8)]).toEqual(PNG_SIGNATURE);
    else expect(new TextDecoder().decode(chart)).toMatch(/<svg[\s\S]*<\/svg>\s*$/);
    const metadata = JSON.parse(new TextDecoder().decode(files.get('metadata.json')));
    expect(JSON.stringify(metadata)).toContain(COMPARE_STUDY);
  }
  await expectHealthy(page, problems);
});

test("a gene page's survey downloads the sources and region it shows", async ({ page }) => {
  test.slow();
  const problems = watchForProblems(page);
  await page.goto('/#/gene/POMC', { waitUntil: 'domcontentloaded' });
  const expressed = page.getByRole('region', { name: 'Where POMC is expressed' });
  await expect(expressed).toBeVisible({ timeout: DATA_TIMEOUT });
  await expressed.getByRole('button', { name: 'Every source group', exact: true }).click();
  const full = expressed.getByRole('region', { name: /^NeuroSeq sorted populations POMC in each cohort and sample/ });
  const selected = full.getByRole('status').filter({ hasText: /source records? selected$/ });
  await expect(selected).toHaveText(/^[1-9]\d* source records? selected$/, { timeout: DATA_TIMEOUT });
  await full.getByRole('combobox', { name: 'Anatomical region' }).selectOption({ label: 'ARC' });
  await expect(selected).toHaveText(/^[1-9]\d* source records? selected$/);
  const records = Number(/\d+/.exec((await selected.textContent()) ?? '')?.[0]);
  const format = full.getByRole('combobox', { name: 'Download format' });

  const read = async (label: RegExp) => {
    const option = (await format.locator('option').allTextContents()).find((text) => label.test(text));
    expect(option, `a ${label} download format`).toBeTruthy();
    await format.selectOption({ label: option ?? '' });
    const { name, bytes } = await download(
      page,
      full.getByRole('button', { name: 'Download CSV', exact: true }),
      problems,
    );
    expect(name).toMatch(/^expression.*\.csv$/);
    const book = XLSX.read(bytes, { type: 'buffer', raw: true });
    return rows(book, book.SheetNames[0]);
  };

  const samples = await read(/^Sample values · CSV$/);
  expect(new Set(samples.map((row) => row.source_id)).size).toBe(records);
  for (const row of samples) expect(row.region).toBe('ARC');
  expect(samples.filter((row) => row.value !== '').length).toBeGreaterThan(records);

  const cohorts = await read(/^Cohort (means|values) · CSV$/);
  expect(new Set(cohorts.map((row) => row.source_id)).size).toBe(records);
  expect(cohorts.length).toBeLessThan(samples.length);
  await expectHealthy(page, problems);
});

test('the nomenclature workbook holds every row the search passes', async ({ page }) => {
  // The page parses a 17 MB table.
  test.slow();
  const problems = watchForProblems(page);
  await page.goto('/#/nomenclature', { waitUntil: 'domcontentloaded' });
  const count = page.getByText(/^[\d,]+ of [1-9][\d,]* symbols/);
  await expect(count).toBeVisible({ timeout: 75_000 });
  await page.getByRole('searchbox', { name: 'Search nomenclature' }).fill('Pomc');
  await expect(count).toHaveText(/^[1-9]\d? of /);
  const matching = Number(/^\d+/.exec((await count.textContent()) ?? '')?.[0]);

  const { name, bytes } = await download(
    page,
    page.getByRole('button', { name: 'Download Excel', exact: true }),
    problems,
  );
  expect(name).toMatch(/gene_nomenclature.*\.xlsx$/);
  const table = rows(XLSX.read(bytes, { type: 'buffer' }), 'Nomenclature');
  expect(table).toHaveLength(matching);
  expect(table.some((row) => row.Symbol === 'Pomc' && row.Authority === 'MGI')).toBe(true);
  await expectHealthy(page, problems);
});
