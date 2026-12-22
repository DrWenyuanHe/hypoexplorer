// The gene picker: search box, the Gene list ▾ menu, and — once something is
// selected — the count, Clear all and the chips, over ONE vocabulary-bound
// selection.
//
// The Gene Explorer, the Compare tab and the compare set each used to build
// this row themselves, and the copies drifted: only the Gene Explorer's chips
// said "now AARS1" for a retired symbol, only the compare set had a Clear
// button beside its count, and the compare set re-implemented the case
// mapping inline. Everything that differs between those places is now a
// property of the selection they hand over (its vocabulary: one track, the
// union of loaded populations, or a case-folded union across studies), so
// this view takes the selection and reads the rest from it.
//
// It comes in two halves so the Gene Explorer can put the search and its menu
// on the volcano toolbar's row: `GenePickerSearch` (search + Gene list ▾) and
// `GeneSelectionBar` (count, the host's own controls, Clear all, chips), which
// renders nothing until a gene is selected. `GenePicker` is the two stacked,
// for the Compare tab and the compare set.

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useUndo } from './UndoNotice';
import { HelpTip } from './HelpTip';
import { restartAnimation } from './motion';
import type { ReactNode } from 'react';
import { GeneSearchBox } from '../gene-explorer/GeneSearchBox';
import { LoadGeneListDialog } from './GeneListTools';
import { MenuGroup, MenuItem, ToolbarPopover } from './ToolbarPopover';
import { useExportAction } from '../utils/exportAction';
import { plural } from '../utils/format';
import { GENE_LIST_SAVE_FORMATS, saveGeneList } from '../utils/geneListFile';
import type { BoundGeneSelection, GeneChip } from '../explorer/geneVocabulary';
import { FONT_MONO, FONT_SANS } from '../styles/constants';

interface GenePickerSearchProps {
  selection: BoundGeneSelection;
  /**
   * Names the vocabulary wherever the picker speaks of it (the Load dialog, the
   * search box's "no match"): "this study", "the selected populations".
   */
  scopeLabel?: string;
  /** Filename stem parts for the saved selection, e.g. the track code. */
  filenameParts: Array<string | undefined>;
  /**
   * The Load dialog's "Replace the selection", when the host offers it back
   * (useSelectionUndo). Omitted, it replaces without an offer.
   */
  onReplace?: (genes: string[]) => void;
  /**
   * The Load dialog's "Add N genes to the selection", when the host offers the
   * previous selection back (useSelectionUndo's `add`). Omitted, it adds
   * without an offer.
   */
  onAdd?: (genes: string[]) => void;
}

/**
 * A gene already in the selection was picked again: its chip answers, with
 * one soft pulse, and comes into view if the strip had scrolled past it.
 */
function bumpChip(gene: string): void {
  if (typeof document === 'undefined') return;
  const name = typeof CSS !== 'undefined' && CSS.escape ? CSS.escape(gene) : gene.replace(/["\\]/g, '\\$&');
  for (const chip of document.querySelectorAll<HTMLElement>(`[data-chip-gene="${name}"]`)) {
    chip.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
    restartAnimation(chip, 'motion-bump');
  }
}

/**
 * The take-back for an action that changes a whole selection at once (the
 * volcano's "Add all", the Load dialog's "Replace the selection"): the previous
 * selection, offered back once. Any later change withdraws the offer, because
 * undoing would then throw that change away too. Compared by identity, not
 * size: a replacement list of the same length is still a different selection.
 */
export function useSelectionUndo(selection: BoundGeneSelection) {
  const undo = useUndo();
  const { dismiss, active, offer: offerUndo, notice } = undo;
  const after = useRef<readonly string[] | null>(null);
  const { genes } = selection;
  const replaceRef = useRef(selection.replace);
  replaceRef.current = selection.replace;
  const addManyRef = useRef(selection.addMany);
  addManyRef.current = selection.addMany;
  const { keyOf } = selection.vocabulary;
  useEffect(() => {
    if (!active) return;
    if (after.current === null) after.current = genes;
    else if (genes !== after.current) dismiss();
  }, [genes, active, dismiss]);
  const offer = useCallback((message: string, prev: readonly string[]) => {
    after.current = null;
    const snapshot = [...prev];
    offerUndo(message, () => replaceRef.current(snapshot));
  }, [offerUndo]);
  /** Replace the selection and offer the previous one back. */
  const replace = useCallback((next: string[]) => {
    const prev = [...genes];
    replaceRef.current(next);
    if (prev.length === 0) return;
    offer(`Replaced ${prev.length.toLocaleString()} gene${prev.length === 1 ? '' : 's'}`, prev);
  }, [genes, offer]);
  /**
   * Add many genes at once (a loaded list, a pathway's leading edge) and
   * offer the previous selection back. Nothing new, nothing offered.
   */
  const add = useCallback((incoming: string[]) => {
    const prev = [...genes];
    const have = new Set(prev);
    const fresh = new Set(incoming.map(keyOf).filter((key) => !have.has(key))).size;
    addManyRef.current(incoming);
    if (fresh === 0) return;
    offer(`Added ${fresh.toLocaleString()} gene${fresh === 1 ? '' : 's'}`, prev);
  }, [genes, keyOf, offer]);
  return { offer, replace, add, notice };
}

/**
 * The search box wired to a bound selection. Exported on its own for the
 * Gene Explorer's empty pop-ups, which exist to be typed into: the box there
 * must be the toolbar's, so anything the toolbar can find is findable there.
 */
export function SelectionSearchBox({ selection, autoFocus, showAliases, scopeLabel }: {
  selection: BoundGeneSelection; autoFocus?: boolean; showAliases?: boolean;
  /** Names what is searched in the box's "no match" line; the box's own default otherwise. */
  scopeLabel?: string;
}) {
  const { vocabulary } = selection;
  return (
    <GeneSearchBox
      onAdd={selection.add}
      onReselect={bumpChip}
      selectedGenes={selection.offered}
      geneNames={vocabulary.names}
      nomenclatureAuthority={vocabulary.authority}
      autoFocus={autoFocus}
      showAliases={showAliases}
      {...(scopeLabel ? { scopeLabel } : {})}
    />
  );
}

/**
 * Search, then one menu for a whole list at a time: Load list…, Save list in
 * each format, and whether suggestions list each gene's other names. Beside
 * the search box because they are the same act at a different scale: one gene
 * typed, fifty dropped.
 */
export function GenePickerSearch({ selection, scopeLabel, filenameParts, onReplace, onAdd }: GenePickerSearchProps) {
  const { genes, vocabulary } = selection;
  const [showAliases, setShowAliases] = useState(false);
  const [loading, setLoading] = useState(false);
  const { busy, done, run } = useExportAction();
  // Save writes what the chips print; Load counts "already selected" in the
  // vocabulary's spelling, which is what its resolution returns. The two
  // differ only for a case-folded union.
  const saveRows = useMemo(() => genes.map((g) => ({ Gene: g })), [genes]);
  const empty = saveRows.length === 0;

  return (
    <div className="gx-picker">
      <SelectionSearchBox selection={selection} showAliases={showAliases} scopeLabel={scopeLabel} />
      <ToolbarPopover kind="menu" label="Gene list" popupLabel="Gene list"
        title="Load a gene list from a file or pasted text, download the selection, or show other gene names in search"
        busy={busy} done={done} busyLabel="Preparing…">
        {(close) => (
          <>
            <MenuItem onSelect={() => { close(); setLoading(true); }}
              title="Load a gene list from a text, CSV, TSV, Excel, GMT or JSON file, or paste one">
              Load list…
            </MenuItem>
            <MenuGroup heading="Download as">
              {GENE_LIST_SAVE_FORMATS.map((f) => (
                <MenuItem key={f.format} hint={f.hint} disabled={empty}
                  title={empty ? 'Nothing to download yet' : `Download ${plural(saveRows.length, 'gene')} as a file`}
                  onSelect={() => { close(); run(() => saveGeneList([...filenameParts, 'gene_list'], saveRows, f.format)); }}>
                  {f.label}
                </MenuItem>
              ))}
            </MenuGroup>
            <div className="gx-menu-sep" />
            <MenuItem checked={showAliases} onSelect={() => setShowAliases((v) => !v)}
              title="List each suggested gene's alias and previous symbols from its nomenclature authority">
              List aliases and previous symbols in search
            </MenuItem>
          </>
        )}
      </ToolbarPopover>
      {loading && (
        <LoadGeneListDialog
          onClose={() => setLoading(false)}
          selectedGenes={selection.offered}
          onAddGenes={onAdd ?? selection.addMany}
          onReplaceGenes={onReplace ?? selection.replace}
          geneNames={vocabulary.names}
          nomenclatureAuthority={vocabulary.authority}
          scopeLabel={scopeLabel}
        />
      )}
    </div>
  );
}

/** The note's explanation, in the vocabulary's own terms: one study, or a set of studies. */
function retiredTitle(chip: GeneChip, caseFolded: boolean): string {
  const to = chip.retiredTo.join(' / ');
  const who = chip.authorities.length === 1
    ? `${chip.authorities[0]} now calls`
    : `${chip.authorities.join(' and ')} now call`;
  const where = caseFolded
    ? 'At least one study in this set stores the older spelling.'
    : 'The study stores the older spelling.';
  return `${chip.gene} is a previous symbol; ${who} this gene ${to}. ${where}`;
}

/**
 * What is selected: the count, controls only the host has (the Gene
 * Explorer's view buttons) between it and Clear all, then the chips. With an
 * empty selection, nothing at all: the search placeholder and the plot's hint
 * already say how to pick a gene.
 *
 * `reserve` keeps the strip one row whatever it holds (a quiet line when
 * nothing is selected; then the count, the controls and the chips, which
 * scroll sideways), so the plot under it never moves as genes come and go
 * and the next click lands on the point the reader aimed at.
 * `notice` is the host's take-back offer, placed after Clear all so its
 * arrival moves no button.
 */
export function GeneSelectionBar({ selection, children, notice, reserve = false }: {
  selection: BoundGeneSelection; children?: ReactNode; notice?: ReactNode; reserve?: boolean;
}) {
  const { genes, chips, vocabulary } = selection;
  // Clear all acts at once and offers the selection back (UndoNotice). Any
  // gene picked afterwards withdraws the offer: undoing would then drop it.
  const undo = useUndo();
  const { dismiss } = undo;
  const hasGenes = genes.length > 0;
  useEffect(() => { if (hasGenes) dismiss(); }, [hasGenes, dismiss]);
  const clearAll = () => {
    const prev = [...genes];
    selection.clear();
    undo.offer(`Cleared ${prev.length.toLocaleString()} gene${prev.length === 1 ? '' : 's'}`, () => selection.replace(prev));
  };
  const notices = undo.notice || notice ? <>{undo.notice}{notice}</> : null;
  const stripClass = reserve ? 'gx-selection gx-selection--reserve' : 'gx-selection';
  // A chip removed from its own × hands the focus on: to the × of the chip
  // that took its place, else the one before it, else the search field. A
  // reader removing several in a row from the keyboard is never dropped onto
  // the page. Read on the render that follows the press.
  const stripRef = useRef<HTMLDivElement>(null);
  // Where the removed chip stood, and the search field found while the strip
  // was still there to look from (the last chip takes the strip with it).
  const removed = useRef<{ at: number; search: HTMLElement | null } | null>(null);
  const removeChip = (gene: string, fromFocus: boolean) => {
    removed.current = fromFocus ? { at: genes.indexOf(gene), search: searchFieldNear(stripRef.current) } : null;
    selection.remove(gene);
  };
  useLayoutEffect(() => {
    const was = removed.current;
    removed.current = null;
    if (!was) return;
    const buttons = stripRef.current?.querySelectorAll<HTMLButtonElement>('button[data-chip-remove]');
    const next = (buttons?.length ? buttons[Math.min(was.at, buttons.length - 1)] : null) ?? was.search;
    next?.focus({ preventScroll: true });
  });
  // In the one-row strip a gene added at the end would land out of sight:
  // keep the newest chip in view as the list grows.
  const shown = useRef(genes.length);
  const followNewest = useCallback((el: HTMLDivElement | null) => {
    if (!el) return;
    if (genes.length > shown.current) el.scrollLeft = el.scrollWidth;
    shown.current = genes.length;
  }, [genes.length]);
  if (genes.length === 0) {
    if (reserve) {
      return (
        <div className={stripClass}>
          <div className="gx-selection-head">
            {notices ?? <span className="gx-selection-empty">No genes selected</span>}
          </div>
        </div>
      );
    }
    return notices ? <div className={stripClass}>{notices}</div> : null;
  }
  return (
    <div ref={stripRef} className={stripClass} style={reserve ? undefined : { display: 'flex', flexDirection: 'column', gap: 6 }}>
      <div className="gx-selection-head" style={reserve ? undefined : { display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
        {/* A sentence in sans; only the count is a figure, so only it is mono. */}
        <span className="gx-selection-count" style={{ fontSize: 11, color: 'var(--text-muted)', fontFamily: FONT_SANS, whiteSpace: 'nowrap', marginRight: 4 }}>
          <span style={{ fontFamily: FONT_MONO }}>{genes.length.toLocaleString()}</span>{` gene${genes.length === 1 ? '' : 's'} selected`}
        </span>
        {children}
        <button type="button" className="gx-btn" onClick={clearAll} title="Remove all selected genes (you can undo)">
          Clear all
        </button>
        {notice}
      </div>
      {/* Bounded and scrollable: a volcano's "Add all" can hand over hundreds
          of genes, and an unbounded strip would push the plot off the screen. */}
      <div className="gx-selection-chips" ref={reserve ? followNewest : undefined}
        style={reserve ? undefined : { display: 'flex', flexWrap: 'wrap', gap: 4, maxHeight: 96, overflowY: 'auto', alignContent: 'flex-start' }}>
        {chips.map((chip) => {
          // The symbol a source stores may be one its authority has retired.
          // Saying so ON THE CHIP is the point: this is where the reader's
          // attention already is, and it is the difference between "the site
          // is missing AARS1" and "this study measured it under its former
          // name". Silent until the alias index has loaded.
          const retiredTo = chip.retiredTo.join(' / ');
          return (
            <span key={chip.gene} className="motion-chip" data-chip-gene={chip.gene} style={{
              display: 'inline-flex', alignItems: 'center', gap: 4,
              border: '1px solid var(--color-selected)', background: 'var(--chip-bg)', color: 'var(--text-primary)',
              borderRadius: 4, padding: '1px 6px 1px 8px', fontSize: 12,
              fontFamily: FONT_MONO,
            }}>
              {chip.gene}
              {retiredTo && (
                <>
                  <span style={{ fontFamily: FONT_SANS, fontSize: 10, color: 'var(--text-muted)' }}>
                    now {retiredTo}
                  </span>
                  {/* The explanation behind a (?) rather than a title, so a
                      keyboard or a finger can reach it. */}
                  <HelpTip label={`About the symbol ${chip.gene}`} width={300}>
                    {retiredTitle(chip, vocabulary.caseFolded)}
                  </HelpTip>
                </>
              )}
              {/* .icon-x: the colour, hover wash, press and focus ring every × shares. */}
              <button type="button" aria-label={`Remove ${chip.gene}`} data-chip-remove={chip.gene}
                onClick={(e) => removeChip(chip.gene, document.activeElement === e.currentTarget)}
                className="icon-x" style={{ padding: 0, fontSize: 14 }}>
                ×
              </button>
            </span>
          );
        })}
      </div>
    </div>
  );
}

/**
 * The gene search field a selection strip belongs to: the one in its own
 * picker, else the first on the page (the Gene Explorer keeps its search on
 * the volcano toolbar, away from the strip).
 */
function searchFieldNear(strip: HTMLElement | null): HTMLElement | null {
  const selector = 'input[aria-label="Search gene"]';
  return strip?.closest('.gene-picker')?.querySelector<HTMLElement>(selector)
    ?? document.querySelector<HTMLElement>(`.gx-picker ${selector}`);
}

/** Search and Gene list ▾ on one row, the selection under it. */
export function GenePicker({ selection, scopeLabel, filenameParts }: GenePickerSearchProps) {
  const replaceUndo = useSelectionUndo(selection);
  return (
    <div className="gene-picker" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      <GenePickerSearch selection={selection} scopeLabel={scopeLabel} filenameParts={filenameParts}
        onReplace={replaceUndo.replace} onAdd={replaceUndo.add} />
      <GeneSelectionBar selection={selection} notice={replaceUndo.notice} />
    </div>
  );
}
