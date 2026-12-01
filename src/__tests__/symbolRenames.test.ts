import { describe, it, expect } from 'vitest';
import {
  buildSymbolRenames, readStored, renameAuthorityOf, renameGroupOf, renameGroupsFor, renamePartners, storedPartnerKeys,
} from '../data/symbolRenames';
import { compareCell } from '../compare/compareCell';
import {
  compareGenesCsv, compareGenesWorkbook, compareSummaryLongRows, compareSummaryRows, compareValueRows, compareValuesCsv,
} from '../compare/compareSummary';
import { resolveGeneCI } from '../compare/resolveGene';
import { loadExportEvidence } from '../utils/lazyExport';
import { renamedStudies } from '../crossdataset/GeneReport';
import { geneRow } from '../data/crossDatasetRows';
import { BULK_DATASET_FIXTURE, MACAQUE_DATASET, makePopData } from './fixtures';
import type { CompareColumn } from '../compare/compareColumns';
import type { DatasetGroup, PopData } from '../types';

// MGI renamed Gm8773 to Fam237b; HGNC renamed AARS to AARS1. The payload names
// its authorities once and refers to them by position.
const PAYLOAD = {
  v: 1,
  authorities: ['HGNC', 'MGI'],
  groups: [[0, 'AARS1', 'AARS'], [1, 'Fam237b', 'Gm8773'], [1, 'Newa', 'Olda', 'Oldb']],
};
const renames = buildSymbolRenames(PAYLOAD)!;

describe('the rename table', () => {
  it('decodes groups into case-insensitive members per authority', () => {
    expect(renameGroupOf(renames, 'GM8773', 'MGI')).toEqual({
      authority: 'MGI', current: 'Fam237b', retired: ['Gm8773'], members: ['Fam237b', 'Gm8773'],
    });
    expect(renamePartners(renames, 'fam237b', 'MGI')).toEqual(['Gm8773']);
    expect(renamePartners(renames, 'Olda', 'MGI')).toEqual(['Newa', 'Oldb']);
  });

  it('keeps each group in its own authority', () => {
    expect(renameGroupOf(renames, 'Gm8773', 'HGNC')).toBeNull();
    expect(renameGroupOf(renames, 'AARS', 'MGI')).toBeNull();
    expect(renameGroupOf(renames, 'Gm8773', null)).toBeNull();
    expect(renameGroupsFor(renames, 'aars').map((g) => g.authority)).toEqual(['HGNC']);
  });

  it('drops a row with a malformed member instead of throwing', () => {
    const table = buildSymbolRenames({ v: 1, authorities: ['MGI'], groups: [[0, 'Fam237b', null], [0, 'Newa', ''], [0, 'Pomc', 'Pomc1']] });
    expect(renameGroupOf(table, 'Fam237b', 'MGI')).toBeNull();
    expect(renameGroupOf(table, 'Newa', 'MGI')).toBeNull();
    expect(renameGroupOf(table, 'Pomc1', 'MGI')?.current).toBe('Pomc');
    expect(buildSymbolRenames({ v: 1, authorities: ['MGI'], groups: [[0, 'Fam237b', 42]] })).toBeNull();
  });

  it('reads a payload it cannot decode as no table at all', () => {
    expect(buildSymbolRenames(null)).toBeNull();
    expect(buildSymbolRenames({ ...PAYLOAD, v: 2 })).toBeNull();
    expect(buildSymbolRenames({ v: 1, authorities: [], groups: [] })).toBeNull();
    // An authority this build does not know is dropped rather than guessed at.
    const unknown = buildSymbolRenames({ v: 1, authorities: ['NCBI Gene (Felis catus)', 'MGI'], groups: [[0, 'A', 'B'], [1, 'C', 'D']] });
    expect(renameGroupOf(unknown, 'C', 'MGI')?.current).toBe('C');
    expect([...unknown!.byMember.keys()]).toHaveLength(2);
  });

  it('maps a study to the authority of its stored symbols', () => {
    expect(renameAuthorityOf(BULK_DATASET_FIXTURE)).toBe('MGI');
    expect(renameAuthorityOf(MACAQUE_DATASET)).toBe('HGNC');
    expect(renameAuthorityOf(undefined)).toBeNull();
  });

});

describe('readStored — which stored row answers for a symbol in one study', () => {
  // A study's rows by symbol, looked up as readStored asks: by UPPERCASE symbol.
  const study = (rows: Record<string, number>) => (KEY: string) =>
    Object.entries(rows).find(([symbol]) => symbol.toUpperCase() === KEY)?.[1];

  it.each<[string, string, Record<string, number>, ReturnType<typeof readStored<number>>]>([
    ['its own row, by case', 'fam237b', { Fam237b: 1 }, { value: 1 }],
    ['its own row over a partner the study also stores', 'Fam237b', { Gm8773: 9, Fam237b: 1 }, { value: 1 }],
    ['the one stored partner, as the authority spells it', 'Fam237b', { GM8773: 2 }, { value: 2, storedAs: 'Gm8773' }],
    ['a retired symbol read under the current one', 'Gm8773', { Fam237b: 3 }, { value: 3, storedAs: 'Fam237b' }],
    ['the current symbol among several stored partners', 'Olda', { Oldb: 1, Newa: 2 }, { value: 2, storedAs: 'Newa' }],
    ['nothing when several retired partners leave no current one', 'Newa', { Olda: 1, Oldb: 2 }, null],
    ['nothing when the study stores no member', 'Fam237b', { Pomc: 1 }, null],
  ])('%s', (_name, symbol, rows, expected) => {
    expect(readStored(renames, 'MGI', symbol, study(rows))).toEqual(expected);
  });

  it('reads partners only in the study\'s own authority, and only with the table', () => {
    expect(readStored(renames, 'HGNC', 'Fam237b', study({ Gm8773: 2 }))).toBeNull();
    expect(readStored(renames, null, 'Fam237b', study({ Gm8773: 2 }))).toBeNull();
    expect(readStored(null, 'MGI', 'Fam237b', study({ Gm8773: 2 }))).toBeNull();
    // Its own row still answers without any rename knowledge.
    expect(readStored(null, null, 'Pomc', study({ POMC: 5 }))).toEqual({ value: 5 });
  });

  it('reads a symbol in no group only under itself, even with the table', () => {
    expect(readStored(renames, 'MGI', 'Pomc', study({ Gm8773: 2 }))).toBeNull();
    expect(readStored(renames, 'MGI', 'Pomc', study({ Pomc: 4, Gm8773: 2 }))).toEqual({ value: 4 });
  });

  it('names the shards a query must read: each study authority\'s partners, once', () => {
    const mouse = { id: 'm', organism: 'Mus musculus' };
    const human = { id: 'h', organism: 'Homo sapiens' };
    expect(storedPartnerKeys(renames, 'fam237b', [mouse, { ...mouse, id: 'm2' }])).toEqual(['GM8773']);
    expect(storedPartnerKeys(renames, 'Olda', [mouse])).toEqual(['NEWA', 'OLDB']);
    expect(storedPartnerKeys(renames, 'Fam237b', [human])).toEqual([]);
    expect(storedPartnerKeys(null, 'Fam237b', [mouse])).toEqual([]);
  });
});

describe('Compare columns read renamed symbols', () => {
  const column = (key: string): CompareColumn => ({ key, label: key, color: '#000', qc: null });
  const stored = (dataset: PopData['dataset']) => makePopData({
    dataset,
    de: [{ gene: 'Gm8773', logFC: 1.25, PValue: 0.001, FDR: 0.01 }],
    cpm: { Gm8773: [10, 20, 30, 40] },
  });
  const popDataMap: Record<string, PopData | null> = {
    mouse: stored(BULK_DATASET_FIXTURE),
    macaque: stored(MACAQUE_DATASET),
  };

  it('measures a mouse column under the symbol it stores', () => {
    const cell = compareCell(column('mouse'), popDataMap, 'Fam237b', renames);
    expect(cell.kind).toBe('measured');
    expect(cell.kind === 'measured' && [cell.gene, cell.de.logFC]).toEqual(['Gm8773', 1.25]);
  });

  it('does not read a group outside the column\'s authority, or without the table', () => {
    expect(compareCell(column('macaque'), popDataMap, 'Fam237b', renames).kind).toBe('not-detected');
    expect(compareCell(column('mouse'), popDataMap, 'Fam237b').kind).toBe('not-detected');
    expect(resolveGeneCI(popDataMap.mouse, 'Fam237b', null)).toBeUndefined();
  });

  it('prefers the stored queried symbol over any partner', () => {
    const both = makePopData({
      dataset: BULK_DATASET_FIXTURE,
      de: [{ gene: 'Gm8773', logFC: 9, PValue: 0.5, FDR: 0.9 }, { gene: 'Fam237b', logFC: 1, PValue: 0.01, FDR: 0.05 }],
      cpm: { Gm8773: [1, 1, 1, 1], Fam237b: [1, 2, 3, 4] },
    });
    expect(resolveGeneCI(both, 'FAM237B', renames)?.gene).toBe('Fam237b');
  });

  it('carries the same reading into the compare-set summary sheet', () => {
    const [row] = compareSummaryRows([column('mouse')], popDataMap, ['Fam237b'], { tally: true, renames });
    expect(row).toMatchObject({ Gene: 'Fam237b', Detected: 1, mouse_logFC: 1.25 });
  });

  // The Compare tab's downloads read the table the tiles read, so a measured
  // tile is never a "Detected: no" row or a missing sample in the file.
  it('carries the same reading into the Compare tab downloads', async () => {
    await loadExportEvidence();
    const [summary] = compareSummaryLongRows([column('mouse')], popDataMap, ['Fam237b'], renames);
    expect(summary).toMatchObject({ Gene: 'Fam237b', Detected: 'yes', logFC: 1.25, PValue: 0.001 });
    expect(compareValueRows([column('mouse')], popDataMap, ['Fam237b'], renames)).toHaveLength(4);
    const book = compareGenesWorkbook([column('mouse')], popDataMap, ['Fam237b'], renames);
    expect(book.sheets.map((sheet) => sheet.rows.length).slice(0, 2)).toEqual([1, 4]);
    expect(compareGenesCsv([column('mouse')], popDataMap, ['Fam237b'], renames).rows).toHaveLength(1);
    expect(compareValuesCsv([column('mouse')], popDataMap, ['Fam237b'], renames).rows).toHaveLength(4);
    // Without the table the column has no row for the queried symbol, as before.
    expect(compareSummaryLongRows([column('mouse')], popDataMap, ['Fam237b'])[0]).toMatchObject({ Detected: 'no' });
  });
});

describe('the gene page names the studies read under another symbol', () => {
  const track = (trackId: string, storedAs?: string) => geneRow({
    trackId, label: trackId, type: 'Tissue', logFC: 1, fdr: 0.01, pval: 0.001, se: null, lowPower: false,
    ...(storedAs ? { storedAs } : {}),
  });
  it('counts studies, not tracks, per stored symbol and authority', () => {
    const groups: DatasetGroup[] = [
      { dataset: BULK_DATASET_FIXTURE, contrast: null, tracks: [track('a', 'Gm8773'), track('b', 'Gm8773')] },
      { dataset: { ...BULK_DATASET_FIXTURE, id: 'other' }, contrast: null, tracks: [track('c', 'Gm8773'), track('d')] },
      { dataset: MACAQUE_DATASET, contrast: null, tracks: [track('x')] },
    ];
    expect(renamedStudies(groups)).toEqual([{ symbol: 'Gm8773', authority: 'MGI', studies: 2 }]);
    expect(renamedStudies([])).toEqual([]);
  });
});
