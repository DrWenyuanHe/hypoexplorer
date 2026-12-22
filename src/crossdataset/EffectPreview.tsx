import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import type { CSSProperties, ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { portalHost } from '../common/portalHost';
import {
  fullHeight, placeAnchored, POPOVER_MARGIN, SUPPORTS_ANCHOR, useAnchoredDismiss, useAnchoredPopover, type AnchoredPlacement,
} from '../common/anchoredPopover';
import { usePresence } from '../common/motion';
import { useHoverIntent } from '../common/hoverIntent';

interface EffectPreviewProps {
  label: string;
  previewLabel: string;
  closeLabel: string;
  heading: string;
  subheading: string;
  children: ReactNode;
  content: ReactNode;
  caption?: ReactNode;
  width?: number;
  /**
   * The height the content takes once its chart is drawn, reserved from the
   * first frame, so the panel does not grow under the pointer when "Loading…"
   * is replaced by the chart.
   */
  contentMinHeight?: number;
}

// Shared interaction and viewport placement for gene and pathway previews.
// The content only mounts after hover, keyboard focus or a tap requests it.
// Hover follows the app's one hover rhythm (src/common/hoverIntent.ts): a mouse
// must rest on the trigger before the preview opens, and the preview stays for
// a beat after the pointer leaves, so it can cross onto the panel. It follows
// its trigger through a scroll and closes when the trigger leaves the screen.
export function EffectPreview({ label, previewLabel, closeLabel, heading, subheading, children, content, caption, width = 360, contentMinHeight }: EffectPreviewProps) {
  const [open, setOpen] = useState(false);
  const [position, setPosition] = useState<AnchoredPlacement>({ left: POPOVER_MARGIN, top: POPOVER_MARGIN, width, maxHeight: 340 });
  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLElement>(null);
  const intent = useHoverIntent();
  const { cancel: cancelTimer } = intent;
  const id = useId();
  // Whether a press (click, tap, Enter) holds the preview open, as opposed to
  // hover or focus showing it in passing. A press on a preview a press opened
  // closes it; a press on one hover or focus opened keeps it.
  const pressed = useRef(false);
  const close = useCallback(() => setOpen(false), []);
  const show = () => { cancelTimer(); setOpen(true); };
  const hideSoon = () => intent.leave(close);
  const press = () => {
    cancelTimer();
    if (open && pressed.current) { setOpen(false); return; }
    pressed.current = true;
    setOpen(true);
  };

  useEffect(() => { if (!open) pressed.current = false; }, [open]);
  // The panel stays mounted (and in the top layer) through its exit, then
  // leaves toward the trigger it dropped out of (motion.css .motion-pop).
  const { mounted, closing } = usePresence(open);
  useAnchoredPopover(mounted, trigger, panel);
  useAnchoredDismiss(open, trigger, panel, close);
  useLayoutEffect(() => {
    if (!open) return;
    const place = () => {
      if (SUPPORTS_ANCHOR) return;
      const rect = trigger.current?.getBoundingClientRect();
      if (!rect) return;
      setPosition(placeAnchored(
        rect,
        { width, height: (panel.current && fullHeight(panel.current)) || 340 },
        { width: window.innerWidth, height: window.innerHeight },
      ));
    };
    place();
    const observer = new ResizeObserver(place);
    if (panel.current) observer.observe(panel.current);
    // Cancelled, so the Escape that closes the preview leaves a dialog it sits in open.
    // Focus inside the panel goes back to the trigger, not to the page body.
    const onEscape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      cancelTimer();
      if (panel.current?.contains(document.activeElement)) trigger.current?.focus();
      close();
    };
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    document.addEventListener('keydown', onEscape);
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', place);
      window.removeEventListener('scroll', place, true);
      document.removeEventListener('keydown', onEscape);
    };
  }, [open, cancelTimer, close, width]);

  return <>
    <button ref={trigger} type="button" className="report-effect-trigger"
      aria-label={label} aria-expanded={open} aria-controls={open ? id : undefined}
      onPointerEnter={intent.onPointerEnter}
      onMouseEnter={() => intent.enter(() => setOpen(true))}
      onMouseLeave={hideSoon} onFocus={show}
      onBlur={(event) => { if (!panel.current?.contains(event.relatedTarget)) hideSoon(); }}
      onClick={press}>
      {children}
    </button>
    {mounted && createPortal(
      <section ref={panel} id={id} aria-label={previewLabel}
        className="report-effect-preview motion-pop motion-pop--right hx-anchored hx-anchored--below-end" popover="manual"
        data-closing={closing || undefined} inert={closing || undefined}
        style={SUPPORTS_ANCHOR
          ? { width: `min(${width}px, calc(100vw - ${2 * POPOVER_MARGIN}px))` }
          : position}
        onMouseEnter={cancelTimer} onMouseLeave={hideSoon}
        onFocus={cancelTimer} onBlur={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget) && event.relatedTarget !== trigger.current) hideSoon();
        }}>
        <div className="report-preview-heading">
          <div><strong>{heading}</strong><span>{subheading}</span></div>
          <button type="button" aria-label={closeLabel} onClick={() => { trigger.current?.focus(); setOpen(false); }}>×</button>
        </div>
        <div className="report-preview-body"
          style={contentMinHeight ? ({ '--preview-min-h': `${contentMinHeight}px` } as CSSProperties) : undefined}>
          {content}
        </div>
        {caption && <div className="report-preview-caption">{caption}</div>}
      </section>, portalHost(trigger.current),
    )}
  </>;
}
