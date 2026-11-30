// A small anchored popover for the library's view and filter menus.
//
// Shown as a popover in the top layer rather than absolutely inside the
// toolbar: the filter bar scrolls sideways on a phone, and an absolutely placed
// child of a scroller is clipped by it. CSS anchor positioning places it where
// supported; elsewhere it is placed `fixed` from the anchor's rect. Closing on
// scroll and resize keeps that fixed box from drifting away from its chip,
// which is cheaper than tracking it.
//
// Escape and an outside press close it and hand focus back to the chip that
// opened it, so a keyboard user lands where they were.
//
// It leaves as it arrived (motion.css .motion-pop): the toolbar keeps it
// mounted through the exit with usePresence and passes `closing`, during which
// it is inert and listens for nothing.

import { useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import { SUPPORTS_ANCHOR, useAnchoredPopover } from '../common/anchoredPopover';
import { prefersCoarsePointer } from '../common/useCompactLayout';

interface LibraryPopoverProps {
  anchorRef: RefObject<HTMLElement | null>;
  onClose: () => void;
  /** Accessible name for the dialog. */
  label: string;
  width?: number;
  /** The exit is playing: drawn for its fade, no longer reachable. */
  closing?: boolean;
  /**
   * Names the page of a menu that swaps its contents in place (the filter
   * menu drilling into one facet). The box stays mounted, so its entrance does
   * not replay; a new page only moves focus to its first control.
   */
  page?: string;
  children: ReactNode;
}

const GUTTER = 12;

/**
 * Where focus goes inside the box. A finger has no use for a focused text
 * field, which would only raise the on-screen keyboard over the menu: on a
 * coarse pointer the first button takes it instead, else the box itself.
 */
function focusFirst(box: HTMLElement | null): void {
  if (!box) return;
  const selector = prefersCoarsePointer() ? 'button, [tabindex="0"]' : 'input, button, [tabindex="0"]';
  (box.querySelector<HTMLElement>(selector) ?? box).focus();
}

export function LibraryPopover({ anchorRef, onClose, label, width = 280, closing = false, page, children }: LibraryPopoverProps) {
  const boxRef = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number }>({ left: GUTTER, top: 0 });

  useAnchoredPopover(true, anchorRef, boxRef);

  // A new page of the same menu: the control just pressed is gone, so focus
  // moves to the first one of the page that replaced it. Not on mount, which
  // the effect below handles.
  const shownPage = useRef(page);
  useEffect(() => {
    if (shownPage.current === page) return;
    shownPage.current = page;
    if (!closing) focusFirst(boxRef.current);
  }, [page, closing]);

  useLayoutEffect(() => {
    const rect = anchorRef.current?.getBoundingClientRect();
    if (!rect || SUPPORTS_ANCHOR) return;
    const maxLeft = window.innerWidth - Math.min(width, window.innerWidth - GUTTER * 2) - GUTTER;
    setPos({ left: Math.max(GUTTER, Math.min(rect.left, maxLeft)), top: rect.bottom + 6 });
  }, [anchorRef, width]);

  useEffect(() => {
    const anchor = anchorRef.current;
    if (closing) {
      // A pick inside (a sort, a view) closed it: focus goes back to the chip
      // rather than falling to the page when the box turns inert.
      if (boxRef.current?.contains(document.activeElement)) anchor?.focus();
      return;
    }
    // Focus the first control inside, or the box itself when it has none.
    focusFirst(boxRef.current);

    const close = (restore: boolean) => {
      onClose();
      if (restore) anchor?.focus();
    };
    const onPointer = (e: PointerEvent) => {
      const t = e.target as Node;
      if (boxRef.current?.contains(t) || anchor?.contains(t)) return;
      close(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      // Marked handled so the study record's own Escape listener, if one is
      // ever open underneath, does not also fire.
      e.preventDefault();
      e.stopPropagation();
      close(true);
    };
    // A scroll INSIDE the popover is its own list scrolling, not the page.
    // Nor does a scroller the chip is not in move the chip: the chip row
    // sliding to show a filter just added must not close the menu that added it.
    const onScroll = (e: Event) => {
      const scrolled = e.target as Node;
      if (boxRef.current?.contains(scrolled)) return;
      if (anchor && scrolled !== document && !scrolled.contains(anchor)) return;
      close(false);
    };
    const onResize = () => close(false);
    document.addEventListener('pointerdown', onPointer, true);
    document.addEventListener('keydown', onKey, true);
    window.addEventListener('scroll', onScroll, true);
    window.addEventListener('resize', onResize);
    return () => {
      document.removeEventListener('pointerdown', onPointer, true);
      document.removeEventListener('keydown', onKey, true);
      window.removeEventListener('scroll', onScroll, true);
      window.removeEventListener('resize', onResize);
    };
  }, [anchorRef, onClose, closing]);

  return (
    <div
      ref={boxRef}
      role="dialog"
      aria-label={label}
      tabIndex={-1}
      className="library-popover hx-anchored hx-anchored--below-start motion-pop motion-pop--left"
      data-closing={closing || undefined}
      inert={closing || undefined}
      popover="manual"
      style={{
        position: 'fixed', zIndex: 70,
        ...(SUPPORTS_ANCHOR ? {} : { left: pos.left, top: pos.top }),
        width: `min(${width}px, calc(100vw - ${GUTTER * 2}px))`,
        // Anchored, 100% is the room below the chip (the position-area
        // containing block); the 160px floor flips it above when that is less.
        maxHeight: SUPPORTS_ANCHOR
          ? 'min(420px, max(160px, calc(100% - 18px)))'
          : `min(420px, calc(100dvh - ${pos.top + GUTTER}px))`,
        overflowY: 'auto', outline: 'none', color: 'var(--text-primary)',
        background: 'var(--bg-panel)', border: '1px solid var(--border)', borderRadius: 8,
        boxShadow: '0 12px 32px rgba(15, 22, 28, 0.14), 0 2px 6px rgba(15, 22, 28, 0.06)',
        padding: 4,
      }}
    >
      {children}
    </div>
  );
}
