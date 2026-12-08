// The gene page titles itself by the stored symbol (POMC, however the address
// spelled it), but the expression survey a tile opens writes its query into
// its downloads: the file is expression_<query>_samples.csv and every row
// carries the query. So the survey keeps the address's own spelling, and a
// link that says #/gene/pomc downloads what it always did.

import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';

vi.mock('../expression-survey/GeneSurvey', () => ({
  GenePageSurvey: ({ symbol }: { symbol: string }) => <div data-testid="survey" data-symbol={symbol} />,
}));

import { GeneExpressionCards } from '../search/portalCards';

describe('the gene page survey keeps the address spelling', () => {
  it('titles the section by the stored symbol and queries the survey as typed', async () => {
    render(<GeneExpressionCards symbol="POMC" surveySymbol="pomc" />);
    expect(screen.getByRole('region', { name: 'Where POMC is expressed' })).toBeTruthy();
    // The tile offers its survey once its read settles (here it fails: no data is served).
    fireEvent.click(await screen.findByRole('button', { name: 'Every source group' }, { timeout: 5000 }));
    expect((await screen.findByTestId('survey')).getAttribute('data-symbol')).toBe('pomc');
  });

  it('uses the symbol itself when no other spelling is given', async () => {
    render(<GeneExpressionCards symbol="OXT" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Every source group' }, { timeout: 5000 }));
    expect((await screen.findByTestId('survey')).getAttribute('data-symbol')).toBe('OXT');
  });

  it('no longer links to a separate multi-gene survey page', () => {
    render(<GeneExpressionCards symbol="OXT" />);
    expect(screen.queryByRole('button', { name: /Compare with other genes/ })).toBeNull();
  });
});
