import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AtlasReadError, atlasFailure, localPreview } from '../search/singlecell/atlasFailure';
import { createReleaseReader } from '../search/singlecell/releaseReader';

// Why an atlas did not load: the browser hides a refused read as a lost connection, and a
// preview server answers a missing file with the app's own page, so the reader tells them apart.

const pin = { tag: 'fixture', manifestSha256: 'ab'.repeat(32) };
const manifest = () => createReleaseReader({ tree: 'hypomap', pin }).read('manifest.json');
const reasonOf = (read: Promise<unknown>) => read.then(() => 'loaded', (error: unknown) => (error instanceof AtlasReadError ? error.reason : String(error)));
const refuse = () => Promise.reject(new TypeError('Failed to fetch'));

describe('the reason a read failed', () => {
  const fetching = vi.fn<typeof fetch>();
  beforeEach(() => { fetching.mockReset(); vi.stubGlobal('fetch', fetching); });
  afterEach(() => vi.unstubAllGlobals());

  it('is refused when the host answers a request that asks for nothing back', async () => {
    fetching.mockImplementation((_url, init) => (init?.mode === 'no-cors' ? Promise.resolve(new Response()) : refuse()));
    expect(await reasonOf(manifest())).toBe('refused');
    expect(fetching).toHaveBeenLastCalledWith(expect.stringMatching(/\/hypomap\/fixture\/manifest\.json$/), { method: 'HEAD', mode: 'no-cors' });
  });

  it('is silent when nothing answers, and reads that fail together ask once', async () => {
    fetching.mockImplementation(refuse);
    const reader = createReleaseReader({ tree: 'hypomap', pin });
    expect(await Promise.all(['manifest.json', 'metadata.json.gz', 'search-index.json.gz'].map(file => reasonOf(reader.read(file))))).toEqual(['silent', 'silent', 'silent']);
    expect(fetching.mock.calls.filter(([, init]) => init?.mode === 'no-cors')).toHaveLength(1);
  });

  it('is absent for a missing file, and for the app page a preview server sends in its place', async () => {
    fetching.mockResolvedValueOnce(new Response('no', { status: 404 }));
    expect(await reasonOf(manifest())).toBe('absent');
    fetching.mockResolvedValueOnce(new Response('<!doctype html>', { headers: { 'content-type': 'text/html' } }));
    expect(await reasonOf(manifest())).toBe('absent');
  });

  it('gives no reason for a server error or a file that fails its check', async () => {
    fetching.mockResolvedValueOnce(new Response('busy', { status: 503 }));
    expect(await reasonOf(manifest())).toBe('Error: Atlas file returned HTTP 503');
    fetching.mockResolvedValueOnce(new Response('{}', { headers: { 'content-type': 'application/json' } }));
    expect(await reasonOf(manifest())).toBe('Error: Atlas file checksum mismatch');
  });
});

describe('where a file is read from', () => {
  const HOST = 'https://data.example.org';
  const fetching = vi.fn<typeof fetch>();
  const readAt = async (hostname: string) => {
    vi.stubGlobal('location', { hostname, host: hostname });
    vi.resetModules();
    vi.doMock('../data/bundleBase', () => ({ BUNDLE_BASE: HOST }));
    const reader = (await import('../search/singlecell/releaseReader')).createReleaseReader({ tree: 'hypomap', pin });
    await reader.read('manifest.json').catch(() => {});
    return fetching.mock.calls.map(([url]) => url);
  };
  beforeEach(() => { fetching.mockReset(); vi.stubGlobal('fetch', fetching); });
  afterEach(() => { vi.unstubAllGlobals(); vi.doUnmock('../data/bundleBase'); vi.resetModules(); });

  it('is the data host alone on the hosted site', async () => {
    fetching.mockResolvedValue(new Response('{}'));
    expect(await readAt('hypoexplorer.com')).toEqual([`${HOST}/hypomap/fixture/manifest.json`]);
  });

  it('never requests an unpublished tag from the data host when a local install is missing', async () => {
    fetching.mockResolvedValueOnce(new Response('<!doctype html>', { headers: { 'content-type': 'text/html' } }));
    expect(await readAt('localhost')).toEqual(['/hypomap/fixture/manifest.json']);
  });
});

describe('what the page says', () => {
  const say = (reason: 'refused' | 'silent' | 'absent', preview: string | null) => atlasFailure(new AtlasReadError(reason, 'x'), preview);

  it('names the preview and offers no retry where every try fails', () => {
    expect(say('refused', 'localhost:4173')).toEqual({
      detail: 'The data host does not share the atlas files with localhost:4173, so this viewer does not work in this preview.', retry: false,
    });
    expect(say('absent', 'localhost:5173')).toEqual({ detail: 'The atlas files are not installed in this preview.', retry: false });
  });

  it('keeps Try again on the hosted site, for a lost connection and for an unknown fault', () => {
    expect(say('refused', null)).toEqual({ detail: 'The data host refused the request.', retry: true });
    expect(say('absent', null)).toEqual({ detail: 'The atlas files are missing from the site.', retry: true });
    expect(say('silent', 'localhost:4173')).toEqual({ detail: 'The data host did not answer. Check your internet connection.', retry: true });
    expect(atlasFailure(new Error('Atlas file checksum mismatch'), null)).toEqual({ retry: true });
  });

  it('knows a local preview by its address', () => {
    const at = (host: string) => localPreview({ host, hostname: host.replace(/:\d+$/, '') });
    expect(['localhost:4173', '127.0.0.1:4179', '[::1]:5173', 'app.localhost:3000'].map(at)).toEqual(['localhost:4173', '127.0.0.1:4179', '[::1]:5173', 'app.localhost:3000']);
    expect(['hypoexplorer.com', 'www.hypoexplorer.com', 'localhost.example.com', 'notlocalhost'].map(at)).toEqual([null, null, null, null]);
  });
});
