// A compared column named in a table header.
//
// The compare set names each study the way its list does, and says under the
// name which comparison the figures below it come from: two studies of one diet
// can run "HFD vs Chow" and "HFD vs NCD". The accession goes there too, small,
// for readers who know a study by it. A population of the Compare tab has
// neither (the page's own header names the study and the comparison), and is
// then only its id.

import type { CompareColumn } from './compareColumns';
import './compare.css';

export function ColumnName({ col }: { col: CompareColumn }) {
  if (!col.accession && !col.contrast) return <>{col.label}</>;
  return (
    <span className="compare-head">
      <span className="compare-head-name">{col.label}</span>
      {' '}
      <span className="compare-head-detail">
        {col.accession && <span className="accession">{col.accession}</span>}
        {col.accession && col.contrast && ' · '}
        {col.contrast}
      </span>
    </span>
  );
}
