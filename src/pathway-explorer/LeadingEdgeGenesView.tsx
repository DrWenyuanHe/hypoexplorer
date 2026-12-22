import { useLayoutEffect, useRef, useState } from 'react';
import { useSortedRows } from '../common/useSortedRows';
import { mean } from '../utils/math';
import { pToStar, fmtP, fmtFDR, fmtSigned } from '../utils/format';
import { getValuesForGroups } from '../utils/sampleValues';
import { ChartScaleToggle } from '../common/ChartScaleToggle';
import { SortableTh } from '../common/SortableTh';
import { FONT_MONO } from '../styles/constants';
import { directionTextColor } from '../statistics/direction';
import { effectDirection, significanceTier } from '../statistics/policy';
import './pathwayTable.css';
import { BarSEMChart, type ChartComparison } from '../gene-explorer/BarSEMChart';
import type { ContrastSlice } from '../gene-explorer/ContrastMatrix';
import { noResultNote } from '../gene-explorer/noResult';
import type { Group, PathwayRecordWithDb, PopData } from '../types';

type StatKey = 'gene' | 'logFC' | 'PValue' | 'FDR' | 'star';
type SortKey = StatKey | `mean:${string}`;

interface GeneRow {
  gene: string;
  logFC: number | null;
  PValue: number | null;
  FDR: number | null;
  star: number | null;
  means: Record<string, number | null>;
}

/** A table cell with no value: the en dash, read out as "not available". */
const MISSING = <><span aria-hidden="true">–</span><span className="visually-hidden">not available</span></>;

// The gene summary's sort keys ARE its row keys, so the selector is a plain
// read: the old `if (sortKey === 'gene')` special case re-read the very field
// the index already resolved to.
const geneSortValue = (r: GeneRow, key: SortKey) => key.startsWith('mean:') ? r.means[key.slice(5)] : r[key as StatKey];

interface LeadingEdgeGenesViewProps {
  pathway: PathwayRecordWithDb;
  popData: PopData;
  groups?: Group[];
  contrastSlices?: ContrastSlice[];
}

/**
 * Whether the summary table fits its frame's width. A sticky header holds
 * against the nearest scroller, so a table that fits is only clipped sideways
 * and its header holds against the panel; a wider one scrolls inside a frame no
 * taller than the panel's own window (`--genes-room`), which holds the header and
 * the gene names (pathwayTable.css).
 */
function useTableFits(hasTable: boolean) {
  const frame = useRef<HTMLDivElement>(null);
  const [fits, setFits] = useState(true);
  useLayoutEffect(() => {
    const el = frame.current;
    const table = el?.querySelector('table');
    if (!hasTable || !el || !table) return undefined;
    // Less the frame's two borders; the 1px is for fractional widths. Its own
    // box, not its client width: a scrollbar it shows only when it scrolls must
    // not decide whether it scrolls.
    const panel = el.closest<HTMLElement>('.pathway-detail-body');
    const measure = () => {
      setFits(table.getBoundingClientRect().width <= el.getBoundingClientRect().width - 2 + 1);
      if (panel) el.style.setProperty('--genes-room', `${panel.clientHeight - 16}px`);
    };
    measure();
    const observer = new ResizeObserver(measure);
    for (const box of [el, table, panel]) if (box) observer.observe(box);
    return () => observer.disconnect();
  }, [hasTable]);
  return { frame, fits };
}

export function LeadingEdgeGenesView({ pathway, popData, groups, contrastSlices }: LeadingEdgeGenesViewProps) {
  const [showAll, setShowAll] = useState(false);
  const allGenes = pathway.leadingEdge ?? [];
  const GENE_CAP = 50;
  const genes = showAll ? allGenes : allGenes.slice(0, GENE_CAP);

  const displayGroups = groups ?? popData.groups;
  const allConditions = displayGroups.length > 2;
  const comparisonsFor = (gene: string): ChartComparison[] => (contrastSlices ?? []).map((slice) => {
    const de = slice.popData.deByGene[gene];
    return {
      from: slice.contrast.baseline.key, to: slice.contrast.caseGroup.key,
      // No result, no bracket (BarSEMChart).
      star: de ? pToStar(de.PValue) : null,
      title: de
        ? `${slice.contrast.label}: log₂FC ${fmtSigned(de.logFC, 3)} · p = ${fmtP(de.PValue)} · FDR ${fmtFDR(de.FDR)}`
        : `${slice.contrast.label}: ${noResultNote(slice.popData, gene, slice.contrast)}`,
    };
  });

  // Built above the empty-leading-edge early return below, so the sort hook stays
  // unconditional; an empty leading edge simply yields no rows. Every
  // leading-edge gene, not just the charts' first GENE_CAP: the cap is there
  // because a chart is costly to draw, and a table row is not, so sorting the
  // table never silently leaves genes out.
  const rows: GeneRow[] = allGenes.map((gene) => {
    const de = popData.deByGene[gene];
    return {
      gene,
      logFC: de?.logFC ?? null,
      PValue: de?.PValue ?? null,
      FDR: de?.FDR ?? null,
      star: de?.PValue ?? null,
      means: Object.fromEntries(getValuesForGroups(popData, gene, displayGroups).map((group) => [
        group.key, group.n ? mean(group.values) : null,
      ])),
    };
  });
  const { sortKey, sortDir, sorted: sortedRows, toggle } =
    useSortedRows<GeneRow, SortKey>(rows, geneSortValue, { key: 'PValue', dir: 1 });
  const { frame, fits } = useTableFits(allGenes.length > 0);

  if (allGenes.length === 0) {
    return (
      <div style={{ padding: '24px 0', textAlign: 'center', color: 'var(--text-muted)', fontSize: 12 }}>
        No leading-edge genes recorded for this pathway.
      </div>
    );
  }

  const columns: Array<[SortKey, string]> = [
    ['gene', 'Gene'], ['logFC', 'log₂FC'], ['PValue', 'p'], ['FDR', 'FDR'],
    ['star', 'Stars'], ...displayGroups.map((group): [SortKey, string] => [`mean:${group.key}`, `Mean ${group.label}`]),
  ];

  return (
    <div>
      {/* Toolbar */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
        <span style={{ fontSize: 11, fontWeight: 600, color: 'var(--text-muted)' }}>
          Leading-edge gene profiles ({allGenes.length} genes{!showAll && allGenes.length > GENE_CAP ? `, showing ${GENE_CAP}` : ''})
        </span>
        {/* The panel header's Download Excel already holds every
            leading-edge gene's statistics and per-sample values. */}
        <ChartScaleToggle />
      </div>

      {/* BarSEMChart grid */}
      <div style={{ display: 'grid', gridTemplateColumns: `repeat(auto-fill, minmax(min(100%, ${allConditions ? 440 : 240}px), 1fr))`, gap: 8, marginBottom: 8 }}>
        {genes.map((gene) => (
          <BarSEMChart key={gene} gene={gene} popData={popData}
            groups={allConditions ? displayGroups : undefined}
            comparisons={allConditions ? comparisonsFor(gene) : undefined} />
        ))}
      </div>
      {/* A toggle both ways, as the reports' "Show all" is. */}
      {allGenes.length > GENE_CAP && (
        <div style={{ textAlign: 'center', padding: '8px 0', marginBottom: 12 }}>
          <button type="button" className="btn" onClick={() => setShowAll((v) => !v)} aria-expanded={showAll}
            style={{ fontSize: 11, padding: '3px 12px' }}>
            {showAll ? `Show the first ${GENE_CAP} charts` : `Show all ${allGenes.length} gene charts`}
          </button>
        </div>
      )}

      {/* Summary table — sortable columns */}
      <div style={{ fontSize: 11, fontWeight: 600, color: 'var(--text-muted)', marginBottom: 4 }}>
        Gene summary{allConditions ? ` · statistics for ${popData.contrast?.label ?? 'the active comparison'}` : ''}
      </div>
      <div ref={frame} className="pathway-genes-frame" data-fits={fits || undefined}>
        <table className="pathway-genes" style={{ fontFamily: FONT_MONO }}>
          <thead>
            <tr>
              {columns.map(([k, h]) => (
                <SortableTh key={k} active={sortKey === k} dir={sortDir} onSort={() => toggle(k)}
                  style={{ padding: '3px 6px', textAlign: k === 'gene' ? 'left' : 'right',
                    color: sortKey === k ? 'var(--text-primary)' : 'var(--text-muted)',
                    fontWeight: sortKey === k ? 600 : 500, whiteSpace: 'nowrap', userSelect: 'none' }}>
                  {h}
                </SortableTh>
              ))}
            </tr>
          </thead>
          <tbody>
            {sortedRows.map(({ gene, logFC, PValue, FDR, means }) => (
              <tr key={gene}>
                <td style={{ padding: '3px 6px' }}>{gene}</td>
                <td style={{ padding: '3px 6px', textAlign: 'right', fontVariantNumeric: 'tabular-nums',
                  color: logFC != null ? directionTextColor(effectDirection(logFC), significanceTier(FDR, PValue)) : 'var(--text-muted)', fontWeight: 600 }}>
                  {logFC != null ? fmtSigned(logFC, 3) : MISSING}
                </td>
                <td style={{ padding: '3px 6px', textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>
                  {PValue == null ? MISSING : fmtP(PValue)}
                </td>
                <td style={{ padding: '3px 6px', textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>
                  {FDR == null ? MISSING : fmtFDR(FDR)}
                </td>
                <td style={{ padding: '3px 6px', textAlign: 'right' }}>
                  {/* No p-value means no test ran: a dash, not "ns". */}
                  {PValue == null ? MISSING : pToStar(PValue)}
                </td>
                {displayGroups.map((group) => (
                  <td key={group.key} style={{ padding: '3px 6px', textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>
                    {means[group.key]?.toFixed(2) ?? MISSING}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
