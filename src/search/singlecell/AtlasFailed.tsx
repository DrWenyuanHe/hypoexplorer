import { LoadFailed, type LoadFailedProps } from '../../common/LoadFailed';
import type { Load } from '../../common/useLoad';
import { atlasFailure } from './atlasFailure';

/** "Could not load <what>" for a single-cell atlas, with the reason, and Try again only where that can help. */
export function AtlasFailed({ what, load, variant }: Pick<LoadFailedProps, 'what' | 'variant'> & { load: Extract<Load<unknown>, { state: 'failed' }> }) {
  const { detail, retry } = atlasFailure(load.error);
  return <LoadFailed variant={variant} what={what} detail={detail} onRetry={retry ? load.retry : undefined} />;
}
