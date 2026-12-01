# MNI hypothalamus atlas outlines (prototype)

The Allen samples-in-brain-space prototype (`src/search/AllenSampleMap.tsx`, development builds only,
`VITE_ALLEN_SAMPLE_MAP`) draws outlines of the human hypothalamic nuclei behind the Allen sample dots.
They come from a population-average MRI atlas in MNI152 2009b space:

Neudorfer C, Germann J, Elias GJB, Gramer R, Boutet A, Lozano AM. A high-resolution in vivo magnetic
resonance imaging atlas of the human hypothalamic region. *Sci Data*. 2020;7:305.
[doi:10.1038/s41597-020-00644-6](https://doi.org/10.1038/s41597-020-00644-6). Data:
[Zenodo record 3942115](https://zenodo.org/records/3942115), CC BY 4.0.

## Inputs (gitignored, in `source/`)

| File | Size | SHA-256 |
| --- | --- | --- |
| `MNI152b_atlas_labels_0.5mm.nii.gz` | 563,185 bytes | `128ff46e2a996345c249456de7536eab03171a147c0a97d0bfe74f3d1953e5df` |
| `Volumes_names-labels.csv` | 2,068 bytes | `31ce37c47edb7aafc0c69661289f2b6e7c12a7c3b6c36c063432333b9ac8a201` |

Both were downloaded on 2026-12-01 from `https://zenodo.org/api/records/3942115/files/<name>/content`, and their
MD5 checksums matched the record's.

## Output (tracked)

`src/search/allenMniOutlines.json`, built by `pnpm exec tsx scripts/build_allen_mni_outlines.mts` (`--check` compares
without writing). The script refuses a label file whose SHA-256 differs from the pin. For each view it traces
the projected silhouette of:

- the whole hypothalamus (all 14 atlas hypothalamic structures, shaded);
- eight nuclei outlined on their own (MPO, SC, SO, Pa, VM, DM, AN, MM);
- two landmarks, drawn dashed (anterior commissure, fornix).

The views are a coronal one (y collapsed) and a sagittal one (x collapsed, both hemispheres merged). Outlines are
traced at 0.5 mm, simplified at 0.35 mm and smoothed with two Chaikin rounds.

## Alignment caveat

The Allen sample coordinates (the `mniX/mniY/mniZ` metadata in the Allen reference manifest) come from the
original release's registration of six individual brains. Against this atlas they sit about 5 mm dorsal of the
matching nuclei (median over nine structure pairs, +2.8 to +9.3 mm, measured 2026-12-01), with scattered
anterior-posterior and left-right shifts. The outlines are therefore context, not the nucleus each sample came
from. The corrected non-linear coordinates published with the abagen and alleninf tools would likely line up
better; they are not used here.
