import { Modal } from '../common/Modal';
import { STATUSES, statusDef, feasMeta, linkChips, validationForTrackerRow } from './trackerLogic';
import { NStateCell } from './TrackerCells';
import type { ReviewState, TrackerRow } from '../types';
import { datasetQuality, QUALITY_STATUS } from '../data/datasetQualityR460';
import {
  AuthorValidationBadge, AuthorValidationNotInExplorerBadge, AuthorValidationPanel,
} from '../common/AuthorValidation';

interface TrackerDetailProps {
  row: TrackerRow;
  /** The stored review: what the dev server's status buttons and note edit. */
  entry: ReviewState;
  /** The status the tracker lists it under (`statusOf`). */
  status: string;
  canEdit: boolean;
  onSetStatus: (acc: string, status: string) => void;
  onSetNote: (acc: string, note: string) => void;
  onOpenInExplorer: (id: string) => void;
  onClose: () => void;
}

// The full dossier for one candidate, shown in a centered modal. Read-only by
// default; status buttons + a note field appear only when `canEdit` (dev).
export function TrackerDetail({
  row,
  entry,
  status,
  canEdit,
  onSetStatus,
  onSetNote,
  onOpenInExplorer,
  onClose,
}: TrackerDetailProps) {
  const r = row;
  const fm = feasMeta(r);
  const statusLabel = statusDef(status).label;
  const stored = entry.status || 'new';
  // A study added since its last review keeps that review. Its note then argues
  // from a decision that no longer stands, so the heading says which one.
  const superseded = stored !== status;
  const noteLabel = superseded && entry.note ? `Earlier review note (${statusDef(stored).label})` : 'Review note';
  const validation = validationForTrackerRow(r);
  const replication = validation ? datasetQuality(validation).experimentalDesign.checks.find(check => check.id === 'independent_replication') : undefined;
  const unresolvedReplication = replication && ['review', 'not_assessed', 'fail'].includes(replication.status);

  const headerRight = (
    <>
      <span className={`tk-headbadge stbadge ${status}`} style={{ marginRight: 4 }}>
        {statusLabel}
      </span>
      {validation
        ? <AuthorValidationBadge record={validation} compact />
        : <AuthorValidationNotInExplorerBadge />}
      {r.integrated && r.match && (
        <button
          type="button"
          // The dossier's one primary action; the shared button carries its
          // hover, press and focus (it sits in the Modal header, outside .tk-dossier).
          className="btn btn--primary tk-open-explorer"
          onClick={() => { if (r.match) onOpenInExplorer(r.match.id); }}
        >
          Open in explorer →
        </button>
      )}
    </>
  );

  return (
    <Modal title={r.acc} onClose={onClose} headerRight={headerRight} width="1040px" height="88vh">
      <div className="tk-dossier">
        {/* integration relationship */}
        {r.integrated && r.match ? (
          <div className="intnote ok">
            Already in HypoExplorer as <b>{r.match.id}</b>, &quot;{r.match.name}&quot;.{' '}
            <span className="note-prose">Matched via {r.match.via}.</span>
          </div>
        ) : r.related && r.match ? (
          <div className="intnote rel">
            Shares a publication with <b>{r.match.id}</b>, matched via {r.match.via}.
            This appears to be a different dataset or series and is not currently in the explorer.
            Review it separately.
          </div>
        ) : (
          <div className="intnote none">
            Not yet in HypoExplorer.
            {canEdit
              ? ' Its integration status will update when the study is added to HypoExplorer.'
              : ''}
          </div>
        )}

        {/* The study's own title, as a heading, not as one more eyebrow label. */}
        <h3 className="tk-dossier-title">{r.title}</h3>

        <div className="sectlabel">Data verification and evidence</div>
        {validation ? (
          <AuthorValidationPanel record={validation} />
        ) : (
          <div className="note-prose">
            This candidate is not in HypoExplorer yet. There is no local analysis result to validate.
          </div>
        )}

        {/* status — editable in dev, read-only badge otherwise */}
        {canEdit ? (
          <>
            <div className="sectlabel">Set status</div>
            <div className="statusbtns">
              {STATUSES.map((s) => (
                <button
                  type="button"
                  key={s.key}
                  className={stored === s.key ? `on ${s.cls}` : ''}
                  onClick={() => onSetStatus(r.acc, s.key)}
                >
                  {s.label}
                </button>
              ))}
            </div>
            {superseded ? (
              <div className="sub2" style={{ marginTop: 4, color: 'var(--text-muted)' }}>
                In the explorer, so it is listed as {statusLabel}. These buttons change the stored review.
              </div>
            ) : null}
            <div className="sectlabel">{noteLabel}</div>
            <textarea
              className="notearea"
              placeholder="Notes on this dataset…"
              defaultValue={entry.note || ''}
              key={r.acc}
              // Saved as it is typed (useTrackerData debounces the write): Escape
              // closes the dialog without a blur, and a blur-only save lost the note.
              onChange={(e) => onSetNote(r.acc, e.target.value)}
            />
            {entry.updated ? (
              <div className="sub2" style={{ marginTop: 4, color: 'var(--text-muted)' }}>
                last changed {new Date(entry.updated).toLocaleString()}
              </div>
            ) : null}
          </>
        ) : entry.note ? (
          <>
            <div className="sectlabel">{noteLabel}</div>
            <div className="note-prose">{entry.note}</div>
          </>
        ) : null}

        <div className="sectlabel">Source links</div>
        <div className="chips">
          {linkChips(r).map(([lab, url]) => (
            <a
              className="chip"
              key={`${lab}-${url}`}
              href={url}
              target="_blank"
              rel="noopener noreferrer"
            >
              {lab}
            </a>
          ))}
        </div>

        <div className="sectlabel">Recorded study design</div>
        <table className="metatbl">
          <tbody>
            <tr>
              <th>Species</th>
              <td>{r.species}</td>
            </tr>
            <tr>
              <th>Region</th>
              <td>{r.region}</td>
            </tr>
            <tr>
              <th>Modality</th>
              <td>{r.modality}</td>
            </tr>
            {r.platform ? (
              <tr>
                <th>Platform</th>
                <td>{r.platform}</td>
              </tr>
            ) : null}
            <tr>
              <th>Phenotype</th>
              <td>{r.phenotype}</td>
            </tr>
            <tr>
              <th>Design</th>
              <td>{r.design}</td>
            </tr>
            <tr>
              <th>Total n</th>
              <td>{r.n}</td>
            </tr>
          </tbody>
        </table>

        <div className="sectlabel">Recorded intake feasibility &amp; sample counts</div>
        <p className="note-prose">
          These screening notes may predate the current quality review.{' '}
          {validation
            ? 'Use the Experimental design assessment above for current evidence about biological replication.'
            : 'Recorded sample counts do not establish biological independence.'}
        </p>
        {unresolvedReplication ? (
          <div className="intnote rel" role="note" aria-label="Current biological replication assessment">
            <b>Current biological replication: {QUALITY_STATUS[replication.status].label}.</b>{' '}
            {replication.note}
          </div>
        ) : null}
        <table className="metatbl">
          <tbody>
            <tr>
              <th>Tier</th>
              <td>
                <span className={`pill ${fm.cls}`}>{fm.label}</span>
              </td>
            </tr>
            {r.feas ? (
              <>
                <tr>
                  <th>Pipeline</th>
                  <td>{r.feas.pipeline}</td>
                </tr>
                <tr>
                  <th>Access</th>
                  <td>{r.feas.access}</td>
                </tr>
                <tr>
                  <th>Raw data</th>
                  <td>
                    Raw files {r.feas.raw_present} · Processed matrix {r.feas.processed_matrix} · FASTQ{' '}
                    {r.feas.fastq_sra}
                  </td>
                </tr>
                {r.feas.file_formats ? (
                  <tr>
                    <th>Files</th>
                    <td className="note-prose">{r.feas.file_formats}</td>
                  </tr>
                ) : null}
                {r.feas.blockers ? (
                  <tr>
                    <th>Recorded intake blockers</th>
                    <td className="risk">{r.feas.blockers}</td>
                  </tr>
                ) : null}
              </>
            ) : null}
            <tr>
              <th>Recorded n≥3 screen</th>
              <td>
                <NStateCell row={r} variant="full" />
                {r.nadeq?.perGroup ? `. ${r.nadeq.perGroup}` : ''}
              </td>
            </tr>
            {r.nadeq?.contrast ? (
              <tr>
                <th>Comparison</th>
                <td>{r.nadeq.contrast}</td>
              </tr>
            ) : null}
          </tbody>
        </table>

        {r.score ? (
          <div className="sectlabel">
            Recorded intake assessment (fit {r.score.fit}/100 · {r.score.rec})
          </div>
        ) : null}

        {r.correctionNotes ? (
          <>
            <div className="sectlabel">Recorded intake verification notes</div>
            <div className="note-prose">{r.correctionNotes}</div>
          </>
        ) : null}
      </div>
    </Modal>
  );
}
