// A toolbar button that opens a small menu or popover under it.
//
// The pattern is SaveGeneListMenu's and DownloadMenu's (a transient popover
// closed by an outside click or Escape, arrow keys between menu items), made
// generic so the volcano toolbar's Gene list, thresholds and passing-gene
// controls share one implementation. Two things it adds over those: Escape
// hands focus back to the trigger, and the popup is nudged back on screen when
// the trigger sits near a viewport edge (a phone, a narrow panel).
//
// `kind: 'menu'` renders role="menu" and focuses the first enabled item on
// open; `kind: 'dialog'` renders a non-modal role="dialog" (the thresholds
// inputs are not menu items) and focuses its first control. Neither traps
// focus: Tab moves on, and focus leaving the popup closes it.
//
// useMenuPopover (anchoredPopover.ts) owns closing: where the browser has
// popovers and CSS anchor positioning, the popup opens as popover="auto" in the
// top layer, so a scrolling panel or a modal body no longer clips it and the
// stylesheet flips it at the viewport edges.

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { CSSProperties, KeyboardEvent as ReactKeyboardEvent, ReactNode } from 'react';
import { useExportFailureNotice } from './ExportFailure';
import { Spinner } from './Spinner';
import { useMenuPopover } from './anchoredPopover';
import { usePresence } from './motion';
import '../gene-explorer/volcanoToolbar.css';

const EDGE = 8;
/** The trigger's own gap (.gx-btn), kept inside the label cell. */
const SWAP_GAP: CSSProperties = { gap: 5 };

interface ToolbarPopoverProps {
  kind: 'menu' | 'dialog';
  /** The trigger's visible content. A caret is appended. */
  label: ReactNode;
  /** The trigger's accessible name, when it must say more than the label. */
  ariaLabel?: string;
  title?: string;
  /** Accessible name of the popup. */
  popupLabel: string;
  disabled?: boolean;
  /** An export running from one of the items: the trigger shows a spinner and waits. */
  busy?: boolean;
  /** The export-action seam's `done`: the trigger says "✓ Downloaded" for the dwell. */
  done?: boolean;
  busyLabel?: string;
  /** Which edge of the trigger the popup lines up with before edge correction. */
  align?: 'left' | 'right';
  /** 'primary': the toolbar's one emphasised trigger (the volcano's Export). */
  variant?: 'primary';
  /** The popup body. Receives `close`, which also returns focus to the trigger. */
  children: (close: () => void) => ReactNode;
}

const FOCUSABLE_MENU = '[role^="menuitem"]:not(:disabled)';
const FOCUSABLE_DIALOG = 'input:not(:disabled), button:not(:disabled), select:not(:disabled)';

export function ToolbarPopover({
  kind, label, ariaLabel, title, popupLabel, disabled = false, busy = false, done = false, busyLabel,
  align = 'left', variant, children,
}: ToolbarPopoverProps) {
  const [open, setOpen] = useState(false);
  const [shift, setShift] = useState(0);
  const wrapRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const popupRef = useRef<HTMLDivElement>(null);

  const close = useCallback(() => {
    setOpen(false);
    triggerRef.current?.focus();
  }, []);

  // A trigger that becomes disabled (nothing passes any more) takes its popup with it.
  useEffect(() => { if (disabled) setOpen(false); }, [disabled]);

  // The popup stays mounted through its exit (motion.css .motion-pop), and in
  // the top layer while it plays.
  const { mounted, closing } = usePresence(open);
  const { anchored, onTriggerPointerDown, onTriggerClick, onWrapKeyDown } = useMenuPopover(open, setOpen, {
    wrap: wrapRef, trigger: triggerRef, menu: popupRef,
  }, mounted);

  useEffect(() => {
    if (open) popupRef.current?.querySelector<HTMLElement>(kind === 'menu' ? FOCUSABLE_MENU : FOCUSABLE_DIALOG)?.focus();
  }, [open, kind]);

  // In place (no anchor positioning): keep the popup on screen by working out
  // where CSS puts it (aligned to the trigger's edge) and sliding it back
  // inside the viewport by the overshoot. Computed from the wrapper and the
  // popup's unscaled width, so a popup still scaling in (or reopened mid-exit)
  // measures the same. The nudge is kept through the exit, so a clamped popup
  // leaves from where it stood. Runs before paint, so it never flashes.
  useLayoutEffect(() => {
    if (!mounted || anchored) { setShift(0); return; }
    if (!open) return;
    const el = popupRef.current;
    const wrap = wrapRef.current;
    if (!el || !wrap || typeof window === 'undefined') return;
    const w = el.offsetWidth;
    const anchor = wrap.getBoundingClientRect();
    const left = align === 'right' ? anchor.right - w : anchor.left;
    const vw = document.documentElement.clientWidth || window.innerWidth;
    let dx = 0;
    if (left + w > vw - EDGE) dx = vw - EDGE - (left + w);
    if (left + dx < EDGE) dx = EDGE - left;
    setShift(dx);
  }, [open, mounted, align, anchored]);

  // The trigger's label: an export running from one of the items, then its
  // confirmation. A trigger without a busy label stays on its own label.
  const phase = !busyLabel ? 'idle' : done ? 'done' : busy ? 'busy' : 'idle';
  const failure = useExportFailureNotice(busy, triggerRef);

  const motion = {
    'data-closing': closing || undefined,
    // Leaving: still drawn for its fade, but no longer reachable or pressable.
    inert: closing || undefined,
  };
  const popupProps = anchored
    ? {
      ...motion,
      popover: 'auto' as const,
      className: `gx-popup hx-anchored hx-anchored--menu hx-anchored--below-${align === 'left' ? 'start' : 'end'} motion-pop motion-pop--${align}`,
    }
    : {
      ...motion,
      className: `gx-popup gx-popup--${align} motion-pop`,
      style: shift ? ({ '--pop-shift': `${shift}px` } as CSSProperties) : undefined,
    };

  // Arrow keys (and Home / End) move between a menu's enabled items, wrapping.
  const onMenuKey = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp' && e.key !== 'Home' && e.key !== 'End') return;
    e.preventDefault();
    const items = [...(popupRef.current?.querySelectorAll<HTMLElement>(FOCUSABLE_MENU) ?? [])];
    if (!items.length) return;
    const at = items.indexOf(document.activeElement as HTMLElement);
    const next = e.key === 'Home' ? 0
      : e.key === 'End' ? items.length - 1
        : e.key === 'ArrowDown' ? (at + 1) % items.length : (at - 1 + items.length) % items.length;
    items[next].focus();
  };

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: focus leaving the popup closes it; the wrapper only observes focusout
    <div ref={wrapRef} className="gx-pop" data-export-ignore="" onKeyDown={onWrapKeyDown}
      onBlur={(e) => {
        if (open && wrapRef.current && e.relatedTarget && !wrapRef.current.contains(e.relatedTarget as Node)) setOpen(false);
      }}>
      {/* The idle, busy and done labels share one cell (.motion-swap), so the
          trigger keeps its width while an export runs. A trigger with an
          `ariaLabel` keeps that name throughout; otherwise the name is the
          label being shown, as on ExportButton. */}
      <button ref={triggerRef} type="button" className={variant === 'primary' ? 'gx-btn gx-btn--primary' : 'gx-btn'}
        onPointerDown={onTriggerPointerDown} onClick={onTriggerClick} disabled={disabled || busy} title={title}
        aria-label={ariaLabel} aria-busy={phase === 'busy' || undefined}
        aria-haspopup={kind} aria-expanded={open} data-active={open}>
        <span className="motion-swap">
          <span data-on={phase === 'idle' || undefined} aria-hidden={phase !== 'idle' || undefined} style={SWAP_GAP}>
            {label}<span className="gx-caret motion-chevron" aria-hidden="true">▾</span>
          </span>
          {busyLabel && (
            <span data-on={phase === 'busy' || undefined} aria-hidden={phase !== 'busy' || undefined} style={SWAP_GAP}>
              <Spinner size={10} />{busyLabel}
            </span>
          )}
          {busyLabel && <span data-on={phase === 'done' || undefined} aria-hidden={phase !== 'done' || undefined}>✓ Downloaded</span>}
        </span>
      </button>
      {failure}
      {mounted && (kind === 'menu' ? (
        <div ref={popupRef} role="menu" aria-label={popupLabel} onKeyDown={onMenuKey} {...popupProps}>
          {children(close)}
        </div>
      ) : (
        <div ref={popupRef} role="dialog" aria-label={popupLabel} {...popupProps}>
          {children(close)}
        </div>
      ))}
    </div>
  );
}

/** A heading inside a menu, naming the group of items under it. */
export function MenuGroup({ heading, children }: { heading: string; children: ReactNode }) {
  return (
    // biome-ignore lint/a11y/useSemanticElements: an ARIA group of menuitems inside role="menu"; a <fieldset> is not valid menu content.
    <div role="group" aria-label={heading}>
      <div className="gx-menu-heading" aria-hidden="true">{heading}</div>
      {children}
    </div>
  );
}

interface MenuItemProps {
  onSelect: () => void;
  children: ReactNode;
  /** A muted second part on the same line: a format's hint. */
  hint?: string;
  disabled?: boolean;
  title?: string;
  /** Makes this a checkable item (role="menuitemcheckbox"). */
  checked?: boolean;
}

export function MenuItem({ onSelect, children, hint, disabled, title, checked }: MenuItemProps) {
  const body = (
    <>
      <span className="gx-menu-label">{children}</span>
      {hint && <span className="gx-menu-hint"> · {hint}</span>}
    </>
  );
  if (checked !== undefined) {
    return (
      <button type="button" role="menuitemcheckbox" aria-checked={checked}
        className="gx-menu-item" disabled={disabled} title={title} onClick={onSelect}>
        <span className="gx-menu-check" aria-hidden="true">{checked ? '✓' : ''}</span>
        {body}
      </button>
    );
  }
  return (
    <button type="button" role="menuitem" className="gx-menu-item" disabled={disabled} title={title} onClick={onSelect}>
      {body}
    </button>
  );
}
