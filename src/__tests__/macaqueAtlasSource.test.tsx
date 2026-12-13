import { render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { type CellAtlasSpec, cellAtlasFiles, cellMemoryTransport } from './cellAtlasFixture';

// The real macaque descriptor the animal lane registers (src/search/macaqueAtlas/source.tsx):
// on only with VITE_MACAQUE_ATLAS_EXPRESSION=1 and a pin naming a built release, and its
// load and Panel reach the client and the panel through their lazy imports. The pin is
// mocked so a small schema-3 fixture with the real cohort's counts can stand in for it.

const pin = vi.hoisted(() => ({ tag: 'macaque-atlas-test', archive: '', archiveSha256: '', manifestSha256: '' }));
vi.mock('../../macaque-atlas-release.json', () => ({ default: pin }));

const { MACAQUE_ATLAS_CELLS: macaque } = await import('../search/macaqueAtlas/source');
const { _resetMacaqueAtlas, _setMacaqueTransport } = await import('../search/macaqueAtlas/atlas');

const REGISTERED = [60436, 59539, 51246, 42739, 52788, 76363];
const UNREGISTERED = { e27: [2616, 223, 9, 2, 2, 12], e47: [2, 8, 4, 3, 3, 3], h46: [33, 17, 17, 12, 11, 12] };

/** e9 and 59 other populations of 10 nuclei per animal; POMC detected only in e9. */
function macaqueSpec(): CellAtlasSpec {
  const groups = [
    { key: 'e9', code: 'e9', name: 'POMC/TBX3', parent: 'Glutamatergic' },
    ...Array.from({ length: 59 }, (_, i) => ({ key: `p${i}`, code: `p${i}`, name: `Population ${i}`, parent: 'Non-neuronal' })),
  ];
  const eligible = REGISTERED.map(nuclei => groups.map((_, g) => (g === 0 ? nuclei - 59 * 10 : 10)));
  return {
    atlas: 'macaque-atlas',
    units: REGISTERED.map((_, u) => ({
      id: `HCA_Macaque001_S00${u + 1}`, label: `S00${u + 1} (${u < 3 ? 'Normal' : 'Obese'})`, group: u < 3 ? 'Normal' : 'Obese',
    })),
    groups,
    eligible,
    genes: [['POMC', 'POMC', '']],
    records: { 0: eligible.map((row): [number[], number[]] => [row.map((n, g) => (g === 0 ? Math.floor(n / 2) : 0)), row.map((n, g) => (g === 0 ? n : 0))]) },
    atlasCells: 346_100,
    cellNoun: 'nuclei',
    level: 'registered',
    cohort: 'Lei et al. 2024 macaque hypothalamus snRNA-seq (CNP0003785)',
    extra: { min_cells: 15, unregistered: UNREGISTERED },
  };
}

beforeEach(() => {
  _resetMacaqueAtlas();
  const { files, manifestSha256 } = cellAtlasFiles(macaqueSpec());
  pin.manifestSha256 = manifestSha256;
  _setMacaqueTransport(cellMemoryTransport(files).transport);
});

afterEach(() => {
  vi.unstubAllEnvs();
  _setMacaqueTransport(null);
});

describe('the macaque atlas descriptor', () => {
  it('is the animal lane\'s macaque atlas', () => {
    expect([macaque.id, macaque.row, macaque.name, macaque.tileLabel]).toEqual(['macaque-atlas', 'animal', 'Macaque atlas', 'Every population and animal']);
    expect(macaque.credit).toBe('Lei et al. 2024, Cell Metab (CNP0003785) · aggregated per population by HypoExplorer');
  });

  it('is on only with its build flag and a pin naming a built release', () => {
    vi.stubEnv('VITE_MACAQUE_ATLAS_EXPRESSION', '');
    expect(macaque.enabled()).toBe(false);
    vi.stubEnv('VITE_MACAQUE_ATLAS_EXPRESSION', '1');
    expect(macaque.enabled()).toBe(true);
    pin.manifestSha256 = '';
    expect(macaque.enabled()).toBe(false);
  });

  it('loads a gene through the lazily imported client', async () => {
    const result = await macaque.load('Pomc');
    expect(result).toMatchObject({ state: 'ready', atlas: 'macaque-atlas', gene: { id: 'POMC', symbol: 'POMC' } });
    // With no release served, the load reaches the client's reader and fails there.
    _resetMacaqueAtlas();
    _setMacaqueTransport(null);
    await expect(macaque.load('POMC')).rejects.toThrow('fetch is stubbed out in tests');
  });

  it('renders the lazily imported panel', async () => {
    render(<macaque.Panel symbol="Pomc" />);
    expect(await screen.findByRole('table', { name: 'POMC detection by Macaque atlas population, most detected first' })).toBeTruthy();
    expect(screen.getByText(/^346,100 nuclei from 6 animals \(3 Normal, 3 Obese\); the 343,111 in the 60 populations/)).toBeTruthy();
  });
});
