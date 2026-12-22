import { createContext, useContext, useLayoutEffect, useRef } from 'react';
import type { ReactNode } from 'react';
import './modal.css';
import { ENTRANCE_MS, rendersMotion, tokenMs, useExitThen } from './motion';
import { prefersCoarsePointer } from './useCompactLayout';

/** Pointer events a dialog drops while its entrance plays (see the guard below). */
const GUARDED_PRESSES = ['pointerdown', 'pointerup', 'mousedown', 'mouseup', 'click'] as const;
/** Controls whose focus raises the on-screen keyboard. */
const TEXT_ENTRY = 'input:not([type="checkbox"]):not([type="radio"]):not([type="button"]):not([type="submit"]):not([type="range"]):not([type="file"]), textarea, [contenteditable="true"]';

/** The open modal's own close, which plays the exit before calling onClose. */
const ModalCloseContext = createContext<(() => void) | null>(null);

/**
 * For a control inside a Modal that closes it (a panel's own ×, an action that
 * finishes with the dialog): close it the way the modal's own × does, exit
 * first. Outside a modal it returns `fallback`.
 */
export function useModalClose(fallback: () => void): () => void {
  return useContext(ModalCloseContext) ?? fallback;
}

interface ModalProps {
  title?: ReactNode;
  onClose: () => void;
  children?: ReactNode;
  width?: string;
  height?: string;
  headerRight?: ReactNode;
  /**
   * Focus a control inside the panel on open; otherwise focus the panel. A
   * text field is skipped on a touch screen (it would raise the keyboard).
   */
  initialFocusSelector?: string;
  /**
   * Accessible name for the dialog. Defaults to `title` when that is a plain
   * string; pass it explicitly when the title is markup, or when the panel
   * brings its own header, so the dialog is never left unnamed.
   */
  ariaLabel?: string;
  /** Extra class on the panel, e.g. `motion-sheet` for a bottom-anchored sheet. */
  panelClassName?: string;
}

// Safari has no `closedby` yet, so a backdrop click does nothing there without
// this. Escape and the back gesture close a modal everywhere regardless.
const SUPPORTS_CLOSEDBY = typeof HTMLDialogElement !== 'undefined' && 'closedBy' in HTMLDialogElement.prototype;

/** A pointer position outside the dialog's box, which is where the backdrop is. */
function outside(e: MouseEvent, dialog: HTMLDialogElement): boolean {
  const r = dialog.getBoundingClientRect();
  return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
}

/**
 * Generic centered modal: a native `<dialog>` opened with `showModal()` for as
 * long as the component is mounted. The browser puts it in the top layer,
 * makes the rest of the page inert, keeps Tab inside it and hands focus back
 * to the opener when it closes, so none of that is rebuilt here.
 *
 * It closes through `onClose` on the × button, a close request (Escape, the
 * Android back gesture) or a backdrop click (`closedby="any"`). A close
 * request fires `cancel`, which is cancelled so the caller decides by
 * unmounting; `close` is the fallback for one the browser will not let be
 * cancelled. A backdrop click closes only when the press both starts and ends
 * on the backdrop, so a text-selection drag that ends outside won't close it.
 * A popup inside that handles Escape itself calls `preventDefault()` on the
 * keydown, which keeps the close request from reaching the dialog.
 *
 * The header (title + × button) is skipped entirely when there is neither a
 * `title` nor a `headerRight`: a panel that renders its own header and close
 * button must not get a second one stacked above it.
 *
 * Popups opened from inside portal into this dialog rather than document.body
 * (see `portalHost`), since a body-level node would sit under the top layer
 * and be inert.
 *
 * A close the modal itself starts (×, a close request, the backdrop) first
 * plays the exit in src/styles/motion.css (`data-closing`), then calls
 * `onClose`; a parent that unmounts the modal directly skips it.
 */
export function Modal({
  title,
  onClose,
  children,
  width = '80vw',
  height = '80vh',
  headerRight = null,
  ariaLabel,
  initialFocusSelector,
  panelClassName,
}: ModalProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [close, closing] = useExitThen(onClose);
  const onCloseRef = useRef(close);
  useLayoutEffect(() => { onCloseRef.current = close; });

  // Open on mount, close on unmount. Closing before React removes the node is
  // what returns focus to the opener: removing an open dialog does not.
  // biome-ignore lint/correctness/useExhaustiveDependencies: the dialog opens once per mount; the focus target is read only then
  useLayoutEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    const requestClose = () => onCloseRef.current();
    const onCancel = (e: Event) => { e.preventDefault(); requestClose(); };
    let pressedOutside = false;
    // Only a press on the dialog itself can be on the backdrop: one inside a
    // nested dialog or a popup bubbles up with that element as its target.
    const onDown = (e: MouseEvent) => { pressedOutside = e.target === dialog && outside(e, dialog); };
    const onUp = (e: MouseEvent) => {
      if (pressedOutside && e.target === dialog && outside(e, dialog)) requestClose();
      pressedOutside = false;
    };
    // A second tap of a double tap on the opener lands where the dialog has
    // just appeared, on a row the reader never saw. Presses from a pointer are
    // dropped until the entrance has played; the keyboard is never held back.
    // Registered first, in the capture phase, so it also covers the backdrop
    // fallback below.
    let settledAt = 0;
    const guard = (e: Event) => {
      if (performance.now() >= settledAt) return;
      // A click made from the keyboard (Enter, Space) carries no press count.
      if (e.type === 'click' && (e as MouseEvent).detail === 0) return;
      e.preventDefault();
      e.stopImmediatePropagation();
    };
    const guarded = rendersMotion();
    if (guarded) for (const type of GUARDED_PRESSES) dialog.addEventListener(type, guard, true);
    dialog.addEventListener('cancel', onCancel);
    dialog.addEventListener('close', requestClose);
    if (!SUPPORTS_CLOSEDBY) {
      dialog.addEventListener('mousedown', onDown);
      dialog.addEventListener('mouseup', onUp);
    }
    // showModal() moves focus itself, to the first control in the dialog, before
    // the line below can choose. A control that opens something when focused (a
    // quality badge in the header) then opened it over the dialog the reader
    // asked for. Inert for that one call, the contents offer it nothing, and it
    // focuses the dialog. (`autofocus` on the dialog should say the same, but
    // Chromium 159 still goes to the first control.)
    if (!dialog.open) {
      const contents = [...dialog.children].filter((child) => !child.hasAttribute('inert'));
      for (const child of contents) child.setAttribute('inert', '');
      dialog.showModal();
      for (const child of contents) child.removeAttribute('inert');
    }
    if (guarded) settledAt = performance.now() + tokenMs('--dur-slow', ENTRANCE_MS);
    const initialFocus = initialFocusSelector ? dialog.querySelector<HTMLElement>(initialFocusSelector) : null;
    // Focusing a text field on a touch screen raises the keyboard over the
    // dialog the reader has not read yet; there the dialog takes the focus and
    // the field waits for a tap.
    const raisesKeyboard = Boolean(initialFocus?.matches(TEXT_ENTRY)) && prefersCoarsePointer();
    (initialFocus && !raisesKeyboard ? initialFocus : dialog).focus();
    return () => {
      for (const type of GUARDED_PRESSES) dialog.removeEventListener(type, guard, true);
      dialog.removeEventListener('cancel', onCancel);
      dialog.removeEventListener('close', requestClose);
      dialog.removeEventListener('mousedown', onDown);
      dialog.removeEventListener('mouseup', onUp);
      if (dialog.open) dialog.close();
    };
  }, []);

  // `height="auto"` means "as tall as the content". The inline value `auto`
  // would instead override the dialog's own fit-content and stretch it to its
  // max-height, so it is passed on as fit-content, and the dialog is anchored
  // towards the top (modal.css [data-fit]): content that grows then extends
  // downwards, and nothing under the pointer moves.
  const fit = height === 'auto';

  return (
    <dialog
      ref={dialogRef}
      closedby="any"
      tabIndex={-1}
      aria-label={ariaLabel ?? (typeof title === 'string' ? title : undefined)}
      className={panelClassName ? `modal-panel motion-dialog ${panelClassName}` : 'modal-panel motion-dialog'}
      data-closing={closing || undefined}
      data-fit={fit || undefined}
      style={{ width, height: fit ? 'fit-content' : height }}
    >
      {/* Header — see the headerless note above */}
      {(title != null || headerRight != null) && (
        <div className="modal-header" style={{
          flexShrink: 0, display: 'flex', alignItems: 'center', gap: 8, rowGap: 6, flexWrap: 'wrap',
          padding: '10px 14px', borderBottom: '1px solid var(--border)',
          background: 'var(--bg-panel)',
        }}>
          <div className="type-heading" style={{ fontSize: 13, fontWeight: 600, color: 'var(--text-primary)', flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
            {title}
          </div>
          {headerRight != null && <div className="modal-header-actions">{headerRight}</div>}
          <button className="modal-close" type="button" onClick={close} aria-label="Close"
            style={{ border: 'none', cursor: 'pointer', fontSize: 20, lineHeight: 1, padding: '0 4px', flexShrink: 0 }}>
            ×
          </button>
        </div>
      )}
      <div className="modal-body">
        <ModalCloseContext.Provider value={close}>{children}</ModalCloseContext.Provider>
      </div>
    </dialog>
  );
}
