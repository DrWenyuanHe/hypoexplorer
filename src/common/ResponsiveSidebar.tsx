import { useCallback, useEffect, useId, useState } from 'react';
import type { ReactNode } from 'react';
import { Modal, useModalClose } from './Modal';
import { useCompactLayout } from './useCompactLayout';

interface ResponsiveSidebarProps {
  label: string;
  summary: ReactNode;
  width?: number | string;
  children: (close: () => void) => ReactNode;
}

/** Keep one navigator mounted: a rail on desktop, an accessible dialog on mobile. */
export function ResponsiveSidebar({ label, summary, width = 'var(--sidebar-w)', children }: ResponsiveSidebarProps) {
  const compact = useCompactLayout();
  const [open, setOpen] = useState(false);
  const id = useId();
  const close = useCallback(() => setOpen(false), []);

  useEffect(() => {
    if (!compact) setOpen(false);
  }, [compact]);

  if (!compact) {
    return <aside className="responsive-sidebar" aria-label={label} style={{ width }}>{children(close)}</aside>;
  }

  return (
    <div className="mobile-sidebar-control">
      <button type="button" className="mobile-sidebar-trigger" aria-haspopup="dialog"
        aria-expanded={open} aria-controls={open ? id : undefined} onClick={() => setOpen(true)}>
        <span>{label}</span><span className="mobile-sidebar-summary">{summary}</span><span className="motion-chevron" aria-hidden="true">▾</span>
      </button>
      {open && (
        <Modal title={label} onClose={close} width="420px" height="85dvh" panelClassName="motion-sheet">
          <SheetBody id={id} onClose={close}>{children}</SheetBody>
        </Modal>
      )}
    </div>
  );
}

/**
 * The sheet's contents. Rendered inside the Modal so that Done, and a choice
 * in the navigator that ends the sheet, close it through the Modal: the sheet
 * then sinks back to the edge it rose from instead of vanishing.
 */
function SheetBody({ id, onClose, children }: {
  id: string; onClose: () => void; children: (close: () => void) => ReactNode;
}) {
  const close = useModalClose(onClose);
  return (
    <>
      <div id={id} className="responsive-sidebar-content">{children(close)}</div>
      {/* A plain .btn: the sheet's orange action is the navigator's own
          (Compare), and a surface carries one. */}
      <div className="mobile-sidebar-footer">
        <button type="button" className="btn" onClick={close}>Done</button>
      </div>
    </>
  );
}
