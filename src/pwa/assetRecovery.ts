/**
 * Boot-time repair for a browser that has cached a missing app file.
 *
 * Until public/_headers listed hashed assets one by one, Cloudflare served a 404
 * under /assets/ with `max-age=31536000, immutable`. A browser that fetched a
 * new index.html while an edge still ran the previous deploy kept that 404 for
 * the new entry chunk, and every later load of the page — new tabs, ordinary
 * reloads — failed from the HTTP cache without asking the server again (the
 * 2026-12-11 deploy). The header fix stops new 404s being frozen. This repairs
 * the ones already frozen, and covers a 404 during any future rollout.
 *
 * When an /assets/ script, module preload or stylesheet that index.html itself
 * names fails to load, it re-downloads the shell's /assets/ files with
 * `cache: 'reload'`, which skips the HTTP cache and stores the fresh response
 * over the cached one, then reloads the page. It tries three times over about
 * half a minute, which also outlasts a deploy rollout, then shows a message
 * instead of reloading forever.
 * Any other /assets/ file belongs to a view that loads later. Vite adds a
 * preload to the page for each of its files, and its `vite:preloadError` has the
 * URL in its error text. That file is refreshed the same way and the page is not
 * reloaded: offline a reload would replace the working app with the browser's
 * error page, and a file that stays missing would reload it forever. The view's
 * error boundary and its buttons stay in charge.
 *
 * vite.config.ts serialises this function with Function.prototype.toString and
 * inlines it at the top of index.html's <head>, so it runs before, and does not
 * depend on, the entry chunk it guards. It must therefore be SELF-CONTAINED: it
 * may reference nothing outside its own body except its parameters.
 */
export function installAssetRecovery(win: Window, reload: () => void = () => win.location.reload()): void {
  const KEY = 'hypoexplorer:asset-recovery';
  const DELAYS_MS = [500, 5000, 20000];
  const ATTEMPT_WINDOW_MS = 5 * 60 * 1000;
  let recovering = false;

  type Attempts = { n: number; t: number };
  const readAttempts = (): Attempts => {
    try {
      const saved = JSON.parse(win.sessionStorage.getItem(KEY) ?? 'null') as Attempts | null;
      if (saved && Date.now() - saved.t < ATTEMPT_WINDOW_MS) return saved;
    } catch { /* storage blocked or corrupt: start over */ }
    return { n: 0, t: Date.now() };
  };
  const writeAttempts = (attempts: Attempts | null) => {
    try {
      if (attempts) win.sessionStorage.setItem(KEY, JSON.stringify(attempts));
      else win.sessionStorage.removeItem(KEY);
    } catch { /* without storage the page still gets one repair per load */ }
  };

  const appAsset = (url: string | null | undefined): string | null => {
    if (!url) return null;
    try {
      const parsed = new URL(url, win.location.href);
      return parsed.origin === win.location.origin && parsed.pathname.startsWith('/assets/') ? parsed.href : null;
    } catch {
      return null;
    }
  };
  const elementUrl = (target: EventTarget | null): string | null => {
    const element = target as (Element & { src?: string; href?: string; rel?: string }) | null;
    if (!element || typeof element.tagName !== 'string') return null;
    if (element.tagName === 'SCRIPT') return appAsset(element.src);
    if (element.tagName === 'LINK' && /^(?:modulepreload|stylesheet)$/i.test(element.rel ?? '')) return appAsset(element.href);
    return null;
  };
  const refresh = (urls: string[]) => Promise.all(
    urls.filter((url, i) => urls.indexOf(url) === i).map((url) =>
      win.fetch(url, { cache: 'reload', credentials: 'same-origin' }).then((response) => response.ok, () => false)),
  );
  const shellAssets = (): string[] => {
    const urls: string[] = [];
    win.document.querySelectorAll('script[src], link[href]').forEach((element) => {
      const url = elementUrl(element);
      if (url) urls.push(url);
    });
    return urls;
  };

  // The files index.html names, listed when the parser is done and before any
  // module script runs. Until then every file is one of them.
  let shell: string[] | null = null;
  win.document.addEventListener('readystatechange', () => { if (!shell) shell = shellAssets(); });

  const giveUp = () => {
    const show = () => {
      if (win.document.getElementById('asset-recovery-failed')) return;
      const box = win.document.createElement('div');
      box.id = 'asset-recovery-failed';
      box.setAttribute('role', 'alert');
      box.style.cssText = 'position:fixed;inset:auto 16px 16px 16px;max-width:560px;margin:0 auto;padding:16px;'
        + 'background:#fff;border:1px solid #d4cfc8;border-radius:6px;font:14px/1.5 system-ui,sans-serif;'
        + 'color:#27251e;box-shadow:0 1px 4px rgba(0,0,0,.1);z-index:2147483647';
      const text = win.document.createElement('p');
      text.textContent = 'HypoExplorer could not download part of the app. Check your connection and reload. '
        + 'If this keeps happening, clear this site\'s cached files in your browser settings, then reload.';
      const button = win.document.createElement('button');
      button.type = 'button';
      button.textContent = 'Reload';
      button.style.cssText = 'margin-top:8px;padding:4px 12px;font:inherit;cursor:pointer';
      button.addEventListener('click', () => {
        writeAttempts(null);
        void refresh(shellAssets()).then(reload);
      });
      box.append(text, button);
      win.document.body.append(box);
    };
    if (win.document.body) show();
    else win.document.addEventListener('DOMContentLoaded', show);
  };

  const recover = (failed: string) => {
    if (recovering) return;
    recovering = true;
    const attempts = readAttempts();
    if (attempts.n >= DELAYS_MS.length) {
      giveUp();
      return;
    }
    writeAttempts({ n: attempts.n + 1, t: attempts.t });
    win.setTimeout(() => {
      void refresh([failed, ...shellAssets()]).then(reload);
    }, DELAYS_MS[attempts.n]);
  };

  // Resource load errors do not bubble, but a capturing listener on the window
  // sees them for every element in the document.
  win.addEventListener('error', (event) => {
    const url = elementUrl(event.target);
    if (!url) return;
    if (!shell || shell.includes(url)) recover(url);
    else void refresh([url]);
  }, true);
  // A module script's `load` fires once it and all its imports ran: the shell
  // booted, so the attempt count starts afresh for the next failure. Not while a
  // failure is being handled: the entry also runs beside a missing stylesheet,
  // and clearing the count there would reload forever. Captured on the
  // document: the DOM leaves the window out of a `load` event's path.
  win.document.addEventListener('load', (event) => {
    const target = event.target as Element | null;
    if (!recovering && target && target.tagName === 'SCRIPT' && elementUrl(target)) writeAttempts(null);
  }, true);
  win.addEventListener('vite:preloadError', (event) => {
    const message = String((event as Event & { payload?: { message?: unknown } }).payload?.message ?? '');
    const urls = (message.match(/(?:https?:\/\/[^\s'"]+)?\/assets\/[^\s'"]+/g) ?? [])
      .map((url) => appAsset(url.replace(/[).,;]+$/, '')))
      .filter((url): url is string => url !== null);
    if (urls.length) void refresh(urls);
  });
}
