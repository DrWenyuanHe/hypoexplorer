import { BUNDLE_BASE } from '../data/bundleBase';
import { PUBLISHED_RELEASE_PREFIXES } from '../data/dataOriginLayout';

export const PUBLISHED_PROXY_PREFIX = '/__published/';

type Address = { hostname: string; host: string };

/** A loopback page can ask its Vite server for published files the data host won't share with localhost. */
export function localPreview(at: Address | undefined = globalThis.location): string | null {
  return at && /^(localhost|127(\.\d+){3}|\[::1\]|.+\.localhost)$/.test(at.hostname) ? at.host : null;
}

/** Offline files and unpublished local installations always use their original paths. */
export function atlasUrl(key: string, base = BUNDLE_BASE): string {
  if (!base || !localPreview()) return `${base}/${key}`;
  return PUBLISHED_RELEASE_PREFIXES.some(prefix => key.startsWith(prefix))
    ? PUBLISHED_PROXY_PREFIX + key
    : `/${key}`;
}
