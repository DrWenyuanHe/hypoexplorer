// A toggle's two labels in one cell (.motion-swap, src/styles/motion.css), so
// the control keeps the width of its longer label and the words cross-fade
// instead of the button jumping as it flips. The label not shown is hidden
// from assistive technology, so the control has one accessible name at a time.

import type { ReactNode } from 'react';

export function SwapLabel({ on, onLabel, offLabel }: { on: boolean; onLabel: ReactNode; offLabel: ReactNode }) {
  return (
    <span className="motion-swap">
      <span data-on={on || undefined} aria-hidden={!on || undefined}>{onLabel}</span>
      <span data-on={!on || undefined} aria-hidden={on || undefined}>{offLabel}</span>
    </span>
  );
}
