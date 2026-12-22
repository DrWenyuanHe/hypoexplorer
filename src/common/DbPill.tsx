import type { CSSProperties } from 'react';
import { dbLabel } from '../data/constants';
import { LP_DB_COLOR } from '../styles/constants';
import { IdentityLabel } from './IdentityLabel';

interface DbPillProps {
  /** Pathway database key: GO_BP, HALLMARK, KEGG, REACTOME. */
  db: string;
  fontSize?: number;
  /** Site-specific extras (display, fontFamily). Never the colors. */
  style?: CSSProperties;
}

/**
 * The pathway-database label: a dot in the database's hue and its name in ink,
 * as the search results' DbBadge draws it. The name used to be printed in the
 * hue on a wash of the same hue, at 2.6 to 3.4:1 in 9 and 10px type.
 *
 * An unrecognised database gets a grey dot; its name reads the same.
 */
export function DbPill({ db, fontSize = 10, style }: DbPillProps) {
  return (
    <span style={{ fontSize, fontWeight: 500, color: 'var(--text-mono)', whiteSpace: 'nowrap', ...style }}>
      <IdentityLabel color={LP_DB_COLOR[db] ?? '#888888'}>{dbLabel(db)}</IdentityLabel>
    </span>
  );
}
