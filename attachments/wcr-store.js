/* WCR catalogue transport and validation. No site or page IDs are assumed.
 * Local preview: node tools/serve.cjs. Production: native Confluence DC REST.
 * See STORAGE.txt for the interface, setup and concurrency limitations. */
(function (root) {
  'use strict';
  const MAX_BYTES = 2 * 1024 * 1024;
  const MAX_RESOURCES = 2000;
  const EDITABLE = new Set(['shortLabel', 'category', 'description', 'url', 'image', 'type', 'owner', 'cadence', 'metricTags', 'filterNotes', 'shortcuts']);
  const copy = value => JSON.parse(JSON.stringify(value));
  const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
  function fault(message, code = 'invalid_input', status = 400) {
    return Object.assign(new Error(message), { code, status });
  }
  function size(value) { return new TextEncoder().encode(typeof value === 'string' ? value : JSON.stringify(value)).length; }
  function safeTree(value, depth = 0) {
    if (depth > 20) throw fault('The catalogue is nested too deeply.');
    if (typeof value === 'number' && !Number.isFinite(value)) throw fault('Numbers must be finite.');
    if (typeof value === 'string' && (value.length > 20000 || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(value))) throw fault('A text field is invalid or too long.');
    if (value && typeof value === 'object') {
      for (const key of Object.keys(value)) {
        if (['__proto__', 'prototype', 'constructor'].includes(key)) throw fault('The catalogue contains an unsupported field.');
        safeTree(value[key], depth + 1);
      }
    }
  }
  function text(value, field, limit, required = false) {
    if (typeof value !== 'string' || value.length > limit || (required && !value.trim())) throw fault('Enter a valid ' + field + '.');
    return value;
  }
  function list(value, field, limit = 100) {
    if (!Array.isArray(value) || value.length > limit || value.some(item => typeof item !== 'string' || item.length > 20000)) throw fault('Use a valid ' + field + ' list.');
  }
  function validURL(value) {
    if (value === null) return;
    text(value, 'URL', 2048, true);
    let url;
    try { url = new URL(value); } catch (_) { throw fault('Enter an absolute http or https URL.'); }
    if (!/^https?:$/.test(url.protocol) || url.username || url.password || /[\s\\]/.test(value)) throw fault('Use an http or https URL without credentials or spaces.');
  }
  function validImage(value) {
    if (value === undefined || value === null) return;
    if (typeof value !== 'string' || value.length > 160 || value.includes('..') || !/^[a-z0-9][a-z0-9._-]*\.(?:webp|png|jpe?g)$/i.test(value)) throw fault('Use a simple WebP, PNG or JPEG attachment filename of 160 characters or fewer.');
  }
  function portfolioURL(value) {
    text(value, 'Portfolio Monitoring URL', 2048, true);
    // Only this section accepts native relative links; normal resource URLs
    // retain their existing absolute-URL contract.
    if (/^\/confluence\/pages\/viewpage\.action\?pageId=[1-9][0-9]*$/.test(value) && !/\s/.test(value)) return;
    validURL(value);
  }
  function portfolioMonitoring(value) {
    if (!object(value)) throw fault('Portfolio Monitoring must be a valid section.');
    text(value.title, 'Portfolio Monitoring title', 120, true);
    portfolioURL(value.landingUrl);
    if (!Array.isArray(value.items) || value.items.length > 100) throw fault('Portfolio Monitoring must contain at most 100 links.');
    const ids = new Set();
    for (const item of value.items) {
      if (!object(item) || typeof item.id !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,119}$/.test(item.id) || /\s/.test(item.id) || ids.has(item.id)) throw fault('Each Portfolio Monitoring link needs a unique valid ID.');
      ids.add(item.id);
      text(item.title, 'Portfolio Monitoring link title', 240, true);
      text(item.group, 'Portfolio Monitoring group', 120, true);
      portfolioURL(item.url);
      validImage(item.image);
    }
  }
  function resource(value, names, ids, nested = false) {
    if (!object(value) || !/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,119}$/.test(value.id || '') || ids.has(value.id)) throw fault('Each resource needs a unique valid ID.');
    ids.add(value.id);
    text(value.shortLabel, 'resource title', 240, true);
    validURL(value.url);
    validImage(value.image);
    if (value.description !== null && value.description !== undefined) text(value.description, 'description', 4000);
    for (const key of ['sourceLabel', 'sourceLinkText', 'sourceType']) if (value[key] !== undefined) text(value[key], key, 4000);
    for (const key of ['sourceDescription', 'metricTags', 'filterNotes', 'issues']) if (value[key] !== undefined) list(value[key], key);
    if (value.sourceImages !== undefined && (!Array.isArray(value.sourceImages) || value.sourceImages.some(n => !Number.isInteger(n) || n < 1))) throw fault('Source image references are invalid.');
    if (nested) return;
    if (!names.has(value.category)) throw fault('Choose an existing resource category.');
    text(value.type, 'resource type', 120, true);
    if (!object(value.owner)) throw fault('Resource owner details are invalid.');
    list(value.owner.names, 'owner names', 30);
    if (value.owner.team !== null) text(value.owner.team, 'owner team', 500);
    if (value.owner.sourceText !== undefined) text(value.owner.sourceText, 'source owner', 1000);
    if (value.cadence !== null) {
      if (!object(value.cadence)) throw fault('Reporting schedule is invalid.');
      for (const key of ['frequency', 'sourceText', 'timing', 'lag']) if (value.cadence[key] !== null && value.cadence[key] !== undefined) text(value.cadence[key], 'reporting schedule', 500);
    }
    if (!Array.isArray(value.shortcuts) || value.shortcuts.length > 100) throw fault('Resource shortcuts are invalid.');
    value.shortcuts.forEach(item => resource(item, names, ids, true));
  }
  function validateCatalogue(value) {
    if (!object(value) || value.schemaVersion !== 1 || !Number.isSafeInteger(value.revision) || value.revision < 1 || !object(value.metadata)) throw fault('The catalogue format is unsupported.', 'invalid_catalogue');
    safeTree(value);
    if (size(value) > MAX_BYTES) throw fault('The catalogue is larger than 2 MiB.', 'catalogue_too_large', 413);
    if (!Array.isArray(value.categories) || value.categories.length > 50 || !Array.isArray(value.resources) || !Array.isArray(value.trash) || value.resources.length + value.trash.length > MAX_RESOURCES) throw fault('The catalogue collections are invalid.', 'invalid_catalogue');
    const names = new Set(), categoryIds = new Set(), ids = new Set();
    for (const category of value.categories) {
      if (!object(category)) throw fault('A catalogue category is invalid.');
      text(category.id, 'category ID', 120, true); text(category.name, 'category name', 120, true);
      if (names.has(category.name) || categoryIds.has(category.id)) throw fault('Category IDs and names must be unique.');
      names.add(category.name); categoryIds.add(category.id);
    }
    value.resources.forEach(item => resource(item, names, ids));
    for (const entry of value.trash) {
      if (!object(entry) || !Number.isSafeInteger(entry.index) || entry.index < 0 || !Number.isFinite(Date.parse(entry.deletedAt))) throw fault('A deleted resource is invalid.');
      resource(entry.resource, names, ids);
    }
    if (Object.hasOwn(value, 'portfolioMonitoring')) portfolioMonitoring(value.portfolioMonitoring);
    return value;
  }
  function defaults(input) {
    return Object.assign({ description: '', sourceLabel: '', sourceLinkText: '', sourceDescription: [], type: 'Dashboard', sourceType: '', owner: { names: [], team: null, sourceText: '' }, cadence: null, metricTags: [], filterNotes: [], url: null, image: null, urlStatus: 'user_supplied_unverified', sourceImages: [], issues: [], shortcuts: [] }, copy(input));
  }
  function operationKey(operation) {
    const op = copy(operation); delete op.operationId;
    return stable(op);
  }
  function stable(value) {
    if (Array.isArray(value)) return '[' + value.map(stable).join(',') + ']';
    if (object(value)) return '{' + Object.keys(value).sort().map(key => JSON.stringify(key) + ':' + stable(value[key])).join(',') + '}';
    return JSON.stringify(value);
  }
  function applyMutation(current, operation, now = new Date().toISOString()) {
    validateCatalogue(current); safeTree(operation);
    if (!object(operation) || !['create', 'update', 'delete', 'restore'].includes(operation.type) || !Number.isSafeInteger(operation.expectedRevision)) throw fault('Choose a valid catalogue operation and revision.');
    if (size(operation) > 128 * 1024) throw fault('This resource change is too large.', 'payload_too_large', 413);
    if (!/^[a-zA-Z0-9_-]{8,120}$/.test(operation.operationId || '')) throw fault('The save operation ID is missing or invalid.');
    const key = operationKey(operation);
    if (current.lastMutation?.operationId === operation.operationId) {
      if (current.lastMutation.request !== key) throw fault('This operation ID was already used for a different change.', 'revision_conflict', 409);
      return copy(current);
    }
    if (operation.expectedRevision !== current.revision) throw fault('The catalogue changed. Reload the latest version before saving again.', 'revision_conflict', 409);
    if (current.revision === Number.MAX_SAFE_INTEGER) throw fault('The catalogue revision limit has been reached.');
    const next = copy(current);
    const index = next.resources.findIndex(item => item.id === operation.id);
    if (operation.type === 'create') {
      if (!object(operation.resource)) throw fault('Enter the resource details.');
      const item = defaults(operation.resource);
      // Only source transcriptions carry snapshots; the editor cannot manufacture source provenance.
      for (const key of ['sourceSnapshot', 'sourceImages', 'sourceDescription', 'sourceLabel', 'sourceLinkText', 'sourceType']) delete item[key];
      item.sourceImages = []; item.sourceDescription = []; item.sourceLabel = ''; item.sourceLinkText = ''; item.sourceType = '';
      item.createdAt = now; item.updatedAt = now;
      item.urlStatus = item.url ? 'user_supplied_unverified' : 'target_not_visible';
      next.resources.push(item);
    } else if (operation.type === 'update') {
      if (index < 0) throw fault('This resource no longer exists.', 'not_found', 404);
      if (!object(operation.patch) || !Object.keys(operation.patch).length) throw fault('Enter the resource changes.');
      if (Object.keys(operation.patch).some(key => !EDITABLE.has(key))) throw fault('The change includes a protected source field.');
      const before = next.resources[index];
      const patch = copy(operation.patch);
      if (patch.owner && object(patch.owner)) patch.owner = Object.assign({}, before.owner, patch.owner, { sourceText: before.owner.sourceText || '' });
      next.resources[index] = Object.assign({}, before, patch, { updatedAt: now });
      if (Object.hasOwn(patch, 'url') && patch.url !== before.url) next.resources[index].urlStatus = patch.url ? 'user_supplied_unverified' : 'target_not_visible';
    } else if (operation.type === 'delete') {
      if (index < 0) throw fault('This resource no longer exists.', 'not_found', 404);
      const removed = next.resources.splice(index, 1)[0];
      next.trash.push({ resource: removed, index, deletedAt: now });
    } else {
      const deleted = next.trash.findIndex(item => item.resource.id === operation.id);
      if (deleted < 0) throw fault('This deleted resource is no longer available.', 'not_found', 404);
      const entry = next.trash.splice(deleted, 1)[0];
      next.resources.splice(Math.min(entry.index, next.resources.length), 0, entry.resource);
    }
    next.revision += 1;
    next.lastMutation = { operationId: operation.operationId, request: key, revision: next.revision, savedAt: now };
    next.categories.forEach(category => { category.resourceCount = next.resources.filter(item => item.category === category.name).length; });
    // metadata.counts remains the original screenshot inventory; these are current runtime counts.
    next.currentCounts = { resources: next.resources.length, shortcuts: next.resources.reduce((sum, item) => sum + item.shortcuts.length, 0), deletedResources: next.trash.length };
    return validateCatalogue(next);
  }
  function createStore(config = {}, dependencies = {}) {
    const fetcher = dependencies.fetch || root.fetch?.bind(root);
    const location = dependencies.location || root.location;
    const crypto = dependencies.crypto || root.crypto;
    const now = dependencies.now || Date.now;
    const timeoutMs = dependencies.timeoutMs || 15000;
    if (!fetcher || !location?.origin || !/^https?:\/\//.test(location.origin)) throw fault('Open WCR through its local server or configured Confluence page.', 'configuration_required');
    const token = () => {
      if (!crypto?.getRandomValues) throw fault('This browser cannot create a save identifier.', 'unavailable');
      return Array.from(crypto.getRandomValues(new Uint8Array(16)), byte => byte.toString(16).padStart(2, '0')).join('');
    };
    async function boundedText(response) {
      if (!response.body?.getReader) {
        const raw = await response.text();
        if (size(raw) > MAX_BYTES) throw fault('The catalogue response is too large.', 'invalid_response');
        return raw;
      }
      const reader = response.body.getReader(), decoder = new TextDecoder();
      let total = 0, raw = '';
      try {
        while (true) {
          const item = await reader.read();
          if (item.done) break;
          total += item.value.byteLength;
          if (total > MAX_BYTES) { await reader.cancel(); throw fault('The catalogue response is too large.', 'invalid_response'); }
          raw += decoder.decode(item.value, { stream: true });
        }
        return raw + decoder.decode();
      } finally { reader.releaseLock(); }
    }
    async function request(path, options = {}) {
      const url = new URL(path, location.origin);
      if (url.origin !== location.origin) throw fault('Catalogue requests must stay on the current site.', 'invalid_scope');
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      let dispatched = false;
      try {
        dispatched = true;
        const response = await fetcher(url.href, { method: options.method || 'GET', credentials: 'same-origin', cache: 'no-store', redirect: 'error', signal: controller.signal,
          headers: Object.assign({ Accept: 'application/json' }, options.form ? { 'X-Atlassian-Token': 'nocheck' } : options.body ? { 'Content-Type': 'application/json' } : {}),
          body: options.form || (options.body ? JSON.stringify(options.body) : undefined) });
        if (response.url && new URL(response.url).origin !== location.origin) throw fault('An unexpected response location was returned.', 'invalid_scope');
        if (response.status === 404 && options.missing) return null;
        const declared = Number(response.headers.get('content-length'));
        if (declared > MAX_BYTES) throw fault('The catalogue response is too large.', 'invalid_response');
        const raw = await boundedText(response);
        let body;
        try { body = JSON.parse(raw); } catch (_) { if (response.ok) throw fault('The server returned unreadable catalogue data.', 'invalid_response'); }
        if (!response.ok) throw fault(body?.error?.message || (response.status === 403 || response.status === 401 ? 'The current account cannot save or read this catalogue.' : response.status === 409 ? 'The catalogue changed. Reload and retry.' : 'The catalogue request failed.'), body?.error?.code || (response.status === 409 ? 'revision_conflict' : 'http_error'), response.status);
        return body;
      } catch (error) {
        if (!error.code) error = fault(controller.signal.aborted ? 'The catalogue request timed out.' : 'The catalogue server could not be reached.', controller.signal.aborted ? 'timeout' : 'network_error', 0);
        error.dispatched = dispatched;
        throw error;
      } finally { clearTimeout(timer); }
    }
    let adapter;
    if (config.adapter === 'local') {
      const endpoint = config.endpoint || '/api/wcr/catalogue';
      if (!/^\/[a-zA-Z0-9_/-]+$/.test(endpoint)) throw fault('Configure a same-origin local catalogue endpoint.', 'configuration_required');
      adapter = { load: async () => validateCatalogue(await request(endpoint)), mutate: async operation => validateCatalogue(await request(endpoint, { method: 'POST', body: operation })) };
    } else if (config.adapter === 'confluence') {
      adapter = confluenceAdapter(config, { request, crypto, now, token });
    } else throw fault('Configure the WCR catalogue storage adapter.', 'configuration_required');
    let busy = false, pending = null;
    async function mutate(input) {
      if (busy) throw fault('A catalogue change is already being saved.', 'write_busy', 409);
      busy = true;
      try {
        safeTree(input);
        const key = operationKey(input);
        if (pending && pending.key !== key) throw fault('Reload to check the previous uncertain save before making another change.', 'save_uncertain', 409);
        const operation = pending?.operation || copy(input);
        operation.operationId ||= token();
        if (operation.type === 'create' && operation.resource && !operation.resource.id) operation.resource.id = 'resource-' + token();
        pending = { key, operation };
        try { const result = await adapter.mutate(operation); pending = null; return result; }
        catch (error) {
          if (['network_error', 'timeout', 'save_uncertain', 'invalid_response'].includes(error.code) || error.status >= 500) {
            try { const current = await adapter.load(); if (current.lastMutation?.operationId === operation.operationId) { pending = null; return current; } } catch (_) { /* Keep the uncertain operation for explicit retry. */ }
          } else pending = null;
          throw error;
        }
      } finally { busy = false; }
    }
    async function load() {
      const current = await adapter.load();
      if (pending && current.lastMutation?.operationId === pending.operation.operationId) pending = null;
      return current;
    }
    return Object.freeze({ load, mutate });
  }

  function confluenceAdapter(config, env) {
    const context = config.basePath ?? '/confluence';
    const pageId = String(config.attachmentPageId || '');
    const landingPageId = String(config.landingPageId || '');
    const configuredSpace = config.spaceKey ?? '';
    const filename = config.fileName || 'wcr-resources.json';
    const validId = value => /^[1-9]\d{0,19}$/.test(value);
    const validSpace = value => typeof value === 'string' && /^[a-zA-Z0-9_-]{1,100}$/.test(value);
    if (!(context === '' || /^\/[a-zA-Z0-9_-]+(?:\/[a-zA-Z0-9_-]+)*$/.test(context)) || !validId(pageId) || (landingPageId && !validId(landingPageId)) || (configuredSpace !== '' && !validSpace(configuredSpace)) || (!landingPageId && !validSpace(configuredSpace)) || filename !== 'wcr-resources.json') throw fault('Configure the WCR attachment page and either its landing page or verified space key before using shared storage.', 'configuration_required');
    const base = context + '/rest/api/content/' + pageId;
    const lockKey = 'wcr-catalogue-write-v1';
    const property = base + '/property/' + lockKey;
    const { request, crypto, now, token } = env;
    async function verify() {
      let expectedSpace = configuredSpace;
      if (landingPageId) {
        const landing = await request(context + '/rest/api/content/' + landingPageId + '?expand=space');
        if (String(landing?.id) !== landingPageId || landing.type !== 'page' || landing.status !== 'current' || !validSpace(landing.space?.key)) throw fault('The configured WCR landing page could not be verified.', 'invalid_scope');
        if (configuredSpace && landing.space.key !== configuredSpace) throw fault('The WCR landing page does not match the configured space key.', 'invalid_scope');
        expectedSpace = landing.space.key;
      }
      const page = await request(base + '?expand=space');
      if (String(page?.id) !== pageId || page.type !== 'page' || page.status !== 'current' || page.space?.key !== expectedSpace) throw fault('The configured attachment page is outside the verified WCR landing-page space.', 'invalid_scope');
    }
    async function snapshot() {
      const response = await request(base + '/child/attachment?' + new URLSearchParams({ filename, expand: 'container,version', limit: '2' }));
      if (!Array.isArray(response?.results) || response.results.length > 1 || response._links?.next) throw fault('The catalogue attachment could not be uniquely identified.', 'invalid_response');
      if (!response.results.length) throw fault('Upload the initial wcr-resources.json to the configured attachment page.', 'catalogue_missing', 404);
      const attachment = response.results[0];
      if (!/^[1-9]\d*$/.test(String(attachment.id)) || attachment.type !== 'attachment' || attachment.status !== 'current' || attachment.title !== filename || String(attachment.container?.id) !== pageId || !Number.isSafeInteger(attachment.version?.number)) throw fault('The catalogue attachment is outside the configured page.', 'invalid_scope');
      const value = validateCatalogue(await request(context + '/download/attachments/' + pageId + '/' + filename + '?' + new URLSearchParams({ version: attachment.version.number, api: 'v2' })));
      return { value, attachment };
    }
    async function digest(value) {
      if (!crypto?.subtle) throw fault('A secure browser context is required for shared catalogue saves.', 'unavailable');
      const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(stable(value)));
      return Array.from(new Uint8Array(bytes), byte => byte.toString(16).padStart(2, '0')).join('');
    }
    function validateLock(record) {
      if (record?.key !== lockKey || !Number.isSafeInteger(record.version?.number) || record.version.number < 1 || record.value?.schema !== 1 || !['idle', 'preparing', 'committing'].includes(record.value.phase)) throw fault('The write coordinator is invalid.', 'invalid_response');
      if (record.value.phase !== 'idle' && (!/^[a-f0-9]{32}$/.test(record.value.owner || '') || !Number.isSafeInteger(record.value.expiresAt))) throw fault('The write coordinator is invalid.', 'invalid_response');
      if (record.value.phase === 'committing' && (!/^[a-f0-9]{64}$/.test(record.value.digest || '') || !Number.isSafeInteger(record.value.revision) || !record.value.operationId)) throw fault('The pending catalogue save is invalid.', 'invalid_response');
      return record;
    }
    async function readLock() { const record = await request(property + '?expand=version', { missing: true }); return record ? validateLock(record) : null; }
    async function writeLock(previous, value) {
      const version = previous ? previous.version.number + 1 : 1;
      const body = { key: lockKey, value };
      if (previous) body.version = { number: version };
      const record = validateLock(await request(previous ? property : base + '/property', { method: previous ? 'PUT' : 'POST', body }));
      if (record.version.number !== version || stable(record.value) !== stable(value)) throw fault('The write coordinator returned a different revision.', 'invalid_response');
      return record;
    }
    async function release(lock) { try { await writeLock(lock, { schema: 1, phase: 'idle' }); } catch (_) { /* A later writer reconciles the exact committed hash. */ } }
    const uncertain = () => fault('The previous save has not been confirmed. Retry to check it; another write will not be sent until the outcome is known.', 'save_uncertain', 409);
    async function reconcile(record) {
      const current = await snapshot();
      if (current.value.revision !== record.value.revision || await digest(current.value) !== record.value.digest) throw uncertain();
      await writeLock(record, { schema: 1, phase: 'idle' });
      return current.value;
    }
    async function acquire() {
      for (let attempt = 0; attempt < 4; attempt++) {
        const previous = await readLock();
        if (previous?.value.phase === 'committing') {
          try { await reconcile(previous); } catch (error) { if (error.status === 409 && error.code !== 'save_uncertain') continue; throw error; }
          continue;
        }
        if (previous?.value.phase === 'preparing' && previous.value.expiresAt > now()) throw fault('Another catalogue change is being saved. Try again shortly.', 'write_busy', 409);
        try { return await writeLock(previous, { schema: 1, phase: 'preparing', owner: token(), expiresAt: now() + 60000 }); }
        catch (error) { if (error.status === 409) continue; if (!previous && error.status === 400 && await readLock()) continue; throw error; }
      }
      throw fault('The catalogue is busy. Try again shortly.', 'write_busy', 409);
    }
    async function abandonUndispatched(owner) {
      for (let i = 0; i < 3; i++) {
        try {
          const observed = await readLock();
          if (!observed || observed.value.phase === 'idle' || observed.value.owner !== owner) return true;
          await writeLock(observed, { schema: 1, phase: 'idle' }); return true;
        } catch (error) { if (error.status !== 409) return false; }
      }
      return false;
    }
    async function load() { await verify(); return (await snapshot()).value; }
    async function mutate(operation) {
      await verify();
      let lease = await acquire(), committing = false, dispatched = false;
      try {
        const current = await snapshot();
        const next = applyMutation(current.value, operation);
        if (next.revision === current.value.revision) { await release(lease); lease = null; return next; }
        if (lease.value.expiresAt <= now()) throw fault('The save took too long to prepare. Retry.', 'write_busy', 409);
        const marker = { schema: 1, phase: 'committing', owner: lease.value.owner, expiresAt: 0, revision: next.revision, digest: await digest(next), operationId: operation.operationId };
        // Never expire a dispatched upload: its response can be lost while Confluence still commits it.
        committing = true;
        try { lease = await writeLock(lease, marker); }
        catch (error) {
          if (error.status >= 400 && error.status < 500) { committing = false; throw error; }
          const observed = await readLock();
          if (!observed || stable(observed.value) !== stable(marker)) throw error;
          lease = observed;
        }
        const form = new FormData();
        form.append('file', new Blob([JSON.stringify(next, null, 2) + '\n'], { type: 'application/json' }), filename);
        form.append('minorEdit', 'true'); form.append('comment', 'WCR catalogue ' + operation.type);
        dispatched = true;
        try { await request(base + '/child/attachment/' + current.attachment.id + '/data', { method: 'POST', form }); }
        catch (error) { if (error.status >= 400 && error.status < 500) { committing = false; throw error; } throw uncertain(); }
        const confirmed = await snapshot();
        if (confirmed.value.revision !== next.revision || await digest(confirmed.value) !== marker.digest) throw uncertain();
        await release(lease); lease = null;
        return confirmed.value;
      } catch (error) {
        if (committing && !dispatched && lease && await abandonUndispatched(lease.value.owner)) { committing = false; lease = null; }
        if (committing && error.code !== 'save_uncertain') throw uncertain();
        throw error;
      } finally { if (lease && !committing) await release(lease); }
    }
    return { load, mutate };
  }
  const api = Object.freeze({ createStore, validateCatalogue, applyMutation, MAX_BYTES });
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.WCRStore = api;
})(typeof window !== 'undefined' ? window : globalThis);
