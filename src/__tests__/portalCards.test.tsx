import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';

import { BaselineSection, ConditionPathwaysSection, FamilySection, GeneExpressionCards, ReferenceAtlasSection, speciesPhrase } from '../search/portalCards';
import { resetSearchSummaries } from '../search/searchSummaries';
import { resetSourceRequests } from '../expression-survey/sourceJson';
import { resetSectionIndex, scrollContainer, sectionSummary, spotAt, spotReadout, startSection } from '../search/VisiumSections';
import { sampleExtents, withOutlines } from '../search/AllenSampleMap';
import { _setMapTransport } from '../search/visiumMaps';
import {
  encodeGene, encodeGeometry, encodeShard, GEOMETRY_FILE, MANIFEST_FILE, SHARD_COUNT, SHARD_HASHES_FILE, shardFile, shardOf,
} from '../search/visiumMapFormat';
import visiumRelease from '../../visium-maps-release.json';
import { getDataset } from '../data/datasets';
import { getActiveContrast } from '../data/contrasts';
import { geneRow } from '../data/crossDatasetRows';
import type { QueryManifest, TrackPathwayRow } from '../data/queryIndex';
import { MANIFEST_FILE as QUERY_MANIFEST_FILE, shardEnvelope } from '../data/queryWire';
import { _resetBundleCache, _setBundleTransport } from '../data/bundleSource';
import { clearSurveyGene, offeredSurveyGene } from '../expression-survey/surveySession';
import type { CrossDatasetGeneReport, Dataset } from '../types';

// ── Fixtures ────────────────────────────────────────────────────────────────

const MACAQUE = getDataset('macaque_snrna') as Dataset;
const MOUSE = getDataset('mouse_hypo_hfd_gse220533') as Dataset;

/** OXT significant only in macaque PVN. */
function geneReport(): CrossDatasetGeneReport {
  const t = (trackId: string, label: string, logFC: number, pval: number, fdr: number, lowPower = false) =>
    geneRow({ trackId, label, type: '', logFC, pval, fdr, se: 0.2, lowPower });
  return {
    gene: 'OXT', total: 4, loaded: 4,
    groups: [
      { dataset: MACAQUE, contrast: getActiveContrast(MACAQUE), tracks: [t('PVN', 'PVN neurons', 1.8, 1e-6, 2e-4, true), t('ARC', 'ARC neurons', 0.1, 0.4, 0.8)] },
      { dataset: MOUSE, contrast: getActiveContrast(MOUSE), tracks: [t('whole', 'Whole hypothalamus', -0.3, 0.2, 0.6)] },
    ],
  };
}

/** OXT significant in four conditions across two studies; ARC has no pathway analysis, so three are read. */
function fourConditions(): CrossDatasetGeneReport {
  const t = (trackId: string, logFC: number, fdr: number) =>
    geneRow({ trackId, label: `${trackId} cells`, type: '', logFC, pval: fdr / 10, fdr, se: 0.2, lowPower: false });
  return {
    gene: 'OXT', total: 4, loaded: 4,
    groups: [
      { dataset: MACAQUE, contrast: getActiveContrast(MACAQUE), tracks: [t('PVN', 1.8, 2e-4), t('SON', -0.9, 0.004), t('ARC', 0.7, 0.02)] },
      { dataset: MOUSE, contrast: getActiveContrast(MOUSE), tracks: [t('whole', 0.4, 0.03)] },
    ],
  };
}

// The index the condition-pathways card reads: the manifest (whose summaries
// must pass the contrast freshness check) and one file per pathway-capable
// track, keyed by manifest position. Positions 4-39 stand in for the rest of
// the corpus: never followed, they only set the base rates' frame (39
// pathway-capable tracks; ARC at position 2 has no analysis).
const summary = (ds: Dataset) => {
  const c = getActiveContrast(ds);
  return {
    ds: ds.id, trackCount: 1, defaultTrack: ds.defaultTrack, trackLabel: '', nGenes: null,
    nBaseline: null, nCase: null, nVaries: false, lowPowerTracks: 0,
    contrastId: c?.id ?? null, armKeys: c ? [c.baseline.key, c.caseGroup.key] : [],
  };
};
const entry = (ds: Dataset, trackId: string) => ({ ds: ds.id, trackId, label: trackId, type: '', lowPower: false });
function indexManifest(withFamily = true): QueryManifest {
  return {
    v: 2, buildId: 'b1', geneShards: 512, pathwayShards: 256, dbNames: ['GO_BP', 'HALLMARK'],
    tracks: [
      entry(MACAQUE, 'PVN'), entry(MACAQUE, 'SON'), entry(MACAQUE, 'ARC'), entry(MOUSE, 'whole'),
      ...Array.from({ length: 36 }, (_, i) => ({ ds: 'corpus_rest', trackId: `t${i}`, label: '', type: '', lowPower: false })),
    ],
    datasets: [summary(MACAQUE), summary(MOUSE)],
    ...(withFamily ? { trackPathways: { fdr: 0.05, tracks: [0, 1, ...Array.from({ length: 37 }, (_, i) => i + 3)] } } : {}),
  };
}
// Corpus base rates (significant of tested tracks): oxidative phosphorylation
// is enriched almost everywhere (30 of 39), hypoxia in 3 and feeding behaviour
// in 2 tracks, insulin response in 10.
const OXPHOS = (NES: number, padj: number): TrackPathwayRow => ['HALLMARK_OXIDATIVE_PHOSPHORYLATION', NES, padj, 190, 1, 30, 39];
const HYPOXIA = (NES: number, padj: number): TrackPathwayRow => ['HALLMARK_HYPOXIA', NES, padj, 200, 1, 3, 39];
const FEEDING = (NES: number, padj: number): TrackPathwayRow => ['GOBP_FEEDING_BEHAVIOR', NES, padj, 60, 0, 2, 38];
const TRACK_PATHWAYS: Record<number, TrackPathwayRow[]> = {
  0: [HYPOXIA(2, 1e-4), OXPHOS(1.9, 1e-3), FEEDING(-1.5, 0.01)],
  1: [FEEDING(-1.8, 0.002), OXPHOS(1.4, 0.02)],
  3: [['GOBP_RESPONSE_TO_INSULIN', 2.2, 1e-6, 150, 0, 10, 39], HYPOXIA(1.6, 0.03), OXPHOS(1.2, 0.04)],
};

// ── Mocks ───────────────────────────────────────────────────────────────────

const mocks = vi.hoisted(() => ({
  queryGeneViaIndex: vi.fn(),
  queryGeneAcrossDatasets: vi.fn(),
  queryPathwayAcrossDatasets: vi.fn(),
  loadBaselineTeaser: vi.fn(),
  loadFamilyTeaser: vi.fn(),
  loadQueryManifest: vi.fn(),
  loadTrackPathways: vi.fn(),
}));

vi.mock('../search/searchVocabulary', () => ({
  describePathway: (id: string) => ({ db: 'GO_BP', dbLabel: 'GO BP', title: id }),
}));
// The summaries are the real module over a mocked index: these tests prove
// what the cards render from index rows, and that they never take the
// per-track download path.
vi.mock('../data/crossDataset', async (original) => ({
  ...await original<typeof import('../data/crossDataset')>(),
  queryGeneViaIndex: mocks.queryGeneViaIndex,
  queryGeneAcrossDatasets: mocks.queryGeneAcrossDatasets,
  queryPathwayAcrossDatasets: mocks.queryPathwayAcrossDatasets,
}));
// The index is the real client over served files: `loadQueryManifest` answers
// the manifest request and `loadTrackPathways(_, manifest, i)` the request for
// track i's pathway file (null = the file cannot be read), so the cards open
// the real handle and these spies record which files it asked for.
function serveIndex(): void {
  _resetBundleCache();
  let manifest: QueryManifest | null = null;
  _setBundleTransport(async (url) => {
    const path = url.split('?')[0];
    if (path.endsWith(`/query/${QUERY_MANIFEST_FILE}`)) {
      manifest = await mocks.loadQueryManifest();
      return manifest ? { status: 'ok', value: manifest } : { status: 'load-failed' };
    }
    const file = /\/query\/[^/]+\/trackpaths\/t(\d+)\.js$/.exec(path);
    if (file && manifest) {
      const idx = Number(file[1]);
      const rows = await mocks.loadTrackPathways(null, manifest, idx);
      const entry = manifest.tracks[idx];
      return rows && entry
        ? { status: 'ok', value: shardEnvelope(manifest.buildId, { ds: entry.ds, trackId: entry.trackId, rows }) }
        : { status: 'load-failed' };
    }
    return { status: 'load-failed' };
  });
}
vi.mock('../search/searchSummaries', async (original) => ({
  ...await original<typeof import('../search/searchSummaries')>(),
  loadBaselineTeaser: mocks.loadBaselineTeaser,
  loadFamilyTeaser: mocks.loadFamilyTeaser,
}));
// The HypoMap export is not checked in; these tests cover where its preview sits, not its data.
vi.mock('../search/hypomap/atlas', async (original) => ({
  ...await original<typeof import('../search/hypomap/atlas')>(),
  loadAtlasGene: async () => ({ state: 'missing' }) as const,
}));

afterEach(() => { _setBundleTransport(null); _resetBundleCache(); });

beforeEach(() => {
  resetSearchSummaries();
  for (const m of Object.values(mocks)) m.mockReset();
  mocks.queryGeneViaIndex.mockResolvedValue(geneReport());
  mocks.loadQueryManifest.mockResolvedValue(indexManifest());
  mocks.loadTrackPathways.mockImplementation((_d: Dataset[], _m: QueryManifest, i: number) => Promise.resolve(TRACK_PATHWAYS[i] ?? null));
  serveIndex();
  mocks.loadBaselineTeaser.mockResolvedValue({
    status: 'available', gene: 'Oxt', populationCount: 15, max: 9000,
    groups: [
      { id: 'Oxytocin-GFP_PVH', populationId: 'HY.PVH_glu_Oxytocin-GFP', label: 'PVH oxytocin', group: null, region: 'PVH', meanTpm: 9000, libraries: 4 },
      { id: 'AVP.QZ20.Ai_sup', populationId: 'HY.SO_glu_AVP.QZ20', label: 'SO AVP', group: 'AVP.QZ20.Ai_sup', region: 'SO', meanTpm: 1200, libraries: 2 },
    ],
  });
  mocks.loadFamilyTeaser.mockImplementation(async (_symbol: string, family: string) => (family === 'studies'
    ? {
      measured: 3, total: 18, unit: 'CPM (TMM-normalized)', inUnit: 2,
      unread: 0, species: ['Mus musculus'],
      levels: [
        { sourceId: 'oxt-study', label: 'Hypothalamic OXT', study: 'GSE242245', cohort: 'Vehicle', mean: 812.5, n: 4 },
        { sourceId: 'crh-study', label: 'PVN CRH', study: 'GSE174085', cohort: 'Control rearing', mean: 40, n: 14 },
      ],
    }
    : { measured: 0, total: 6, unit: '', inUnit: 0, levels: [], unread: 0, species: ['Mus musculus', 'Rattus norvegicus', 'Sus scrofa'] }));
});

// ── Condition pathways ──────────────────────────────────────────────────────

describe('ConditionPathwaysSection', () => {
  function renderSection(studies?: readonly Dataset[] | null) {
    const props = { onShowPathway: vi.fn(), onOpenPathway: vi.fn() };
    const view = render(<ConditionPathwaysSection symbol="OXT" studies={studies} {...props} />);
    return { ...props, view };
  }
  const section = () => document.querySelector('[data-section="condition-pathways"]') as HTMLElement | null;
  const slot = () => document.querySelector('[data-slot="condition-pathways"]') as HTMLElement | null;

  /** The settled card, its pathway rows (tbody) and its condition column headings. */
  const matrix = async () => {
    const cp = await waitFor(() => {
      const el = section();
      expect(el?.querySelector('.portal-verdict')).toBeTruthy();
      return el as HTMLElement;
    });
    return {
      cp,
      rows: [...cp.querySelectorAll<HTMLTableRowElement>('table.cp-matrix tbody tr')],
      heads: [...cp.querySelectorAll<HTMLTableCellElement>('tr.cp-heads th.cp-cond')],
    };
  };
  const verdict = (cp: HTMLElement) => cp.querySelector('.portal-verdict')?.textContent;
  const names = (rows: HTMLTableRowElement[]) => rows.map((r) => r.cells[0].querySelector('button')?.textContent);
  /** Each condition cell's text in column order (the row header and count cell dropped). */
  const cellTexts = (row: HTMLTableRowElement) => [...row.querySelectorAll('td.cp-cell')].map((td) => td.textContent);
  const countCell = (row: HTMLTableRowElement) => row.querySelector('td.cp-count') as HTMLTableCellElement;
  const followed = () => mocks.loadTrackPathways.mock.calls.map((c) => c[2]).sort();

  const OBESE = getActiveContrast(MACAQUE)?.caseGroup.label;
  const HFD = getActiveContrast(MOUSE)?.caseGroup.label;

  it('follows the gene to its conditions and ranks pathways by specificity to them', async () => {
    mocks.queryGeneViaIndex.mockResolvedValue(fourConditions());
    const { onShowPathway, onOpenPathway } = renderSection();
    const { cp, rows, heads } = await matrix();
    expect(verdict(cp)).toBe(
      'In the 3 conditions where OXT changes with a pathway analysis, 4 pathways are enriched; 3 in two or more (FDR < 0.05)',
    );
    expect(cp.querySelector('ul.portal-conditions')).toBeNull();
    expect(cp.querySelector('table.cp-matrix caption')?.textContent).toMatch(/Pathway enrichment \(NES\) in each condition where OXT changes/);

    // Oxidative phosphorylation recurs most (all three conditions, two
    // studies) but is enriched in 30 of 39 tracks anyway, so it ranks below
    // feeding behaviour (2 of 3 here, 2 of 38 corpus-wide; tail 36/8436) and
    // hypoxia (2 of 3 here, 3 of 39; tail 109/9139). Insulin response, once
    // here and in 10 of 39 tracks, is last.
    expect(names(rows)).toEqual([
      'GOBP_FEEDING_BEHAVIOR', 'HALLMARK_HYPOXIA', 'HALLMARK_OXIDATIVE_PHOSPHORYLATION', 'GOBP_RESPONSE_TO_INSULIN',
    ]);
    expect(rows.every((r) => r.cells[0].tagName === 'TH' && r.cells[0].getAttribute('scope') === 'row')).toBe(true);

    // Recurrence stays visible beside the enrichment over the base rate.
    expect(rows.map((r) => countCell(r).textContent)).toEqual([
      '2 of 3 · ×13Open report →', '2 of 3 · ×8.7Open report →', '3 of 3 · ×1.3Open report →', '1 of 3 · ×1.3Open report →',
    ]);
    expect(countCell(rows[2]).querySelector('span[title]')?.getAttribute('title'))
      .toMatch(/^Enriched in 3 of 3 conditions here; at its rate across the corpus \(30 of 39 tracks\) 2\.3 were expected\. Hypergeometric tail .+, used for ranking only\.$/);

    // Index only: one file per followed track with an analysis, nothing else.
    expect(followed()).toEqual([0, 1, 3]);
    expect(mocks.queryGeneAcrossDatasets).not.toHaveBeenCalled();
    expect(mocks.queryPathwayAcrossDatasets).not.toHaveBeenCalled();

    // The title shows the pathway; the quiet link opens its full report.
    fireEvent.click(within(rows[1]).getByRole('button', { name: 'HALLMARK_HYPOXIA' }));
    expect(onShowPathway).toHaveBeenCalledWith('HALLMARK_HYPOXIA');
    expect(onOpenPathway).not.toHaveBeenCalled();
    fireEvent.click(within(rows[3]).getByRole('button', { name: 'Open full pathway report for GOBP_RESPONSE_TO_INSULIN' }));
    expect(onOpenPathway).toHaveBeenCalledWith('GOBP_RESPONSE_TO_INSULIN');
    expect(onShowPathway).toHaveBeenCalledTimes(1);
    expect(heads).toHaveLength(4);
  });

  it('puts the conditions where the gene went down first, then those where it went up', async () => {
    mocks.queryGeneViaIndex.mockResolvedValue(fourConditions());
    renderSection();
    const { cp, heads } = await matrix();

    // One group heading per direction, spanning its columns.
    const groups = [...cp.querySelectorAll<HTMLTableCellElement>('tr.cp-groups th.cp-group')];
    expect(groups.map((g) => [g.dataset.group, g.textContent, g.colSpan, g.getAttribute('scope')])).toEqual([
      ['down', 'OXT lower in the first group', 1, 'colgroup'],
      ['up', 'OXT higher in the first group', 3, 'colgroup'],
    ]);

    // SON (down) leads; PVN, ARC and whole keep their followed (q) order.
    // Each heading is the comparison's first group with the gene's log2FC.
    expect(OBESE).toBe('Obese');
    expect(HFD).toBe('HFD');
    expect(heads.map((h) => [h.querySelector('.cp-cond-label')?.textContent, h.querySelector('.cp-cond-fc')?.textContent, h.dataset.status]))
      .toEqual([
        [OBESE, '-0.90', 'read'],
        [OBESE, '+1.80', 'read'],
        [OBESE, '+0.70', 'no-analysis'],
        [HFD, '+0.40', 'read'],
      ]);
    expect(heads[0].title).toMatch(new RegExp(`^${MACAQUE.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} · SON cells: Obese vs Normal\\. OXT log₂FC -0\\.90, FDR .+\\. 2 pathways\\.$`));
    expect(heads[2].title).toMatch(/· ARC cells: Obese vs Normal\. OXT log₂FC \+0\.70, FDR .+\. no pathway analysis\.$/);
    expect(heads[3].title).toContain(`${MOUSE.name} · whole cells`);
    // The first up column is marked so the groups stand apart.
    expect(heads.map((h) => h.hasAttribute('data-first'))).toEqual([false, true, false, false]);
  });

  it('fills enriched cells with their NES and marks the condition without an analysis', async () => {
    mocks.queryGeneViaIndex.mockResolvedValue(fourConditions());
    renderSection();
    const { rows } = await matrix();
    // Columns: SON | PVN, ARC, whole.
    expect(rows.map(cellTexts)).toEqual([
      ['-1.8', '-1.5', 'no pathway analysis', 'not enriched'],
      ['not enriched', '2.0', 'no pathway analysis', '1.6'],
      ['1.4', '1.9', 'no pathway analysis', '1.2'],
      ['not enriched', 'not enriched', 'no pathway analysis', '2.2'],
    ]);

    const [son, pvn, arc, whole] = rows[0].querySelectorAll<HTMLTableCellElement>('td.cp-cell');
    // Enriched: direction and a filled swatch, blue below 0.
    expect(son.dataset.nes).toBe('down');
    expect(son.title).toMatch(/^GOBP_FEEDING_BEHAVIOR in Obese: NES -1\.80, FDR .+$/);
    expect((son.querySelector('.cp-fill') as HTMLElement).style.background).toMatch(/^rgba\(76, 120, 168, /);
    expect(pvn.dataset.nes).toBe('down');
    // The column without an analysis is marked, never read as "not enriched".
    expect(arc.classList.contains('cp-cell--na')).toBe(true);
    expect(arc.hasAttribute('data-nes')).toBe(false);
    expect(arc.querySelector('.portal-sr')?.textContent).toBe('no pathway analysis');
    expect(arc.title).toBe('Obese: no pathway analysis');
    // Read but not enriched: empty, with the reason for screen readers.
    expect(whole.classList.contains('cp-cell--na')).toBe(false);
    expect(whole.hasAttribute('data-nes')).toBe(false);
    expect(whole.querySelector('.cp-fill')).toBeNull();
    expect(whole.querySelector('.portal-sr')?.textContent).toBe('not enriched');
    expect(whole.title).toBe('GOBP_FEEDING_BEHAVIOR: not enriched in HFD');

    // Above 0 is red.
    const hypoxiaPvn = rows[1].querySelectorAll<HTMLTableCellElement>('td.cp-cell')[1];
    expect(hypoxiaPvn.dataset.nes).toBe('up');
    expect((hypoxiaPvn.querySelector('.cp-fill') as HTMLElement).style.background).toMatch(/^rgba\(228, 87, 86, /);
    expect(rows.flatMap((r) => [...r.querySelectorAll('td.cp-cell--na')]).length).toBe(4);
  });

  it('marks a condition whose pathway file could not be read', async () => {
    mocks.queryGeneViaIndex.mockResolvedValue(fourConditions());
    mocks.loadTrackPathways.mockImplementation((_d: Dataset[], _m: QueryManifest, i: number) =>
      Promise.resolve(i === 1 ? null : TRACK_PATHWAYS[i] ?? null));
    renderSection();
    const { cp, rows, heads } = await matrix();
    expect(verdict(cp)).toMatch(/^In the 2 conditions where OXT changes with a pathway analysis/);
    expect(heads[0].dataset.status).toBe('unreadable');
    expect(rows.every((r) => r.querySelector('td.cp-cell')?.textContent === 'could not be read')).toBe(true);
  });

  it('explains the legend and how the list is ranked', async () => {
    mocks.queryGeneViaIndex.mockResolvedValue(fourConditions());
    renderSection();
    const { cp } = await matrix();
    const legend = cp.querySelector('.cp-legend') as HTMLElement;
    expect([...legend.querySelectorAll('.cp-key')].map((k) => k.textContent)).toEqual(['NES above 0', 'NES below 0', 'not enriched']);
    expect(legend.textContent).toMatch(/Enrichment ratio \(×\): how many times more often the pathway is enriched in these\s+conditions than across all 39 tracks with a pathway analysis\./);
    // Four pathways fit: no "Show more".
    expect(legend.querySelector('button.search-more')).toBeNull();

    const how = cp.querySelector('details.cp-how') as HTMLDetailsElement;
    expect(how.open).toBe(false);
    expect(how.querySelector('summary')?.textContent).toBe('How is this ranked?');
    const note = how.querySelector('.portal-note')?.textContent;
    expect(note).toMatch(/across all 39 tracks with a pathway analysis/);
    expect(note).toMatch(/It is not a significance test/);
    expect(note).toMatch(/Ties fall back to studies, then conditions, direction agreement and FDR\./);
  });

  it('follows the one condition where the gene changes', async () => {
    renderSection();
    const { cp, heads } = await matrix();
    expect(verdict(cp)).toBe('In the 1 condition where OXT changes with a pathway analysis, 3 pathways are enriched (FDR < 0.05)');
    // Only an up column, so the down group is omitted.
    const groups = [...cp.querySelectorAll<HTMLTableCellElement>('tr.cp-groups th.cp-group')];
    expect(groups.map((g) => [g.dataset.group, g.colSpan])).toEqual([['up', 1]]);
    expect(heads.map((h) => h.querySelector('.cp-cond-fc')?.textContent)).toEqual(['+1.80']);
    expect(followed()).toEqual([0]);
  });

  it('shows ten pathways, then up to fifty on request', async () => {
    const many = Array.from({ length: 13 }, (_, i): TrackPathwayRow => [`GOBP_SET_${String(i).padStart(2, '0')}`, 1.5, 0.001 * (i + 1), 50, 0, 5, 39]);
    mocks.loadTrackPathways.mockImplementation((_d: Dataset[], _m: QueryManifest, i: number) => Promise.resolve(i === 0 ? many : null));
    renderSection();
    const { cp, rows } = await matrix();
    expect(verdict(cp)).toMatch(/13 pathways are enriched/);
    expect(rows).toHaveLength(10);
    const legend = cp.querySelector('.cp-legend') as HTMLElement;
    const more = within(legend).getByRole('button', { name: 'Show 3 more' });
    expect(more).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(more);
    expect(cp.querySelectorAll('table.cp-matrix tbody tr')).toHaveLength(13);
    // The expansion takes itself back: the same button, its label swapped in place.
    expect(within(legend).queryByRole('button', { name: 'Show 3 more' })).toBeNull();
    const fewer = within(legend).getByRole('button', { name: 'Show top 10' });
    expect(fewer).toBe(more);
    expect(fewer).toHaveAttribute('aria-expanded', 'true');
    expect(legend.querySelectorAll('button.search-more')).toHaveLength(1);
    fireEvent.click(fewer);
    expect(cp.querySelectorAll('table.cp-matrix tbody tr')).toHaveLength(10);
  });

  it('falls back to recurrence for rows that carry no base rate', async () => {
    mocks.queryGeneViaIndex.mockResolvedValue(fourConditions());
    mocks.loadTrackPathways.mockImplementation((_d: Dataset[], _m: QueryManifest, i: number) =>
      Promise.resolve(TRACK_PATHWAYS[i]?.map((row) => row.slice(0, 5) as unknown as TrackPathwayRow) ?? null));
    renderSection();
    const { rows } = await matrix();
    // Studies, then conditions, then direction agreement, then padj.
    expect(names(rows)).toEqual([
      'HALLMARK_OXIDATIVE_PHOSPHORYLATION', 'HALLMARK_HYPOXIA', 'GOBP_FEEDING_BEHAVIOR', 'GOBP_RESPONSE_TO_INSULIN',
    ]);
    // No base rate, no enrichment ratio.
    expect(rows.map((r) => countCell(r).textContent)).toEqual(['3 of 3Open report →', '2 of 3Open report →', '2 of 3Open report →', '1 of 3Open report →']);
    expect(rows.some((r) => countCell(r).querySelector('span[title]'))).toBe(false);
  });

  it('says so when none of the conditions has a pathway analysis', async () => {
    const report = fourConditions();
    report.groups = report.groups.map((g) => ({
      ...g, tracks: g.tracks.map((t) => (t.trackId === 'ARC' ? t : geneRow({ ...t, fdr: 0.5 }))),
    }));
    mocks.queryGeneViaIndex.mockResolvedValue(report);
    renderSection();
    const { cp } = await matrix();
    expect(verdict(cp)).toBe('None of the conditions where OXT changes has a pathway analysis.');
    expect(cp.querySelector('table.cp-matrix')).toBeNull();
    expect(mocks.loadTrackPathways).not.toHaveBeenCalled();
  });

  it('leaves the card out when the index has no track-pathways family', async () => {
    mocks.loadQueryManifest.mockResolvedValue(indexManifest(false));
    renderSection();
    await waitFor(() => expect(mocks.loadQueryManifest).toHaveBeenCalled());
    await waitFor(() => expect(section()).toBeNull());
    expect(slot()).toBeNull();
    expect(document.body.textContent).not.toMatch(/coming soon/i);
    expect(mocks.loadTrackPathways).not.toHaveBeenCalled();
  });

  it('says it could not load when no followed condition can be read, and tries again', async () => {
    mocks.loadTrackPathways.mockResolvedValue(null);
    renderSection();
    const retry = await screen.findByRole('button', { name: 'Try again' });
    expect(section()?.textContent).toContain('Could not load the pathways for these conditions.');
    expect(slot()).toBeNull();
    expect(mocks.queryGeneAcrossDatasets).not.toHaveBeenCalled();

    mocks.loadTrackPathways.mockImplementation((_d: Dataset[], _m: QueryManifest, i: number) => Promise.resolve(TRACK_PATHWAYS[i] ?? null));
    fireEvent.click(retry);
    await waitFor(() => expect(section()?.querySelector('.portal-verdict')).toBeTruthy());
  });

  it('says when the gene changes nowhere, without reading the index', async () => {
    const report = geneReport();
    report.groups = report.groups.map((g) => ({ ...g, tracks: g.tracks.map((t) => geneRow({ ...t, fdr: 0.5 })) }));
    mocks.queryGeneViaIndex.mockResolvedValue(report);
    renderSection();
    const note = await waitFor(() => within(section() as HTMLElement).getByText(/not significant \(FDR < 0\.05\) in any track/));
    expect(note.textContent).not.toContain('of the selected studies');
    expect(mocks.loadQueryManifest).not.toHaveBeenCalled();
  });

  describe('scoped to studies', () => {
    it('follows only the conditions of the selected studies', async () => {
      mocks.queryGeneViaIndex.mockResolvedValue(fourConditions());
      renderSection([MACAQUE]);
      const { cp, rows, heads } = await matrix();
      expect(verdict(cp)).toBe(
        'In the 2 conditions where OXT changes with a pathway analysis, 3 pathways are enriched; 2 in two or more (FDR < 0.05)',
      );
      // SON | PVN, ARC: the mouse condition is out of scope.
      expect(heads.map((h) => [h.querySelector('.cp-cond-fc')?.textContent, h.dataset.status])).toEqual([
        ['-0.90', 'read'], ['+1.80', 'read'], ['+0.70', 'no-analysis'],
      ]);
      expect(heads.every((h) => h.title.startsWith(MACAQUE.name))).toBe(true);
      // Insulin response is enriched only in the mouse condition, which is out of scope.
      expect(names(rows).sort()).toEqual(['GOBP_FEEDING_BEHAVIOR', 'HALLMARK_HYPOXIA', 'HALLMARK_OXIDATIVE_PHOSPHORYLATION']);
      expect(rows.map((r) => countCell(r).querySelector('span')?.textContent)).toEqual(
        names(rows).map((n) => (n === 'HALLMARK_HYPOXIA' ? '1 of 2' : '2 of 2')),
      );
      expect(followed()).toEqual([0, 1]);
    });

    it('says the gene changes nowhere in the selected studies', async () => {
      renderSection([MOUSE]);
      const note = await waitFor(() => within(section() as HTMLElement).getByText(/not significant \(FDR < 0\.05\) in any track/));
      expect(note.textContent).toContain('in any track of the selected studies');
      expect(mocks.loadQueryManifest).not.toHaveBeenCalled();
      expect(mocks.loadTrackPathways).not.toHaveBeenCalled();
    });

    it('stays loading while the study selection is undecided, without reading the index', async () => {
      renderSection(null);
      const status = within(section() as HTMLElement).getByRole('status');
      expect(status.textContent).toBe('Reading the pathway results of these conditions…');
      // No card frame while it waits: the line takes no room, so nothing appears and then leaves.
      expect(section()).not.toHaveClass('portal-card');
      expect(status).toHaveClass('visually-hidden');
      // Give any stray load a chance to land before checking nothing ran.
      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(within(section() as HTMLElement).getByRole('status')).toBeTruthy();
      expect(mocks.queryGeneViaIndex).not.toHaveBeenCalled();
      expect(mocks.loadQueryManifest).not.toHaveBeenCalled();
      expect(mocks.loadTrackPathways).not.toHaveBeenCalled();
    });
  });
});

// ── Baseline expression ─────────────────────────────────────────────────────

describe('BaselineSection', () => {
  it('shows the highest source groups, naming the group of a multi-group population', async () => {
    render(<BaselineSection symbol="OXT" />);
    const card = document.querySelector('[data-section="baseline-expression"]') as HTMLElement;
    expect(within(card).getByRole('status').textContent).toMatch(/Loading population expression/);
    expect(await within(card).findByText('PVH oxytocin')).toBeTruthy();
    expect(within(card).getByText('9000')).toBeTruthy();
    expect(within(card).getByText('SO AVP')).toBeTruthy();
    expect(within(card).getByText('AVP.QZ20.Ai_sup')).toBeTruthy();
    expect(within(card).getByTitle('SO AVP, source group AVP.QZ20.Ai_sup')).toBeTruthy();
    expect(within(card).getByTitle('PVH oxytocin').textContent).toBe('PVH oxytocin');
    expect(within(card).getByText(/top 2 of 2 source groups in 15 populations/)).toBeTruthy();
    expect(mocks.loadBaselineTeaser).toHaveBeenCalledWith('OXT');
  });
});

// ── Human reference atlases ─────────────────────────────────────────────────
//
// The real loader over the generated GTEx, HPA and Allen products
// (pnpm run build:expression-external) and the Visium ones
// (pnpm run build:expression-visium), read from public/ instead of fetched.

function productFetch(fail?: (url: string) => boolean) {
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    if (fail?.(String(url))) throw new Error('offline');
    return { ok: true, json: async () => JSON.parse(readFileSync(`public${String(url).split('?')[0]}`, 'utf8')) };
  }));
}

describe('ReferenceAtlasSection', () => {
  beforeEach(() => { resetSourceRequests(); resetSectionIndex(); });
  afterEach(() => { vi.unstubAllGlobals(); });

  it('shows GTEx, HPA subregions and every Allen probe for the human gene of a mouse symbol', async () => {
    productFetch();
    render(<ReferenceAtlasSection symbol="Pomc" />);
    const card = document.querySelector('[data-section="reference-atlases"]') as HTMLElement;
    expect(within(card).getByRole('status').textContent).toMatch(/Loading the reference atlases/);
    await within(card).findByText(/the human gene of the same symbol/);
    expect(card.querySelector('.portal-verdict b')?.textContent).toBe('POMC');
    const gtex = card.querySelector('[data-atlas="gtex"]') as HTMLElement;
    expect(within(gtex).getByText('7.79')).toBeTruthy();
    expect(gtex.textContent).toMatch(/Median of 257 donors; IQR 5\.10–15\.0/);
    expect(within(gtex).getByText('IQR')).toHaveAttribute('title', 'Interquartile range (25th–75th percentile)');
    // The donor mean is what the source's full survey ranks; the tile names it so the two agree.
    expect(within(gtex).getByText(/donor mean,\s+52\.6 TPM/)).toBeTruthy();
    const subregions = card.querySelector('[data-atlas="subregions"]') as HTMLElement;
    expect([...subregions.querySelectorAll('.portal-bar-label')].map((label) => label.textContent))
      .toEqual(['arcuate nucleus', 'supraoptic nucleus', 'ventromedial nucleus']);
    expect(within(subregions).getByText('68.4')).toBeTruthy();
    expect(within(subregions).getByText(/top 3 of 8 subregions/)).toBeTruthy();
    // Without a handler the tiles open nothing.
    expect(within(card).queryByRole('button', { name: /Every/ })).toBeNull();
    const allen = card.querySelector('[data-atlas="allen"]') as HTMLElement;
    expect([...allen.querySelectorAll('.portal-probe')].map((probe) => probe.textContent).sort())
      .toEqual(['A_23_P5875', 'CUST_15470_PI416261804', 'CUST_15474_PI416261804']);
    expect(within(allen).getByText('9.50')).toBeTruthy();
    expect(within(allen).getByText(/hypothalamic samples\s+\(102 across 6 donors\)/)).toBeTruthy();
  });

  it('ranks HYPOMAP Visium regional clusters by their pooled value, with a dot per donor and its credit', async () => {
    productFetch();
    render(<ReferenceAtlasSection symbol="Pomc" />);
    const card = document.querySelector('[data-section="reference-atlases"]') as HTMLElement;
    const visium = await waitFor(() => {
      const column = card.querySelector('[data-atlas="visium"]') as HTMLElement;
      expect(column?.querySelector('.portal-bars')).toBeTruthy();
      return column;
    });
    const rows = [...visium.querySelectorAll('.portal-bars li')];
    // Regional clusters ranked as the authors list them, except Unassigned; the top 3 under the sections.
    expect(rows.map((row) => row.querySelector('.portal-bar-label')?.textContent))
      .toEqual(['ARC · 7', 'VMH · 7', 'LTN · 6']);
    expect(within(visium).getByText(/Top 3 of \d+ regions/)).toBeTruthy();
    expect(rows[0].querySelectorAll('.portal-bar-dot')).toHaveLength(7);
    expect(within(rows[0] as HTMLElement).getByText('1208')).toBeTruthy();
    expect(within(visium).getByText(/unassigned spots are not ranked/)).toBeTruthy();
    expect(within(visium).getByText(/FFPE Visium probe-count CPM, not comparable with TPM or nCPM/)).toBeTruthy();
    expect(within(visium).getByText(/7 donors in all/)).toBeTruthy();
    expect(within(visium).getByText(/55 µm spot mixes several cells/)).toBeTruthy();
    expect(visium.querySelector('a[href="https://doi.org/10.17863/CAM.111988"]')).toBeTruthy();
    expect(visium.querySelector('a[href="https://creativecommons.org/licenses/by/4.0/"]')).toBeTruthy();
    expect(within(visium).getByText(/converted to CPM by HypoExplorer/)).toBeTruthy();
  });

  it('opens the precomputed Visium section images of a curated gene', async () => {
    productFetch();
    render(<ReferenceAtlasSection symbol="Pomc" />);
    const open = await screen.findByRole('button', { name: 'POMC on all 9 sections' });
    fireEvent.click(open);
    const dialog = await screen.findByRole('dialog', { name: 'POMC · HYPOMAP Visium sections' });
    // Each section is a pair: the authors' regional clusters, then the gene.
    const images = [...dialog.querySelectorAll('img')];
    expect(images.map((image) => image.getAttribute('src')?.split('?')[0])).toEqual(
      Array.from({ length: 9 }, (_, at) => [`/expression/visium/sections/regions/section-${at + 1}.webp`, `/expression/visium/sections/POMC/section-${at + 1}.webp`]).flat());
    expect(images[0].getAttribute('alt')).toBe('Regional clusters in Section 1 of 9, labeled MPOA, SCN.');
    expect(images[1].getAttribute('alt')).toMatch(/^POMC in Section 1 of 9 \(12,373 spots\)/);
    expect([...dialog.querySelectorAll('.visium-sections-tag')].map((tag) => tag.textContent)).toContain('ARC');
    expect(dialog.querySelectorAll('.visium-sections-key li')).toHaveLength(23);
    expect(within(dialog).getByText(/log1p\(count \/ spot library × 10\^4\).*from 0 to 3/)).toBeTruthy();
    expect(within(dialog).getByText(/anterior to posterior/)).toBeTruthy();
    expect(dialog.querySelector('a[href="https://creativecommons.org/licenses/by/4.0/"]')).toBeTruthy();
  });

  it('leads the Visium tile with a carousel of the sections, opening on one that holds the top region', async () => {
    productFetch();
    render(<ReferenceAtlasSection symbol="Pomc" />);
    const carousel = await screen.findByRole('region', { name: 'POMC on the HYPOMAP Visium sections' });
    expect(carousel.getAttribute('aria-roledescription')).toBe('carousel');
    const slides = [...carousel.querySelectorAll('.visium-carousel-slide')];
    expect(slides).toHaveLength(9);
    // Each slide is one section's pair: the regional clusters, then the precomputed gene image.
    expect([...slides[0].querySelectorAll('img')].map((image) => image.getAttribute('src')?.split('?')[0]))
      .toEqual(['/expression/visium/sections/regions/section-1.webp', '/expression/visium/sections/POMC/section-1.webp']);
    // ARC ranks first, so it opens on the first section that labels ARC.
    const index = JSON.parse(readFileSync('public/expression/visium/sections/index.json', 'utf8'));
    const start = startSection(index, ['ARC']);
    expect(index.regions.labels.some((label: { region: string; section: number }) => label.region === 'ARC' && label.section === index.sections[start].section)).toBe(true);
    const position = carousel.querySelector('.visium-carousel-position')!;
    expect(position.textContent).toBe(`${index.sections[start].label} of 9`);
    const dots = [...carousel.querySelectorAll('.visium-carousel-dots button')];
    expect(dots.map((dot) => dot.getAttribute('aria-current'))).toEqual(dots.map((_, at) => (at === start ? 'true' : null)));
    // Only the slide in view is exposed to assistive technology.
    expect(slides.filter((slide) => !slide.hasAttribute('aria-hidden'))).toEqual([slides[start]]);
    // The buttons, the dots and the keys step it.
    fireEvent.click(within(carousel).getByRole('button', { name: 'Next section' }));
    expect(position.textContent).toBe(`${index.sections[start + 1].label} of 9`);
    fireEvent.keyDown(carousel.querySelector('.visium-carousel-track')!, { key: 'Home' });
    expect(position.textContent).toBe('Section 1 of 9');
    expect((within(carousel).getByRole('button', { name: 'Previous section' }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(dots[8]);
    expect(position.textContent).toBe('Section 9 of 9');
    expect((within(carousel).getByRole('button', { name: 'Next section' }) as HTMLButtonElement).disabled).toBe(true);
    // The full grid stays one click away.
    expect(screen.getByRole('button', { name: 'POMC on all 9 sections' })).toBeTruthy();
  });

  it('keeps every step of quick clicks while the carousel is still gliding', async () => {
    productFetch();
    render(<ReferenceAtlasSection symbol="Pomc" />);
    const carousel = await screen.findByRole('region', { name: 'POMC on the HYPOMAP Visium sections' });
    const track = carousel.querySelector('.visium-carousel-track') as HTMLElement;
    Object.defineProperty(track, 'clientWidth', { configurable: true, value: 100 });
    Object.defineProperty(track, 'scrollLeft', { configurable: true, writable: true, value: 0 });
    const glidesTo: number[] = [];
    track.scrollTo = ((options: ScrollToOptions) => { glidesTo.push(options.left ?? 0); }) as typeof track.scrollTo;
    const scrollTo = async (left: number) => {
      track.scrollLeft = left;
      fireEvent.scroll(track);
      await new Promise((resolve) => setTimeout(resolve, 40));
    };
    const position = carousel.querySelector('.visium-carousel-position')!;
    fireEvent.keyDown(track, { key: 'Home' });
    await scrollTo(0);
    expect(position.textContent).toBe('Section 1 of 9');
    const next = within(carousel).getByRole('button', { name: 'Next section' });
    fireEvent.click(next);
    // The glide's first frames still round to Section 1: the label holds Section 2, and the next click counts from it.
    await scrollTo(20);
    expect(position.textContent).toBe('Section 2 of 9');
    fireEvent.click(next);
    expect(position.textContent).toBe('Section 3 of 9');
    expect(glidesTo.slice(-2)).toEqual([100, 200]);
    // Arrived: the scroll position leads again, and a finger moves the label with the track.
    await scrollTo(200);
    expect(position.textContent).toBe('Section 3 of 9');
    fireEvent.pointerDown(track);
    await scrollTo(300);
    expect(position.textContent).toBe('Section 4 of 9');
  });

  it('finds the scrolling container a carousel sits in', () => {
    const outer = document.createElement('div');
    outer.style.overflowY = 'auto';
    const middle = document.createElement('div');
    const inner = document.createElement('section');
    outer.append(middle);
    middle.append(inner);
    document.body.append(outer);
    try {
      expect(scrollContainer(inner)).toBe(outer);
      outer.style.overflowY = 'visible';
      // A phone layout lets the window scroll: observe from the viewport.
      expect(scrollContainer(inner)).toBeNull();
    } finally {
      outer.remove();
    }
  });

  it('watches for the carousel from the page container that scrolls, a screen ahead', async () => {
    productFetch();
    const observed: Array<{ root: Element | Document | null | undefined; rootMargin?: string }> = [];
    class Watcher {
      constructor(_callback: IntersectionObserverCallback, options?: IntersectionObserverInit) { observed.push({ root: options?.root, rootMargin: options?.rootMargin }); }
      observe() {}
      unobserve() {}
      disconnect() {}
      takeRecords() { return []; }
    }
    vi.stubGlobal('IntersectionObserver', Watcher);
    try {
      render(<div data-testid="page" style={{ overflowY: 'auto' }}><ReferenceAtlasSection symbol="Pomc" /></div>);
      await screen.findByRole('region', { name: 'POMC on the HYPOMAP Visium sections' });
      await waitFor(() => expect(observed.length).toBeGreaterThan(0));
      expect(observed.at(-1)).toEqual({ root: screen.getByTestId('page'), rootMargin: '100% 0px' });
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('picks the carousel start from the highest-ranked region that a section labels', () => {
    const sections = [1, 2, 3].map((section) => ({ section, label: `Section ${section}`, width: 10, height: 10, spots: 1 }));
    const index = { sections, regions: { labels: [{ region: 'PVN', section: 2, x: 1, y: 1 }, { region: 'ARC', section: 3, x: 1, y: 1 }] } } as unknown as Parameters<typeof startSection>[0];
    expect(startSection(index, ['ME', 'ARC', 'PVN'])).toBe(2);
    expect(startSection(index, ['PVN', 'ARC'])).toBe(1);
    expect(startSection(index, ['Vascular'])).toBe(0);
    expect(startSection(index, [])).toBe(0);
  });

  it('offers no sections for any other measured gene without interactive maps', async () => {
    productFetch();
    render(<ReferenceAtlasSection symbol="GLP1R" />);
    await screen.findByText(/7 donors in all/);
    // Let the section index settle: still no button, and no unclickable list of curated genes.
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(screen.queryByRole('button', { name: /on all 9 sections/ })).toBeNull();
    expect(screen.queryByText(/Section images are precomputed/)).toBeNull();
    expect(screen.queryByRole('region', { name: /HYPOMAP Visium sections/ })).toBeNull();
  });

  it('draws any other measured gene from its spot counts when interactive maps are on', async () => {
    productFetch();
    vi.stubEnv('VITE_VISIUM_MAPS', '1');
    // One spot per section, in the shipped frames; GLP1R has counts in Sections 2 and 9.
    const index = JSON.parse(readFileSync('public/expression/visium/sections/index.json', 'utf8'));
    const sections = index.sections.map((frame: { section: number; width: number; height: number }) => ({ ...frame, spots: 1, radius: 2.9 }));
    const geometryRaw = encodeGeometry({
      regions: ['ARC'], sections, x: Uint16Array.from(sections.map(() => 40)), y: Uint16Array.from(sections.map(() => 40)),
      region: new Uint8Array(9), library: Uint32Array.from(sections.map(() => 1000)),
    });
    const geometryGz = gzipSync(geometryRaw);
    const shardRaw = encodeShard(new Map([['GLP1R', encodeGene({ index: Uint32Array.from([1, 8]), count: Uint32Array.from([2, 40]) })]]));
    const shardGz = gzipSync(shardRaw);
    const hashes = new Uint8Array(SHARD_COUNT * 32);
    const sha = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest();
    hashes.set(sha(shardRaw), shardOf('GLP1R') * 32);
    const manifest = Buffer.from(JSON.stringify({
      schemaVersion: 1, tag: visiumRelease.tag, genes: 1, spots: 9, regions: ['ARC'], shards: { count: SHARD_COUNT, written: 1 },
      files: [
        { path: GEOMETRY_FILE, sha256: sha(geometryGz).toString('hex'), rawSha256: sha(geometryRaw).toString('hex') },
        { path: SHARD_HASHES_FILE, sha256: sha(hashes).toString('hex') },
      ],
      credit: 'Tadross et al. 2025, per-spot counts.', license: 'CC BY 4.0', licenseUrl: 'https://creativecommons.org/licenses/by/4.0/',
    }));
    const files = new Map<string, Uint8Array>([[MANIFEST_FILE, manifest], [GEOMETRY_FILE, geometryGz], [SHARD_HASHES_FILE, hashes], [shardFile(shardOf('GLP1R')), shardGz]]);
    _setMapTransport(async (file) => new Uint8Array(files.get(file)!), sha(manifest).toString('hex'));
    const fills: string[] = [];
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(() => ({
      set fillStyle(value: string) { fills.push(value); },
      fillRect() {}, beginPath() {}, moveTo() {}, arc() {}, fill() {},
    }) as unknown as CanvasRenderingContext2D);
    try {
      render(<ReferenceAtlasSection symbol="GLP1R" />);
      // The tile's carousel draws the gene too, one canvas per slide.
      const carousel = await screen.findByRole('region', { name: 'GLP1R on the HYPOMAP Visium sections' });
      await waitFor(() => expect(carousel.querySelectorAll('canvas')).toHaveLength(9));
      fireEvent.click(await screen.findByRole('button', { name: 'GLP1R on all 9 sections' }));
      const dialog = await screen.findByRole('dialog', { name: 'GLP1R · HYPOMAP Visium sections' });
      await within(dialog).findByText(/2 of 9 spots have a GLP1R count/);
      const canvases = [...dialog.querySelectorAll('canvas')];
      expect(canvases).toHaveLength(9);
      expect(canvases[0].getAttribute('aria-label')).toMatch(/^GLP1R in Section 1 of 9/);
      // Regions stay the precomputed images; the gene is drawn.
      expect(dialog.querySelectorAll('img')).toHaveLength(9);
      // Section 1 has no count (light grey); Section 9's spot is above 3, the top colour.
      // The canvases draw in an effect after the text renders, so wait for the fills.
      await waitFor(() => {
        expect(fills).toContain('rgb(233, 233, 233)');
        expect(fills).toContain('rgb(6, 48, 42)');
      });
      expect(within(dialog).getByText(/Tadross et al\. 2025, per-spot counts\./)).toBeTruthy();
    } finally {
      _setMapTransport(null);
      vi.unstubAllEnvs();
      vi.restoreAllMocks();
    }
  });

  it('finds the spot under a point of a drawn section, and reads out its region and value', () => {
    // Positions are quarter pixels; discs of radius 3 px at (5, 5), (11, 5) and, in Section 2, (5, 5).
    const geometry = {
      regions: ['ARC', 'VMH'],
      sections: [{ section: 1, width: 20, height: 12, spots: 2, radius: 3 }, { section: 2, width: 10, height: 10, spots: 1, radius: 3 }],
      x: Uint16Array.from([20, 44, 20]), y: Uint16Array.from([20, 20, 20]),
      region: Uint8Array.from([0, 1, 1]), library: Uint32Array.from([1000, 1000, 1000]),
    };
    expect(spotAt(geometry, 0, 5.5, 4.5)).toBe(0);
    expect(spotAt(geometry, 0, 10, 6)).toBe(1);
    expect(spotAt(geometry, 0, 19, 11)).toBe(-1);
    expect(spotAt(geometry, 1, 5, 5)).toBe(2);
    const map = { geometry, counts: { index: Uint32Array.from([1]), count: Uint32Array.from([4]) }, values: Float32Array.from([0, 3.7, 0]),
      credit: { text: '', license: '', licenseUrl: '' } };
    expect(spotReadout(map, 1)).toBe('VMH · 3.70');
    expect(spotReadout(map, 0)).toBe('ARC · 0');
    // The same values in words, for a reader who cannot point at a spot.
    expect(sectionSummary(map, 0)).toBe('1 spot has a count; highest in VMH (up to 3.70).');
    expect(sectionSummary(map, 1)).toBe('No spot in this section has a count.');
  });

  it('offers the Allen samples in brain space only with the prototype flag on', async () => {
    productFetch();
    render(<ReferenceAtlasSection symbol="Pomc" />);
    await screen.findByText(/7 donors in all/);
    expect(screen.queryByRole('button', { name: /samples in brain space/ })).toBeNull();
  });

  it('draws every Allen sample at its MNI coordinates in a coronal and a sagittal view (prototype)', async () => {
    productFetch();
    vi.stubEnv('VITE_ALLEN_SAMPLE_MAP', '1');
    try {
      render(<ReferenceAtlasSection symbol="Pomc" />);
      fireEvent.click(await screen.findByRole('button', { name: 'POMC samples in brain space' }));
      const dialog = await screen.findByRole('dialog', { name: 'POMC · Allen samples in brain space (prototype)' });
      const views = await within(dialog).findAllByRole('img', { name: /samples by MNI/ });
      expect(views.map((view) => view.getAttribute('aria-label'))).toEqual([
        expect.stringMatching(/^Coronal \(seen from the front\): 102 samples by MNI x and z/),
        expect.stringMatching(/^Sagittal \(seen from the side\): 102 samples by MNI y and z/),
      ]);
      for (const view of views) expect(view.querySelectorAll('circle')).toHaveLength(102);
      // It opens on the strongest probe, where the arcuate nucleus stands out.
      expect((within(dialog).getByRole('combobox', { name: 'Probe' }) as HTMLSelectElement).selectedOptions[0].textContent).toBe('A_23_P5875');
      // Each dot names its structure, donor and value; the arcuate nucleus is labelled at its samples' centre.
      expect(views[0].querySelector('circle title')?.textContent).toMatch(/^[A-Za-z]+ · .+ · donor H\d+\.\d+ · (-?\d+\.\d{2} log2|no value)$/);
      expect([...views[0].querySelectorAll('.allen-map-label')].map((label) => label.textContent)).toContain('ARH');
      expect(within(dialog).getByText(/Prototype\. Each dot is the centre of one dissected tissue sample/)).toBeTruthy();
      expect(dialog.querySelector('a[href="https://doi.org/10.1038/nature11405"]')).toBeTruthy();
      // The MNI atlas outlines lie under the dots, credited under CC BY 4.0: the hypothalamus, eight nuclei, two landmarks.
      await waitFor(() => expect(views[0].querySelectorAll('path[data-outline]')).toHaveLength(11));
      expect([...views[1].querySelectorAll('path[data-outline]')].map((path) => `${path.getAttribute('class')}:${path.getAttribute('data-outline')}`)).toEqual([
        'allen-map-region:HYP', ...['MPO', 'SC', 'SO', 'Pa', 'VM', 'DM', 'AN', 'MM'].map((key) => `allen-map-nucleus:${key}`),
        'allen-map-landmark:AC', 'allen-map-landmark:FX',
      ]);
      expect(views[0].querySelector('path[data-outline="AN"] title')?.textContent).toBe('arcuate hypothalamic nucleus (AN), atlas outline');
      expect(dialog.querySelector('a[href="https://doi.org/10.1038/s41597-020-00644-6"]')).toBeTruthy();
      expect(within(dialog).getByText(/sit about 5 mm dorsal of the matching atlas nuclei/)).toBeTruthy();
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('gives both Allen views one padded millimetre scale, widened for the atlas but not its landmarks', () => {
    const points = [
      { donor: 'a', acronym: 'ARH', structure: '', hemisphere: 'left', x: -3.2, y: -6.4, z: -10.1, value: 1 },
      { donor: 'b', acronym: 'PVH', structure: '', hemisphere: 'left', x: 2.5, y: 1.1, z: 4.9, value: 2 },
    ];
    const extents = sampleExtents(points);
    expect(extents).toEqual({ x: { min: -6, max: 5 }, y: { min: -9, max: 4 }, z: { min: -13, max: 7 } });
    const outlines = [
      { abbreviation: 'AN', name: 'arcuate', kind: 'nucleus' as const, coronal: [[[-4.8, -18.8], [4.3, -13.3]]] as Array<Array<[number, number]>>, sagittal: [[[-5.8, -18.8], [0.3, -13.3]]] as Array<Array<[number, number]>> },
      { abbreviation: 'AC', name: 'commissure', kind: 'landmark' as const, coronal: [[[-30, -15], [30, -3]]] as Array<Array<[number, number]>>, sagittal: [[[-5, -15], [6, -3]]] as Array<Array<[number, number]>> },
    ];
    expect(withOutlines(extents, outlines)).toEqual({ x: { min: -7, max: 7 }, y: { min: -9, max: 4 }, z: { min: -21, max: 7 } });
  });

  it('says a gene outside the Visium probe panel is not measured there', async () => {
    productFetch();
    render(<ReferenceAtlasSection symbol="IGF2" />);
    expect(await screen.findByText('IGF2: not measured in this Visium probe panel.')).toBeTruthy();
  });

  it('keeps the other atlases when one provider cannot be read', async () => {
    productFetch((url) => url.includes('/allen-human/'));
    render(<ReferenceAtlasSection symbol="POMC" />);
    const card = document.querySelector('[data-section="reference-atlases"]') as HTMLElement;
    const allen = await waitFor(() => {
      const column = card.querySelector('[data-atlas="allen"]') as HTMLElement;
      expect(column).toBeTruthy();
      return column;
    });
    expect(within(allen).getByText('Could not load this atlas.')).toBeTruthy();
    expect(within(card.querySelector('[data-atlas="gtex"]') as HTMLElement).getByText('7.79')).toBeTruthy();
    // The query is the human gene's own symbol, so there is no match line.
    expect(card.querySelector('.portal-verdict')).toBeNull();
  });

  it('says when a gene is in none of the atlases', async () => {
    productFetch();
    render(<ReferenceAtlasSection symbol="NOT_A_GENE_123" />);
    expect(await screen.findAllByText('NOT_A_GENE_123 is not in this atlas.')).toHaveLength(4);
  });

  it('fills the human single-cell slot with the HPA clusters', async () => {
    productFetch();
    render(<ReferenceAtlasSection symbol="Pomc" />);
    const card = await waitFor(() => {
      const block = document.querySelector('[data-section="single-cell-human"]') as HTMLElement;
      expect(block).toBeTruthy();
      return block;
    });
    expect(within(card).getByText('c-1 · splatter')).toBeTruthy();
    expect(within(card).getByText('27.4')).toBeTruthy();
    expect(within(card).getByText(/top 3 of 26 clusters/)).toBeTruthy();
  });
});

describe('GeneExpressionCards', () => {
  beforeEach(() => resetSourceRequests());
  afterEach(() => { vi.unstubAllGlobals(); });

  it('sets an animal row and a human row of source tiles, each opening its own source under its row', async () => {
    productFetch();
    const onOpenExpression = vi.fn();
    render(<GeneExpressionCards symbol="OXT" onOpenExpression={onOpenExpression} />);
    const section = screen.getByRole('region', { name: 'Where OXT is expressed' });
    const mouse = within(section).getByRole('region', { name: 'Animal hypothalamus' });
    expect(await within(mouse).findByText('PVH oxytocin')).toBeTruthy();
    // Without the atlas build there is no single-cell tile at all, not a "coming soon" one.
    expect(mouse.querySelector('[data-tile="single-cell"]')).toBeNull();
    // The study library: each population's highest cohort, its study and cohort named, in the shared unit.
    const studies = mouse.querySelector('[data-section="study-populations"]') as HTMLElement;
    expect(await within(studies).findByText('Hypothalamic OXT')).toBeTruthy();
    expect(within(studies).getByText('GSE242245 · Vehicle')).toBeTruthy();
    expect(within(studies).getByText(/2 of the 3 populations with OXT use this unit; the rest are listed/)).toBeTruthy();
    const tissueTile = mouse.querySelector('[data-section="tissue"]') as HTMLElement;
    expect(within(tissueTile).getByText('OXT is not among the genes these 6 sources retained.')).toBeTruthy();
    // The tissue tile names the species its sources come from.
    expect(within(tissueTile).getByText('mouse, rat and pig')).toBeTruthy();
    const human = section.querySelector('[data-section="reference-atlases"]') as HTMLElement;
    expect(human.contains(mouse)).toBe(false);
    await waitFor(() => expect(human.querySelector('[data-atlas="gtex"] .portal-ref-value')).toBeTruthy(), { timeout: 5000 });
    expect(section.querySelector('[data-section="expression-survey"]')).toBeNull();

    // An animal tile opens its source alone, under the animal row.
    const open = within(mouse).getByRole('button', { name: 'Every source group' });
    expect(open).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(open);
    // The tile keeps its label; its chevron turns while the panel is open.
    const close = within(mouse).getByRole('button', { name: 'Every source group' });
    expect(close).toHaveAttribute('aria-expanded', 'true');
    const panel = within(mouse).getByRole('region', { name: /^NeuroSeq sorted populations OXT in each cohort/ });
    expect(close.getAttribute('aria-controls')).toBe(panel.id);
    expect(mouse.querySelector('.gene-tile--open')?.getAttribute('data-tile')).toBe('neuroseq');
    expect(await within(panel).findByRole('heading', { name: 'Hypothalamic populations' }, { timeout: 5000 })).toBeTruthy();
    expect(within(panel).queryByRole('textbox')).toBeNull();
    // Held to NeuroSeq: no collection choice until the reader releases it.
    expect(within(panel).queryByRole('combobox', { name: 'Source collection' })).toBeNull();
    fireEvent.click(within(panel).getByRole('button', { name: 'All sources and filters' }));
    expect(await within(panel).findByRole('combobox', { name: 'Source collection' }, { timeout: 5000 })).toHaveValue('neuroseq');

    // A human tile replaces it, under the human row.
    fireEvent.click(within(human).getByRole('button', { name: 'Every donor' }));
    expect(mouse.querySelector('[data-drill]')).toBeNull();
    const gtex = within(section).getByRole('region', { name: /^GTEx v10 hypothalamus OXT in each cohort/ });
    expect(mouse.contains(gtex)).toBe(false);
    expect(human.compareDocumentPosition(gtex) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(await within(gtex).findByRole('heading', { name: 'Human hypothalamus · GTEx v10' }, { timeout: 5000 })).toBeTruthy();
    fireEvent.click(within(gtex).getByRole('button', { name: 'Close GTEx v10 hypothalamus' }));
    expect(section.querySelector('[data-section="expression-survey"]')).toBeNull();
    // The panel's × hands focus back to the tile that opened it.
    expect(document.activeElement).toBe(within(human).getByRole('button', { name: 'Every donor' }));

    // The Visium row is first on screen, and its survey follows it in the DOM too, so Tab reaches it next.
    fireEvent.click(within(human).getByRole('button', { name: 'Every region and donor' }));
    const visiumTile = human.querySelector('[data-tile="visium"]') as HTMLElement;
    expect(visiumTile.nextElementSibling?.getAttribute('data-drill')).toBe('visium');
    expect(human.querySelector('[data-tile="clusters"]')?.nextElementSibling).toBeNull();
    fireEvent.click(within(human).getByRole('button', { name: 'Every region and donor' }));

    fireEvent.click(within(section).getByRole('button', { name: 'Compare with other genes →' }));
    expect(onOpenExpression).toHaveBeenCalledTimes(1);
    // The survey opens with this gene typed, ready for the genes to compare it with.
    expect(offeredSurveyGene()).toBe('OXT');
    clearSurveyGene();
  });

  it('opens every source at once in the scope the survey page handed over', async () => {
    productFetch();
    render(<GeneExpressionCards symbol="OXT" surveyScope={{
      mode: 'tissue', collection: 'neuroseq', region: 'all', includeSfo: false, selectedIds: null, tissueKind: 'external', referenceOnly: false,
    }} />);
    const survey = await screen.findByRole('region', { name: /Every source and sample/ });
    expect(survey.getAttribute('data-drill')).toBe('handoff');
    expect(await within(survey).findByRole('button', { name: /Reference atlases/, pressed: true }, { timeout: 5000 })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Compare with other genes →' })).toBeNull();
  });

  it('puts the HypoMap preview behind the single-cell tile, keeping every other source', async () => {
    vi.stubEnv('VITE_HYPOMAP_EXPRESSION', '1');
    try {
      productFetch();
      render(<GeneExpressionCards symbol="OXT" onOpenExpression={vi.fn()} />);
      const section = screen.getByRole('region', { name: 'Where OXT is expressed' });
      const mouse = within(section).getByRole('region', { name: 'Animal hypothalamus' });
      expect(await within(mouse).findByText('PVH oxytocin')).toBeTruthy();
      expect(mouse.querySelector('[data-tile="single-cell"]')).toBeTruthy();
      expect(section.querySelector('[data-section="reference-atlases"]')).toBeTruthy();
      expect(within(section).queryByRole('region', { name: 'Mouse single-cell expression in HypoMap' })).toBeNull();
      fireEvent.click(within(mouse).getByRole('button', { name: 'Open the atlas' }));
      const preview = within(mouse).getByRole('region', { name: 'Mouse single-cell expression in HypoMap' });
      expect(await within(preview).findByText('OXT is not in the atlas export.')).toBeTruthy();
    } finally {
      vi.unstubAllEnvs();
    }
  });
});

describe('GeneExpressionCards: frames and surveys', () => {
  beforeEach(() => resetSourceRequests());
  afterEach(() => { vi.unstubAllGlobals(); });

  it('draws every tile frame at once and announces the atlases in one line that takes no room', async () => {
    productFetch();
    render(<GeneExpressionCards symbol="OXT" />);
    const section = screen.getByRole('region', { name: 'Where OXT is expressed' });
    const human = section.querySelector('[data-section="reference-atlases"]') as HTMLElement;
    // The three animal tiles and all five human tiles are there before any source has answered,
    // so the cards under them never move as the sources land. The Visium sections lead the human row.
    expect([...section.querySelectorAll('.gene-tile')].map((tile) => tile.getAttribute('data-tile')))
      .toEqual(['neuroseq', 'studies', 'tissue', 'visium', 'gtex', 'allen', 'subregions', 'clusters']);
    expect((human.querySelector('[data-tile="visium"]') as HTMLElement).style.order).toBe('-10');
    const status = within(human).getByRole('status');
    expect(status).toHaveClass('visually-hidden');
    expect(status.textContent).toBe('Loading the reference atlases…');
    // A source that has not answered offers no survey yet.
    expect(within(section).queryByRole('button', { name: /^Every / })).toBeNull();

    await waitFor(() => expect(human.querySelector('[data-atlas="gtex"] .portal-ref-value')).toBeTruthy(), { timeout: 5000 });
    expect(within(human).queryByRole('status')).toBeNull();
    // The readouts arrive under the shared fade, inside the frames that were already there.
    expect(human.querySelector('[data-atlas="gtex"] .portal-ref-value')?.parentElement).toHaveClass('motion-fade');
    // The Visium credit's links are the site's reference links, not bare anchors.
    const credit = [...human.querySelectorAll('.portal-credit a')];
    expect(credit).toHaveLength(3);
    for (const link of credit) expect(link).toHaveClass('site-reference-link');
  });

  it('offers a tile\'s survey only where its source holds the gene', async () => {
    productFetch();
    render(<GeneExpressionCards symbol="OXT" />);
    const mouse = screen.getByRole('region', { name: 'Animal hypothalamus' });
    expect(await within(mouse).findByText('OXT is not among the genes these 6 sources retained.')).toBeTruthy();
    expect(await within(mouse).findByRole('button', { name: 'Every source group' })).toBeTruthy();
    // Nothing to open in the tissue sources, so no "Every tissue source".
    expect(within(mouse).queryByRole('button', { name: 'Every tissue source' })).toBeNull();
    // A label's second line is cut with an ellipsis on screen; its title carries it in full.
    const sub = mouse.querySelector('[data-section="study-populations"] .portal-bar-sub') as HTMLElement;
    expect(sub.title).toBe(sub.textContent);
  });

  it('sets an open survey in the tile grid, directly after its own tile\'s row', async () => {
    productFetch();
    render(<GeneExpressionCards symbol="OXT" />);
    const mouse = screen.getByRole('region', { name: 'Animal hypothalamus' });
    fireEvent.click(await within(mouse).findByRole('button', { name: 'Every study population' }));
    const panel = mouse.querySelector('[data-drill="studies"]') as HTMLElement;
    const grid = mouse.querySelector('.gene-expr-tiles') as HTMLElement;
    expect(panel.parentElement).toBe(grid);
    const order = (tile: string) => (grid.querySelector(`[data-tile="${tile}"]`) as HTMLElement).style.order;
    expect([order('neuroseq'), order('studies'), order('tissue')]).toEqual(['0', '10', '20']);
    // One tile across (a phone): straight under the second tile. Two across:
    // after the first row. Four across: after the row's last place.
    const style = panel.getAttribute('style') ?? '';
    expect(style).toContain('--drill-order-1: 15');
    expect(style).toContain('--drill-order-2: 15');
    expect(style).toContain('--drill-order-4: 35');
  });
});

describe('FamilySection', () => {
  const teaser = (levels: Array<{ id: string; mean: number }>, extra: Record<string, unknown> = {}) => ({
    measured: levels.length, total: 5, unit: 'log2', inUnit: levels.length, unread: 0, species: ['Mus musculus'],
    levels: levels.map(({ id, mean }) => ({ sourceId: id, label: id, study: 'GSE1', cohort: 'Control', mean, n: 3 })),
    ...extra,
  });
  const widths = (container: HTMLElement) => [...container.querySelectorAll<HTMLElement>('.portal-bar')]
    .map((bar) => [bar.style.marginLeft, bar.style.width]);

  it('draws a measured zero with no width and a negative mean left of zero', async () => {
    mocks.loadFamilyTeaser.mockResolvedValueOnce(teaser([{ id: 'zero', mean: 0 }, { id: 'below', mean: -1.5 }]));
    const { container } = render(<FamilySection symbol="Pomc" family="tissue" />);
    expect(await screen.findByText('below')).toBeTruthy();
    expect(widths(container)).toEqual([['100%', '0%'], ['0%', '100%']]);
    expect((container.querySelector('.portal-bar-zero') as HTMLElement).style.left).toBe('100%');
    expect(container.innerHTML).not.toContain('NaN');
  });

  it('draws nothing, not NaN, when every shown mean is zero', async () => {
    mocks.loadFamilyTeaser.mockResolvedValueOnce(teaser([{ id: 'a', mean: 0 }, { id: 'b', mean: 0 }]));
    const { container } = render(<FamilySection symbol="Pomc" family="studies" />);
    expect(await screen.findByText('b')).toBeTruthy();
    expect(widths(container)).toEqual([['0%', '0%'], ['0%', '0%']]);
    expect(container.querySelector('.portal-bar-zero')).toBeNull();
  });

  it('counts sources it could not read apart from sources that lack the gene', async () => {
    mocks.loadFamilyTeaser.mockResolvedValueOnce(teaser([], { measured: 0, inUnit: 0, unit: '', unread: 2 }));
    render(<FamilySection symbol="Pomc" family="studies" />);
    expect(await screen.findByText(/Pomc is not among the genes the 3 populations that loaded retained\. 2 of the 5 populations could not be read/)).toBeTruthy();
  });

  it('says it could not load the family when nothing was read, and tries again', async () => {
    mocks.loadFamilyTeaser.mockResolvedValueOnce(null);
    render(<FamilySection symbol="Pomc" family="studies" />);
    expect(await screen.findByText('Could not load these populations.')).toBeTruthy();
    mocks.loadFamilyTeaser.mockResolvedValueOnce(teaser([{ id: 'retried', mean: 2 }]));
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('retried')).toBeTruthy();
  });

  it('names species by common name', () => {
    expect(speciesPhrase(['Mus musculus', 'Rattus norvegicus', 'Sus scrofa'])).toBe('mouse, rat and pig');
    expect(speciesPhrase(['Mus musculus'])).toBe('mouse');
    expect(speciesPhrase(['Gallus gallus', 'Mus musculus'])).toBe('Gallus gallus and mouse');
  });
});
