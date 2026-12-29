import type { ProxyOptions } from 'vite';
import { RELEASE_PATH_RULES } from '../../src/data/dataOriginLayout';
import { PUBLISHED_PROXY_PREFIX } from '../../src/search/atlasUrl';

const releasePath = (url: string) => url.slice(PUBLISHED_PROXY_PREFIX.length - 1);

function publishedFile(path: string): boolean {
  return RELEASE_PATH_RULES.some(rule => rule.exactPaths.includes(path) || (
    path.length === rule.shardPathLength && path.startsWith(rule.shardStart) && path.endsWith(rule.shardSuffix)
    && /^\d+$/.test(path.slice(rule.shardStart.length, -rule.shardSuffix.length))
  ));
}

/** Only the published, pinned release files can pass through local Vite dev and preview servers. */
export function publishedAtlasProxy(bundleBase: string): Record<string, ProxyOptions> {
  if (!bundleBase) return {};
  return {
    [PUBLISHED_PROXY_PREFIX]: {
      target: bundleBase,
      changeOrigin: true,
      bypass(request) {
        if (request.method !== 'GET' && request.method !== 'HEAD') return false;
        if (!publishedFile(releasePath(request.url ?? ''))) return false;
      },
      rewrite: releasePath,
      configure(proxy) {
        // Localhost cookies may belong to other apps. Keep credentials on their own origin.
        proxy.on('proxyReq', (request) => {
          for (const name of ['cookie', 'referer', 'origin', 'authorization', 'proxy-authorization']) request.removeHeader(name);
        });
        proxy.on('proxyRes', (response) => { delete response.headers['set-cookie']; });
      },
    },
  };
}
