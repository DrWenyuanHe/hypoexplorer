import { useCallback, useEffect, useRef } from 'react';
import type { KeyboardEvent as ReactKeyboardEvent } from 'react';
import type { ReactNode } from 'react';
import { FONT_SANS } from '../styles/constants';
import { trapTab } from '../utils/focusTrap';

interface ConfirmDialogProps {
  /** id of the heading that names the dialog (`aria-labelledby`). */
  labelledBy: string;
  /** id of the paragraph that describes it (`aria-describedby`). */
  describedBy: string;
  /**
   * What the Escape key does — the two service-worker prompts deliberately
   * differ, so the policy is stated per caller:
   * - a callback → Escape closes, listened for in the BUBBLE phase, and the
   *   caller decides whether a dismissal is currently allowed (VersionBadge
   *   ignores it once the refresh is in flight);
   * - `'swallow'` → Escape is stopped in the CAPTURE phase, so nothing anywhere
   *   on the page can dismiss the dialog by reflex (a pending update must never
   *   be lost silently).
   */
  onEscape: (() => void) | 'swallow';
  children: ReactNode;
}

/**
 * The PWA prompt shell: fixed backdrop + centered 420px `alertdialog` panel,
 * body-scroll lock, and the Escape policy above. Callers supply their own
 * heading, body copy and buttons.
 *
 * Deliberately SEPARATE from `src/common/Modal.tsx`: these are alerts, not
 * ordinary dialogs — `role="alertdialog"`, no × in a shared header, no
 * close-on-backdrop-click, and a z-index above every app-level overlay so a
 * wedged service worker can always be escaped from.
 */
export function ConfirmDialog({ labelledBy, describedBy, onEscape, children }: ConfirmDialogProps) {
  const panelRef = useRef<HTMLDivElement>(null);

  // Focus enters the prompt (its first button) and returns to whatever had it
  // when the prompt goes, as for every other dialog (src/common/Modal.tsx).
  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null;
    const first = panelRef.current?.querySelector<HTMLElement>('button:not(:disabled)');
    (first ?? panelRef.current)?.focus();
    return () => { if (prev && document.contains(prev)) prev.focus(); };
  }, []);
  const onKeyDown = useCallback((e: ReactKeyboardEvent) => {
    if (panelRef.current) trapTab(e, panelRef.current);
  }, []);

  useEffect(() => {
    const swallow = onEscape === 'swallow';
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (swallow) { e.preventDefault(); e.stopPropagation(); return; }
      onEscape();
    };
    window.addEventListener('keydown', onKey, swallow);
    return () => window.removeEventListener('keydown', onKey, swallow);
  }, [onEscape]);

  // Body scroll stays locked for as long as the prompt is up; the previous
  // value is saved and restored rather than cleared.
  useEffect(() => {
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { document.body.style.overflow = prevOverflow; };
  }, []);

  return (
    <div
      role="presentation"
      className="modal-backdrop"
      style={{
        position: 'fixed', inset: 0, zIndex: 2147483000,
        background: 'rgba(16,24,40,0.45)',
        display: 'flex', alignItems: 'center', justifyContent: 'center',
        padding: 16,
      }}
    >
      <div
        ref={panelRef}
        tabIndex={-1}
        className="modal-panel"
        onKeyDown={onKeyDown}
        role="alertdialog"
        aria-modal="true"
        aria-labelledby={labelledBy}
        aria-describedby={describedBy}
        style={{
          width: 420, maxWidth: '100%', background: 'var(--bg-panel)',
          borderRadius: 12, boxShadow: '0 18px 44px rgba(0,0,0,0.28)',
          overflow: 'hidden', fontFamily: FONT_SANS, outline: 'none',
        }}
      >
        {children}
      </div>
    </div>
  );
}
