// One gene under each study's OTHER comparisons: every contrast a study
// declares beyond the default one the gene page's table reads.
//
// The table's counts, order and verdicts stay the default contrast's, the
// study's headline comparison, so a study with seven comparisons is not
// counted seven times. These rows sit beside it, one block per study.
//
// Two sources, one answer. The query index carries the rows when it was built
// with the contrast-genes family (one shard per gene, read with the page's
// other lookups). Without it (an index built before the family, or a study
// whose contrasts it does not list) the study's own track bundles answer, read
// only when the reader asks: GSE262407's seven tracks are about 28 MB, too much
// to fetch for every gene page.

import { listContrasts, getActiveContrast } from './contrasts';
import { loadDatasetMeta } from './loadDatasetMeta';
import { loadTrack } from './loadTrack';
import { openQueryIndex } from './queryIndex';
import { decodeContrastGeneRow, indexKey } from './queryWire';
import { geneRow } from './crossDatasetRows';
import { strictDeTableFor } from './rawTrack';
import { isLowPower } from '../utils/qcFlags';
import type { Dataset, DatasetGroup, GeneDERecord, ResolvedContrast, TrackRow } from '../types';

/** One of a study's other comparisons, and the gene's row in each track that has it. */
export interface ContrastRows {
  contrast: ResolvedContrast;
  tracks: TrackRow[];
}

/** The comparisons a study declares beyond the one the table shows, in the registry's order. */
export function otherContrasts(dataset: Dataset): ResolvedContrast[] {
  const active = getActiveContrast(dataset)?.id;
  return listContrasts(dataset).filter((c) => c.id !== active);
}

/**
 * The symbol each track of a group stores the gene under (a renamed symbol,
 * from the default comparison's row), keyed by track id. A track's other
 * tables come from the same annotation, so they store it the same way.
 */
function storedKeys(gene: string, group: DatasetGroup): Map<string, string> {
  return new Map(group.tracks.map((t) => [t.trackId, indexKey(t.storedAs ?? gene)]));
}

/**
 * The other comparisons of every study in `groups` that the index can answer
 * for, keyed by dataset id. A study the index cannot answer for (it does not
 * list every one of the study's other contrasts) is left out, for the caller
 * to load from its bundles. Null when the index has no such family or cannot
 * be read: every study is then left to its bundles.
 */
export async function geneContrastsViaIndex(
  gene: string,
  groups: readonly DatasetGroup[],
): Promise<Map<string, ContrastRows[]> | null> {
  const wanted = groups.filter((g) => !g.error && otherContrasts(g.dataset).length > 0);
  const out = new Map<string, ContrastRows[]>();
  if (wanted.length === 0) return out;
  const index = await openQueryIndex().catch(() => null);
  const family = index?.contrastGenes;
  if (!index || !family) return null;
  // The index must agree with the registry about these studies (their tracks
  // and default contrast), as for every other index answer.
  if (!index.answers(wanted.map((g) => g.dataset)).ok) return null;

  const position = new Map(family.contrasts.map((c, i) => [`${c.ds}/${c.id}`, i]));
  const GENE = indexKey(gene);
  const keys = new Set<string>([GENE]);
  for (const g of wanted) for (const k of storedKeys(gene, g).values()) keys.add(k);
  const shards = await Promise.all([...keys].map((key) =>
    index.contrastGeneRows(key).then((rows) => ({ key, rows }))));
  if (shards.some((s) => s.rows === null)) return null;
  // (trackIdx, contrastIdx, stored key) -> row; a key listed twice answers with its first row.
  const rowAt = new Map<string, ReturnType<typeof decodeContrastGeneRow>>();
  for (const { key, rows } of shards) {
    for (const raw of rows!) {
      const row = decodeContrastGeneRow(raw);
      const at = `${row.trackIdx}/${row.contrastIdx}/${key}`;
      if (!rowAt.has(at)) rowAt.set(at, row);
    }
  }

  for (const group of wanted) {
    const { dataset } = group;
    const contrasts = otherContrasts(dataset);
    const indexed = contrasts.map((c) => position.get(`${dataset.id}/${c.id}`));
    if (indexed.some((i) => i === undefined)) continue;
    const stored = storedKeys(gene, group);
    out.set(dataset.id, contrasts.map((contrast, ci) => {
      const tracks: TrackRow[] = [];
      for (const { idx, entry } of index.tracksOf(dataset.id)) {
        const key = stored.get(entry.trackId) ?? GENE;
        const row = rowAt.get(`${idx}/${indexed[ci]}/${key}`);
        if (!row || row.logFC === null || row.pval === null) continue;
        tracks.push(geneRow({
          trackId: entry.trackId, label: entry.label, type: entry.type,
          logFC: row.logFC, fdr: row.fdr, pval: row.pval, se: row.se, lowPower: entry.lowPower,
          ...(key !== GENE ? { storedAs: storedAsOf(group, entry.trackId) } : {}),
        }));
      }
      return { contrast, tracks };
    }));
  }
  return out;
}

function storedAsOf(group: DatasetGroup, trackId: string): string | undefined {
  return group.tracks.find((t) => t.trackId === trackId)?.storedAs;
}

/** The first row of a table stored under a key, matched without regard to case. */
function firstRow(table: readonly GeneDERecord[], KEY: string): GeneDERecord | undefined {
  for (const r of table) if (r.gene && r.gene.toUpperCase() === KEY) return r;
  return undefined;
}

/**
 * One study's other comparisons, read from its own track bundles: every track,
 * every other contrast the bundle carries a table for. A contrast whose table
 * a track lacks has no row there, never a guessed one.
 */
export async function geneContrastsFromBundles(gene: string, group: DatasetGroup): Promise<ContrastRows[]> {
  const { dataset } = group;
  const contrasts = otherContrasts(dataset);
  if (contrasts.length === 0) return [];
  const meta = await loadDatasetMeta(dataset);
  const GENE = indexKey(gene);
  const stored = storedKeys(gene, group);
  const defaultId = getActiveContrast(dataset)?.id;
  const trackIds = meta.populations ?? [];
  const raws = await Promise.all(trackIds.map((trackId) => loadTrack(dataset, trackId)));
  return contrasts.map((contrast) => {
    const tracks: TrackRow[] = [];
    trackIds.forEach((trackId, i) => {
      const key = stored.get(trackId) ?? GENE;
      const d = firstRow(strictDeTableFor(raws[i], contrast.id, defaultId), key);
      if (!d || typeof d.logFC !== 'number' || typeof d.PValue !== 'number') return;
      tracks.push(geneRow({
        trackId,
        label: meta.labels?.[trackId] || trackId,
        type: meta.types?.[trackId] || '',
        logFC: d.logFC,
        fdr: typeof d.FDR === 'number' ? d.FDR : null,
        pval: d.PValue,
        se: typeof d.se === 'number' ? d.se : null,
        lowPower: isLowPower(meta.qcFlags?.[trackId]),
        ...(key !== GENE ? { storedAs: storedAsOf(group, trackId) } : {}),
      }));
    });
    return { contrast, tracks };
  });
}
