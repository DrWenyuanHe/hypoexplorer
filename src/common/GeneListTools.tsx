// Gene lists in and out: bring a list in from a file, send one out as a file.
//
// The shared GenePicker's "Gene list ▾" menu (Gene Explorer, Compare tab,
// compare set) opens these:
//   Load list…   LoadGeneListDialog: takes a file (drop or choose) or a pasted
//                block, reads it through the gene-list seam, resolves it against
//                THIS dataset, and reports what it found before anything is
//                selected — a list of 50 mouse symbols dropped on the macaque
//                atlas should say which 3 it could not place, not quietly
//                select 47.
//   Save list    the formats in GENE_LIST_SAVE_FORMATS, as menu items.
//
// SaveGeneListMenu is the same save as a standalone button and menu, for a
// list that is not a selection: the study record's passing genes.

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ChangeEvent, CSSProperties, DragEvent, KeyboardEvent as ReactKeyboardEvent } from 'react';
import { Modal, useModalClose } from './Modal';
import { Spinner } from './Spinner';
import { ExportButton } from './ExportButton';
import { HelpTip } from './HelpTip';
import { useMenuPopover } from './anchoredPopover';
import { usePresence } from './motion';
import { useAliasIndex } from '../data/useAliasIndex';
import type { NomenclatureAuthority } from '../data/nomenclature';
import { useExportAction } from '../utils/exportAction';
import { plural } from '../utils/format';
import {
  GENE_LIST_SAVE_FORMATS, describeGeneListSource, parseGeneListFile, parseGeneListText,
  resolveGeneList, saveGeneList,
  type GeneListRow, type GeneListSaveFormat, type ParsedGeneList,
} from '../utils/geneListFile';
import { COLOR_WARNING_TEXT, FONT_MONO, FONT_SANS } from '../styles/constants';

/** SaveGeneListMenu's own trigger look, for hosts outside the `.gx-*` toolbars. */
const TOOL_BTN: CSSProperties = {
  flexShrink: 0, gap: 5, fontSize: 11, padding: '4px 9px',
  fontFamily: FONT_SANS, fontWeight: 600, color: 'var(--text-muted)',
};

const ACCEPT = [
  '.txt', '.csv', '.tsv', '.tab', '.xlsx', '.xls', '.xlsm', '.ods', '.gmt', '.json',
  'text/plain', 'text/csv', 'text/tab-separated-values', 'application/json',
  'application/vnd.ms-excel', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
].join(',');

const DownloadIcon = () => (
  <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M12 4v12" /><path d="m6 10 6 6 6-6" /><path d="M4 20h16" />
  </svg>
);

// ── Save ────────────────────────────────────────────────────────────────────

interface SaveGeneListMenuProps {
  /** The rows to write; the symbol first, then whatever the view adds. */
  rows: readonly GeneListRow[];
  /** Filename stem parts, e.g. the track code and what the list is. */
  filenameParts: Array<string | undefined>;
  label?: string;
  title?: string;
  style?: CSSProperties;
}

/**
 * "Download ▾" and its three formats. The button is disabled with nothing to
 * save rather than hidden, so the affordance is discoverable before there is a
 * selection.
 */
export function SaveGeneListMenu({
  rows, filenameParts, label = 'Download', title, style,
}: SaveGeneListMenuProps) {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const { busy, done, run } = useExportAction();
  const empty = rows.length === 0;

  const { mounted, closing } = usePresence(open);
  const closeAndReturn = useCallback(() => {
    setOpen(false);
    triggerRef.current?.focus();
  }, []);

  // Closed by a click anywhere outside, and by Escape (taken first, so it
  // closes only this menu, not a record or dialog the menu sits in, and hands
  // focus back to the trigger): the menu is a transient popover, not a
  // dialog, so it must not trap anything.
  const { anchored, onTriggerPointerDown, onTriggerClick, onWrapKeyDown } = useMenuPopover(open, setOpen, {
    wrap: wrapRef, trigger: triggerRef, menu: menuRef,
  }, mounted);

  // Like every other menu (ToolbarPopover), focus enters the first item and
  // the arrows move.
  useEffect(() => {
    if (open) menuRef.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus();
  }, [open]);

  const onMenuKey = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp' && e.key !== 'Home' && e.key !== 'End') return;
    e.preventDefault();
    const items = [...(menuRef.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? [])];
    if (!items.length) return;
    const at = items.indexOf(document.activeElement as HTMLElement);
    const next = e.key === 'Home' ? 0
      : e.key === 'End' ? items.length - 1
        : e.key === 'ArrowDown' ? (at + 1) % items.length : (at - 1 + items.length) % items.length;
    items[next].focus();
  };

  const choose = (format: GeneListSaveFormat) => {
    closeAndReturn();
    run(() => saveGeneList(filenameParts, rows, format));
  };

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: the wrapper only takes the Escape that closes its menu
    <div ref={wrapRef} style={{ position: 'relative', flexShrink: 0 }} onKeyDown={onWrapKeyDown}>
      <ExportButton
        buttonRef={triggerRef}
        onPointerDown={onTriggerPointerDown}
        onClick={onTriggerClick}
        busy={busy} done={done} busyLabel="Preparing…" spinnerSize={10}
        disabled={empty}
        title={title ?? (empty ? 'Nothing to download yet' : `Download ${plural(rows.length, 'gene')} as a file`)}
        style={{ ...TOOL_BTN, ...style }}
        aria-haspopup="menu"
        aria-expanded={open}
      >
        <DownloadIcon />{label}<span className="motion-chevron" aria-hidden="true">▾</span>
      </ExportButton>
      {mounted && (
        <div ref={menuRef} role="menu" aria-label="Download as" onKeyDown={onMenuKey}
          popover={anchored ? 'auto' : undefined}
          className={anchored ? 'hx-anchored hx-anchored--menu hx-anchored--below-start motion-pop motion-pop--left' : 'motion-pop'}
          data-closing={closing || undefined} inert={closing || undefined} style={{ transformOrigin: 'top left',
          ...(anchored ? {} : { position: 'absolute', top: '100%', left: 0, zIndex: 100, marginTop: 4 }),
          minWidth: 220,
          background: 'var(--bg-panel)', border: '1px solid var(--border-dark)', borderRadius: 4,
          boxShadow: '0 4px 12px rgba(0,0,0,0.12)', padding: 4,
        }}>
          {GENE_LIST_SAVE_FORMATS.map((f) => (
            <button key={f.format} type="button" role="menuitem" className="hover-row"
              onClick={() => choose(f.format)}
              style={{
                display: 'block', width: '100%', textAlign: 'left', padding: '6px 10px',
                border: 'none', cursor: 'pointer', borderRadius: 3,
                fontFamily: FONT_SANS, fontSize: 12, color: 'var(--text-primary)',
              }}>
              <span style={{ fontWeight: 600 }}>{f.label}</span>
              <span style={{ color: 'var(--text-muted)', fontSize: 11 }}> · {f.hint}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

// ── Load ────────────────────────────────────────────────────────────────────

/** The paste box's text between openings of the dialog (one per page). */
let pastedDraft = '';

interface LoadGeneListDialogProps {
  /** Close the dialog, whether or not anything was added. */
  onClose: () => void;
  selectedGenes: readonly string[];
  /** Merge the resolved genes into the selection. */
  onAddGenes: (genes: string[]) => void;
  /** Replace the selection with the resolved genes. Omit to offer add only. */
  onReplaceGenes?: (genes: string[]) => void;
  /** The symbols this dataset actually stores — what the list resolves against. */
  geneNames: readonly string[];
  nomenclatureAuthority?: NomenclatureAuthority | null;
  /** Names the view for the dialog's copy: "this study", "the selected populations". */
  scopeLabel?: string;
}

interface Loaded {
  parsed: ParsedGeneList;
  /** Where it came from, for the report line. */
  source: string;
}

/** A comma-joined name list that stays readable past a few dozen entries. */
function NameList({ names, color }: { names: readonly string[]; color?: string }) {
  return (
    <div style={{
      fontFamily: FONT_MONO, fontSize: 11, lineHeight: 1.6, color: color ?? 'var(--text-primary)',
      maxHeight: 96, overflowY: 'auto', wordBreak: 'break-word',
    }}>
      {names.join(', ')}
    </div>
  );
}

export function LoadGeneListDialog(props: LoadGeneListDialogProps) {
  return (
    <Modal title="Load a gene list" width="min(640px, 94vw)" height="auto" onClose={props.onClose}>
      <LoadGeneListBody {...props} />
    </Modal>
  );
}

/**
 * The dialog's contents, rendered inside its Modal: Add and Replace end the
 * dialog through the Modal, so it plays its exit rather than vanishing.
 */
function LoadGeneListBody({
  onClose, selectedGenes, onAddGenes, onReplaceGenes, geneNames, nomenclatureAuthority,
  scopeLabel = 'this study',
}: LoadGeneListDialogProps) {
  // A restored paste draft is read at once, as typing it would be, so its
  // report and Add button are there on reopen without another keystroke.
  const [loaded, setLoaded] = useState<Loaded | null>(() => (pastedDraft.trim()
    ? { parsed: parseGeneListText(pastedDraft), source: 'pasted text' }
    : null));
  const [error, setError] = useState<string | null>(null);
  const [reading, setReading] = useState(false);
  const [dragging, setDragging] = useState(false);
  // The paste box keeps its draft if the dialog is dismissed before the list
  // is used (Escape, a stray backdrop click); Add or Replace clears it.
  const [pasted, setPastedState] = useState(() => pastedDraft);
  const fileRef = useRef<HTMLInputElement>(null);
  const aliasIndex = useAliasIndex();

  // Every field is local to the dialog, so unmounting it is the reset.
  const close = useModalClose(onClose);

  // Resolution is derived, not stored: the alias index can land AFTER the file
  // was read, and re-deriving is what turns a "not found" into a redirect
  // without asking for the file again.
  const resolution = useMemo(
    () => (loaded ? resolveGeneList(loaded.parsed.genes, geneNames, aliasIndex, nomenclatureAuthority) : null),
    [loaded, geneNames, aliasIndex, nomenclatureAuthority],
  );
  const alreadySelected = useMemo(() => {
    if (!resolution) return 0;
    const sel = new Set(selectedGenes);
    return resolution.found.filter((g) => sel.has(g)).length;
  }, [resolution, selectedGenes]);

  const readFile = useCallback(async (file: File) => {
    setError(null);
    setLoaded(null);
    setReading(true);
    try {
      const parsed = await parseGeneListFile(file);
      setLoaded({ parsed, source: file.name });
    } catch (err) {
      setError(`Could not read ${file.name}: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setReading(false);
    }
  }, []);

  const onFileChange = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    // Clear the input so choosing the same file again re-reads it.
    e.target.value = '';
    if (file) void readFile(file);
  };

  const onDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setDragging(false);
    const file = e.dataTransfer?.files?.[0];
    if (file) void readFile(file);
  };

  // Pasted text is read as it arrives: there is nothing to confirm, and the
  // report below answers at once (parseGeneListText is synchronous).
  const setPasted = (text: string) => {
    setPastedState(text);
    pastedDraft = text;
    setError(null);
    if (text.trim()) setLoaded({ parsed: parseGeneListText(text), source: 'pasted text' });
    else setLoaded((cur) => (cur?.source === 'pasted text' ? null : cur));
  };

  const apply = (mode: 'add' | 'replace') => {
    if (!resolution?.found.length) return;
    if (mode === 'replace' && onReplaceGenes) onReplaceGenes(resolution.found);
    else onAddGenes(resolution.found);
    pastedDraft = '';
    close();
  };

  const ignored = loaded?.parsed.ignored ?? [];
  const n = resolution?.found.length ?? 0;
  const newCount = n - alreadySelected;
  const plural = (k: number, word: string) => `${k.toLocaleString()} ${word}${k === 1 ? '' : 's'}`;

  return (
      <div style={{ padding: '14px 18px 18px', display: 'flex', flexDirection: 'column', gap: 14, fontFamily: FONT_SANS }}>
        {/* biome-ignore lint/a11y/noStaticElementInteractions: the drop zone is a target for a drag, not a control; the button inside it is the keyboard path */}
        <div
          onDragOver={(e) => { e.preventDefault(); setDragging(true); }}
          onDragLeave={() => setDragging(false)}
          onDrop={onDrop}
          style={{
            border: `2px dashed ${dragging ? 'var(--color-selected)' : 'var(--border-dark)'}`,
            borderRadius: 6, padding: '18px 16px', textAlign: 'center',
            background: dragging ? 'var(--chip-bg)' : 'var(--bg-app)',
            transition: 'border-color var(--dur-fast) var(--ease-standard), background-color var(--dur-fast) var(--ease-standard)',
            display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 8,
          }}
        >
          <div style={{ fontSize: 13, color: 'var(--text-primary)' }}>
            Drop a file here, or
            {' '}
            <button type="button" className="btn" onClick={() => fileRef.current?.click()}
              style={{ fontSize: 12, padding: '4px 12px', fontFamily: FONT_SANS, fontWeight: 600 }}>
              Choose a file
            </button>
            <input ref={fileRef} type="file" accept={ACCEPT} onChange={onFileChange}
              aria-label="Gene list file" style={{ display: 'none' }} />
          </div>
          <div style={{ fontSize: 11.5, lineHeight: 1.55, color: 'var(--text-muted)', maxWidth: '52ch' }}>
            Import text, CSV, TSV, Excel, GMT or JSON. The app detects the gene column from
            a header such as Gene, Symbol or gene_name, or from the cell values when no header
            is available. It matches names to the symbols stored in {scopeLabel}, using the
            same alias and previous-symbol records as gene search.
          </div>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          <label htmlFor="gene-list-paste" style={{ fontSize: 11, fontWeight: 600, color: 'var(--text-muted)', letterSpacing: 0.3 }}>
            Or paste symbols
          </label>
          {/* .input: the shared field, with its orange focus treatment. The
              rule for the box is a line of its own under it: a placeholder is
              gone the moment the reader starts typing. */}
          <textarea id="gene-list-paste" value={pasted} onChange={(e) => setPasted(e.target.value)}
            placeholder={'POMC\nAGRP\nNPY'} aria-describedby="gene-list-paste-help"
            rows={3} spellCheck={false} className="input"
            style={{
              boxSizing: 'border-box', resize: 'vertical', padding: '6px 10px',
              fontFamily: FONT_MONO, fontSize: 12, border: '1px solid var(--border-dark)', borderRadius: 4,
            }} />
          <div id="gene-list-paste-help" style={{ fontSize: 11, color: 'var(--text-muted)' }}>
            One symbol per line; spaces and commas also work.
          </div>
        </div>

        {reading && <div className="motion-delayed"><Spinner size={12} label="Reading the file…" /></div>}
        {error && (
          <div role="alert" style={{ fontSize: 12, color: 'var(--danger-text)', lineHeight: 1.5 }}>{error}</div>
        )}

        {loaded && resolution && (
          <div style={{
            border: '1px solid var(--border)', borderRadius: 6, padding: '10px 12px',
            display: 'flex', flexDirection: 'column', gap: 8, background: 'var(--bg-panel)',
          }}>
            <div style={{ fontSize: 12.5, color: 'var(--text-primary)' }}>
              <strong>{plural(loaded.parsed.genes.length, 'name')}</strong> read from{' '}
              <span style={{ fontFamily: FONT_MONO }}>{loaded.source}</span>
              <span style={{ color: 'var(--text-muted)' }}> · {describeGeneListSource(loaded.parsed)}</span>
            </div>

            {/* Nothing in the list goes missing in silence: what was not read
                as a gene is written out, like the names not found below. */}
            {ignored.length > 0 && (
              <div>
                <div style={{ fontSize: 11.5, color: COLOR_WARNING_TEXT, marginBottom: 2 }}>
                  {ignored.length === 1 ? '1 entry' : `${ignored.length.toLocaleString()} entries`} left out: not read as {ignored.length === 1 ? 'a gene name' : 'gene names'}
                </div>
                <NameList names={ignored} color="var(--text-muted)" />
              </div>
            )}

            {loaded.parsed.genes.length === 0 ? (
              <div style={{ fontSize: 12, color: 'var(--text-muted)', lineHeight: 1.5 }}>
                No gene symbols were detected. Use one symbol per line, or a table column
                headed Gene or Symbol.
              </div>
            ) : (
              <>
                <div style={{ fontSize: 12.5 }}>
                  <strong style={{ color: 'var(--text-primary)' }}>{plural(n, 'gene')}</strong>
                  <span style={{ color: 'var(--text-muted)' }}> found in {scopeLabel}</span>
                  {alreadySelected > 0 && (
                    <span style={{ color: 'var(--text-muted)' }}> · {alreadySelected.toLocaleString()} already selected</span>
                  )}
                  {resolution.duplicates > 0 && (
                    <span style={{ color: 'var(--text-muted)' }}> · {plural(resolution.duplicates, 'duplicate')} in the list</span>
                  )}
                </div>
                {resolution.redirected.length > 0 && (
                  <div>
                    <div style={{ fontSize: 11.5, color: 'var(--text-muted)', marginBottom: 2, display: 'flex', alignItems: 'center', gap: 6 }}>
                      {plural(resolution.redirected.length, 'name')} matched under another name
                      {/* Behind a (?) rather than a title, so a keyboard or a
                          finger can reach it; HelpTip opens inside this dialog. */}
                      <HelpTip label="About names matched under another name" width={320}>
                        Each of these names is an alias, a previous symbol, or the current symbol of a
                        retired name. The symbol on the right is the one stored in {scopeLabel}.
                      </HelpTip>
                    </div>
                    <NameList names={resolution.redirected.map((r) => `${r.from} → ${r.to}`)} />
                  </div>
                )}
                {resolution.ambiguous.length > 0 && (
                  <div>
                    <div style={{ fontSize: 11.5, color: COLOR_WARNING_TEXT, marginBottom: 2 }}>
                      {plural(resolution.ambiguous.length, 'name')} left out: each is an alias of several genes here
                    </div>
                    <NameList names={resolution.ambiguous.map((a) => `${a.from} (${a.to.join(' / ')})`)} />
                  </div>
                )}
                {resolution.missing.length > 0 && (
                  <div>
                    <div style={{ fontSize: 11.5, color: COLOR_WARNING_TEXT, marginBottom: 2 }}>
                      {plural(resolution.missing.length, 'name')} not in {scopeLabel}
                    </div>
                    <NameList names={resolution.missing} color="var(--text-muted)" />
                  </div>
                )}
                <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', marginTop: 4 }}>
                  <button type="button" className="btn btn--primary" onClick={() => apply('add')} disabled={n === 0 || newCount <= 0}
                    style={{ fontSize: 12.5, padding: '6px 14px', borderRadius: 5, fontFamily: FONT_SANS, fontWeight: 700 }}>
                    {n > 0 && newCount <= 0
                      ? (n === 1 ? 'This gene is already selected' : `All ${n.toLocaleString()} genes are already selected`)
                      : selectedGenes.length > 0 && newCount !== n
                        ? `Add ${plural(newCount, 'new gene')} to the selection`
                        : `Add ${plural(n, 'gene')} to the selection`}
                  </button>
                  {onReplaceGenes && selectedGenes.length > 0 && n > 0 && (
                    <button type="button" className="btn" onClick={() => apply('replace')}
                      title={`Clear the ${selectedGenes.length} selected gene${selectedGenes.length === 1 ? '' : 's'} first (you can undo)`}
                      style={{ fontSize: 12, padding: '5px 12px', borderRadius: 5, fontFamily: FONT_SANS, fontWeight: 600 }}>
                      Replace the selection
                    </button>
                  )}
                </div>
              </>
            )}
          </div>
        )}
      </div>
  );
}
