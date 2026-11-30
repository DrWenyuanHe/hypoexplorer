// "Could not load <what>. [Try again]": the one way a failed load says so.
//
// Every load that can fail used to word and style its failure on its own
// ("… could not be loaded", "failed: …", an underlined link, a primary button,
// a bare button). The reader now sees the same sentence and the same small
// action wherever a load fails, and the action is offered only when a retry
// can help: absent data is not a failure and gets no Try again.

import type { ReactNode } from 'react';

export interface LoadFailedProps {
  /** What failed to load, in running text: "the reference atlases", "TRH's spot map". */
  what: ReactNode;
  /** Retries the load. Omit when trying again cannot help. */
  onRetry?: () => void;
  /** An optional second sentence (the reason, when it helps the reader). */
  detail?: ReactNode;
  /** `block` for a panel-sized message, `inline` (default) inside running text or a table cell. */
  variant?: 'inline' | 'block';
  className?: string;
}

export function LoadFailed({ what, onRetry, detail, variant = 'inline', className }: LoadFailedProps) {
  const Tag = variant === 'block' ? 'div' : 'span';
  return (
    <Tag role="alert" className={['load-failed', `load-failed--${variant}`, 'motion-fade', className].filter(Boolean).join(' ')}>
      <span>Could not load {what}.{detail ? <> {detail}</> : null}</span>
      {onRetry && <button type="button" className="inline-action" onClick={onRetry}>Try again</button>}
    </Tag>
  );
}
