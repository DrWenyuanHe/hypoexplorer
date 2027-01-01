// A small (?) button that keeps an explanation out of the reading flow.
//
// Hover (after the shared mouse rest, src/common/hoverIntent.ts) or focus
// shows the panel; a click pins it open (so touch screens can read it), and
// Escape, a press elsewhere, or its button leaving the screen closes it;
// scrolling a little does not. It leaves the way it arrived
// (.motion-pop, held mounted by usePresence for the exit). The panel stays open
// while the pointer moves onto it, so its text can be selected, and while focus
// is on a link in it, which Tab reaches from the button. It is drawn in
// a portal and shown as a popover in the top layer, so a scrolling or clipping
// parent never cuts it off. CSS anchor positioning places it where supported;
// elsewhere it is placed with fixed top/left by the same rules (placeAnchored).

import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type FocusEvent as ReactFocusEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { portalHost } from './portalHost';
import {
  fullHeight, placeAnchored, POPOVER_MARGIN, SUPPORTS_ANCHOR, useAnchoredDismiss, useAnchoredPopover, type AnchoredPlacement,
} from './anchoredPopover';
import { focusMovedOn, useHoverIntent } from './hoverIntent';
import { usePresence } from './motion';
import './helpTip.css';

interface HelpTipProps {
  /** The button's accessible name, e.g. "About FDR and p < 0.05". */
  label: string;
  /** Preferred panel width in px; narrowed to fit the viewport. */
  width?: number;
  children: ReactNode;
}

export function HelpTip({ label, width = 340, children }: HelpTipProps) {
  const id = useId();
  const button = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [pinned, setPinned] = useState(false);
  const [pos, setPos] = useState<AnchoredPlacement | null>(null);
  const intent = useHoverIntent();
  const { cancel: cancelIntent } = intent;

  const show = () => { intent.cancel(); setOpen(true); };
  const hideSoon = () => {
    if (pinned) return;
    // Not from under a reader who is on one of its links by keyboard, when the pointer only crossed the panel.
    intent.leave(() => { if (!panel.current?.querySelector(':focus-visible')) setOpen(false); });
  };
  /** Focus went on to something outside the button and its panel. */
  const onBlur = (e: ReactFocusEvent) => {
    if (!pinned && focusMovedOn(e, button.current, panel.current)) setOpen(false);
  };
  const close = useCallback(() => {
    // Focus on a link in the panel goes back to the button rather than being lost with the panel.
    if (panel.current?.contains(document.activeElement)) button.current?.focus({ preventScroll: true });
    cancelIntent();
    setPinned(false);
    setOpen(false);
  }, [cancelIntent]);

  // Mounted through the exit, and kept in the top layer while it plays.
  const { mounted, closing } = usePresence(open);
  useAnchoredPopover(mounted, button, panel, { tabFromAnchor: true });
  useAnchoredDismiss(open, button, panel, close);

  const place = useCallback(() => {
    const anchor = button.current;
    if (!anchor || SUPPORTS_ANCHOR) return;
    setPos(placeAnchored(
      anchor.getBoundingClientRect(),
      { width, height: panel.current ? fullHeight(panel.current) : 0 },
      { width: window.innerWidth, height: window.innerHeight },
    ));
  }, [width]);

  useLayoutEffect(() => {
    if (!mounted) { setPos(null); return; }
    if (!open) return;
    place();
    // Once more after the panel has a measured height, to flip above if needed.
    const frame = requestAnimationFrame(place);
    return () => cancelAnimationFrame(frame);
  }, [open, mounted, place]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      // Cancelled as well as stopped: a modal dialog closes on an Escape whose
      // keydown is not cancelled, wherever it was stopped.
      e.preventDefault();
      e.stopPropagation();
      close();
    };
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    document.addEventListener('keydown', onKey, true);
    return () => {
      window.removeEventListener('resize', place);
      window.removeEventListener('scroll', place, true);
      document.removeEventListener('keydown', onKey, true);
    };
  }, [open, place, close]);

  return (
    <>
      <button
        ref={button}
        type="button"
        className="help-tip"
        aria-label={label}
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        aria-describedby={open ? id : undefined}
        data-pinned={pinned || undefined}
        onPointerEnter={intent.onPointerEnter}
        onMouseEnter={() => intent.enter(() => setOpen(true))}
        onMouseLeave={hideSoon}
        onFocus={show}
        onBlur={onBlur}
        onClick={() => {
          if (pinned) { close(); return; }
          setPinned(true);
          show();
        }}
      >
        <span aria-hidden="true">?</span>
      </button>
      {mounted && createPortal(
        <div
          ref={panel}
          id={id}
          role="tooltip"
          // Placed by CSS anchoring at once, or measured (hidden) and placed in
          // a layout effect, before the first paint either way; the entrance
          // and the exit are the shared popover's (motion.css .motion-pop).
          className="help-tip-panel hx-anchored hx-anchored--below-end motion-pop motion-pop--right"
          data-closing={closing || undefined}
          inert={closing || undefined}
          popover="manual"
          onMouseEnter={show}
          onMouseLeave={hideSoon}
          onBlur={onBlur}
          style={SUPPORTS_ANCHOR
            ? { width: `min(${width}px, calc(100vw - ${2 * POPOVER_MARGIN}px))` }
            : pos ?? { top: 0, left: 0, width, visibility: 'hidden' }}
        >
          {children}
        </div>,
        portalHost(button.current),
      )}
    </>
  );
}
