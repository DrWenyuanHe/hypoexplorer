import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import type { CSSProperties, ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { portalHost } from '../common/portalHost';
import { SUPPORTS_ANCHOR, useAnchoredPopover } from '../common/anchoredPopover';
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
// a beat after the pointer leaves, so it can cross onto the panel.
export function EffectPreview({ label, previewLabel, closeLabel, heading, subheading, children, content, caption, width = 360, contentMinHeight }: EffectPreviewProps) {
  const [open, setOpen] = useState(false);
  const [position, setPosition] = useState({ left: 8, top: 8 });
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
  useLayoutEffect(() => {
    if (!open) return;
    const place = () => {
      if (SUPPORTS_ANCHOR) return;
      const rect = trigger.current?.getBoundingClientRect();
      if (!rect) return;
      const panelWidth = panel.current?.offsetWidth || width;
      const height = panel.current?.offsetHeight || 340;
      const below = rect.bottom + 8;
      setPosition({
        left: Math.max(8, Math.min(rect.right - panelWidth, window.innerWidth - panelWidth - 8)),
        top: Math.max(8, below + height <= window.innerHeight - 8 ? below : rect.top - height - 8),
      });
    };
    place();
    const observer = new ResizeObserver(place);
    if (panel.current) observer.observe(panel.current);
    const dismiss = () => setOpen(false);
    // Cancelled, so the Escape that closes the preview leaves a dialog it sits in open.
    // Focus inside the panel goes back to the trigger, not to the page body.
    const onEscape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      cancelTimer();
      if (panel.current?.contains(document.activeElement)) trigger.current?.focus();
      dismiss();
    };
    const onScroll = (event: Event) => { if (!(event.target instanceof Node) || !panel.current?.contains(event.target)) dismiss(); };
    const outside = (event: PointerEvent) => {
      if (event.target instanceof Node && !trigger.current?.contains(event.target) && !panel.current?.contains(event.target)) dismiss();
    };
    window.addEventListener('resize', place);
    window.addEventListener('scroll', onScroll, true);
    document.addEventListener('keydown', onEscape);
    document.addEventListener('pointerdown', outside);
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', place);
      window.removeEventListener('scroll', onScroll, true);
      document.removeEventListener('keydown', onEscape);
      document.removeEventListener('pointerdown', outside);
    };
  }, [open, cancelTimer, width]);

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
          ? { width: `min(${width}px, calc(100vw - 16px))` }
          : { ...position, width: `min(${width}px, calc(100vw - 16px))` }}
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
