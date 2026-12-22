import { useState, useMemo, useCallback, useEffect, useLayoutEffect, useRef } from 'react';
import type { ChangeEvent, CSSProperties, ReactNode } from 'react';
import { Modal, useModalClose } from './Modal';
import { useUndo } from './UndoNotice';
import { SwapLabel } from './SwapLabel';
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
  /** What the dataset calls its tracks (trackNouns); populations unless told otherwise. */
  nouns?: TrackNouns;
  /**
   * The narrow layout: the expanded chips take a line of their own, at full
   * width, instead of the sliver left beside the controls.
   */
  compact?: boolean;
}

interface TrackNouns { singular: string; plural: string; heading: string }
const POPULATIONS: TrackNouns = { singular: 'population', plural: 'populations', heading: 'Populations' };

export function CellSelectorPopup({
  meta,
  selectedPops,
  onChange,
  minSelection = 2,
  defaultSelection,
  collapsedChipCount = 8,
  nouns = POPULATIONS,
  compact = false,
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
  const plural = (n: number) => `${n} ${n === 1 ? nouns.singular : nouns.plural}`;
  const selectAll = () => applyPreset([...allPops], `Selected all ${plural(allPops.length)}`);
  const clearSelection = () => applyPreset([...dflt], 'Restored the default selection');
  const selectGroup = (type: string) => {
    if (grouped[type]) applyPreset([...grouped[type]], `Selected the ${grouped[type].length} ${type} ${nouns.plural}`);
  };
  const pickerTitle = `Select ${nouns.plural} to compare`;
  const minimumNote = `At least ${minSelection} ${nouns.plural} must stay selected`;

  // A chip removed while its × had focus hands the focus on (below), so a
  // keyboard user removing several in a row is never dropped onto the page.
  const triggerRef = useRef<HTMLButtonElement>(null);
  const removedAt = useRef<number | null>(null);
  const removeChip = useCallback((id: string, fromFocus: boolean) => {
    if (selectedPops.length <= minSelection) return;
    removedAt.current = fromFocus ? selectedPops.indexOf(id) : null;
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
  // One control shows the rest and folds them away again, so it stays where
  // it was pressed and keeps the focus. Its folded label is remembered while
  // it reads "Show less": both labels share one cell (SwapLabel).
  const moreShown = expanded || hiddenCount > 0;
  const foldedLabel = useRef('');
  if (!expanded) foldedLabel.current = shownCount === 0 ? `Show ${selectedPops.length} selected` : `+${hiddenCount} more`;
  // Folding a list that now fits takes this control away, and Reset removes
  // itself. A press notes that the control held the focus (cleared when the
  // focus moves on by itself); once the control is gone and the focus with
  // it, the focus goes to the picker's trigger, never to the page. Checked
  // after every render, because the control can go a render after the press
  // (the fold is measured first). The Undo offer that Reset raises is a child,
  // so it has already taken a keyboard user's focus by then.
  const heldFocus = useRef<Element | null>(null);
  const holdFocus = {
    onBlur: () => { heldFocus.current = null; },
  };
  const pressed = (control: Element) => { heldFocus.current = document.activeElement === control ? control : null; };
  useLayoutEffect(() => {
    const held = heldFocus.current;
    if (!held) return;
    const active = document.activeElement;
    if (active === held) return;
    heldFocus.current = null;
    // The focus is somewhere real (the Undo offer took it): leave it there.
    if (active && active !== document.body && active.isConnected) return;
    triggerRef.current?.focus({ preventScroll: true });
  });

  // After a chip is removed from its own ×: the × of the chip that took its
  // place, else the one before it, else the trigger (when the minimum is
  // reached every × is disabled, and a disabled button cannot hold focus).
  // Read on the render that follows the press, whatever it changed.
  useLayoutEffect(() => {
    const at = removedAt.current;
    removedAt.current = null;
    if (at === null) return;
    const candidates = [selectedPops[at], selectedPops[at - 1]].filter((id): id is string => id !== undefined);
    const buttons = Array.from(rowRef.current?.querySelectorAll<HTMLButtonElement>('button[data-chip-remove]') ?? []);
    const next = candidates
      .map((id) => buttons.find((b) => b.dataset.chipRemove === id))
      .find((b) => b && !b.disabled && b.tabIndex !== -1);
    (next ?? triggerRef.current)?.focus({ preventScroll: true });
  });

  // biome-ignore lint/correctness/useExhaustiveDependencies: selectedPops and collapsedChipCount change which chips are rendered, so the row must be re-measured when they change.
  useLayoutEffect(() => {
    if (expanded) return;
    const row = rowRef.current;
    if (!row) return;
    const bar = row.parentElement;
    const measure = () => {
      if (!bar?.clientWidth) { setFitCount(null); return; }
      // The room the bar's controls leave, not the row's own width: that is
      // nothing once no chip fits, which read as "no layout yet", drew every
      // chip again and measured again, for as long as the page was open.
      const width = (Array.from(bar.children) as HTMLElement[])
        .filter((el) => el !== row && el.tagName !== 'DIALOG')
        .reduce((left, el) => left - el.offsetWidth - BAR_GAP, bar.clientWidth);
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
    if (bar) observer.observe(bar);
    return () => observer.disconnect();
  }, [expanded, selectedPops, collapsedChipCount]);

  // "Reset" outside the modal: after a "Select all" the way back to the
  // default pair used to be open picker, Clear, Done.
  const isDefault = selectedPops.length === dflt.length && dflt.every((id) => selectedPops.includes(id));

  // On a narrow window the expanded chips drop to a line of their own and take
  // its whole width; the controls stay on the first line, where they were.
  const chipsBelow = expanded && compact;
  // No chip fits a small phone, and there the controls themselves are wider
  // than the line: they wrap rather than widening the page.
  const controlsWrap = !expanded && compact && fitCount === 0;

  return (
    // Top-aligned on a wide window, where the expanded chips wrap beside the
    // controls: every control is one height (CONTROL_HEIGHT), so the first
    // line reads the same folded or not and no control moves when the list
    // opens under the pointer. A narrow window centres each line instead (its
    // touch targets are taller than the chips).
    <div style={{
      display: 'flex', alignItems: compact ? 'center' : 'flex-start', gap: BAR_GAP,
      flexWrap: chipsBelow || controlsWrap ? 'wrap' : 'nowrap', minWidth: 0, width: '100%',
    }}>
      <button
        ref={triggerRef}
        type="button"
        onClick={() => setOpen(true)}
        aria-haspopup="dialog"
        aria-expanded={open}
        title={pickerTitle}
        className="btn" style={triggerStyle}>
        <span style={{ fontWeight: 500 }}>{nouns.heading}</span>
        <span style={countPillStyle}>{selectedPops.length} selected</span>
        <span className="motion-chevron" style={{ color: 'var(--text-muted)', fontSize: 9 }} aria-hidden="true">▾</span>
      </button>

      <div ref={rowRef} data-testid="cell-chip-row" style={expanded ? {
        display: 'flex', flexWrap: 'wrap', gap: 4, alignItems: 'center',
        flex: chipsBelow ? '1 1 100%' : '1 1 0', order: chipsBelow ? 1 : undefined,
        minWidth: 0, maxHeight: '40vh', overflowY: 'auto',
        // The first line of chips where the folded line had them.
        minHeight: CONTROL_HEIGHT, boxSizing: 'border-box', padding: chipsBelow ? undefined : '4px 0', alignContent: 'flex-start',
      } : {
        // position: relative makes this the chips' offsetParent for measuring.
        position: 'relative', display: 'flex', flexWrap: 'nowrap', gap: 4, alignItems: 'center',
        flex: controlsWrap ? '0 0 0' : '0 1 auto', minWidth: 0, overflow: 'hidden', minHeight: CONTROL_HEIGHT,
      }}>
        {rendered.map((id, i) => {
          const hidden = i >= shownCount;
          return (
            <span key={id} className="motion-chip" style={{ ...chipStyle, flexShrink: 0, visibility: hidden ? 'hidden' : undefined }}
              aria-hidden={hidden || undefined}>
              <span style={{ width: 7, height: 7, borderRadius: '50%', background: trackColor(meta, id) }} />
              <strong style={{ fontWeight: 600 }}>{id}</strong>
              <span title={getCellSubname(id, meta?.labels)} style={chipSubnameStyle}>{getCellSubname(id, meta?.labels)}</span>
              <button type="button" aria-label={`Remove ${id}`} data-chip-remove={id}
                onClick={(e) => removeChip(id, document.activeElement === e.currentTarget)}
                disabled={lockRemove}
                title={lockRemove ? minimumNote : `Remove ${id}`}
                tabIndex={hidden ? -1 : undefined}
                // .icon-x: the hover wash, press and focus ring every × shares.
                className="icon-x" style={{ fontSize: 14, padding: '0 3px' }}>×</button>
            </span>
          );
        })}
      </div>

      {(moreShown || !isDefault) && (
      // One item of the bar, so the two wrap together.
      <span style={{ display: 'flex', alignItems: 'center', gap: BAR_GAP, flexShrink: 0, marginLeft: moreShown ? 'auto' : undefined }}>
      {moreShown && (
        <button type="button" aria-expanded={expanded} {...holdFocus}
          onClick={(e) => { pressed(e.currentTarget); setExpanded((v) => !v); }}
          aria-label={expanded ? 'Show less' : `Show all ${selectedPops.length} selected ${nouns.plural}`}
          className="btn" style={moreBtnStyle}>
          <SwapLabel on={expanded} onLabel="Show less" offLabel={foldedLabel.current} />
        </button>
      )}
      {!isDefault && (
        <button type="button" {...holdFocus}
          onClick={(e) => { pressed(e.currentTarget); setExpanded(false); clearSelection(); }}
          aria-label="Reset to the default selection"
          title={`Reset to the default selection (${dflt.join(', ')})`}
          className="text-action" style={resetBtnStyle}>
          Reset
        </button>
      )}
      </span>
      )}
      {!open && presetUndo.notice}

      {open && (
        // No `title`: the picker brings its own header (heading + × + search),
        // so Modal renders none and takes its accessible name from `ariaLabel`.
        // `height: auto` keeps the panel content-sized (Modal caps it at 90vh).
        <Modal onClose={closeDialog} ariaLabel={pickerTitle}
          width="min(560px, 92vw)" height="auto" initialFocusSelector="input[type=search]">
          <div style={{ padding: '14px 18px 10px', borderBottom: '1px solid var(--border)' }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 }}>
              <h3 style={{ fontSize: 14, fontWeight: 600, margin: 0 }}>{pickerTitle}</h3>
              {/* .icon-x supplies the fill, hover wash, press and focus ring;
                  an inline background would beat the wash. */}
              <ClosesModal fallback={closeDialog} aria-label="Close" className="modal-close icon-x"
                style={{ fontSize: 20, padding: '0 4px' }}>×</ClosesModal>
            </div>
            <input type="search" className="input" aria-label={`Search ${nouns.plural}`}
              placeholder={nouns.singular === 'population'
                ? 'Search by id, marker, or type (e.g. POMC, AGRP, Glutamatergic)…'
                : 'Search by id, name or type…'}
              value={search} onChange={(e: ChangeEvent<HTMLInputElement>) => setSearch(e.target.value)}
              style={{ padding: '6px 10px', border: '1px solid var(--border-dark)' }} />
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 8 }}>
              <button type="button" onClick={selectAll} className="btn" style={btnGhost}
                title={`Select all ${plural(allPops.length)} (you can undo)`}>
                Select all <span style={countBadge}>{allPops.length}</span>
              </button>
              <button type="button" onClick={clearSelection} className="btn" style={btnGhost}
                title={`Reset to the default selection (${dflt.join(', ')})`}>Reset</button>
              {GROUP_ORDER.filter((g) => grouped[g]).map((g) => (
                <button key={g} type="button" onClick={() => selectGroup(g)} className="btn" style={btnGhost}
                  title={`Replace the selection with the ${grouped[g].length} ${g} ${nouns.plural}`}>
                  Only {g} <span style={countBadge}>{grouped[g].length}</span>
                </button>
              ))}
            </div>
            {presetUndo.notice && <div style={{ marginTop: 8 }}>{presetUndo.notice}</div>}
          </div>

          <div style={{ flex: 1, overflowY: 'auto', padding: '6px 0' }}>
            {totalMatches === 0 ? (
              <div style={{ padding: 16, fontSize: 12, color: 'var(--text-muted)', textAlign: 'center' }}>
                No {nouns.plural} match “{search}”.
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
                        <label key={id} className="touch-row"
                          style={{
                            display: 'flex', alignItems: 'center', gap: 10,
                            padding: '5px 18px', cursor: lockUncheck ? 'default' : 'pointer',
                            fontSize: 12,
                            background: on ? 'var(--chip-bg)' : 'transparent',
                          }}>
                          {/* Named by its row (the id and the cell's name),
                              as a sighted reader reads it. The space between
                              the two is for that name; a flex row draws none. */}
                          <input type="checkbox" checked={on} disabled={lockUncheck}
                            title={lockUncheck ? minimumNote : undefined}
                            onChange={() => togglePop(id)} />
                          <span aria-hidden="true" style={{ width: 9, height: 9, borderRadius: '50%', background: trackColor(meta, id), flexShrink: 0 }} />
                          <span style={{
                            fontFamily: FONT_MONO, fontWeight: 600, minWidth: 36,
                            // Ink, on or off: the tick and the row's fill say
                            // it is chosen, and orange type here was 2.2:1.
                            color: 'var(--text-primary)',
                          }}>{id}</span>
                          {' '}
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

/** Between the items of the chip line. */
const BAR_GAP = 8;
/** The height every control on the chip line shares, so the line has one baseline. */
const CONTROL_HEIGHT = 28;
const triggerStyle: CSSProperties = {
  gap: 6, flexShrink: 0, whiteSpace: 'nowrap', padding: '4px 10px', borderRadius: 6, minHeight: CONTROL_HEIGHT,
};
const countPillStyle: CSSProperties = {
  fontFamily: FONT_MONO, fontSize: 11, fontWeight: 600,
  padding: '1px 6px', background: '#FEF1E2', color: 'var(--text-primary)',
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
// Its place is the line's free end (the auto margin around it), folded or not:
// opening the list must not carry the control away from the pointer that pressed it.
const moreBtnStyle: CSSProperties = {
  flexShrink: 0, fontSize: 11, padding: '2px 9px', whiteSpace: 'nowrap',
  color: 'var(--text-mono)', borderRadius: 999, fontWeight: 600,
  minHeight: CONTROL_HEIGHT,
};
// A .text-action (motion.css): the link colour, an underline on hover, the shared focus ring.
const resetBtnStyle: CSSProperties = {
  flexShrink: 0, fontSize: 11, padding: '2px 6px', whiteSpace: 'nowrap', textUnderlineOffset: 2,
  minHeight: CONTROL_HEIGHT,
};
const btnGhost: CSSProperties = {
  fontSize: 11, padding: '3px 9px', color: 'var(--text-mono)', borderRadius: 999,
};
const countBadge: CSSProperties = {
  fontFamily: FONT_MONO, fontSize: 10,
  marginLeft: 3, opacity: 0.75,
};
