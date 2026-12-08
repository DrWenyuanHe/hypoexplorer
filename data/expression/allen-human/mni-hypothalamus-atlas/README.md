# MNI hypothalamus atlas outlines (prototype)

The Allen samples-in-brain-space prototype (`src/search/AllenSampleMap.tsx`, `VITE_ALLEN_SAMPLE_MAP`) draws
outlines of the human hypothalamic nuclei behind the Allen sample dots. It is parked: the flag is off in every
build, development included, until after the paper and the initial release, because the sample coordinates do not
line up with the nuclei (see the alignment caveat below).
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
from.

The corrected coordinates do not fix this. Measured 2026-12-07 against the alleninf table that abagen also ships
and uses by default (`corrected_mni_coordinates.csv`, BSD-3-Clause, ANTs non-linear registration of each donor's
T1 to the MNI152 1 mm template; 3,702 wells, the two copies identical, all 102 hypothalamus wells covered;
SHA-256 `3352dcad3d7d1689043a694f7168f2343ac7c4c8f6b856cfc401f7e6d06cecf2`), over eleven matched structures:

| | Allen release | alleninf corrected |
| --- | --- | --- |
| Median dorsal offset from the matching nucleus | +5.1 mm (+1.6 to +10.1) | +5.2 mm (+3.7 to +9.2) |
| Median distance to the matching nucleus | 6.5 mm | 7.3 mm |
| Samples inside the atlas hypothalamus | 13 of 102 | 10 of 102 |

The atlas itself sits where it should: its anterior commissure crosses the midline at y = 2.3, z = −4.4 mm, the
commissure's usual MNI position, and its mammillary bodies centre on (±2.5, −8.2, −14.5). The Allen positions are the
outliers: the PVH samples average z = +1.3 mm, above the commissure, and the medial mammillary samples sit near
x = −8 mm. An affine and a non-linear registration of the same donor scans agree on the offset, so it most likely
arises where the samples were placed on each donor's MRI, before any registration, and no coordinate swap removes it.
