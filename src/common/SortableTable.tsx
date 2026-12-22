import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import type { CSSProperties, ReactNode } from 'react';
import { FONT_MONO } from '../styles/constants';
import { IdentityLabel } from './IdentityLabel';
import { SortableTh } from './SortableTh';
import { useSortedRows } from './useSortedRows';
import type { SortValue } from './useSortedRows';
import './sortableTable.css';

export interface SortableColumn<Row> {
  key: string;
  label: string;
  align?: 'left' | 'right';
  sortable?: boolean;
  sortValue?: (r: Row) => SortValue;
  /** The identity colour of what the cell names: a dot beside the name, never the text's own colour. */
  color?: (r: Row) => string | undefined;
  render?: (r: Row) => ReactNode;
}

/**
 * Whether the table fits its frame's width, and the height of its header row.
 * The width decides which of the two sticky-header arrangements the frame uses
 * (sortableTable.css). It is measured against the frame's own box, not its
 * client width, so a frame that shows a vertical scrollbar only because it
 * scrolls does not count that scrollbar against the table.
 */
function useFrameFit() {
  const frame = useRef<HTMLDivElement>(null);
  const [fits, setFits] = useState(true);
  useLayoutEffect(() => {
    const el = frame.current;
    const table = el?.querySelector('table');
    if (!el || !table) return undefined;
    const measure = () => {
      // Less its two hairline borders; the 1px is for fractional widths.
      setFits(table.getBoundingClientRect().width <= el.getBoundingClientRect().width - 2 + 1);
      el.style.setProperty('--sortable-head', `${table.tHead?.offsetHeight ?? 0}px`);
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    observer.observe(table);
    return () => observer.disconnect();
  }, []);
  return { frame, fits };
}

// Compact sortable table. Row striping, the hover and focus answer of a
// clickable row and its pointer cursor are `.sortable-row` in
// src/styles/motion.css; a `rowBgFn` colour is set inline, so it wins over all
// of them.
export function SortableTable<Row extends Record<string, unknown>>({ rows, columns, initialSort, onRowClick, rowBgFn, empty = 'No rows to show.' }: {
  rows: Row[];
  columns: SortableColumn<Row>[];
  initialSort?: { key: string; dir: number };
  onRowClick?: (r: Row) => void;
  rowBgFn?: (r: Row) => string | undefined;
  /** What the table says when it has no rows. */
  empty?: ReactNode;
}) {
  // A column's own `sortValue` selector wins; otherwise the raw cell value.
  const sortValue = useCallback((r: Row, key: string) => {
    const col = columns.find((c) => c.key === key);
    return col?.sortValue ? col.sortValue(r) : r[key] as SortValue;
  }, [columns]);
  const { sorted, toggle, sortKey, sortDir } = useSortedRows(rows, sortValue, initialSort);
  const { frame, fits } = useFrameFit();

  // One style for both kinds of header cell. `cursor` is gone from it: a
  // sortable column takes its pointer from SortableTh's button, which is the
  // element that actually receives the click, and a non-sortable one keeps the
  // ordinary cursor it should always have had.
  const thStyle = (c: SortableColumn<Row>): CSSProperties => ({
    padding: '4px 8px', textAlign: c.align ?? 'left',
    fontSize: 10, fontWeight: 600, color: 'var(--text-muted)',
    userSelect: 'none', whiteSpace: 'nowrap',
  });

  return (
    <div ref={frame} className="sortable-frame" data-fits={fits || undefined}>
      <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 11, fontFamily: FONT_MONO }}>
        <thead>
          <tr>
            {columns.map((c) => (c.sortable === false ? (
              // Not sortable: a plain cell, with no button offering a sort that
              // does not exist and no aria-sort claiming one.
              <th key={c.key} scope="col" style={thStyle(c)}>{c.label}</th>
            ) : (
              <SortableTh key={c.key} scope="col" style={thStyle(c)}
                active={sortKey === c.key} dir={sortDir} onSort={() => toggle(c.key)}>
                {c.label}
              </SortableTh>
            )))}
          </tr>
        </thead>
        <tbody>
          {sorted.map((r, i) => (
            // Every QC row carries `_key`; the fallback keeps the generic table safe for future callers.
            <tr key={(r._key as string | number | undefined) ?? i}
              className={onRowClick ? 'sortable-row sortable-row--action' : 'sortable-row'}
              onClick={onRowClick ? () => onRowClick(r) : undefined}
              onKeyDown={onRowClick ? (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onRowClick(r); } } : undefined}
              tabIndex={onRowClick ? 0 : -1}
              style={{ background: rowBgFn?.(r) }}
            >
              {columns.map((c) => {
                const content = c.render ? c.render(r) : r[c.key] as ReactNode;
                return (
                  <td key={c.key}
                    style={{
                      padding: '3px 8px', textAlign: c.align ?? 'left',
                      color: 'var(--text-primary)',
                      fontVariantNumeric: 'tabular-nums',
                    }}
                  >{c.color ? <IdentityLabel color={c.color(r)}>{content}</IdentityLabel> : content}</td>
                );
              })}
            </tr>
          ))}
          {sorted.length === 0 && (
            <tr><td colSpan={columns.length} style={{ padding: 12, textAlign: 'center', color: 'var(--text-muted)' }}>
              {empty}
            </td></tr>
          )}
        </tbody>
      </table>
    </div>
  );
}
