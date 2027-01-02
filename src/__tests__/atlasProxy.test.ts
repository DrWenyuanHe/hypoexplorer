import { afterEach, describe, expect, it, vi } from 'vitest';
import { publishedAtlasProxy } from '../../scripts/lib/atlasProxy.mjs';
import { ATLAS_RELEASES, HYPOMAP_KEY_PREFIX, VISIUM_KEY_PREFIX } from '../data/dataOriginLayout';
import { atlasUrl, PUBLISHED_PROXY_PREFIX } from '../search/atlasUrl';

const BASE = 'https://data.example.org';
const mouse = HYPOMAP_KEY_PREFIX;
const visium = VISIUM_KEY_PREFIX;
const human = ATLAS_RELEASES['hypomap-human'].keyPrefix;
const macaque = ATLAS_RELEASES['macaque-atlas'].keyPrefix;

describe('atlas and map URLs', () => {
  afterEach(() => vi.unstubAllGlobals());

  it.each(['localhost', '127.0.0.1', '[::1]', 'app.localhost'])('uses Vite for published files on %s only when online', hostname => {
    vi.stubGlobal('location', { hostname, host: `${hostname}:4179` });
    for (const key of [mouse, human, visium]) {
      expect(atlasUrl(key, BASE)).toBe(`/__published/${key}`);
      expect(atlasUrl(key, '')).toBe(`/${key}`);
    }
    expect(atlasUrl(macaque, BASE)).toBe(`/${macaque}`);
  });

  it.each(['hypoexplorer.com', 'localhost.example.org'])('keeps direct reads on %s', hostname => {
    vi.stubGlobal('location', { hostname, host: hostname });
    for (const key of [mouse, human, visium]) expect(atlasUrl(key, BASE)).toBe(`${BASE}/${key}`);
  });
});

describe('the local Vite proxy', () => {
  const rules = publishedAtlasProxy(BASE);
  const rule = rules[PUBLISHED_PROXY_PREFIX];
  const bypass = (key: string, method = 'GET') =>
    rule.bypass?.({ method, url: PUBLISHED_PROXY_PREFIX + key } as never, undefined, rule);

  it('leaves ordinary installed paths alone and is disabled for a same-origin build', () => {
    expect(Object.keys(rules)).toEqual(['/__published/']);
    expect(rule).toMatchObject({ target: BASE, changeOrigin: true });
    expect(publishedAtlasProxy('')).toEqual({});
  });

  it('forwards only pinned release files, preserving the original path', () => {
    for (const key of [
      `${mouse}manifest.json`, `${mouse}metadata.json.gz`, `${mouse}search-index.json.gz`, `${mouse}genes-0003.json.gz`,
      `${human}manifest.json`, `${human}metadata.json.gz`, `${human}search-index.json.gz`, `${human}genes-0576.json.gz`,
      `${visium}manifest.json`, `${visium}geometry.bin.gz`, `${visium}shard-hashes.bin`, `${visium}genes-0201.bin.gz`,
    ]) {
      expect(bypass(key)).toBeUndefined();
      expect(bypass(key, 'HEAD')).toBeUndefined();
      expect(rule.rewrite?.(PUBLISHED_PROXY_PREFIX + key)).toBe(`/${key}`);
    }
  });

  it('blocks unpublished, malformed and unrelated paths, and requests that could write', () => {
    for (const key of [
      `${macaque}manifest.json`, `${human}genes-000a.json.gz`, 'hypomap/other/manifest.json', 'datasets/a/meta.js',
      `${mouse}../manifest.json`, `${mouse}metadata.json.gz?x=1`, `${mouse}genes-000a.json.gz`, `${visium}genes-0.bin.gz`,
    ]) expect(bypass(key)).toBe(false);
    expect(bypass(`${mouse}manifest.json`, 'POST')).toBe(false);
  });

  it('keeps cookies and credentials on their own origins', () => {
    const on = vi.fn();
    rule.configure?.({ on } as never, rule);
    const listeners = Object.fromEntries(on.mock.calls);
    const removeHeader = vi.fn();
    listeners.proxyReq({ removeHeader });
    expect(removeHeader.mock.calls.flat()).toEqual(['cookie', 'referer', 'origin', 'authorization', 'proxy-authorization']);
    const headers = { 'set-cookie': 'session=test', 'content-type': 'application/json' };
    listeners.proxyRes({ headers });
    expect(headers).toEqual({ 'content-type': 'application/json' });
  });
});
