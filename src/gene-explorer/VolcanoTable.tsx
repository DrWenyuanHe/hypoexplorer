import { useEffect, useMemo, useRef, useState } from 'react';
import type { MouseEvent, RefObject } from 'react';
import { useStepFocus } from '../common/focusHandoff';
import { SortableTh } from '../common/SortableTh';
import { SwapLabel } from '../common/SwapLabel';
import { useUndo } from '../common/UndoNotice';
import './volcanoToolbar.css';
import { useSortedRows } from '../common/useSortedRows';
import { fmtFDR, fmtP, fmtSigned } from '../utils/format';
import { btnStyle, FONT_MONO, FONT_SANS } from '../styles/constants';
import { directionTextColor } from '../statistics/direction';
import { effectDirection, significanceTier } from '../statistics/policy';
import type { VolcanoPoint } from '../types';
import { VOLCANO_SELECTED_BACKGROUND, VOLCANO_SELECTED_COLOR } from './volcanoColors';

type SortKey = 'gene' | 'logfc' | 'pval' | 'fdr';
type Filter = 'all' | 'passing' | 'up' | 'down' | 'selected';
const PAGE_SIZE = 50;
const sortValue = (point: VolcanoPoint, key: SortKey) => point[key];

/**
 * What the reader asked of the table: its search, filter and sort. A host that
 * outlives the table (the explorer, across track switches) holds it in a ref
 * the table reads at mount and writes as it changes. The page is not kept: a
 * new track is new rows, and the first page of them.
 */
export interface VolcanoTableQuery {
  search: string;
  filter: Filter;
  sort: { key: SortKey; dir: number } | null;
}

interface VolcanoTableProps {
  points: VolcanoPoint[];
  passingGenes: ReadonlySet<string>;
  selectedGenes: ReadonlySet<string>;
  metric: 'pval' | 'fdr';
  logFCThresh: number;
  sigThresh: number;
  /** The cutoffs in words, for a phone, where the toolbar's button has no room for them. */
  thresholdSummary: string;
  baselineLabel: string;
  caseLabel: string;
  onAddGene: (gene: string) => void;
  /** Take a selected gene back out. Omitted, a selected row's button is inert. */
  onRemoveGene?: (gene: string) => void;
  /** Search, filter and sort to start from and keep up to date (see VolcanoTableQuery). */
  memory?: RefObject<VolcanoTableQuery | null>;
}

export function VolcanoTable({ points, passingGenes, selectedGenes, metric, logFCThresh, sigThresh, thresholdSummary, baselineLabel, caseLabel, onAddGene, onRemoveGene, memory }: VolcanoTableProps) {
  const remembered = memory?.current ?? null;
  const [search, setSearch] = useState(remembered?.search ?? '');
  // "Selected genes" names nothing once the selection is empty.
  const [filter, setFilter] = useState<Filter>(() => (
    remembered?.filter === 'selected' && selectedGenes.size === 0 ? 'all' : remembered?.filter ?? 'all'));
  const [page, setPage] = useState(1);
  const filtered = useMemo(() => {
    const query = search.trim().toLocaleLowerCase();
    return points.filter((point) => {
      if (!point.gene.toLocaleLowerCase().includes(query)) return false;
      if (filter === 'selected') return selectedGenes.has(point.gene);
      if (filter === 'all') return true;
      if (!passingGenes.has(point.gene)) return false;
      return filter === 'passing' || (filter === 'up' ? point.logfc > 0 : point.logfc < 0);
    });
  }, [points, search, filter, passingGenes, selectedGenes]);
  const { sorted, sortKey, sortDir, toggle } = useSortedRows<VolcanoPoint, SortKey>(filtered, sortValue, remembered?.sort ?? { key: metric, dir: 1 });
  useEffect(() => {
    if (memory) memory.current = { search, filter, sort: sortKey ? { key: sortKey, dir: sortDir } : null };
  }, [memory, search, filter, sortKey, sortDir]);

  // A new search, sort or threshold starts at the first result, including when
  // a contrast switch replaces the points while the table stays open.
  // biome-ignore lint/correctness/useExhaustiveDependencies: changes in these values intentionally reset pagination.
  useEffect(() => { setPage(1); }, [points, search, filter, sortKey, sortDir, metric, logFCThresh, sigThresh]);
  const pageCount = Math.max(1, Math.ceil(sorted.length / PAGE_SIZE));
  const safePage = Math.min(page, pageCount);
  const start = (safePage - 1) * PAGE_SIZE;
  const pageRows = sorted.slice(start, start + PAGE_SIZE);
  // Turning a page starts at its first row, not where the last page was left.
  const scrollRef = useRef<HTMLDivElement>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new page is the trigger
  useEffect(() => { if (scrollRef.current) scrollRef.current.scrollTop = 0; }, [safePage]);

  const keepStepFocus = useStepFocus(safePage);
  const turnTo = (event: MouseEvent<HTMLButtonElement>, to: number) => {
    keepStepFocus(event);
    setPage(to);
  };

  // "Clear filters" acts at once and offers the search and filter back beside
  // the controls it emptied; typing or choosing a filter withdraws the offer.
  const { offer: offerUndo, dismiss: dismissUndo, notice: undoNotice } = useUndo();
  const clearFilters = () => {
    const before = { search, filter };
    setSearch('');
    setFilter('all');
    offerUndo('Cleared filters', () => { setSearch(before.search); setFilter(before.filter); });
  };
  const noneSelected = selectedGenes.size === 0 && filter !== 'selected';

  return (
    <div style={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0, gap: 6, padding: '0 4px 4px' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', fontSize: 11 }}>
        <input type="search" className="gx-input" aria-label="Search volcano genes" placeholder="Search genes…" value={search}
          onChange={(event) => { dismissUndo(); setSearch(event.target.value); }}
          style={{ fontFamily: FONT_SANS, width: 170 }} />
        <select className="gx-input" aria-label="Filter volcano genes" value={filter}
          onChange={(event) => { dismissUndo(); setFilter(event.target.value as Filter); }}
          // As wide as its longest option, which names a group; never wider than a phone.
          style={{ fontFamily: FONT_SANS, cursor: 'pointer', maxWidth: '100%', textOverflow: 'ellipsis' }}>
          <option value="all">All genes</option>
          <option value="passing">Passing thresholds</option>
          <option value="up">Up in {caseLabel}</option>
          <option value="down">Down in {caseLabel}</option>
          {/* Nothing to list until a gene is selected, and the option says so
              (kept while chosen, so the select never shows a value it does not
              offer). */}
          <option value="selected" disabled={noneSelected}>{noneSelected ? 'Selected genes (none selected)' : 'Selected genes'}</option>
        </select>
        <span style={{ color: 'var(--text-muted)' }}>log₂FC: {caseLabel} / {baselineLabel}</span>
        <span className="gx-num volcano-table-cutoffs">{thresholdSummary}</span>
        {undoNotice}
      </div>
      {/* The padding keeps a focused row clear of the sticky header (44px on a phone). */}
      <div ref={scrollRef} className="volcano-table-scroll" style={{ overflow: 'auto', flex: 1, minHeight: 0, scrollPaddingTop: 48, border: '1px solid var(--border)', borderRadius: 4 }}>
        <table aria-label="Volcano gene results" className="volcano-table" style={{ width: '100%', borderCollapse: 'collapse', fontFamily: FONT_MONO, fontSize: 11 }}>
          <thead style={{ position: 'sticky', top: 0, zIndex: 1, background: 'var(--bg-app)' }}>
            <tr>
              {([['gene', 'Gene'], ['logfc', 'log₂FC'], ['pval', 'p'], ['fdr', 'FDR']] as const).map(([key, label]) => (
                <SortableTh key={key} scope="col" active={sortKey === key} dir={sortDir} onSort={() => toggle(key)}
                  style={{ padding: '6px 8px', textAlign: key === 'gene' ? 'left' : 'right', whiteSpace: 'nowrap', borderBottom: '1px solid var(--border)' }}>
                  {label}
                </SortableTh>
              ))}
              <th scope="col" style={{ padding: '6px 8px', textAlign: 'left', borderBottom: '1px solid var(--border)' }}>Threshold status</th>
              <th scope="col" style={{ padding: '6px 8px', textAlign: 'left', borderBottom: '1px solid var(--border)' }}>Selection</th>
            </tr>
          </thead>
          <tbody>
            {pageRows.map((point) => {
              const selected = selectedGenes.has(point.gene);
              const passing = passingGenes.has(point.gene);
              // Red and blue are for an FDR result, whatever cutoff the plot is
              // set to; the status column says in words which genes pass that.
              const color = directionTextColor(effectDirection(point.logfc), significanceTier(point.fdr, point.pval));
              return (
                <tr key={point.gene} style={{ background: selected ? VOLCANO_SELECTED_BACKGROUND : 'var(--bg-panel)', borderBottom: '1px solid var(--border)' }}>
                  <td style={{ padding: '5px 8px', fontWeight: 500 }}>{point.gene}</td>
                  <td style={{ padding: '5px 8px', textAlign: 'right', fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap', color }}>{fmtSigned(point.logfc, 3)}</td>
                  {/* One figure, one line: "2.6e-5" broke after its minus sign on a phone. */}
                  <td style={{ padding: '5px 8px', textAlign: 'right', fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>{fmtP(point.pval)}</td>
                  <td style={{ padding: '5px 8px', textAlign: 'right', fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>{fmtFDR(point.fdr)}</td>
                  <td style={{ padding: '5px 8px', color, whiteSpace: 'nowrap' }}>
                    {passing ? (point.logfc > 0 ? `↑ Up in ${caseLabel}` : `↓ Down in ${caseLabel}`) : 'Below thresholds'}
                  </td>
                  <td style={{ padding: '3px 8px' }}>
                    {/* A toggle: the press that added the gene takes it back.
                        Both labels share one cell (SwapLabel), so the button
                        keeps one width and the column never shifts as rows
                        are selected. */}
                    <button className="btn" type="button" disabled={selected && !onRemoveGene}
                      onClick={() => (selected ? onRemoveGene?.(point.gene) : onAddGene(point.gene))}
                      aria-label={selected ? (onRemoveGene ? `Remove ${point.gene} from the selection` : `${point.gene} selected`) : `Add ${point.gene}`}
                      title={selected && onRemoveGene ? `Remove ${point.gene} from the selection` : undefined}
                      style={{ ...btnStyle, padding: '2px 7px', whiteSpace: 'nowrap', color: selected ? VOLCANO_SELECTED_COLOR : 'var(--text-primary)', cursor: selected && !onRemoveGene ? 'default' : 'pointer' }}>
                      <SwapLabel on={selected} onLabel="◆ Selected" offLabel="+ Add" />
                    </button>
                  </td>
                </tr>
              );
            })}
            {pageRows.length === 0 && (
              <tr><td colSpan={6} style={{ padding: 20, textAlign: 'center', color: 'var(--text-muted)', fontFamily: FONT_SANS }}>
                No genes match these filters.
                {(search.trim() || filter !== 'all') && (
                  <>
                    {' '}
                    <button className="inline-action" type="button" onClick={clearFilters}
                      style={{ marginLeft: 4 }}>Clear filters</button>
                  </>
                )}
              </td></tr>
            )}
          </tbody>
        </table>
      </div>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 11, color: 'var(--text-muted)', flexShrink: 0 }}>
        <span aria-live="polite">{sorted.length ? `${start + 1}–${Math.min(start + PAGE_SIZE, sorted.length)} of ${sorted.length.toLocaleString()}` : '0'} genes</span>
        <button className="btn" type="button" aria-label="Previous gene page" disabled={safePage === 1} onClick={(e) => turnTo(e, safePage - 1)} style={{ ...btnStyle, marginLeft: 'auto' }}>Previous</button>
        <span>Page {safePage} of {pageCount}</span>
        <button className="btn" type="button" aria-label="Next gene page" disabled={safePage === pageCount} onClick={(e) => turnTo(e, safePage + 1)} style={btnStyle}>Next</button>
      </div>
    </div>
  );
}
