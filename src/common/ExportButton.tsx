import type { CSSProperties, ReactNode, Ref } from 'react';
import { Spinner } from './Spinner';

// The button half of the export-action seam (utils/exportAction.ts owns the busy
// STATE; this owns what the busy state looks like). Nine export buttons each
// hand-wired the same three things — disable while busy, swap the label, and (in
// five of them) put a Spinner in front of it — and the wiring drifted: three
// vocabularies for the busy text and two spinner sizes.
//
// The structure is shared; the WORDS are not. `busyLabel` and the idle children
// are per-site props because the labels are user-visible and this is a
// consolidation of mechanics, not a rewording. Same for `style`: the sites sit
// in a compact toolbar, a modal header and a 10px table strip, so their padding
// and type sizes genuinely differ — the component takes the style rather than
// imposing one. The only layout it does own is the inline-flex row a Spinner
// needs beside its label.
interface ExportButtonProps {
  /** Start the export — normally the `run` half of `useExportAction`. */
  onClick: () => void;
  /** The seam's `busy`: disables the button and swaps in `busyLabel`. */
  busy: boolean;
  /** The seam's `done`: the file has been handed to the browser. */
  done?: boolean;
  /** Visible text while busy, verbatim per site. */
  busyLabel: string;
  /** Spinner ring size, in px. Omit for a text-only busy label. */
  spinnerSize?: number;
  /** The idle label. */
  children: ReactNode;
  /** An additional reason to disable, beyond `busy` (nothing to export yet). */
  disabled?: boolean;
  /** Defaults to the shared `.btn`, which carries hover, press, focus and disabled looks. */
  className?: string;
  style?: CSSProperties;
  title?: string;
  /** Set when the button opens a format menu rather than exporting outright. */
  'aria-haspopup'?: 'menu';
  'aria-expanded'?: boolean;
  /** A menu trigger's press, so the menu can tell its light dismiss from a toggle. */
  onPointerDown?: () => void;
  /** A menu trigger, which its menu returns focus to. */
  buttonRef?: Ref<HTMLButtonElement>;
}

/**
 * The idle, busy and done labels share one grid cell (`.motion-swap`), so the
 * button keeps the width of its longest label and the labels cross-fade in
 * place instead of the button jumping wider and back.
 */
export function ExportButton({
  onClick, busy, done = false, busyLabel, spinnerSize, children, disabled = false, className = 'btn', style, title,
  'aria-haspopup': ariaHasPopup, 'aria-expanded': ariaExpanded, onPointerDown, buttonRef,
}: ExportButtonProps) {
  // An icon-only trigger (no busy label) keeps its icon throughout.
  const phase = !busyLabel ? 'idle' : done ? 'done' : busy ? 'busy' : 'idle';
  return (
    <button ref={buttonRef} type="button" onClick={onClick} onPointerDown={onPointerDown}
      disabled={busy || disabled} title={title} className={className}
      aria-haspopup={ariaHasPopup} aria-expanded={ariaExpanded} aria-busy={phase === 'busy' || undefined}
      style={style}>
      <span className="motion-swap">
        <span data-on={phase === 'idle' || undefined} aria-hidden={phase !== 'idle' || undefined}>{children}</span>
        {busyLabel && (
          <span data-on={phase === 'busy' || undefined} aria-hidden={phase !== 'busy' || undefined}>
            {spinnerSize != null && <Spinner size={spinnerSize} />}{busyLabel}
          </span>
        )}
        {busyLabel && <span data-on={phase === 'done' || undefined} aria-hidden={phase !== 'done' || undefined}>✓ Downloaded</span>}
      </span>
    </button>
  );
}
