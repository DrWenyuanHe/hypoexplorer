import { useState, useMemo, useCallback, useEffect, useLayoutEffect, useRef } from 'react';
import type { ChangeEvent, CSSProperties, ReactNode } from 'react';
import { Modal, useModalClose } from './Modal';
import { useUndo } from './UndoNotice';
import { trackColor } from '../data/datasetMeta';
import { matchesCellQuery } from '../explorer/CellNavigator';
import { getCellSubname } from '../utils/format';
import { GROUP_ORDER, groupByType } from '../utils/popGroups';
import { FONT_MONO } from '../styles/constants';
import type { DatasetMeta } from '../types';

interface CellSelectorPopupProps {
  /** The active dataset's metadata (populations, labels, types, colors). */
  meta: DatasetMeta | null;
  selectedPops: string[];
  onChange: (pops: string[]) => void;
  minSelection?: number;
  defaultSelection?: string[];
  /** The most chips the collapsed row renders before "+N more" (fewer when
   *  they do not fit on one line). */
  collapsedChipCount?: number;
}

export function CellSelectorPopup({
  meta,
  selectedPops,
  onChange,
  minSelection = 2,
  defaultSelection,
  collapsedChipCount = 8,
}: CellSelectorPopupProps) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState('');
  // A reopened dialog starts with every population in view: a search left
  // from last time would hide some with no sign why.
  const closeDialog = () => { setOpen(false); setSearch(''); };

  const allPops = meta?.populations || [];
  const grouped = useMemo(() => groupByType(allPops, { types: meta?.types }), [allPops, meta]);
  const dflt = defaultSelection && defaultSelection.length >= minSelection
    ? defaultSelection
    : allPops.slice(0, Math.max(minSelection, 2));

  // Escape, the backdrop click, the focus trap and the body-scroll lock all
  // come from <Modal>; this component only owns the picker's own layout.

  const togglePop = useCallback((id: string) => {
    const isIn = selectedPops.includes(id);
    if (isIn && selectedPops.length <= minSelection) return;
    onChange(isIn ? selectedPops.filter((p) => p !== id) : [...selectedPops, id]);
  }, [selectedPops, onChange, minSelection]);

  // A preset replaces the whole selection in one press (Select all loads every
  // population), so it acts at once and offers the previous selection back.
  // Any later change to the selection withdraws the offer: undoing would then
  // throw that change away too.
  const presetUndo = useUndo();
  const { dismiss: dismissPreset, active: presetActive } = presetUndo;
  const afterPreset = useRef<string | null>(null);
  const selectionKey = selectedPops.join('\u0000');
  useEffect(() => {
    if (presetActive && afterPreset.current !== null && selectionKey !== afterPreset.current) dismissPreset();
  }, [selectionKey, presetActive, dismissPreset]);
  const applyPreset = (next: string[], message: string) => {
    const prev = [...selectedPops];
    const nextKey = next.join('\u0000');
    if (nextKey === selectionKey) return;
    afterPreset.current = nextKey;
    onChange(next);
    presetUndo.offer(message, () => onChange(prev));
  };
  const plural = (n: number) => `${n} population${n === 1 ? '' : 's'}`;
  const selectAll = () => applyPreset([...allPops], `Selected all ${plural(allPops.length)}`);
  const clearSelection = () => applyPreset([...dflt], 'Reset to the default selection');
  const selectGroup = (type: string) => {
    if (grouped[type]) applyPreset([...grouped[type]], `Selected the ${grouped[type].length} ${type} populations`);
  };

  const removeChip = useCallback((id: string) => {
    if (selectedPops.length <= minSelection) return;
    onChange(selectedPops.filter((p) => p !== id));
  }, [selectedPops, onChange, minSelection]);

  const filteredGroups = useMemo(() => {
    const out: Record<string, string[]> = {};
    for (const [type, ids] of Object.entries(grouped)) {
      const match = ids.filter((id) => matchesCellQuery(meta, id, search));
      if (match.length) out[type] = match;
    }
    return out;
  }, [grouped, meta, search]);

  const totalMatches = useMemo(
    () => Object.values(filteredGroups).reduce((n, ids) => n + ids.length, 0),
    [filteredGroups],
  );

  const lockRemove = selectedPops.length <= minSelection;

  // ── Collapsed chip row ────────────────────────────────────────────────────
  // With every population selected (60 on the macaque atlas) one chip each
  // wrapped to a dozen rows and pushed the charts off the screen. Collapsed,
  // the row stays ONE line: it renders at most `collapsedChipCount` chips,
  // measures how many of those fit the width it has, hides the rest and says
  // "+N more"; expanding lists them all inline (scrolling past 40vh), and the
  // full picker is still the modal. Without a layout to measure (tests, a
  // hidden tab) the count cap alone decides.
  const [expanded, setExpanded] = useState(false);
  const [fitCount, setFitCount] = useState<number | null>(null);
  const rowRef = useRef<HTMLDivElement>(null);
  const rendered = expanded ? selectedPops : selectedPops.slice(0, collapsedChipCount);
  const shownCount = expanded ? selectedPops.length : Math.min(rendered.length, fitCount ?? rendered.length);
  const hiddenCount = selectedPops.length - shownCount;

  // biome-ignore lint/correctness/useExhaustiveDependencies: selectedPops and collapsedChipCount change which chips are rendered, so the row must be re-measured when they change.
  useLayoutEffect(() => {
    if (expanded) return;
    const row = rowRef.current;
    if (!row) return;
    const measure = () => {
      const width = row.clientWidth;
      if (!width) { setFitCount(null); return; }
      let n = 0;
      for (const chip of Array.from(row.children) as HTMLElement[]) {
        // +1: sub-pixel rounding must not drop a chip that does fit.
        if (chip.offsetLeft + chip.offsetWidth <= width + 1) n += 1; else break;
      }
      setFitCount(n);
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(row);
    return () => observer.disconnect();
  }, [expanded, selectedPops, collapsedChipCount]);

  // "Reset" outside the modal: after a "Select all" the way back to the
  // default pair used to be open picker, Clear, Done.
  const isDefault = selectedPops.length === dflt.length && dflt.every((id) => selectedPops.includes(id));

  return (
    <div style={{ display: 'flex', alignItems: expanded ? 'flex-start' : 'center', gap: 8, flexWrap: 'nowrap', minWidth: 0, width: '100%' }}>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-haspopup="dialog"
        aria-expanded={open}
        title="Select populations to compare"
        className="btn" style={triggerStyle}>
        <span style={{ fontWeight: 500 }}>Populations</span>
        <span style={countPillStyle}>{selectedPops.length} selected</span>
        <span className="motion-chevron" style={{ color: 'var(--text-muted)', fontSize: 9 }} aria-hidden="true">▾</span>
      </button>

      <div ref={rowRef} data-testid="cell-chip-row" style={expanded ? {
        display: 'flex', flexWrap: 'wrap', gap: 4, alignItems: 'center',
        flex: '1 1 0', minWidth: 0, maxHeight: '40vh', overflowY: 'auto',
      } : {
        // position: relative makes this the chips' offsetParent for measuring.
        position: 'relative', display: 'flex', flexWrap: 'nowrap', gap: 4, alignItems: 'center',
        flex: '0 1 auto', minWidth: 0, overflow: 'hidden',
      }}>
        {rendered.map((id, i) => {
          const hidden = i >= shownCount;
          return (
            <span key={id} className="motion-chip" style={{ ...chipStyle, flexShrink: 0, visibility: hidden ? 'hidden' : undefined }}
              aria-hidden={hidden || undefined}>
              <span style={{ width: 7, height: 7, borderRadius: '50%', background: trackColor(meta, id) }} />
              <strong style={{ fontWeight: 600 }}>{id}</strong>
              <span title={getCellSubname(id, meta?.labels)} style={chipSubnameStyle}>{getCellSubname(id, meta?.labels)}</span>
              <button type="button" onClick={() => removeChip(id)} aria-label={`Remove ${id}`}
                disabled={lockRemove}
                title={lockRemove ? `At least ${minSelection} populations must stay selected` : `Remove ${id}`}
                tabIndex={hidden ? -1 : undefined}
                style={{
                  background: 'none', border: 'none', color: 'var(--text-muted)',
                  fontSize: 14, lineHeight: 1, padding: '0 3px',
                  cursor: lockRemove ? 'default' : 'pointer',
                  opacity: lockRemove ? 0.35 : 1,
                }}>×</button>
            </span>
          );
        })}
      </div>

      {!expanded && hiddenCount > 0 && (
        <button type="button" onClick={() => setExpanded(true)} aria-expanded={false}
          aria-label={`Show all ${selectedPops.length} selected populations`}
          className="btn" style={moreBtnStyle}>
          {shownCount === 0 ? `Show ${selectedPops.length}` : `+${hiddenCount} more`}
        </button>
      )}
      {expanded && (
        <button type="button" onClick={() => setExpanded(false)} aria-expanded={true} className="btn" style={moreBtnStyle}>
          Show less
        </button>
      )}
      {!isDefault && (
        <button type="button" onClick={() => { setExpanded(false); clearSelection(); }}
          aria-label="Reset to the default selection"
          title={`Reset to the default selection (${dflt.join(', ')})`}
          style={resetBtnStyle}>
          Reset
        </button>
      )}
      {!open && presetUndo.notice}

      {open && (
        // No `title`: the picker brings its own header (heading + × + search),
        // so Modal renders none and takes its accessible name from `ariaLabel`.
        // `height: auto` keeps the panel content-sized (Modal caps it at 90vh).
        <Modal onClose={closeDialog} ariaLabel="Select populations to compare"
          width="min(560px, 92vw)" height="auto" initialFocusSelector="input[type=search]">
          <div style={{ padding: '14px 18px 10px', borderBottom: '1px solid var(--border)' }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 }}>
              <h3 style={{ fontSize: 14, fontWeight: 600, margin: 0 }}>Select populations to compare</h3>
              <ClosesModal fallback={closeDialog} aria-label="Close" className="modal-close"
                style={{ background: 'none', border: 'none', fontSize: 20, color: 'var(--text-muted)', cursor: 'pointer', padding: '0 4px', lineHeight: 1 }}>×</ClosesModal>
            </div>
            <input type="search" className="input" aria-label="Search populations"
              placeholder="Search by id, marker, or type (e.g. POMC, AGRP, Glutamatergic)…"
              value={search} onChange={(e: ChangeEvent<HTMLInputElement>) => setSearch(e.target.value)}
              style={{ padding: '6px 10px', border: '1px solid var(--border-dark)' }} />
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 8 }}>
              <button type="button" onClick={selectAll} className="btn" style={btnGhost}
                title={`Select all ${allPops.length} populations (you can undo)`}>
                Select all <span style={countBadge}>{allPops.length}</span>
              </button>
              <button type="button" onClick={clearSelection} className="btn" style={btnGhost}
                title={`Reset to the default selection (${dflt.join(', ')})`}>Reset</button>
              {GROUP_ORDER.filter((g) => grouped[g]).map((g) => (
                <button key={g} type="button" onClick={() => selectGroup(g)} className="btn" style={btnGhost}
                  title={`Replace the selection with the ${grouped[g].length} ${g} populations`}>
                  Only {g} <span style={countBadge}>{grouped[g].length}</span>
                </button>
              ))}
            </div>
            {presetUndo.notice && <div style={{ marginTop: 8 }}>{presetUndo.notice}</div>}
          </div>

          <div style={{ flex: 1, overflowY: 'auto', padding: '6px 0' }}>
            {totalMatches === 0 ? (
              <div style={{ padding: 16, fontSize: 12, color: 'var(--text-muted)', textAlign: 'center' }}>
                No populations match “{search}”.
              </div>
            ) : (
              Object.entries(filteredGroups).map(([type, ids]) => {
                const totalInGroup = grouped[type]?.length ?? ids.length;
                const onInGroup = ids.filter((id) => selectedPops.includes(id)).length;
                return (
                  <div key={type}>
                    <div style={{
                      padding: '6px 18px 4px',
                      display: 'flex', alignItems: 'center', justifyContent: 'space-between',
                      fontSize: 10, fontWeight: 700, letterSpacing: '0.1em',
                      textTransform: 'uppercase', color: 'var(--text-muted)',
                    }}>
                      <span>{type}</span>
                      <span style={{ fontFamily: FONT_MONO, fontWeight: 500, letterSpacing: 0 }}>
                        {onInGroup} / {totalInGroup}
                      </span>
                    </div>
                    {ids.map((id) => {
                      const on = selectedPops.includes(id);
                      const lockUncheck = on && selectedPops.length <= minSelection;
                      return (
                        <label key={id}
                          style={{
                            display: 'flex', alignItems: 'center', gap: 10,
                            padding: '5px 18px', cursor: lockUncheck ? 'default' : 'pointer',
                            fontSize: 12,
                            background: on ? 'var(--chip-bg)' : 'transparent',
                          }}>
                          <input type="checkbox" checked={on} disabled={lockUncheck}
                            title={lockUncheck ? `At least ${minSelection} populations must stay selected` : undefined}
                            onChange={() => togglePop(id)}
                            aria-label={`Toggle ${id}`} />
                          <span style={{ width: 9, height: 9, borderRadius: '50%', background: trackColor(meta, id), flexShrink: 0 }} />
                          <span style={{
                            fontFamily: FONT_MONO, fontWeight: 600, minWidth: 36,
                            color: on ? 'var(--color-selected)' : 'inherit',
                          }}>{id}</span>
                          <span style={{
                            color: 'var(--text-muted)', flex: 1,
                            overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
                          }}>{getCellSubname(id, meta?.labels)}</span>
                        </label>
                      );
                    })}
                  </div>
                );
              })
            )}
          </div>

          <div style={{
            padding: '10px 18px', borderTop: '1px solid var(--border)',
            display: 'flex', justifyContent: 'space-between', alignItems: 'center',
            fontSize: 11, color: 'var(--text-muted)',
          }}>
            <span>
              {selectedPops.length} of {allPops.length} selected
              <span style={{ marginLeft: 8 }}>· minimum {minSelection} required</span>
            </span>
            <ClosesModal fallback={closeDialog} className="btn btn--primary"
              style={{ padding: '5px 14px', fontWeight: 600 }}>Done</ClosesModal>
          </div>
        </Modal>
      )}
    </div>
  );
}

/**
 * A button inside the picker's Modal that ends the dialog: it closes through
 * the Modal, so the panel plays its exit instead of vanishing.
 */
function ClosesModal({ fallback, children, ...props }: {
  fallback: () => void; children: ReactNode; className?: string; style?: CSSProperties; 'aria-label'?: string;
}) {
  const close = useModalClose(fallback);
  return <button type="button" onClick={close} {...props}>{children}</button>;
}

const triggerStyle: CSSProperties = {
  gap: 6, flexShrink: 0, whiteSpace: 'nowrap', padding: '4px 10px', borderRadius: 6,
};
const countPillStyle: CSSProperties = {
  fontFamily: FONT_MONO, fontSize: 11, fontWeight: 600,
  padding: '1px 6px', background: '#FEF1E2', color: 'var(--color-selected)',
  borderRadius: 3,
};
const chipStyle: CSSProperties = {
  display: 'inline-flex', alignItems: 'center', gap: 4,
  padding: '2px 4px 2px 7px', borderRadius: 10, background: 'var(--row-selected)',
  fontFamily: FONT_MONO, fontSize: 11,
  color: 'var(--text-mono)',
};
// The cell label is long; capped so one chip cannot take the whole row. The
// full name is the chip's title.
const chipSubnameStyle: CSSProperties = {
  color: 'var(--text-muted)', maxWidth: 110,
  overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
};
const moreBtnStyle: CSSProperties = {
  flexShrink: 0, fontSize: 11, padding: '2px 9px', whiteSpace: 'nowrap',
  color: 'var(--text-mono)', borderRadius: 999, fontWeight: 600,
};
const resetBtnStyle: CSSProperties = {
  flexShrink: 0, fontSize: 11, padding: '2px 6px', whiteSpace: 'nowrap',
  background: 'none', color: 'var(--text-muted)', border: 'none',
  textDecoration: 'underline', textUnderlineOffset: 2,
  cursor: 'pointer', fontFamily: 'inherit',
};
const btnGhost: CSSProperties = {
  fontSize: 11, padding: '3px 9px', color: 'var(--text-mono)', borderRadius: 999,
};
const countBadge: CSSProperties = {
  fontFamily: FONT_MONO, fontSize: 10,
  marginLeft: 3, opacity: 0.75,
};
