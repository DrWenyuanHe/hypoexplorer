// Loader state → the columns the shared compare views draw, plus the fact the
// compare-set page states about them: which columns are populations of one
// study. Which columns the pathway matrix can include, and which are still on
// their way, is the matrix's own rule (src/compare/comparePathways.ts), read
// from the same states.

import { columnColorAt, type CompareColumn } from '../compare/compareColumns';
import { contrastLabel } from '../data/contrasts';
import { trackLabel } from '../data/datasetMeta';
import type { Dataset } from '../types';
import type { CompareSetColumnState } from './useCompareSetColumns';

/** Whether the column's dataset has more than one track — when it does, the
 *  track is part of the column's name. */
export function isMultiTrack(state: CompareSetColumnState): boolean {
  return (state.meta?.populations?.length ?? 0) > 1;
}

export function columnLabel(state: CompareSetColumnState): string {
  const ds = state.dataset;
  if (!ds) return `${state.item.datasetId} · ${state.item.trackId}`;
  return isMultiTrack(state) ? `${ds.name} · ${trackLabel(state.meta, state.item.trackId)}` : ds.name;
}

const UNAVAILABLE_MESSAGE: Record<Exclude<CompareSetColumnState['status'], 'ready'>, string> = {
  loading: 'Loading…',
  failed: 'Could not load',
  'unknown-track': 'Track not in this study',
};

export function columnsForStates(states: readonly CompareSetColumnState[]): CompareColumn[] {
  return states.map((state, index) => {
    // One name for the study wherever it appears: the list beside the page,
    // the table headers and the pathway matrix. The accession is a second
    // line, never a second name.
    const label = columnLabel(state);
    return {
      key: state.key,
      label,
      chartLabel: label,
      accession: state.dataset?.geo || undefined,
      contrast: contrastLabel(state.contrast) || undefined,
      color: columnColorAt(index),
      sublabel: state.dataset ? `${state.dataset.organism} · ${contrastLabel(state.contrast)}` : undefined,
      qc: state.popData?.qc ?? null,
      unavailable: state.status === 'ready'
        ? undefined
        : {
          status: state.status,
          message: state.error ?? UNAVAILABLE_MESSAGE[state.status],
          ...(state.status === 'failed' && state.retry ? { retry: state.retry } : {}),
        },
    };
  });
}

/** Datasets contributing more than one column — populations of ONE study. */
export function sameStudyGroups(states: readonly CompareSetColumnState[]): Array<{ dataset: Dataset; count: number }> {
  const counts = new Map<string, { dataset: Dataset; count: number }>();
  for (const state of states) {
    if (!state.dataset) continue;
    const entry = counts.get(state.dataset.id);
    if (entry) entry.count += 1;
    else counts.set(state.dataset.id, { dataset: state.dataset, count: 1 });
  }
  return [...counts.values()].filter((entry) => entry.count > 1);
}
