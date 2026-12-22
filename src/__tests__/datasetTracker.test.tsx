import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, it, expect, beforeAll, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import App from '../App';
import { preloadAppViews } from '../appViews';
import { buildRegistry, integrationFor, trimRecord } from '../../scripts/lib/trackerIntegration.mjs';
import { loadReviews } from '../dataset-tracker/reviewStore';
import { DEFAULT_TRACKER_FILTERS, filterAndSort, modelGroup, statusOf, totalN } from '../dataset-tracker/trackerLogic';
import { TrackerTable } from '../dataset-tracker/TrackerTable';
import { TrackerBoard } from '../dataset-tracker/TrackerBoard';
import { TrackerDetail } from '../dataset-tracker/TrackerDetail';
import type { TrackerRow } from '../types';

// App's views are separate chunks (src/appViews.tsx); load them first so every
// render below is synchronous.
beforeAll(() => preloadAppViews());
// The tracker remembers its filters for the tab; each test starts fresh.
afterEach(() => { try { window.sessionStorage.clear(); } catch { /* no storage */ } });

describe('tracker.css', () => {
  const css = readFileSync(resolve(process.cwd(), 'src/dataset-tracker/tracker.css'), 'utf8');

  it('keeps the candidate table\'s cell rules off the study details', () => {
    // The dialog is drawn inside .tracker-root: a rule on every cell there put
    // its long design notes on one line, three dialogs wide.
    expect(css).not.toMatch(/\.tracker-root (table|th|td)\s*[,{]/);
  });

  it('writes status words at 4.5:1 or better on the panel and on a hovered row', () => {
    const luminance = (hex: string) => {
      const [r, g, b] = [1, 3, 5].map((i) => Number.parseInt(hex.slice(i, i + 2), 16) / 255)
        .map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    const tokens = [...css.matchAll(/--t-([a-z]+)-text:\s*(#[0-9a-f]{6})/g)];
    expect(tokens.map(([, name]) => name)).toEqual(['new', 'reviewed', 'pipeline', 'added', 'rejected', 'integ']);
    for (const [, name, hex] of tokens) {
      for (const ground of ['#ffffff', '#f4f1ed']) {
        const ratio = (luminance(ground) + 0.05) / (luminance(hex) + 0.05);
        expect(ratio, `${name} on ${ground}`).toBeGreaterThanOrEqual(4.5);
      }
    }
  });
});

// The matcher that decides which candidates are already in the explorer. Two
// tiers: a shared accession/BioProject means the SAME dataset (integrated); only
// a shared DOI/PMID means the same PAPER (a different series — not integrated).
describe('tracker integration matcher', () => {
  const registry = buildRegistry(
    [
      {
        id: 'mouse_arc_hfd_gse225038',
        name: 'Mouse arcuate',
        geo: 'GSE225038',
        doi: '',
        citation: 'Ritter & Grobe (GSE225038, PMID 38145289)',
      },
    ],
    { mouse_arc_hfd_gse225038: { accessions: ['PRJNA933607'], pmids: ['38145289'] } },
  );

  it('treats a shared GEO accession as the same dataset (integrated)', () => {
    const m = integrationFor({ shortAcc: 'GSE225038', links: {} }, registry);
    expect(m?.tier).toBe('dataset');
  });

  it('treats a shared BioProject as the same dataset (integrated)', () => {
    const m = integrationFor(
      { shortAcc: 'GSE999999', links: { bioproject: 'PRJNA933607' } },
      registry,
    );
    expect(m?.tier).toBe('dataset');
  });

  it('treats a PMID-only match as the same publication, NOT integrated', () => {
    const m = integrationFor({ shortAcc: 'GSE224716', links: { pmid: '38145289' } }, registry);
    expect(m?.tier).toBe('publication');
  });

  it('returns null for an unrelated record', () => {
    expect(
      integrationFor({ shortAcc: 'GSE111111', links: { pmid: '12345678' } }, registry),
    ).toBeNull();
  });
});

// The texts below are the catalog's own.
describe('totalN (table sample count)', () => {
  it('reads the total a record opens with', () => {
    const text = (n: string | number) => totalN(n)?.text;
    expect(text(185)).toBe('185');
    expect(text('1536 samples (single-nuclei level series), per GEO record')).toBe('1,536');
    expect(text('~89 samples total (GSM5100485-GSM5100574, some IDs skipped)')).toBe('~89');
    expect(text('257 donors; 64 female and 193 male')).toBe('257');
    expect(text('n=48 total; balanced cells, per-cell n>=3.')).toBe('48');
    expect(text('24 (12 control, 12 maternal-infection-exposed)')).toBe('24');
    expect(text('44 hypothalamus libraries: 16 AM132-treated (anti-miR-132)')).toBe('44');
    expect(text('9 animals total (3 pre-pubertal ~180 d, 3 in-pubertal)')).toBe('9');
    // One group's size after the stop does not undo the total before it.
    expect(text('12 samples; 6 per group (Recurrent Saline GSM4109509-514)')).toBe('12');
    expect(text('2 samples total, n=1 per group')).toBe('2');
  });

  it('gives no figure where the record has no single total', () => {
    for (const n of [
      '', undefined,
      // An accession, a mouse's ID and an age are not counts of samples.
      'Not reported on this record; see GSE148641 (n=6)', 'SuperSeries: 5 samples', '6 months n=40; 14 months n=39 libraries',
      // One group's size.
      '15 per arm (HI n=15, MOD n=15; independent calves)', '4 libraries per arm (4 WT, 4 deletion)',
      'n=12 independent libraries/age; two mice pooled/library', '6 / 6 / 6 / 6 (CON basal-24C)', '4 KO, 4 WT',
      '3 WT vs 3 Rx-KO', '4 control vs4 succinic-acid hypothalamus samples', '5 control + 5 low-protein (10 male rats total)',
      '1 (one animal/library per stage)', '5-6 per arm (23 samples / 4 arms)',
      // Something else counted.
      '241,096 cells total (126,840 newly generated)', '16 runs total (ERR16683564-ERR16683579) across 16 samples',
      '9 Visium spatial transcriptomics sections from 7 donors',
      // A part's size, with the whole further on (GSE92236).
      '6 samples in hypothalamus subseries (GSE92235); 12 total in SuperSeries (6 hypothalamus + 6 islets)',
    ]) expect(totalN(n), String(n)).toBeNull();
  });

  it('sorts a record without a total last, both ways', () => {
    const rows = [['A', 'see GSE148641'], ['B', '6'], ['C', '1536 samples'], ['D', '15 per arm']]
      .map(([acc, n]) => ({ acc, n }) as TrackerRow);
    const order = (dir: number) => filterAndSort(rows, {}, { ...DEFAULT_TRACKER_FILTERS, nok: 'all' }, { key: 'n', dir }).map((r) => r.acc);
    expect(order(1)).toEqual(['B', 'C', 'A', 'D']);
    expect(order(-1)).toEqual(['C', 'B', 'A', 'D']);
  });
});

describe('statusOf (a study in the explorer counts as Added)', () => {
  const rows = [
    { acc: 'UNREVIEWED', integrated: true }, { acc: 'TURNED_DOWN', integrated: true },
    { acc: 'ADDED', integrated: false }, { acc: 'CANDIDATE', integrated: false },
  ] as TrackerRow[];
  const reviews = { TURNED_DOWN: { status: 'rejected' as const }, ADDED: { status: 'added' as const } };

  it('goes by the explorer first and the stored review second', () => {
    expect(rows.map((r) => statusOf(reviews, r))).toEqual(['added', 'added', 'added', 'new']);
  });

  it('filters and sorts by that status', () => {
    const shown = (status: string) =>
      filterAndSort(rows, reviews, { ...DEFAULT_TRACKER_FILTERS, nok: 'all', status }, { key: 'status', dir: 1 }).map((r) => r.acc);
    expect(shown('added')).toEqual(['UNREVIEWED', 'TURNED_DOWN', 'ADDED']);
    expect(shown('new')).toEqual(['CANDIDATE']);
    expect(shown('rejected')).toEqual([]);
    expect(shown('all')[0]).toBe('CANDIDATE');
  });

  it('lists the study as Added while the dev menu keeps the stored review', () => {
    const table = (canEdit: boolean) => render(
      <TrackerTable rows={[{ ...N_ROWS[0], integrated: true }]} statusOf={() => 'added'} storedStatusOf={() => 'rejected'}
        sort={{ key: 'acc', dir: 1 }} setSort={noop} selectedAcc={null} onSelect={noop} canEdit={canEdit} onSetStatus={noop} />,
    );
    const published = table(false);
    expect(published.container.querySelector('.stbadge')?.textContent).toBe('Added');
    published.unmount();
    table(true);
    expect(screen.getByRole('combobox', { name: 'Status for GSE1' })).toHaveValue('rejected');
  });

  it('marks a review note the study has outlived', () => {
    const dossier = (status: string) => render(
      <TrackerDetail row={{ ...N_ROWS[0], integrated: true }} entry={{ status: 'rejected', note: 'No matrix.' }} status={status}
        canEdit={false} onSetStatus={noop} onSetNote={noop} onOpenInExplorer={noop} onClose={noop} />,
    );
    const outlived = dossier('added');
    expect(screen.getByText('Earlier review note (Rejected)')).toBeInTheDocument();
    outlived.unmount();
    dossier('rejected');
    expect(screen.getByText('Review note')).toBeInTheDocument();
  });
});

// Tissue vs. hypothalamus-derived cell-model facet (the pass-9 scope expansion).
describe('modelGroup (tissue vs cell line)', () => {
  it('flags an explicit isCellLine record as Cell line', () => {
    expect(
      modelGroup({ isCellLine: true, region: 'cell line: mHypoE-44', title: 'palmitate' } as TrackerRow),
    ).toBe('Cell line');
  });

  it('classifies plain tissue as Tissue', () => {
    expect(
      modelGroup({ region: 'Whole hypothalamus', title: 'HFD vs chow bulk RNA-seq' } as TrackerRow),
    ).toBe('Tissue');
  });

  it('falls back to a region/title regex for legacy rows without the flag', () => {
    // The 27 cell-line rows catalogued before isCellLine existed must still classify.
    expect(
      modelGroup({ region: 'GT1-7 cell line', title: 'Klf4 knockdown GT1-7' } as TrackerRow),
    ).toBe('Cell line');
    expect(
      modelGroup({ region: '', title: 'iPSC-derived hypothalamic neurons' } as TrackerRow),
    ).toBe('Cell line');
    // "single-cell" must NOT trip the "cell line" matcher.
    expect(modelGroup({ region: 'Arcuate', title: 'single-cell RNA-seq atlas' } as TrackerRow)).toBe(
      'Tissue',
    );
  });

  it('trimRecord carries isCellLine + cellLine through to the row shape', () => {
    const row = trimRecord({ shortAcc: 'GSE1', isCellLine: true, cellLine: 'GT1-7' });
    expect(row.isCellLine).toBe(true);
    expect(row.cellLine).toBe('GT1-7');
  });
});

// The n≥3 tri-state (nState) is rendered by three views in three different
// wordings, and two of them fall back to STATUSES[0] for an unrecognised status.
// These pin the exact visible text of every branch, so the shared cell can only
// keep rendering what each site rendered before.
const nRow = (acc: string, min: number | null): TrackerRow =>
  ({
    acc,
    title: `${acc} title`,
    species: 'Mus musculus',
    region: 'Arcuate',
    modality: 'bulk RNA-seq',
    n: '12',
    links: {},
    nadeq: min === null ? null : { min },
  }) as TrackerRow;

// ok (n≥3) · excluded (n<3) · unknown (no nadeq)
const N_ROWS = [nRow('GSE1', 6), nRow('GSE2', 1), nRow('GSE3', null)];
const noop = () => {};

describe('tracker n≥3 tri-state + status label', () => {
  it('table: renders the compact ✓ / ✗ / ? cell', () => {
    const { container } = render(
      <TrackerTable
        rows={N_ROWS}
        statusOf={() => 'new'}
        sort={{ key: 'acc', dir: 1 }}
        setSort={noop}
        selectedAcc={null}
        onSelect={noop}
        canEdit={false}
        onSetStatus={noop}
      />,
    );
    expect(container.querySelector('.nok')?.textContent).toBe('6✓');
    expect(container.querySelector('.nbad')?.textContent).toBe('1✗');
    expect(container.querySelector('.nunk')?.textContent).toBe('?');
    // the n<3 row is marked on the <tr> itself
    expect(container.querySelectorAll('tr.exrow').length).toBe(1);
  });

  it('table: the read-only status badge labels a known status and falls back to New', () => {
    const badge = (status: string) => {
      const { container } = render(
        <TrackerTable
          rows={[N_ROWS[0]]}
          statusOf={() => status}
          sort={{ key: 'acc', dir: 1 }}
          setSort={noop}
          selectedAcc={null}
          onSelect={noop}
          canEdit={false}
          onSetStatus={noop}
        />,
      );
      return container.querySelector('.stbadge') as HTMLElement;
    };
    expect(badge('pipeline').textContent).toBe('In pipeline');
    const unknown = badge('not-a-status');
    expect(unknown.textContent).toBe('New');
    expect(unknown.className).toBe('stbadge not-a-status');
  });

  it('detail: renders the long-form n≥3 row and the header status badge', () => {
    const dossier = (row: TrackerRow, status: string) => {
      const { container } = render(
        <TrackerDetail
          row={row}
          entry={{}}
          status={status}
          canEdit={false}
          onSetStatus={noop}
          onSetNote={noop}
          onOpenInExplorer={noop}
          onClose={noop}
        />,
      );
      return container;
    };
    expect(dossier(N_ROWS[0], 'reviewed').querySelector('.nok')?.textContent).toBe(
      'Passes, minimum 6 per group',
    );
    expect(dossier(N_ROWS[1], 'new').querySelector('.nbad')?.textContent).toBe(
      'Excluded, n<3. Minimum 1 per group',
    );
    expect(dossier(N_ROWS[2], 'new').querySelector('.nunk')?.textContent).toBe('unknown');
    expect(dossier(N_ROWS[0], 'reviewed').querySelector('.tk-headbadge')?.textContent).toBe(
      'Reviewed',
    );
    // same STATUSES[0] fallback as the table badge
    expect(dossier(N_ROWS[0], 'not-a-status').querySelector('.tk-headbadge')?.textContent).toBe(
      'New',
    );
  });

  it('board: appends “ · n<3” to the card meta line only for the excluded state', () => {
    const { container } = render(
      <TrackerBoard
        rows={N_ROWS}
        statusOf={() => 'new'}
        onSelect={noop}
        canEdit={false}
        onSetStatus={noop}
      />,
    );
    expect(Array.from(container.querySelectorAll('.cmeta')).map((e) => e.textContent)).toEqual([
      'Mouse · Bulk · –',
      'Mouse · Bulk · – · n<3',
      'Mouse · Bulk · –',
    ]);
  });
});

describe('tracker table and board: empty states and headers', () => {
  it('says the same sentence in an empty table and an empty board column, with the shared Clear filters', () => {
    const table = render(
      <TrackerTable rows={[]} statusOf={() => 'new'} sort={{ key: 'acc', dir: 1 }} setSort={noop}
        selectedAcc={null} onSelect={noop} canEdit={false} onSetStatus={noop} onClearFilters={noop} />,
    );
    expect(table.container.querySelector('td.empty')?.textContent).toContain('No candidates match these filters.');
    // The same small action the library's filter row uses (motion.css .inline-action).
    expect(screen.getByRole('button', { name: 'Clear filters' })).toHaveClass('inline-action');
    table.unmount();

    const board = render(<TrackerBoard rows={[]} statusOf={() => 'new'} onSelect={noop} canEdit={false} onSetStatus={noop} />);
    const empties = [...board.container.querySelectorAll('.empty')].map((e) => e.textContent);
    expect(empties.length).toBeGreaterThan(0);
    expect(new Set(empties)).toEqual(new Set(['No candidates match these filters.']));
  });

  it('keeps a slot for the sort arrow on every header, so sorting never changes a column\'s width', () => {
    const { container } = render(
      <TrackerTable rows={N_ROWS} statusOf={() => 'new'} sort={{ key: 'acc', dir: 1 }} setSort={noop}
        selectedAcc={null} onSelect={noop} canEdit={false} onSetStatus={noop} />,
    );
    const arrows = [...container.querySelectorAll('thead th .sort-th-arrow')];
    expect(arrows).toHaveLength(8);
    // The arrow on the sorted column, an empty slot on the rest: the words are unchanged.
    expect(arrows.map((a) => a.textContent)).toEqual([' ↑', '', '', '', '', '', '', '']);
    expect(container.querySelector('thead th')?.textContent).toBe('Accession ↑');
  });
});

describe('tracker table: a row opens by its button', () => {
  it('stays a row of cells, and hands focus to the button a press on it stands in for', () => {
    const opened: string[] = [];
    render(
      <TrackerTable rows={N_ROWS} statusOf={() => 'new'} sort={{ key: 'acc', dir: 1 }} setSort={noop}
        selectedAcc={null} onSelect={(acc) => opened.push(acc)} canEdit={false} onSetStatus={noop} />,
    );
    // Header and three records, each with its eight cells.
    expect(screen.getAllByRole('row')).toHaveLength(4);
    expect(screen.getAllByRole('cell')).toHaveLength(24);
    const button = screen.getByRole('button', { name: 'GSE2, Mouse · Arcuate' });
    fireEvent.click(button);
    expect(opened).toEqual(['GSE2']);
    // Anywhere else on the row does the same, and the dossier gives focus back here.
    fireEvent.click(screen.getAllByRole('cell')[1]);
    expect(opened).toEqual(['GSE2', 'GSE1']);
    expect(screen.getByRole('button', { name: 'GSE1, Mouse · Arcuate' })).toHaveFocus();
  });
});

describe('reviewStore', () => {
  it('loadReviews resolves to an object (baked fallback when no dev API)', async () => {
    const r = await loadReviews();
    expect(typeof r).toBe('object');
    expect(r).not.toBeNull();
  });
});

describe('Dataset Tracker view in App', () => {
  it('opens from the hub, lists candidates, hides n<3 by default, flags same-paper', async () => {
    const { container } = render(<App initialView="hub" />);
    // The hub exposes "Dataset tracker" both as a row and a util-nav link; either
    // navigates. Click the first match.
    fireEvent.click(screen.getAllByText('Dataset tracker')[0]);

    await waitFor(() => expect(screen.getByText('GSE900001')).toBeInTheDocument());

    // n>=3 candidate is shown; the related (same-paper) candidate is shown.
    expect(screen.getByText('GSE224716')).toBeInTheDocument();
    // the "same paper" badge renders for the related row (precise: the badge span,
    // not the "Same paper" filter option)
    expect(container.querySelector('.intbadge.rel')).toBeTruthy();
    // the n<3 candidate is hidden by the default n>=3 filter
    expect(screen.queryByText('GSE900002')).not.toBeInTheDocument();

    // The default n≥3 filter is an active, removable chip, and the count says
    // how much it hides. Removing the chip shows every candidate.
    expect(container.querySelector('.shown')?.textContent).toBe('2 of 3 shown');
    fireEvent.click(screen.getByRole('button', { name: 'Remove filter Sample size: n≥3' }));
    expect(container.querySelector('.shown')?.textContent).toBe('3 shown');
    expect(screen.getByText('GSE900002')).toBeInTheDocument();
    expect(screen.getByRole('combobox', { name: 'Sample size' })).toHaveValue('all');

    // Secondary filters sit behind "More filters", which shows their active count.
    expect(screen.queryByRole('combobox', { name: 'In explorer' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /More filters/ }));
    fireEvent.change(screen.getByRole('combobox', { name: 'In explorer' }), { target: { value: 'related' } });
    expect(screen.getByRole('button', { name: /More filters/ }).textContent).toContain('1');
    expect(screen.getByRole('button', { name: 'Remove filter In explorer: Same paper' })).toBeInTheDocument();

    // "Clear filters" removes every filter, including the n≥3 default, and
    // offers the way back in its place.
    fireEvent.click(screen.getByRole('button', { name: 'Clear filters' }));
    expect(container.querySelector('.shown')?.textContent).toBe('3 shown');
    expect(screen.queryByRole('button', { name: 'Clear filters' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
    expect(screen.getByRole('button', { name: 'Remove filter In explorer: Same paper' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Clear filters' })).toBeInTheDocument();
  });

  it('names the open dossier in the address, closes it on Back, and remembers the layout', async () => {
    const { container } = render(<App initialView="hub" />);
    fireEvent.click(screen.getAllByText('Dataset tracker')[0]);
    await waitFor(() => expect(screen.getByText('GSE900001')).toBeInTheDocument());
    await waitFor(() => expect(window.location.hash).toBe('#/tracker'));
    // The pane the list scrolls in is named to the app's scroll memory, and is
    // the view's main region, under its one heading.
    expect(screen.getByRole('main')).toHaveAttribute('data-view-scroller');
    expect(screen.getAllByRole('heading', { level: 1 }).map((h) => h.textContent)).toEqual(['Dataset tracker']);

    // Opening a candidate's dossier puts it in the address: the link can be
    // copied, and Back closes the dossier instead of leaving the tracker.
    fireEvent.click(screen.getByText('GSE900001').closest('tr') as HTMLElement);
    expect(await screen.findByRole('dialog', { name: 'GSE900001' })).toBeInTheDocument();
    await waitFor(() => expect(window.location.hash).toBe('#/tracker/GSE900001'));
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'GSE900001' })).not.toBeInTheDocument());
    await waitFor(() => expect(window.location.hash).toBe('#/tracker'));

    // Table or Board is a reader's preference: kept beyond the tab.
    fireEvent.click(screen.getByRole('button', { name: 'Board' }));
    expect(window.localStorage.getItem('hx-tracker-layout')).toBe('board');
    expect(container.querySelector('.board')).not.toBeNull();
  });
});
