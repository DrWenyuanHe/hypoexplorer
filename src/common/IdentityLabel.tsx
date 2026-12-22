// A population, study or group named together with its identity colour: a dot
// in that colour and the name in the surrounding text colour.
//
// The generated palettes hold about 60 hues chosen to tell marks apart, not to
// be read as text: drawn as 10-12px type on white, many fall under 2:1 where
// WCAG AA asks 4.5:1. The dot keeps the link to the chart; the word stays ink.

import type { CSSProperties, ReactNode } from 'react';
import './identityLabel.css';

export function IdentityLabel({ color, children, className, style, title }: {
  /** The identity colour, as drawn in the charts. No dot when there is none. */
  color?: string;
  children: ReactNode;
  className?: string;
  style?: CSSProperties;
  title?: string;
}) {
  return (
    <span className={className ? `identity-label ${className}` : 'identity-label'} style={style} title={title}>
      {color && <span className="identity-dot" aria-hidden="true" style={{ background: color }} />}
      <span className="identity-name">{children}</span>
    </span>
  );
}
