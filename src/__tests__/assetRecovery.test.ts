// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { installAssetRecovery } from '../pwa/assetRecovery';

// The function is inlined into index.html by toString(), so the tests run that
// serialised copy: a reference to anything outside its body would fail here.
type Install = (win: Window, reload: () => void) => void;
const inlined = new Function('win', 'reload', `(${installAssetRecovery.toString()})(win, reload);`) as Install;

const KEY = 'hypoexplorer:asset-recovery';
const ORIGIN = window.location.origin;

/** Each test gets fresh listeners on a window-like target backed by the real document. */
function fakeWindow(fetch: ReturnType<typeof vi.fn>) {
  const target = new EventTarget();
  return Object.assign(target, {
    document,
    location: window.location,
    sessionStorage: window.sessionStorage,
    setTimeout: (fn: () => void) => { fn(); return 0; },
    fetch,
  }) as unknown as Window;
}

function element(tag: 'script' | 'link', url: string, rel?: string): HTMLElement {
  const el = document.createElement(tag);
  if (tag === 'script') (el as HTMLScriptElement).src = url;
  else { (el as HTMLLinkElement).rel = rel ?? 'stylesheet'; (el as HTMLLinkElement).href = url; }
  document.head.append(el);
  return el;
}

/**
 * A resource's load or error event as the capturing listeners see it. The DOM
 * leaves the window out of a `load` event's path, so that one is seen by the
 * document only; `error` reaches the window.
 */
function fire(win: Window, type: 'error' | 'load', target: HTMLElement) {
  if (type === 'load') {
    target.dispatchEvent(new Event('load'));
    return;
  }
  const event = new Event(type);
  Object.defineProperty(event, 'target', { value: target });
  win.dispatchEvent(event);
}

/** The parser is done: what the page names now is the shell, and Vite adds the rest. */
const parsed = () => document.dispatchEvent(new Event('readystatechange'));

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('installAssetRecovery', () => {
  let fetch: ReturnType<typeof vi.fn>;
  let reload: ReturnType<typeof vi.fn<() => void>>;
  let win: Window;

  const listening = vi.spyOn(document, 'addEventListener');

  beforeEach(() => {
    document.head.innerHTML = '';
    document.body.innerHTML = '';
    sessionStorage.clear();
    fetch = vi.fn(async () => ({ ok: true }));
    reload = vi.fn<() => void>();
    win = fakeWindow(fetch);
    inlined(win, reload);
  });
  // The document outlives each fake window, so the listeners put on it go here.
  afterEach(() => {
    for (const args of listening.mock.calls) document.removeEventListener(...args);
    listening.mockClear();
    sessionStorage.clear();
  });

  it('re-downloads the shell assets past the HTTP cache, then reloads, when the entry fails', async () => {
    const entry = element('script', '/assets/index-AAAAAAAA.js');
    element('link', '/assets/vendor-BBBBBBBB.js', 'modulepreload');
    element('link', '/assets/index-CCCCCCCC.css');
    element('link', '/fonts/ibm-plex.css');
    element('script', 'https://elsewhere.example/assets/x.js');

    fire(win, 'error', entry);
    await flush();

    const urls = fetch.mock.calls.map(([url]) => url).sort();
    expect(urls).toEqual([
      `${ORIGIN}/assets/index-AAAAAAAA.js`, `${ORIGIN}/assets/index-CCCCCCCC.css`, `${ORIGIN}/assets/vendor-BBBBBBBB.js`,
    ]);
    for (const [, init] of fetch.mock.calls) expect(init).toMatchObject({ cache: 'reload' });
    expect(reload).toHaveBeenCalledTimes(1);
    expect(JSON.parse(sessionStorage.getItem(KEY) ?? '{}').n).toBe(1);
  });

  it('ignores failures outside same-origin /assets/', async () => {
    fire(win, 'error', element('link', '/fonts/ibm-plex.css'));
    fire(win, 'error', element('script', 'https://elsewhere.example/assets/x.js'));
    fire(win, 'error', document.createElement('img'));
    await flush();
    expect(fetch).not.toHaveBeenCalled();
    expect(reload).not.toHaveBeenCalled();
  });

  it('stops reloading after three attempts and tells the reader what to do', async () => {
    sessionStorage.setItem(KEY, JSON.stringify({ n: 3, t: Date.now() }));
    fire(win, 'error', element('script', '/assets/index-AAAAAAAA.js'));
    await flush();
    expect(reload).not.toHaveBeenCalled();
    const alert = document.getElementById('asset-recovery-failed');
    expect(alert?.getAttribute('role')).toBe('alert');
    expect(alert?.textContent).toMatch(/clear this site's cached files/);

    alert?.querySelector('button')?.click();
    await flush();
    expect(sessionStorage.getItem(KEY)).toBeNull();
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('starts counting afresh once the entry script has loaded', () => {
    sessionStorage.setItem(KEY, JSON.stringify({ n: 2, t: Date.now() }));
    fire(win, 'load', element('script', '/assets/index-AAAAAAAA.js'));
    expect(sessionStorage.getItem(KEY)).toBeNull();
  });

  it('forgets attempts older than five minutes', async () => {
    sessionStorage.setItem(KEY, JSON.stringify({ n: 3, t: Date.now() - 6 * 60 * 1000 }));
    fire(win, 'error', element('script', '/assets/index-AAAAAAAA.js'));
    await flush();
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('keeps the count while a failure is being handled: the entry runs beside a missing stylesheet', async () => {
    const entry = element('script', '/assets/index-AAAAAAAA.js');
    const sheet = element('link', '/assets/shell-CCCCCCCC.css');
    parsed();
    fire(win, 'error', sheet);
    fire(win, 'load', entry);
    await flush();
    expect(reload).toHaveBeenCalledTimes(1);
    expect(JSON.parse(sessionStorage.getItem(KEY) ?? '{}').n).toBe(1);
  });

  it('never reloads for a file a lazy view added after the shell: it only refreshes that file', async () => {
    element('script', '/assets/index-AAAAAAAA.js');
    parsed();
    for (const link of [
      element('link', '/assets/MethodologyView-DDDDDDDD.js', 'modulepreload'), element('link', '/assets/QCTab-EEEEEEEE.css'),
    ]) fire(win, 'error', link);
    await flush();
    expect(fetch.mock.calls.map(([url]) => url)).toEqual([
      `${ORIGIN}/assets/MethodologyView-DDDDDDDD.js`, `${ORIGIN}/assets/QCTab-EEEEEEEE.css`,
    ]);
    expect(fetch).toHaveBeenLastCalledWith(expect.anything(), expect.objectContaining({ cache: 'reload' }));
    expect(reload).not.toHaveBeenCalled();
    expect(sessionStorage.getItem(KEY)).toBeNull();
  });

  it('still repairs a shell file that fails after the page is parsed', async () => {
    const entry = element('script', '/assets/index-AAAAAAAA.js');
    parsed();
    element('link', '/assets/MethodologyView-DDDDDDDD.js', 'modulepreload');
    fire(win, 'error', entry);
    await flush();
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('refreshes a failed lazy chunk named in a vite:preloadError without reloading', async () => {
    const event = Object.assign(new Event('vite:preloadError'), {
      payload: new TypeError(`Failed to fetch dynamically imported module: ${ORIGIN}/assets/VolcanoPlot-DDDDDDDD.js`),
    });
    win.dispatchEvent(event);
    await flush();
    expect(fetch).toHaveBeenCalledWith(`${ORIGIN}/assets/VolcanoPlot-DDDDDDDD.js`, expect.objectContaining({ cache: 'reload' }));
    expect(reload).not.toHaveBeenCalled();
  });
});
