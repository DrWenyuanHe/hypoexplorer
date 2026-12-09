// Checks the registry's expression units against the regeneration intake records. Moved out of
// datasets.test.ts so that the app-side registry tests do not import evidence.
import { describe, expect, it } from 'vitest';
import { DATASETS, getDataset } from '../data/datasets';

// R 4.6.0 regeneration (2026-09-25): count datasets ship the DE fit's TMM CPM and
// are labelled CPM_TMM_UNIT. The September 5 registry file is byte-pinned and
// keeps its legacy 'CPM', so the registry relabels it; this pins that the
// relabel covers exactly the studies whose value tables are TMM CPM.
describe('regenerated count datasets carry the TMM CPM unit', () => {
  it('labels September 5 studies by the kind of value table they ship', async () => {
    const { CPM_TMM_UNIT } = await import('../data/expressionUnits');
    const studies = (await import('../data/september5Studies.generated.json')).default as Array<{ id: string; geo: string }>;
    const analyses = (await import('../../data/intake/september5-2026/analyses.json')).default as Array<{ accession: string; analysisId: string }>;
    const sidecar = (await import('../../data/intake/regeneration-r460-2026-09-25.json')).default as {
      intakes: Record<string, Record<string, { kind: string }>>;
    };
    const kinds = sidecar.intakes['september5-2026'];
    for (const study of studies) {
      const studyKinds = new Set(analyses.filter((a) => a.accession === study.geo).map((a) => kinds[a.analysisId]?.kind));
      expect(studyKinds.size, study.id).toBe(1);
      const unit = getDataset(study.id)!.expressionUnit;
      if (studyKinds.has('cpm_tmm')) expect(unit, study.id).toBe(CPM_TMM_UNIT);
      else expect(unit, study.id).not.toMatch(/^CPM/);
    }
  });

  it('never leaves the plain pre-regeneration CPM label on a registered dataset', () => {
    expect(DATASETS.filter((d) => d.expressionUnit === 'CPM').map((d) => d.id)).toEqual([]);
  });
});
