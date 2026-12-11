import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { AuthorValidationPanel } from '../common/AuthorValidation';
import { DatasetQualityBadges } from '../common/QualityBadges';
import { getAuthorValidation } from '../data/authorValidation';
import { datasetQuality } from '../data/datasetQualityR460';

const record = getAuthorValidation('gse262407')!;
const REVIEWED = ['hfd_vs_chow_saline', 'glucose_vs_saline_chow', 'glucose_vs_saline_hfd'];

describe('population-scoped author concordance (GSE262407 astrocytes)', () => {
  it('records exactly the three reviewed astrocyte comparisons', () => {
    expect(record.trackComparisons?.map((entry) => `${entry.trackId}/${entry.contrastId}`))
      .toEqual(REVIEWED.map((contrast) => `astrocytes/${contrast}`));
  });

  it.each(REVIEWED)('passes for the astrocyte population on %s only', (contrast) => {
    const assessment = datasetQuality(record, contrast, 'astrocytes').authorConcordance;
    expect(assessment.status).toBe('pass');
    expect(assessment.scope).toMatch(/^astrocytes population only\./);
    expect(assessment.checks.find((check) => check.id === 'author_contrast_scope')?.note).toMatch(/astrocytes population only/);
  });

  it('never extends the result to the dataset, another population or another contrast', () => {
    for (const [contrast, track] of [
      [undefined, undefined], ['hfd_vs_chow_saline', undefined], [undefined, 'astrocytes'],
      ['hfd_vs_chow_glucose', 'astrocytes'], ['hfd_vs_chow_saline', 'opc'], ['glucose_vs_saline_hfd', 'arcuate'],
    ] as const) {
      expect(datasetQuality(record, contrast, track).authorConcordance.status).toBe('not_assessed');
    }
  });

  it('shows the population badge and its comparison only for the reviewed selection', () => {
    const { unmount } = render(<DatasetQualityBadges record={record} contrastId="glucose_vs_saline_hfd" trackId="astrocytes" />);
    expect(screen.getByText(/Author concordance/).textContent).not.toMatch(/not assessed/i);
    unmount();
    render(<DatasetQualityBadges record={record} contrastId="glucose_vs_saline_hfd" trackId="opc" />);
    expect(screen.getByText(/Author concordance/).textContent).toMatch(/not assessed/i);
  });

  it('renders the selected population comparison in the verification panel', () => {
    const { container, unmount } = render(<AuthorValidationPanel record={record} contrastId="hfd_vs_chow_saline" trackId="astrocytes" />);
    const section = container.querySelector('[data-track-comparison="astrocytes/hfd_vs_chow_saline"]');
    expect(section?.textContent).toContain('Selected population: astrocytes, hfd_vs_chow_saline');
    expect(section?.textContent).toContain('0.9889');
    unmount();
    const other = render(<AuthorValidationPanel record={record} contrastId="hfd_vs_chow_glucose" trackId="astrocytes" />);
    expect(other.container.querySelector('[data-track-comparison]')).toBeNull();
  });
});
