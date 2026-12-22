// Why a study's files did not load, once the probe has an answer: the reader is
// offline, the data server cannot be reached, or it answered and this file
// failed. Data bundles come from a separate origin (the R2 custom domain), and
// when that is unreachable the app renders perfectly while every study fails,
// which reads as "this site is broken" unless we say otherwise.
//
// Drawn under a failure, on its own line and in the muted tone: it is context
// for the error above it, not a second error.

import { useOriginDiagnosis } from '../data/useOriginDiagnosis';
import { CLOUDFLARE_STATUS_URL, explainOrigin, shouldLinkStatusPage } from '../data/originHealth';

/** `active` while the failure is on screen; nothing is asked, or shown, otherwise. */
export function OriginExplanation({ active }: { active: boolean }) {
  const diagnosis = useOriginDiagnosis(active);
  const explanation = explainOrigin(diagnosis);
  if (!explanation) return null;
  return (
    <div style={{ color: 'var(--text-muted)', marginTop: 4, lineHeight: 1.5, maxWidth: '78ch' }}>
      {explanation}
      {shouldLinkStatusPage(diagnosis) && (
        <>
          {' '}
          <a href={CLOUDFLARE_STATUS_URL} target="_blank" rel="noreferrer noopener"
            style={{ color: 'var(--text-link, var(--danger-text))' }}>
            Provider status page
          </a>
          .
        </>
      )}
    </div>
  );
}
