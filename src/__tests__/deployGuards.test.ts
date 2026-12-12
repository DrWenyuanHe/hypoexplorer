import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { allAtlasProblems, ATLAS_DIRS, atlasFiles, atlasProblems, BUILT_ATLASES, FETCHED_ATLAS_DIRS } from '../../scripts/lib/deployInputs.mjs';
import { KEGG_NOTE, keggCollections, PUBLIC_RELEASE_MARKER, reducedBundleFindings, resolveWithheldRules } from '../../scripts/lib/publicDataRelease.mjs';
import { WITHHELD_BUNDLE_FIELDS } from '../../scripts/lib/withheldBundleFields.mjs';
import { EXTERNAL_LOOKUP_SHARDS } from '../expression-survey/externalReferenceFormat';

const roots: string[] = [];
function scratch(): string {
  const root = mkdtempSync(path.join(tmpdir(), 'hypoexplorer-deploy-guards-'));
  roots.push(root);
  return root;
}
function put(root: string, relative: string, text: string): void {
  mkdirSync(path.dirname(path.join(root, relative)), { recursive: true });
  writeFileSync(path.join(root, relative), text);
}
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });

function writeAtlas(root: string, dir: string, options: { skip?: string } = {}): void {
  const manifest = { lookupShardCount: EXTERNAL_LOOKUP_SHARDS, valueShardCount: 2, validationPath: 'validation.json' };
  put(root, `expression/${dir}/manifest.json`, JSON.stringify(manifest));
  for (const file of atlasFiles(manifest)) if (file !== options.skip) put(root, `expression/${dir}/${file}`, '{}');
}

describe('deploy inputs: reference atlases', () => {
  it('names the four atlas directories the app loads, and which are fetched or built here', () => {
    expect([...ATLAS_DIRS].sort()).toEqual(['allen-human', 'gtex', 'hpa', 'visium']);
    // GTEx, HPA and Allen come from the app host; Visium's source is tracked, so a checkout builds it.
    expect([...FETCHED_ATLAS_DIRS].sort()).toEqual(['allen-human', 'gtex', 'hpa']);
    expect(BUILT_ATLASES).toEqual([{ dir: 'visium', builder: 'scripts/build_visium_reference.mts' }]);
  });

  it('lists the validation report and every lookup and value shard', () => {
    const files = atlasFiles({ lookupShardCount: 2, valueShardCount: 3, validationPath: 'validation.json' });
    expect(files).toEqual(['validation.json', 'lookup/l0000.json', 'lookup/l0001.json', 'values/v0000.json', 'values/v0001.json', 'values/v0002.json']);
  });

  it('accepts complete atlases and reports missing or partial ones', () => {
    const root = scratch();
    for (const dir of ATLAS_DIRS) writeAtlas(root, dir);
    expect(allAtlasProblems(root, 'dist')).toEqual([]);

    const partial = scratch();
    writeAtlas(partial, 'gtex', { skip: 'values/v0001.json' });
    writeAtlas(partial, 'hpa');
    const problems = allAtlasProblems(partial, 'dist');
    expect(problems).toEqual([
      expect.stringContaining('dist/expression/gtex/ is missing 1 of'),
      'dist/expression/allen-human/manifest.json is missing',
      'dist/expression/visium/manifest.json is missing',
    ]);
  });

  it('rejects an unreadable manifest', () => {
    const root = scratch();
    put(root, 'expression/gtex/manifest.json', 'not json');
    expect(atlasProblems(path.join(root, 'expression/gtex'), 'gtex')).toEqual(['gtex/manifest.json does not parse']);
  });
});

describe('upload guard: public data release bundles', () => {
  const pathways = (kegg: string) => `var POP_PATHWAYS = {"GO_BP":[{"pathway":"GOBP_X"}],"KEGG":${kegg}};\n`;
  // The macaque check reads declared tracks through the bundle reader, under
  // the globals the registry's locators name.
  const macaque = (root: string, track: string, header = '') => {
    put(root, 'datasets/macaque_snrna/meta.js', 'var HX_MACAQUE_SNRNA_META = {"populations":["Ast1"]};\n');
    put(root, 'datasets/macaque_snrna/track_Ast1.js', `${header}var HX_MACAQUE_SNRNA_AST1 = ${track};\n`);
  };

  it('counts empty and populated KEGG collections', () => {
    expect(keggCollections(pathways('[]'))).toEqual({ total: 1, empty: 1 });
    expect(keggCollections(pathways('[{"pathway":"KEGG_RIBOSOME"}]'))).toEqual({ total: 1, empty: 0 });
    expect(keggCollections('var X = {"default":{"KEGG":[ ]},"byContrast":{"b":{"KEGG":[{"pathway":"KEGG_A"}]}}};')).toEqual({ total: 2, empty: 1 });
  });

  it('finds nothing in full bundles', async () => {
    const root = scratch();
    put(root, 'datasets/gse1/track_a.pathways.js', pathways('[{"pathway":"KEGG_RIBOSOME"}]'));
    // One empty KEGG collection beside full ones, and a pathway bundle with no KEGG slot.
    put(root, 'datasets/gse2/track_b.pathways.js', pathways('[]'));
    put(root, 'datasets/gse2/track_c.pathways.js', pathways('[{"pathway":"KEGG_RIBOSOME"}]'));
    put(root, 'datasets/gse3/track_d.pathways.js', 'var POP_PATHWAYS = {"GO_BP":[]};\n');
    macaque(root, '{"genes":[],"cpm":{"OXT":[1,2]}}');
    expect(await reducedBundleFindings(root)).toEqual([]);
    expect(await reducedBundleFindings(root, { only: 'gse3' })).toEqual([]);
  });

  it('refuses a macaque track bundle that assigns another global instead of passing it', async () => {
    const root = scratch();
    put(root, 'datasets/macaque_snrna/meta.js', 'var HX_MACAQUE_SNRNA_META = {"populations":["Ast1"]};\n');
    put(root, 'datasets/macaque_snrna/track_Ast1.js', 'var POP = {"cpm":{}};\n');
    await expect(reducedBundleFindings(root)).rejects.toThrow('assigns POP; expected HX_MACAQUE_SNRNA_AST1');
  });

  it('checks every staged macaque track bundle, declared or not, even without meta.js', async () => {
    // The uploader publishes every file in the folder, so coverage cannot rest on meta.js.
    const bare = scratch();
    put(bare, 'datasets/macaque_snrna/track_Ast1.js', 'var HX_MACAQUE_SNRNA_AST1 = {"cpm":{}};\n');
    put(bare, 'datasets/macaque_snrna/track_Ast1.pathways.js', 'var HX_MACAQUE_SNRNA_AST1_PATH = {};\n');
    expect(await reducedBundleFindings(bare, { only: 'macaque_snrna' })).toEqual([
      expect.stringContaining('1 of 1 datasets/macaque_snrna track bundles'),
    ]);

    const undeclared = scratch();
    macaque(undeclared, '{"cpm":{"OXT":[1,2]}}');
    put(undeclared, 'datasets/macaque_snrna/track_Ext2.js', 'var HX_MACAQUE_SNRNA_EXT2 = {"cpm":{}};\n');
    expect(await reducedBundleFindings(undeclared, { only: 'macaque_snrna' })).toEqual([
      expect.stringContaining('1 of 2 datasets/macaque_snrna track bundles'),
    ]);
    put(undeclared, 'datasets/macaque_snrna/track_Ext2.js', 'var POP = {"cpm":{}};\n');
    await expect(reducedBundleFindings(undeclared, { only: 'macaque_snrna' })).rejects.toThrow('assigns POP; expected HX_MACAQUE_SNRNA_EXT2');
  });

  it('recognizes the marker, the KEGG note, withheld CPM and an all-empty KEGG corpus', async () => {
    const root = scratch();
    put(root, PUBLIC_RELEASE_MARKER, JSON.stringify({ tag: 'data-2026-11-06' }));
    put(root, KEGG_NOTE, '# KEGG is not included\n');
    put(root, 'datasets/gse1/track_a.pathways.js', pathways('[]'));
    macaque(root, '{"genes":[],"cpm":{}}', '// header\n');
    put(root, 'datasets/macaque_snrna/track_Ast1.pathways.js', pathways('[]'));
    const findings = await reducedBundleFindings(root);
    expect(findings).toHaveLength(4);
    expect(findings[0]).toContain('data-2026-11-06');
    expect(findings[2]).toContain('1 of 1 datasets/macaque_snrna track bundles have an empty `cpm`');
    expect(findings[3]).toContain('2 datasets have every KEGG collection empty (2 in all: gse1, macaque_snrna)');
  });

  it('judges a single-dataset upload by the markers and that dataset\'s own content', async () => {
    const root = scratch();
    put(root, 'datasets/gse1/track_a.pathways.js', pathways('[{"pathway":"KEGG_RIBOSOME"}]'));
    put(root, 'datasets/gse2/track_b.pathways.js', pathways('[]'));
    macaque(root, '{"cpm":{}}');
    expect(await reducedBundleFindings(root, { only: 'gse1' })).toEqual([]);
    expect(await reducedBundleFindings(root, { only: 'macaque_snrna' })).toHaveLength(1);
    // Every full dataset has KEGG results, so one whose collections are all
    // empty is reduced even when it is uploaded alone.
    expect(await reducedBundleFindings(root, { only: 'gse2' })).toEqual([
      expect.stringContaining('1 dataset has every KEGG collection empty (1 in all: gse2)'),
    ]);
    // The path-based marker applies whatever the scope.
    put(root, PUBLIC_RELEASE_MARKER, '{}');
    expect(await reducedBundleFindings(root, { only: 'gse1' })).toHaveLength(1);
  });

  it('names every dataset whose KEGG collections are all empty, even beside full ones', async () => {
    const root = scratch();
    put(root, 'datasets/gse1/track_a.pathways.js', pathways('[{"pathway":"KEGG_RIBOSOME"}]'));
    for (const id of ['gse2', 'gse3', 'gse4', 'gse5', 'gse6', 'gse7']) put(root, `datasets/${id}/track_a.pathways.js`, pathways('[]'));
    // A dataset with one empty KEGG collection among full ones is not flagged.
    put(root, 'datasets/gse8/track_a.pathways.js', pathways('[]'));
    put(root, 'datasets/gse8/track_b.pathways.js', pathways('[{"pathway":"KEGG_A"}]'));
    expect(await reducedBundleFindings(root)).toEqual([
      '6 datasets have every KEGG collection empty (6 in all: gse2, gse3, gse4, gse5, gse6 and 1 more), as in the public release',
    ]);
  });

  it('refuses an --only value that is not one dataset directory', async () => {
    const root = scratch();
    for (const only of ['../datasets', 'gse1/sub', '..', 'a\\b', '']) {
      await expect(reducedBundleFindings(root, { only })).rejects.toThrow('expected a dataset id');
    }
  });

  describe('CircaDB per-sample values (step-4 decision D2)', () => {
    const PANDA = 'mouse_scn_circadian_panda2002';
    const GNF = 'mouse_scn_circadian_gnf1m';
    const fullPathways = 'var HX_%_SCN_PATH = {"GO_BP":[],"KEGG":[{"pathway":"KEGG_A"}]};\n';
    // The released shapes: track_scn.js {meta,qc,de,cpm} and timeseries_scn.js {meta,values}.
    const circadb = (root: string, id: string, { cpm = '{"Per1":[1,2]}', values = '{"Per1":[[1],[2]]}' } = {}) => {
      const global = `HX_${id.toUpperCase()}`;
      put(root, `datasets/${id}/meta.js`, `var ${global}_META = {"populations":["scn"]};\n`);
      put(root, `datasets/${id}/track_scn.js`, `var ${global}_SCN = {"meta":{},"qc":{},"de":[],"cpm":${cpm}};\n`);
      put(root, `datasets/${id}/timeseries_scn.js`, `var ${global}_TS_SCN = {"meta":{},"values":${values}};\n`);
      put(root, `datasets/${id}/track_scn.pathways.js`, fullPathways.replace('%', id.toUpperCase()));
    };

    it('passes full bundles', async () => {
      const root = scratch();
      circadb(root, PANDA);
      circadb(root, GNF);
      expect(await reducedBundleFindings(root)).toEqual([]);
      expect(await reducedBundleFindings(root, { only: PANDA })).toEqual([]);
    });

    it('refuses an emptied cpm or values under --only, without the marker', async () => {
      const root = scratch();
      circadb(root, PANDA, { cpm: '{}' });
      circadb(root, GNF, { values: '{}' });
      expect(await reducedBundleFindings(root, { only: PANDA })).toEqual([
        `1 of 1 datasets/${PANDA} track bundles have an empty \`cpm\` (withheld CircaDB per-sample values), as the public release withholds it`,
      ]);
      expect(await reducedBundleFindings(root, { only: GNF })).toEqual([
        `1 of 1 datasets/${GNF} time-series bundles have an empty \`values\` (withheld CircaDB per-sample values), as the public release withholds it`,
      ]);
      expect(await reducedBundleFindings(root)).toHaveLength(2);
    });

    it('refuses the release as fetched: both fields emptied and KEGG stripped', async () => {
      const root = scratch();
      circadb(root, PANDA, { cpm: '{}', values: '{}' });
      put(root, `datasets/${PANDA}/track_scn.pathways.js`, `var HX_${PANDA.toUpperCase()}_SCN_PATH = {"GO_BP":[],"KEGG":[]};\n`);
      const findings = await reducedBundleFindings(root, { only: PANDA });
      expect(findings).toHaveLength(3);
      expect(findings[2]).toContain(`(1 in all: ${PANDA})`);
    });

    it('checks only the dataset an --only upload publishes', async () => {
      const root = scratch();
      circadb(root, PANDA, { cpm: '{}' });
      circadb(root, 'mouse_scn_circadian_gse70384');
      expect(await reducedBundleFindings(root, { only: 'mouse_scn_circadian_gse70384' })).toEqual([]);
    });

    it('checks an undeclared bundle and refuses one under the wrong global', async () => {
      const root = scratch();
      circadb(root, GNF);
      put(root, `datasets/${GNF}/timeseries_extra.js`, `var HX_${GNF.toUpperCase()}_TS_EXTRA = {"meta":{},"values":{}};\n`);
      expect(await reducedBundleFindings(root, { only: GNF })).toEqual([
        expect.stringContaining(`1 of 2 datasets/${GNF} time-series bundles`),
      ]);
      put(root, `datasets/${GNF}/timeseries_extra.js`, 'var POP = {"values":{}};\n');
      await expect(reducedBundleFindings(root, { only: GNF })).rejects.toThrow(`assigns POP; expected HX_${GNF.toUpperCase()}_TS_EXTRA`);
    });
  });

  it('holds the step-4 withheld-field rules, in the shape the analysis release builder uses', () => {
    // Must match hypoexplorer-analysis scripts/release/data-manifest.mjs WITHHELD_BUNDLE_FIELDS.
    expect(WITHHELD_BUNDLE_FIELDS.map(({ files, optional, field, empty }) => ({ files, optional, field, empty }))).toEqual([
      { files: ['public/datasets/macaque_snrna/track_*.js'], optional: ['public/datasets/macaque_snrna/track_*.pathways.js'], field: 'cpm', empty: {} },
      { files: ['public/datasets/mouse_scn_circadian_panda2002/track_*.js'], optional: ['public/datasets/mouse_scn_circadian_panda2002/track_*.pathways.js'], field: 'cpm', empty: {} },
      { files: ['public/datasets/mouse_scn_circadian_panda2002/timeseries_*.js'], optional: undefined, field: 'values', empty: {} },
      { files: ['public/datasets/mouse_scn_circadian_gnf1m/track_*.js'], optional: ['public/datasets/mouse_scn_circadian_gnf1m/track_*.pathways.js'], field: 'cpm', empty: {} },
      { files: ['public/datasets/mouse_scn_circadian_gnf1m/timeseries_*.js'], optional: undefined, field: 'values', empty: {} },
    ]);
    expect(resolveWithheldRules().map(({ datasetId, kind }) => `${datasetId}:${kind}`)).toEqual([
      'macaque_snrna:track', 'mouse_scn_circadian_panda2002:track', 'mouse_scn_circadian_panda2002:timeSeries',
      'mouse_scn_circadian_gnf1m:track', 'mouse_scn_circadian_gnf1m:timeSeries',
    ]);
  });

  it('fails on a withheld-field rule the guard cannot check', () => {
    const rule = { field: 'cpm', empty: {}, label: 'x' };
    expect(() => resolveWithheldRules([{ ...rule, files: ['public/datasets/x/qc_global.js'] }])).toThrow('checks only track_*.js and timeseries_*.js');
    expect(() => resolveWithheldRules([{ ...rule, files: ['public/datasets/*/track_*.js'] }])).toThrow('expected public/datasets/<id>/<file name>');
    expect(() => resolveWithheldRules([{ ...rule, files: ['public/datasets/x/track_*.js'], optional: ['public/datasets/y/track_*.pathways.js'] }])).toThrow('not in datasets/x');
  });
});
