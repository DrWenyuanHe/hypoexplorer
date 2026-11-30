// The gene page titles itself by the stored symbol (POMC, however the address
// spelled it), but the expression survey a tile opens writes its query into
// its downloads: the file is expression_<query>_samples.csv and every row
// carries the query. So the survey keeps the address's own spelling, and a
// link that says #/gene/pomc downloads what it always did.

import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';

vi.mock('../expression-survey/GeneSurvey', () => ({
  GenePageSurvey: ({ symbol }: { symbol: string }) => <div data-testid="survey" data-symbol={symbol} />,
}));

import { GeneExpressionCards } from '../search/portalCards';

const SCOPE = {
  mode: 'tissue', collection: 'neuroseq', region: 'all', includeSfo: false, selectedIds: null, tissueKind: 'external', referenceOnly: false,
} as const;

describe('the gene page survey keeps the address spelling', () => {
  it('titles the section by the stored symbol and queries the survey as typed', async () => {
    render(<GeneExpressionCards symbol="POMC" surveySymbol="pomc" surveyScope={SCOPE} />);
    expect(screen.getByRole('region', { name: 'Where POMC is expressed' })).toBeTruthy();
    expect((await screen.findByTestId('survey')).getAttribute('data-symbol')).toBe('pomc');
  });

  it('uses the symbol itself when no other spelling is given', async () => {
    render(<GeneExpressionCards symbol="OXT" surveyScope={SCOPE} />);
    expect((await screen.findByTestId('survey')).getAttribute('data-symbol')).toBe('OXT');
  });
});
