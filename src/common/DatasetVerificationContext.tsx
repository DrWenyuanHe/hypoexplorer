import { AuthorEvidenceLabel, AuthorValidationBadge, AuthorValidationPanel } from './AuthorValidation';
import { getAuthorValidation } from '../data/authorValidation';
import { EVIDENCE_LEVELS, RESULT_AVAILABILITY } from '../data/authorVerification';
import { libraryHref } from '../utils/appLinks';
import { FONT_SANS } from '../styles/constants';

/** The same evidence record follows a dataset into every exploration surface. */
export function DatasetVerificationLink({ datasetId }: { datasetId: string }) {
  const record = getAuthorValidation(datasetId);
  if (!record) return <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>Verification not assessed</span>;
  return (
    <span style={{ display: 'inline-flex', flexDirection: 'column', letterSpacing: 0, textTransform: 'none' }}>
      <AuthorValidationBadge record={record} compact />
      <AuthorEvidenceLabel record={record} />
      <a href={libraryHref(datasetId)} aria-label={`Verification evidence for ${record.accession}: ${record.verification.reason}`}
        style={{ color: 'var(--accent)', fontSize: 11 }}>Evidence &amp; limitations</a>
    </span>
  );
}

/** The dataset's verification record for the explorer: a status row and a
 * keyboard-accessible "Evidence & limitations" disclosure. The explorer mounts it
 * inside the study line's "Study details & verification" panel, so it needs no
 * bundle and is reachable before plots load. */
export function DatasetVerificationContext({ datasetId, contrastId, trackId }: { datasetId: string; contrastId?: string; trackId?: string }) {
  const record = getAuthorValidation(datasetId);
  if (!record) return (
    <div style={{ padding: '7px 24px', fontSize: 12, flexShrink: 0, borderTop: '1px solid var(--border)' }}>
      Verification not assessed. <a href="#/verification">How verification works</a>
    </div>
  );
  const { verification } = record;
  return (
    <div data-explorer-verification={datasetId} style={{
      flexShrink: 0, fontFamily: FONT_SANS, fontSize: 11.5,
      borderTop: '1px solid var(--border)', background: 'var(--bg-panel)',
    }}>
      <div style={{ padding: '7px 24px', color: 'var(--text-primary)', lineHeight: 1.7 }}>
        <span style={{ marginRight: 9, fontWeight: 600 }}>Dataset verification</span>
        <AuthorValidationBadge record={record} compact contrastId={contrastId} trackId={trackId} />
        <span style={{ marginLeft: 9, color: 'var(--text-muted)' }}>
          {EVIDENCE_LEVELS[verification.evidenceLevel].label} · {RESULT_AVAILABILITY[verification.resultAvailability].label}
        </span>
      </div>
      {/* The shared disclosure: one ▾ that turns, instead of the browser's own
          triangle (.disclosure-summary, src/styles/responsive.css). */}
      <details><summary className="disclosure-summary" style={{ padding: '0 24px 7px', color: 'var(--accent)' }}><span className="motion-chevron motion-chevron--side" aria-hidden="true">▾</span>Evidence &amp; limitations</summary>
      <div style={{ maxHeight: '36vh', overflowY: 'auto', padding: '0 24px 12px' }}>
        {contrastId && verification.state !== 'excluded' && !verification.fullyVerifiedContrasts.includes(contrastId) && (
          <p style={{ margin: '0 0 10px', color: 'var(--text-primary)', lineHeight: 1.5 }}>
            Each badge applies to the selected comparison and its recorded checks. It does not independently
            certify every displayed gene or pathway. Exact author-reproduction sign-off is recorded separately below.
          </p>
        )}
        <AuthorValidationPanel record={record} contrastId={contrastId} trackId={trackId} />
      </div>
      </details>
    </div>
  );
}
