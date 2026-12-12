// Bundle fields the public data release withholds, per dataset.
//
// The release builder empties each `field` at the top level of every file a
// rule's `files` glob matches (except the `optional` files, which do not carry
// it), and the R2 uploader's reduced-bundle guard (publicDataRelease.mts)
// refuses to publish a bundle in which it finds that field empty.
//
// KEEP IN SYNC: hypoexplorer-analysis scripts/release/data-manifest.mjs
// WITHHELD_BUNDLE_FIELDS must hold the same rules (files, optional, field and
// empty value; labels may differ). A rule the release applies but this list
// lacks lets a restored reduced bundle roll the production copy back.
//
// Globs are relative to the repository root and name one dataset directory;
// `*` matches within a file name only. The guard understands file names of the
// form `track_*.js` and `timeseries_*.js`, and fails on any other.

export interface WithheldBundleField {
  files: readonly string[];
  optional?: readonly string[];
  field: string;
  empty: unknown;
  label: string;
}

export const WITHHELD_BUNDLE_FIELDS: readonly WithheldBundleField[] = [
  { files: ['public/datasets/macaque_snrna/track_*.js'], optional: ['public/datasets/macaque_snrna/track_*.pathways.js'], field: 'cpm', empty: {}, label: 'withheld per-animal CPM' },
  // CircaDB publishes no data terms for these two studies (step-4 decision D2).
  { files: ['public/datasets/mouse_scn_circadian_panda2002/track_*.js'], optional: ['public/datasets/mouse_scn_circadian_panda2002/track_*.pathways.js'], field: 'cpm', empty: {}, label: 'withheld CircaDB per-sample values' },
  { files: ['public/datasets/mouse_scn_circadian_panda2002/timeseries_*.js'], field: 'values', empty: {}, label: 'withheld CircaDB per-sample values' },
  { files: ['public/datasets/mouse_scn_circadian_gnf1m/track_*.js'], optional: ['public/datasets/mouse_scn_circadian_gnf1m/track_*.pathways.js'], field: 'cpm', empty: {}, label: 'withheld CircaDB per-sample values' },
  { files: ['public/datasets/mouse_scn_circadian_gnf1m/timeseries_*.js'], field: 'values', empty: {}, label: 'withheld CircaDB per-sample values' },
];
