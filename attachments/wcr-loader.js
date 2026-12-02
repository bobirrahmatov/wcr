/* WCR native Data Center bootstrap. Generated delivery inherits host fonts. */
(function (w, d) {
  'use strict';
  const trigger = d.currentScript;
  if (!trigger) return;
  if (w.WCRDeploymentLoader) { w.WCRDeploymentLoader.mount(trigger); return; }
  const release = '1ee3c9f2ef07', timeoutMs = 15000;
  const assets = new Map();
  let running = false, mounted = false, originalRoot = null;

  function failure(message) { return new Error(message); }
  function nativeMeta(name) {
    const meta = d.querySelector('meta[name="ajs-' + name + '"]')?.content;
    if (meta) return String(meta);
    try { return String(w.AJS?.Meta?.get(name) || ''); } catch (_) { return ''; }
  }
  function sameOrigin(value) {
    const url = new URL(value, w.location.href);
    if (!/^https?:$/.test(url.protocol) || url.origin !== w.location.origin || url.username || url.password || url.hash) throw failure('WCR assets must use this Confluence site.');
    return url;
  }
  function showError(message) {
    d.querySelectorAll('[data-wcr-loader-status]').forEach(status => {
      status.hidden = false; status.setAttribute('role', 'alert'); status.replaceChildren();
      const text = d.createElement('span'); text.textContent = 'WCR could not start. ' + message + ' ';
      const retry = d.createElement('button'); retry.type = 'button'; retry.textContent = 'Retry';
      retry.addEventListener('click', () => mount(trigger)); status.append(text, retry);
    });
  }
  function loadAsset(url, kind, ready) {
    const key = kind + ':' + url;
    if (ready?.()) return Promise.resolve();
    if (assets.has(key)) return assets.get(key);
    const promise = new Promise((resolve, reject) => {
      const node = d.createElement(kind === 'css' ? 'link' : 'script');
      let done = false;
      const timer = w.setTimeout(() => finish(failure('Loading ' + new URL(url).pathname.split('/').pop() + ' timed out.')), timeoutMs);
      function finish(error) {
        if (done) return; done = true; w.clearTimeout(timer); node.onload = node.onerror = null;
        if (error) { node.remove(); reject(error); } else resolve();
      }
      node.onload = () => finish(ready && !ready() ? failure('A WCR file loaded without initializing its runtime. Replace the matching deployment files and retry.') : null);
      node.onerror = () => finish(failure('A WCR file could not load. Check the attachment upload and access.'));
      if (kind === 'css') { node.rel = 'stylesheet'; node.href = url; }
      else { node.src = url; node.async = true; }
      node.dataset.wcrAsset = kind; d.head.append(node);
    });
    assets.set(key, promise);
    promise.catch(() => { if (assets.get(key) === promise) assets.delete(key); });
    return promise;
  }
  async function getPage(basePath, pageId) {
    const controller = new AbortController();
    const timer = w.setTimeout(() => controller.abort(), timeoutMs);
    try {
      const url = sameOrigin(basePath + '/rest/api/content/' + encodeURIComponent(pageId) + '?expand=space');
      const response = await w.fetch(url.href, { credentials: 'same-origin', headers: { Accept: 'application/json' }, signal: controller.signal, redirect: 'error' });
      if (!response.ok) throw failure('The configured WCR landing page could not be verified (' + response.status + ').');
      const page = await response.json();
      if (String(page?.id) !== pageId || page.type !== 'page' || page.status !== 'current' || typeof page.space?.key !== 'string' || !page.space.key.trim() || page.space.key.length > 100) throw failure('The configured WCR landing page returned an invalid identity or space.');
      return page;
    } catch (error) {
      if (error.name === 'AbortError') throw failure('Verifying the WCR landing page timed out.');
      throw error;
    } finally { w.clearTimeout(timer); }
  }
  async function guard(config, source) {
    if (config?.adapter !== 'confluence') throw failure('Native WCR requires the Confluence storage adapter. Local preview endpoints are not allowed.');
    const context = config.basePath ?? '/confluence', id = String(config.attachmentPageId || ''), landingId = String(config.landingPageId || '');
    if (!(context === '' || /^\/[a-zA-Z0-9_-]+(?:\/[a-zA-Z0-9_-]+)*$/.test(context)) || !/^[1-9]\d{0,19}$/.test(id) || !/^[1-9]\d{0,19}$/.test(landingId) || (config.spaceKey != null && (typeof config.spaceKey !== 'string' || (config.spaceKey && !/^[a-zA-Z0-9_-]{1,100}$/.test(config.spaceKey))))) throw failure('Set the verified WCR landing and attachment page IDs in wcr-config.js, then reload the page.');
    if (source.pathname !== context + '/download/attachments/' + id + '/wcr-loader.js') throw failure('The macro loader and configured WCR attachment page do not match.');
    if (w.top !== w.self || !w.location.pathname.startsWith(context + '/') || /(?:editpage|createpage|createblogpost|viewpagehistory|diffpages|viewpreviousversions|preview|spacepermissions)\.action$/i.test(w.location.pathname) || /\/(?:admin|plugins\/servlet\/admin|spaces\/permissions)(?:\/|$)/i.test(w.location.pathname) || /[?&](?:pageVersion|preview)=/.test(w.location.search) || d.querySelector('#editpageform,#createpageform,#content-editor,body.contenteditor')) throw failure('Open WCR on its native Confluence reader page.');
    const queryId = new URL(w.location.href).searchParams.get('pageId');
    const route = w.location.pathname.match(/\/spaces\/([^/]+)\/pages\/([1-9]\d*)(?:\/|$)/);
    const identities = [nativeMeta('page-id'), queryId, route?.[2]].filter(Boolean);
    if (!identities.length) throw failure('The current page identity cannot be verified. Open the configured WCR landing page.');
    if (identities.some(pageId => !/^[1-9]\d{0,19}$/.test(pageId) || pageId !== landingId)) throw failure('Install this resource catalogue only on the configured WCR landing page.');
    const landing = await getPage(context, landingId), expectedSpace = landing.space.key;
    if (config.spaceKey && config.spaceKey !== expectedSpace) throw failure('The configured space key does not match the verified WCR landing page.');
    const hostSpace = nativeMeta('space-key');
    if ((hostSpace && hostSpace !== expectedSpace) || (route && decodeURIComponent(route[1]) !== expectedSpace)) throw failure('This page is outside the verified WCR landing space.');
    return sameOrigin(context + '/download/attachments/' + id + '/').href;
  }
  async function mount(script) {
    if (running) return;
    const roots = [...d.querySelectorAll('#wcr[data-wcr-deployment]')];
    if (roots.length !== 1) { showError('Install exactly one WCR Resources macro on this page.'); return; }
    if (mounted) return;
    running = true;
    let root = roots[0];
    if (!originalRoot) originalRoot = root.cloneNode(true);
    try {
      const source = sameOrigin(script.src);
      if (!source.pathname.endsWith('/wcr-loader.js')) throw failure('The WCR loader URL is invalid.');
      const configURL = sameOrigin(new URL('wcr-config.js', source).href);
      await loadAsset(configURL.href + '?wcr=' + release, 'js', () => !!w.WCR_CONFIG);
      const base = await guard(w.WCR_CONFIG, source);
      // Discard any partial initialization only after the native scope is verified.
      if (root.dataset.wcrInitialized && !root.dataset.wcrRuntimeReady) {
        const fresh = originalRoot.cloneNode(true); root.replaceWith(fresh); root = fresh;
      }
      // Cards resolve only from this already-verified native attachment page.
      root.dataset.mediaBase = base;
      root.dataset.mediaRevision = release;
      await Promise.all([
        loadAsset(sameOrigin(base + 'wcr-ui.css?wcr=' + release).href, 'css'),
        loadAsset(sameOrigin(base + 'wcr-store.js?wcr=' + release).href, 'js', () => typeof w.WCRStore?.createStore === 'function'),
        loadAsset(sameOrigin(base + 'wcr-media.js?wcr=' + release).href, 'js', () => !!w.WCR_MEDIA?.resources && !!w.WCR_MEDIA?.categories)
      ]);
      const banner = root.querySelector('[data-wcr-banner]');
      if (banner) {
        banner.src = sameOrigin(base + 'wcr-banner.webp').href;
        banner.addEventListener('error', () => { banner.hidden = true; }, { once: true });
      }
      await loadAsset(sameOrigin(base + 'wcr-ui.js?wcr=' + release).href, 'js', () => root.dataset.wcrRuntimeReady === 'true');
      root.hidden = false; mounted = true;
      d.querySelectorAll('[data-wcr-loader-status]').forEach(status => { status.hidden = true; status.replaceChildren(); });
    } catch (error) {
      root.hidden = true;
      showError(error?.message || 'Check the WCR configuration and attachment access.');
    } finally { running = false; }
  }
  w.WCRDeploymentLoader = Object.freeze({ mount });
  mount(trigger);
})(window, document);
