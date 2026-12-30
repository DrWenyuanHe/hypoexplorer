import { localPreview } from '../atlasUrl';

export { localPreview };

/**
 * `refused`: the host answers but does not let this page read the file (CORS, or an edge rule,
 * whose answer carries no CORS header). `silent`: nothing answered. `absent`: this site answered
 * and does not have the file.
 */
export type AtlasFailureReason = 'refused' | 'silent' | 'absent';

export class AtlasReadError extends Error {
  readonly reason: AtlasFailureReason;
  constructor(reason: AtlasFailureReason, message: string) {
    super(message);
    this.name = 'AtlasReadError';
    this.reason = reason;
  }
}

export interface AtlasFailure {
  detail?: string;
  /** False when the same read will fail the same way every time, so neither Try again nor the viewer is offered. */
  retry: boolean;
}

export function atlasFailure(error: unknown, preview: string | null = localPreview()): AtlasFailure {
  const reason = error instanceof AtlasReadError ? error.reason : null;
  if (reason === 'silent') return { detail: 'The data host did not answer. Check your internet connection.', retry: true };
  if (reason === 'refused') {
    return preview
      ? { detail: `The data host does not share the atlas files with ${preview}, so this viewer does not work in this preview.`, retry: false }
      : { detail: 'The data host refused the request.', retry: true };
  }
  if (reason === 'absent') {
    return preview
      ? { detail: 'The atlas files are not installed in this preview.', retry: false }
      : { detail: 'The atlas files are missing from the site.', retry: true };
  }
  return { retry: true };
}
