import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { portalHost } from './portalHost';
import { SUPPORTS_ANCHOR, useAnchoredPopover } from './anchoredPopover';
import { useHoverIntent } from './hoverIntent';
import { usePresence } from './motion';
import type { AuthorValidationRecord } from '../data/authorValidation';
import type { QualityAssessment } from '../data/qualityChecks';
import { datasetQuality, QUALITY_BADGES, QUALITY_STATUS } from '../data/datasetQualityR460';
import { FONT_SANS } from '../styles/constants';
import './QualityBadges.css';

export function QualityChecklist({ assessment }: { assessment: QualityAssessment }) {
  return <>
    <p className="quality-scope">{assessment.scope}</p>
    <ul className="quality-checklist">
      {assessment.checks.map((check) => <li key={check.id} data-quality-check={check.id} data-check-status={check.status}>
        <span aria-hidden="true" className="quality-check-symbol" style={{ color: QUALITY_STATUS[check.status].color }}>{QUALITY_STATUS[check.status].symbol}</span>
        <span><strong>{check.label}</strong><span className="quality-check-status">{QUALITY_STATUS[check.status].label}</span>
          <span className="quality-check-note">{check.note}</span></span>
      </li>)}
    </ul>
    <p className="quality-policy">Policy: {assessment.policyVersion}. A green check applies only to the stated check and scope.</p>
  </>;
}

// Where the pointer last pressed. A click can open a dialog whose badge lands
// under the pointer; the browser then reports the badge as entered, though
// nobody moved onto it. Until the pointer leaves that spot it is no hover.
let press: { x: number; y: number } | null = null;
if (typeof document !== 'undefined') {
  document.addEventListener('pointerdown', (event) => { press = { x: event.clientX, y: event.clientY }; }, true);
}
const isAtPress = (event: { clientX: number; clientY: number }) => (
  press !== null && event.clientX === press.x && event.clientY === press.y
);

/** Portal avoids clipping in scrolling tables, cards and comparison columns. */
/** `icon` keeps the same popover but shows only the status symbol, for dense
 *  one-line rows; the full label stays in the accessible name and the popover. */
export function QualityBadge({ label, assessment, compact = false, icon = false, description }: {
  label: string; assessment: QualityAssessment; compact?: boolean; icon?: boolean; description?: string;
}) {
  const id = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLElement>(null);
  const suppressFocus = useRef(false);
  const [open, setOpen] = useState(false);
  const [pinned, setPinned] = useState(false);
  const [position, setPosition] = useState({ top: 0, left: 0, maxHeight: 400 });
  const meta = QUALITY_STATUS[assessment.status];
  // A mouse sweeping along a row of badges opens none of them; only a rest
  // does (src/common/hoverIntent.ts). Taps open at once, and so does focus that
  // arrives from the keyboard. Focus the app moved here after a click does not:
  // that click opened something else, and one click opens one thing.
  const intent = useHoverIntent();
  const arrivedUnderPointer = useRef(false);
  const { cancel: cancelClose } = intent;
  const openNow = () => { document.dispatchEvent(new CustomEvent('quality-popover-open', { detail: id })); setOpen(true); };
  const show = () => { cancelClose(); openNow(); };
  const close = useCallback((returningFocus = false) => { cancelClose(); suppressFocus.current = returningFocus; setOpen(false); setPinned(false); }, [cancelClose]);
  const scheduleClose = () => {
    if (pinned) { cancelClose(); return; }
    intent.leave(() => setOpen(false));
  };
  useEffect(() => {
    const otherOpened = (event: Event) => { if ((event as CustomEvent<string>).detail !== id) close(); };
    document.addEventListener('quality-popover-open', otherOpened);
    return () => document.removeEventListener('quality-popover-open', otherOpened);
  }, [id, close]);
  // Mounted through its exit, and kept in the top layer while it plays.
  const { mounted, closing } = usePresence(open);
  useAnchoredPopover(mounted, trigger, panel);
  useLayoutEffect(() => {
    if (!open) return;
    const reposition = () => {
      if (SUPPORTS_ANCHOR) return;
      const rect = trigger.current?.getBoundingClientRect();
      if (!rect) return;
      const width = Math.min(420, window.innerWidth - 24);
      const height = Math.min(panel.current?.scrollHeight ?? 400, window.innerHeight - 24, 520);
      const below = window.innerHeight - rect.bottom - 12;
      const top = below >= Math.min(height, 240) ? rect.bottom + 5 : Math.max(12, rect.top - height - 5);
      setPosition({ top, left: Math.max(12, Math.min(rect.left, window.innerWidth - width - 12)), maxHeight: Math.max(120, window.innerHeight - top - 12) });
    };
    reposition();
    window.addEventListener('resize', reposition);
    window.addEventListener('scroll', reposition, true);
    const outside = (event: PointerEvent) => {
      if (!trigger.current?.contains(event.target as Node) && !panel.current?.contains(event.target as Node)) close();
    };
    const onEscape = (event: KeyboardEvent) => { if (event.key === 'Escape' && !event.defaultPrevented) { event.preventDefault(); event.stopPropagation(); close(true); trigger.current?.focus(); } };
    document.addEventListener('pointerdown', outside);
    // Handle the topmost checklist before an enclosing dialog's React handler.
    document.addEventListener('keydown', onEscape, true);
    return () => {
      window.removeEventListener('resize', reposition);
      window.removeEventListener('scroll', reposition, true);
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('keydown', onEscape, true);
    };
  }, [open, close]);
  return <>
    <button ref={trigger} type="button" className={`quality-badge${icon ? ' quality-badge-icon' : compact ? ' quality-badge-compact' : ''}`}
      aria-label={icon ? `${label} ${meta.suffix}` : undefined}
      aria-expanded={open} aria-controls={open ? id : undefined} aria-describedby={open ? id : undefined}
      data-quality-badge={label.toLowerCase().replace(/ /g, '-')} data-quality-status={assessment.status}
      style={{ '--quality-color': meta.color } as React.CSSProperties}
      onPointerEnter={intent.onPointerEnter}
      onMouseEnter={(event) => {
        suppressFocus.current = false;
        arrivedUnderPointer.current = isAtPress(event);
        if (!arrivedUnderPointer.current) intent.enter(openNow);
      }}
      onMouseMove={(event) => {
        if (!arrivedUnderPointer.current || isAtPress(event)) return;
        arrivedUnderPointer.current = false;
        intent.enter(openNow);
      }}
      onMouseLeave={() => { arrivedUnderPointer.current = false; scheduleClose(); }}
      onFocus={(event) => { if (!suppressFocus.current && event.currentTarget.matches(':focus-visible')) show(); }}
      onBlur={(event) => { suppressFocus.current = false; if (!panel.current?.contains(event.relatedTarget as Node)) intent.leave(() => close()); }}
      onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') event.stopPropagation(); }}
      onClick={(event) => { event.preventDefault(); event.stopPropagation(); cancelClose(); if (pinned) close(); else { setPinned(true); show(); } }}>
      <span aria-hidden="true">{meta.symbol}</span>{icon ? null : <>{label} {meta.suffix}</>}
    </button>
    {mounted && createPortal(<section ref={panel} id={id} aria-label={`${label} checks`}
      className="quality-popover motion-pop motion-pop--left hx-anchored hx-anchored--below-start" popover="manual"
      data-closing={closing || undefined} inert={closing || undefined}
      style={SUPPORTS_ANCHOR ? { fontFamily: FONT_SANS } : { ...position, fontFamily: FONT_SANS }}
      onMouseEnter={show} onMouseLeave={scheduleClose}
      onClick={(event) => event.stopPropagation()}
      onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') event.stopPropagation(); }}
      onFocus={show} onBlur={(event) => { if (!panel.current?.contains(event.relatedTarget as Node) && event.relatedTarget !== trigger.current) close(); }}>
      <div className="quality-popover-heading"><strong>{label} {meta.suffix}</strong>
        <button type="button" className="icon-x" aria-label={`Close ${label} checks`} onClick={() => { close(true); trigger.current?.focus(); }}>×</button></div>
      {description && <p className="quality-scope">{description}</p>}
      <QualityChecklist assessment={assessment} />
    </section>, portalHost(trigger.current))}
  </>;
}

export function DatasetQualityBadges({ record, compact, icon, contrastId, trackId }: {
  record: AuthorValidationRecord; compact?: boolean; icon?: boolean; contrastId?: string;
  /** The selected population; author concordance uses its own reviewed comparison when one is recorded. */
  trackId?: string;
}) {
  const quality = datasetQuality(record, contrastId, trackId);
  return <span className={`dataset-quality-badges${icon ? ' dataset-quality-badges-icon' : ''}`}>
    {QUALITY_BADGES.map(({ key, label, description }) => <QualityBadge key={key} label={label} description={description} assessment={quality[key]} compact={compact} icon={icon} />)}
  </span>;
}
