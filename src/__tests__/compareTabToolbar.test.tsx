import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, within, waitFor, act } from '@testing-library/react';
import { CompareTab } from '../compare/CompareTab';
import { getActiveContrast } from '../data/contrasts';
import { _resetTrackCache } from '../data/loadTrack';
import { _resetBundleCache, _setBundleTransport, type BundleOutcome } from '../data/bundleSource';
import { makePopData, MULTICONTRAST_DATASET_FIXTURE as DS, MULTICONTRAST_TRACK_FIXTURE as FIXTURE } from './fixtures';

// The Compare tab's status rows and download menu. With the whole macaque
// atlas selected the loading row used to list sixty ids on one line, sixty
// failures meant sixty alert rows, and the only download was an 11px "Export
// Excel" in the table footer. Now: a count while loading, one folded alert past
// three failures, and a Download menu whose choices stay disabled (and say
// why) until every selected population has loaded.

let release: Array<() => void>;
let hold: boolean;

beforeEach(() => {
  release = [];
  hold = false;
  _resetBundleCache();
  _resetTrackCache();
  _setBundleTransport(async (url): Promise<BundleOutcome> => {
    const ok = url.endsWith('/track_whole.js') || url.endsWith('/track_other_population.js');
    if (hold) await new Promise<void>((resolve) => release.push(resolve));
    return ok ? { status: 'ok', value: { ...FIXTURE } } : { status: 'load-failed' };
  });
});
afterEach(() => { cleanup(); _setBundleTransport(null); _resetBundleCache(); _resetTrackCache(); });

function renderCompare(pops: string[]) {
  return render(<CompareTab meta={null} dataset={DS} contrast={getActiveContrast(DS)} defaultPops={pops} />);
}

function selectGene(gene: string) {
  const input = screen.getByPlaceholderText(/Search gene/i);
  fireEvent.change(input, { target: { value: gene } });
  fireEvent.keyDown(input, { key: 'Enter' });
}

function openDownloadMenu() {
  fireEvent.click(screen.getByRole('button', { name: 'Download' }));
  return screen.getByRole('menu', { name: 'Download comparison' });
}

describe('CompareTab — loading and failure rows', () => {
  it('summarises loading populations as a count, not a list of ids', async () => {
    hold = true;
    renderCompare(['whole', 'other_population']);
    const line = await screen.findByText('Loading 2 of 2 tracks…');
    expect(screen.queryByText(/Loading whole/)).toBeNull();
    // The line has a place of its own beside Download, kept whether or not it
    // is showing, so the strip does not change width when the load ends.
    const slot = line.closest('span[style*="min-width"]') as HTMLElement;
    expect(slot.style.minWidth).toBe('196px');

    await act(async () => { for (const r of release) r(); });
    await waitFor(() => expect(screen.queryByText(/Loading \d+ of/)).toBeNull());
    expect(slot.isConnected).toBe(true);
    expect(slot.style.minWidth).toBe('196px');
    expect(slot.textContent).toBe('');
  });

  it('folds more than three failures into one alert with Retry all', async () => {
    renderCompare(['whole', 'missing_a', 'missing_b', 'missing_c', 'missing_d']);
    const alert = await screen.findByRole('alert');
    expect(screen.getAllByRole('alert')).toHaveLength(1);
    expect(alert.textContent).toMatch(/Could not load 4 of 5 tracks/);
    expect(within(alert).getByRole('button', { name: 'Try all again' })).toBeTruthy();
    // The disclosure names each one, each with its own Try again. Its summary
    // says what it lists, and turns the shared chevron rather than the
    // browser's own marker.
    const summary = within(alert).getByText('Show the 4 that failed');
    expect(summary.tagName).toBe('SUMMARY');
    expect(summary.className).toContain('disclosure-summary');
    expect(summary.querySelector('.motion-chevron')).toBeTruthy();
    expect(within(alert).getByRole('button', { name: 'Try loading missing_c again' })).toBeTruthy();
  });
});

const DOWNLOAD_ITEMS = [
  /Data workbook \(Excel\)/, /Summary \(CSV\)/, /Per-sample values \(CSV\)/,
  /All charts in one image \(PNG\)/, /Individual charts \(ZIP of PNG\)/, /Individual charts \(ZIP of SVG\)/,
];

describe('CompareTab — download menu', () => {
  it('offers data and figure downloads, disabled until every population has loaded', async () => {
    hold = true;
    renderCompare(['whole', 'other_population']);
    await screen.findByText('Loading 2 of 2 tracks…');

    const menu = openDownloadMenu();
    const excel = within(menu).getByRole('menuitem', { name: /Data workbook \(Excel\)/ });
    const items = DOWNLOAD_ITEMS.map((name) => within(menu).getByRole('menuitem', { name }));
    for (const item of items) expect(item).toBeDisabled();
    expect(within(menu).getByRole('note').textContent).toMatch(/once every selected track has loaded \(0 of 2 loaded\)/);
    // Each choice says what the file holds.
    expect(excel.textContent).toMatch(/One row per gene × population/);
    expect(excel.textContent).toMatch(/Values sheet/);

    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('menu')).toBeNull();

    await act(async () => { for (const r of release) r(); });
    await waitFor(() => expect(screen.queryByText(/Loading \d+ of/)).toBeNull());

    // Loaded but no gene yet: still disabled, for that reason.
    let open = openDownloadMenu();
    expect(within(open).getByRole('note').textContent).toMatch(/Add a gene/);
    expect(within(open).getByRole('menuitem', { name: /Data workbook \(Excel\)/ })).toBeDisabled();
    fireEvent.keyDown(document, { key: 'Escape' });

    selectGene('IGFBP2');
    open = openDownloadMenu();
    expect(within(open).queryByRole('note')).toBeNull();
    for (const name of DOWNLOAD_ITEMS) {
      expect(within(open).getByRole('menuitem', { name })).not.toBeDisabled();
    }
  });

  it('moves the export out of the summary table and gives each chart row a PNG download', async () => {
    renderCompare(['whole', 'other_population']);
    await waitFor(() => expect(screen.queryByText(/Loading \d+ of/)).toBeNull());
    selectGene('IGFBP2');
    expect(screen.queryByRole('button', { name: 'Download Excel' })).toBeNull();
    // "Download PNG", with what it holds in its title.
    expect(screen.getByRole('button', { name: 'Download PNG' }).getAttribute('title')).toMatch(/every IGFBP2 chart/);
    // The summary table starts folded, says how much it holds, and opens on request.
    const toggle = screen.getByRole('button', { name: /Compare summary/ });
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(toggle.textContent).toMatch(/2 rows \(1 gene × 2\)/);
    expect(screen.queryByRole('table')).toBeNull();
    fireEvent.click(toggle);
    expect(screen.getByRole('button', { name: /Compare summary/ }).getAttribute('aria-expanded')).toBe('true');
    expect(screen.getByRole('table')).toBeTruthy();
  });

  it('lists the summary down the page: one row per gene × population', async () => {
    renderCompare(['whole', 'other_population']);
    await waitFor(() => expect(screen.queryByText(/Loading \d+ of/)).toBeNull());
    selectGene('IGFBP2');
    fireEvent.click(screen.getByRole('button', { name: /Compare summary/ }));
    const table = screen.getByRole('table');
    const headers = within(table).getAllByRole('columnheader').map((th) => th.textContent);
    expect(headers).toEqual(['Gene', 'Track', 'log₂FC', 'p', 'FDR', 'Stars']);
    // A header row, then one row per population — not four cells per population across.
    const rows = within(table).getAllByRole('row');
    expect(rows).toHaveLength(3);
    expect(rows[1].textContent).toMatch(/^IGFBP2whole/);
    expect(rows[2].textContent).toMatch(/^other_population/);
  });
});


describe('chartSvgMarkup — standalone SVG of one chart tile', () => {
  it('captions the chart, embeds provenance, and leaves no unresolvable CSS variables', async () => {
    const { chartSvgMarkup } = await import('../compare/compareFigureExport');
    const { FONT_MONO } = await import('../styles/constants');
    const tile = document.createElement('div');
    tile.innerHTML = `
      <div data-export-ignore=""><button><svg width="12" height="12"><path d="M0 0"/></svg></button></div>
      <svg class="recharts-surface" width="220" height="200">
        <text font-family="var(--font-sans)" fill="var(--text-primary, #222)">Normal</text>
        <rect width="10" height="40" fill="#4C78A8"/>
      </svg>`;
    document.body.appendChild(tile);
    const markup = chartSvgMarkup(tile, { title: 'IGFBP2', subtitle: 'whole · mean ± SEM' }, { exportKind: 'compare' })!;
    tile.remove();

    expect(markup).toMatch(/^<\?xml/);
    expect(markup).toContain('IGFBP2');
    expect(markup).toContain(`font-family="${FONT_MONO}"`);
    expect(markup).toContain('<metadata>{"exportKind":"compare"}</metadata>');
    expect(markup).not.toContain('var(');
    // The plot svg, not the icon in the ignored button.
    expect(markup).toContain('width="220"');
    expect(markup).not.toContain('width="12"');
  });

  it('wraps a caption line wider than the chart, and leaves room for it', async () => {
    const { chartSvgMarkup } = await import('../compare/compareFigureExport');
    const tile = document.createElement('div');
    tile.innerHTML = '<svg class="recharts-surface" width="220" height="200"><rect width="10" height="40"/></svg>';
    const study = 'Mouse arcuate nucleus, high-fat diet (Ritter and Grobe, single nuclei)';
    const drawn = (subtitle: string[]) => {
      const markup = chartSvgMarkup(tile, { title: 'POMC', subtitle }, {})!;
      return {
        lines: [...markup.matchAll(/<text [^>]*>([^<]*)<\/text>/g)].map((m) => m[1]),
        height: Number(/height="(\d+)"/.exec(markup)?.[1]),
      };
    };
    const short = drawn(['e9']);
    const long = drawn(['e9', study]);
    expect(short.lines).toEqual(['POMC', 'e9']);
    // Every word of it, over more than one line, each line adding to the height.
    expect(long.lines.length).toBeGreaterThan(3);
    expect(long.lines.slice(2).join(' ')).toBe(study);
    expect(long.height - short.height).toBe(16 * (long.lines.length - 2));
  });
});

describe('chartTileExport — what a saved chart says it shows', () => {
  it('names the study and the unit as plotted, and the scale in the file name once it changed the values', async () => {
    const { chartTileExport } = await import('../compare/compareFigureExport');
    const pd = makePopData({ dataset: DS, expressionUnit: 'CPM' });
    const at = (chartScale: 'native' | 'linear' | 'log2', of = pd) => {
      const { filename, caption } = chartTileExport({ pd: of, gene: 'POMC', label: 'whole', pValue: 0.042, chartScale });
      return { file: filename('png'), subtitle: caption.subtitle };
    };
    expect(at('native').subtitle).toEqual(['whole', DS.name, 'CPM', 'mean ± SEM · P = 0.042']);
    expect(at('log2').subtitle).toEqual(['whole', DS.name, 'log2(CPM + 1)', 'mean ± SEM · P = 0.042']);
    expect(at('native').file).toMatch(/_POMC_bar_chart\.png$/);
    expect(at('log2').file).toMatch(/_POMC_bar_chart_log2\.png$/);
    // CPM is linear already: the same chart, under the same name.
    expect(at('linear').file).toBe(at('native').file);
    // A unit that cannot leave its log is drawn, and named, as deposited.
    const opaque = makePopData({ dataset: DS, expressionUnit: 'log2-normalized' });
    expect(at('linear', opaque).file).toBe(at('native').file);
    expect(at('linear', opaque).subtitle).toEqual(at('native', opaque).subtitle);
  });
});
