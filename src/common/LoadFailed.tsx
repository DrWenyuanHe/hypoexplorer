// "Could not load <what>. [Try again]": the one way a failed load says so.
//
// Every load that can fail used to word and style its failure on its own
// ("… could not be loaded", "failed: …", an underlined link, a primary button,
// a bare button). The reader now sees the same sentence and the same small
// action wherever a load fails, and the action is offered only when a retry
// can help: absent data is not a failure and gets no Try again.
//
// Pressing it usually takes the message away; keyboard focus then stays where
// the message was (focusHandoff.tsx), and a retry that reports itself keeps the
// button, and the focus on it, until it has settled.

import type { ReactNode } from 'react';
import { HandoffButton } from './focusHandoff';
import { SwapLabel } from './SwapLabel';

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
  /** The retry's accessible name where several failures share a screen ("Try loading GTEx again"). */
  retryLabel?: string;
  /** A retry is under way: the action reads "Retrying…" and waits, and the message stays. */
  retrying?: boolean;
}

export function LoadFailed({ what, onRetry, detail, variant = 'inline', className, retryLabel, retrying }: LoadFailedProps) {
  const Tag = variant === 'block' ? 'div' : 'span';
  return (
    <Tag role="alert" className={['load-failed', `load-failed--${variant}`, 'motion-fade', className].filter(Boolean).join(' ')}>
      <span>Could not load {what}.{detail ? <> {detail}</> : null}</span>
      {onRetry && (
        <HandoffButton className="inline-action" onClick={retrying ? undefined : onRetry} aria-disabled={retrying || undefined} aria-label={retryLabel}>
          {/* Only a caller that reports its retry gets the second label; every other use is the plain words. */}
          {retrying === undefined ? 'Try again' : <SwapLabel on={!retrying} onLabel="Try again" offLabel="Retrying…" />}
        </HandoffButton>
      )}
    </Tag>
  );
}
