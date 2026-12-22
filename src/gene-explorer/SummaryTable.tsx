import { useLayoutEffect, useMemo, useRef, type CSSProperties } from 'react';
import { mean } from '../utils/math';
import { pToStar, fmtP, fmtFDR } from '../utils/format';
import { displayUnit, getGroupedValues, groupLabels, unitProvenance, type GroupValues } from '../utils/sampleValues';
import { btnStyle, NEUTRAL_TEXT_COLOR, FONT_MONO, FONT_SANS } from '../styles/constants';
import { directionTextColor } from '../statistics/direction';
import { effectDirection, significanceTier } from '../statistics/policy';
import { useExportAction } from '../utils/exportAction';
import { withExportEvidence } from '../utils/lazyExport';
import { ExportButton } from '../common/ExportButton';
import { SortableTh } from '../common/SortableTh';
import { useSortedRows } from '../common/useSortedRows';
import { exportGenesCSV, exportGenesExcel } from './geneExport';
import { noResultNote } from './noResult';
import { requireContrast } from '../data/contrasts';
import type { PopData } from '../types';
import type { ExportSettings } from '../utils/exportProvenance';
import './volcanoToolbar.css';

type SortKey = 'gene' | 'logFC' | 'PValue' | 'FDR' | 'meanN' | 'meanO';

/** One gene. Null is "no result", never 0: a measured zero stays a zero. */
interface Row {
  gene: string;
  logFC: number | null;
  PValue: number | null;
  FDR: number | null;
  meanN: number | null;
  meanO: number | null;
  star: string | null;
  /** In words, why this comparison's figures are missing. */
  note: string | null;
}

// A group's mean, or null when no sample of it carries the gene.
const groupMean = (g: GroupValues | undefined) => (g?.n ? mean(g.values) : null);

const sortValue = (row: Row, key: SortKey) => row[key];

// A figure the table does not have: the en dash. The words are beside the gene.
const MISSING = <span aria-hidden="true" style={{ color: 'var(--text-muted)' }}>–</span>;

const NUM: CSSProperties = { padding: '3px 8px', textAlign: 'right', fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' };

interface SummaryTableProps {
  selectedGenes: string[];
  onRemove: (gene: string) => void;
  popData: PopData;
  scrollMaxHeight?: number | string;
  exportSettings?: ExportSettings;
}

export function SummaryTable({ selectedGenes, onRemove, popData, scrollMaxHeight = 160, exportSettings }: SummaryTableProps) {
  const { busy: exporting, done: exported, run: runExport } = useExportAction();
  const { busy: exportingCSV, done: exportedCSV, run: runCSVExport } = useExportAction();

  const contrast = requireContrast(popData.contrast);
  // Arm labels through the group-label seam — the one spelling of the fallback.
  const { baselineLabel, caseLabel } = groupLabels(contrast);
  // Display-only unit token for the visible header (spaced, human-readable).
  // NOT the export header form (meanColumnLabel) — that is camel-cased for CSV/XLSX.
  const unitLabel = displayUnit(popData);
  // Hover provenance on the mean columns: these are the one place in the app
  // where different genes' abundances sit side by side, so the "not
  // gene-length normalized" caveat matters most here.
  const unitTitle = unitProvenance(popData);

  const unsorted = useMemo<Row[]>(() => selectedGenes.map((gene) => {
    const de = popData.deByGene[gene];
    // Per-group means via the single value seam — follows the dataset's real
    // group membership, not a positional 3+3 slice.
    const [base, caseG] = getGroupedValues(popData, gene, contrast);
    const meanN = groupMean(base), meanO = groupMean(caseG);
    return {
      gene,
      logFC: de?.logFC ?? null,
      PValue: de?.PValue ?? null,
      FDR: de?.FDR ?? null,
      meanN,
      meanO,
      star: de?.PValue == null ? null : pToStar(de.PValue),
      note: de ? null : noResultNote(popData, gene, contrast),
    };
  }), [selectedGenes, popData, contrast]);
  // Missing figures sort last in both directions.
  const { sortKey, sortDir, sorted: rows, toggle: toggleSort } =
    useSortedRows<Row, SortKey>(unsorted, sortValue, { key: 'gene', dir: 1 });

  // Export the genes in the table's current sort order, via the shared exporters
  // (also used by the Bar charts pop-up).
  const exportScope = { settings: { ...exportSettings, sort: { key: sortKey ?? 'gene', direction: sortDir === 1 ? 'ascending' : 'descending' } } };
  // Both formats record the QC ledger, which loads on the first export.
  // Through the export seam too: the first download loads the QC ledger, and a
  // second click during that wait used to write a second file.
  const exportCSV = () => runCSVExport(() => withExportEvidence(() => exportGenesCSV(rows.map((r) => r.gene), popData, exportScope)));

  // The busy label follows the export: this used to start its reset timer
  // synchronously, so the busy label was a fixed 1 s animation that could end
  // while the workbook was still being written.
  const exportExcel = () => runExport(() => withExportEvidence(() => exportGenesExcel(rows.map((r) => r.gene), popData, exportScope)));

  // A focused row stops below the sticky header, whose height follows how its
  // names wrap.
  const frame = useRef<HTMLDivElement>(null);
  const hasGenes = selectedGenes.length > 0;
  useLayoutEffect(() => {
    const el = frame.current;
    const head = el?.querySelector('thead');
    if (!hasGenes || !el || !head) return undefined;
    const measure = () => { el.style.scrollPaddingTop = `${head.offsetHeight + 4}px`; };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(head);
    return () => observer.disconnect();
  }, [hasGenes]);

  // A render helper CALLED as a function, not a nested <Th/> component: a
  // component declared in the body is a new type on every render, so React
  // tears the header down and rebuilds it each time — which would drop keyboard
  // focus from the sort button the moment it was used, leaving a keyboard user
  // one sort per journey back through the table. Called, it returns the element
  // in place and the button survives the re-render.
  // biome-ignore lint/correctness/noComponentHookFactories: called as a function, never rendered as <Th/>; see above
  const Th = ({ label, k, title, wrap }: { label: string; k: SortKey; title?: string; wrap?: boolean }) => (
    <SortableTh active={sortKey === k} dir={sortDir} onSort={() => toggleSort(k)} title={title} style={{
      padding: '4px 8px', fontSize: 11, fontWeight: 600,
      color: sortKey === k ? 'var(--text-primary)' : 'var(--text-muted)',
      userSelect: 'none', textAlign: k === 'gene' ? 'left' : 'right', verticalAlign: 'bottom',
      // A study's group name and unit can run to 70 characters: on one line they
      // pushed the case group's mean out of the table's frame. They wrap from 24;
      // a shorter one keeps its line.
      ...(wrap ? { minWidth: `calc(${Math.min(label.length, 24)}ch + 16px)` } : { whiteSpace: 'nowrap' }),
      borderBottom: '1px solid var(--border)',
    }}>
      {label}
    </SortableTh>
  );

  if (!selectedGenes.length) {
    return (
      <div style={{
        padding: '16px 20px', color: 'var(--text-muted)', fontSize: 13,
        borderTop: '1px solid var(--border)', background: 'var(--bg-panel)',
      }}>
        Search for a gene above to get started.
      </div>
    );
  }

  return (
    <div style={{ background: 'var(--bg-panel)', borderTop: '1px solid var(--border)' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '4px 8px', borderBottom: '1px solid var(--border)' }}>
        <span style={{ fontSize: 11, fontWeight: 600, color: 'var(--text-muted)' }}>Summary</span>
        <div style={{ marginLeft: 'auto', display: 'flex', gap: 6 }}>
          <ExportButton onClick={exportCSV} busy={exportingCSV} done={exportedCSV} busyLabel="Preparing…" style={btnStyle}>
            Download CSV
          </ExportButton>
          <ExportButton onClick={exportExcel} busy={exporting} done={exported} busyLabel="Preparing…" style={btnStyle}>
            Download Excel
          </ExportButton>
        </div>
      </div>
      <div ref={frame} style={{ overflowX: 'auto', maxHeight: scrollMaxHeight, overflowY: 'auto' }}>
        <table className="summary-table" style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12, fontFamily: FONT_MONO }}>
          <thead style={{ background: 'var(--bg-app)', position: 'sticky', top: 0, zIndex: 1 }}>
            <tr>
              {Th({ label: 'Gene', k: 'gene' })}
              {Th({ label: 'log₂FC', k: 'logFC' })}
              {Th({ label: 'p', k: 'PValue' })}
              {Th({ label: 'FDR', k: 'FDR' })}
              <th style={{ padding: '4px 8px', fontSize: 11, color: 'var(--text-muted)', verticalAlign: 'bottom', borderBottom: '1px solid var(--border)' }}>Stars</th>
              {Th({ label: `Mean ${baselineLabel} ${unitLabel}`, k: 'meanN', title: unitTitle, wrap: true })}
              {Th({ label: `Mean ${caseLabel} ${unitLabel}`, k: 'meanO', title: unitTitle, wrap: true })}
              <th style={{ padding: '4px 8px', fontSize: 11, color: 'var(--text-muted)', borderBottom: '1px solid var(--border)' }}></th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.gene} style={{ background: 'var(--bg-panel)', borderBottom: '1px solid var(--border)' }}>
                <td style={{ padding: '3px 8px', color: 'var(--text-mono)', fontWeight: 500 }}>
                  <span>{r.gene}</span>
                  {r.note && <span style={{ marginLeft: 8, fontSize: 11, fontFamily: FONT_SANS, fontWeight: 400, color: 'var(--text-muted)', whiteSpace: 'nowrap' }}>{r.note}</span>}
                </td>
                <td style={{ ...NUM, color: directionTextColor(effectDirection(r.logFC ?? 0), significanceTier(r.FDR, r.PValue)) }}>{r.logFC == null ? MISSING : r.logFC.toFixed(3)}</td>
                <td style={NUM}>{r.PValue == null ? MISSING : fmtP(r.PValue)}</td>
                <td style={NUM}>{r.FDR == null ? MISSING : fmtFDR(r.FDR)}</td>
                <td style={{ padding: '3px 8px', textAlign: 'center', fontFamily: FONT_SANS, color: r.star === 'ns' ? NEUTRAL_TEXT_COLOR : 'var(--text-primary)' }}>{r.star ?? MISSING}</td>
                <td style={NUM}>{r.meanN == null ? MISSING : r.meanN.toFixed(2)}</td>
                <td style={NUM}>{r.meanO == null ? MISSING : r.meanO.toFixed(2)}</td>
                <td style={{ padding: '3px 4px' }}>
                  <button type="button" className="icon-x" onClick={() => onRemove(r.gene)} aria-label={`Remove ${r.gene}`}
                    style={{ fontSize: 12, color: NEUTRAL_TEXT_COLOR, padding: '0 4px' }}>×</button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
