import { describe, it, expect } from 'vitest';
import { SAMPLE_LABEL_MAX, sampleLabels } from '../pathway-explorer/sampleLabels';

// The heatmap's column names. The rule they replace kept the last four letters
// of an id, which left 42 of the 162 studies with columns of the same name.
// The ids below are the studies' own.

const none = () => undefined;
const label = (ids: string[], groupOf: (id: string) => string | undefined = none) => sampleLabels(ids, groupOf);

describe('sampleLabels', () => {
  it('drops what every id shares, at the end, the start and the middle', () => {
    expect(label(['C1-Arc_count', 'C2-Arc_count', 'H1-Arc_count'])).toEqual(['C1', 'C2', 'H1']);
    expect(label(['Hypo_SHAM_Air_1', 'Hypo_SHAM_Air_2', 'Hypo_SHAM_Ozone_1'])).toEqual(['Air_1', 'Air_2', 'Ozone_1']);
    expect(label(['Ctrl_Hypo_1', 'Ctrl_Hypo_2', 'KO_Hypo_1'])).toEqual(['Ctrl_1', 'Ctrl_2', 'KO_1']);
  });

  it('keeps ids that are short and distinct as they are', () => {
    expect(label(['WD1', 'WD2', 'KD1'])).toEqual(['WD1', 'WD2', 'KD1']);
  });

  it('keeps the last digits of an accession, and more of them when four are not enough', () => {
    expect(label(['GSM6086522', 'GSM6086523'])).toEqual(['6522', '6523']);
    expect(label(['GSM6016522', 'GSM6026522'])).toEqual(['16522', '26522']);
  });

  it('keeps the part that tells samples apart when the whole does not fit', () => {
    expect(label([
      'Control-Chow-M_302742-1_count', 'Control-Chow-M_302805-1_count', 'Control-Chow-F_302806-2_count',
      'Control-HFD-M_303239-2_count', 'Control-HFD-M_303239-3_count', 'Control-HFD-F_303262-1_count', 'Control-HFD-F_303300-1_count',
    ])).toEqual(['M_302742-1', 'M_302805-1', 'F_302806-2', 'M_303239-2', 'M_303239-3', 'F_303262-1', 'F_303300-1']);
  });

  it('names a sample by its group and number when no part of the id is both short and its own', () => {
    const ids = ['short_cycle1_rep1', 'short_cycle1_rep2', 'short_cycle2_rep1', 'long_cycle1_rep1', 'long_cycle1_rep2', 'long_cycle2_rep1'];
    expect(label(ids, (id) => (id.startsWith('short') ? 'Short photoperiod' : 'Long photoperiod')))
      .toEqual(['Short 1', 'Short 2', 'Short 3', 'Long 1', 'Long 2', 'Long 3']);
    // Two groups with the same first word cannot be told apart that way.
    expect(label(ids, (id) => (id.startsWith('short') ? 'Light short' : 'Light long'))).toEqual(['1', '2', '3', '4', '5', '6']);
  });

  it('is short and different for every sample, whatever the ids', () => {
    const awkward = [
      ['a', 'a_b'], ['x_1', 'x_1_1', 'x_1_2'], ['same-start-very-long-tail-one', 'same-start-very-long-tail-two'],
      ['-', '--'], ['sample 1', 'sample_1', 'sample-1'], ['averyveryverylongidentifierA', 'averyveryverylongidentifierB'],
    ];
    for (const ids of awkward) {
      const labels = label(ids);
      expect(labels).toHaveLength(ids.length);
      expect(new Set(labels).size).toBe(ids.length);
      for (const text of labels) { expect(text.length).toBeGreaterThan(0); expect(text.length).toBeLessThanOrEqual(SAMPLE_LABEL_MAX); }
    }
  });

  it('has an answer for no samples and for one', () => {
    expect(label([])).toEqual([]);
    expect(label(['GSM6086522'])).toEqual(['GSM6086522']);
  });
});
