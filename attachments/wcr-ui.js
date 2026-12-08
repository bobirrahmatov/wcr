(function () {
'use strict';
const root = document.getElementById('wcr');
if (!root || root.dataset.wcrInitialized) return;
root.dataset.wcrInitialized = 'true';
const $ = id => root.querySelector('#' + id);
let catalogue = null, store = null, activeCategory = '', busy = false;
let formResource = null, formRevision = null, deleteResource = null, deleteRevision = null;
let unresolved = null, toastTimer, openActionsId = null;
function el(tag, cls, text) {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text !== undefined) node.textContent = text;
  return node;
}
function icon(path) {
  const node = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  node.setAttribute('viewBox', '0 0 24 24');
  node.setAttribute('aria-hidden', 'true');
  node.innerHTML = path; // Constant, authored SVG paths only.
  return node;
}
function button(label, fn, cls = 'btn small') {
  const node = el('button', cls, label);
  node.type = 'button'; node.addEventListener('click', fn);
  return node;
}
function safeDestination(value) {
  if (typeof value !== 'string' || /[\s\\]/.test(value)) return null;
  try {
    const url = new URL(value);
    return /^https?:$/.test(url.protocol) && !url.username && !url.password ? url.href : null;
  } catch (_) { return null; }
}
function destinationLink(resource, className = 'details-action') {
  const href = safeDestination(resource.url);
  if (!href) return null;
  const link = el('a', className, 'Open dashboard');
  link.href = href; link.target = '_blank'; link.rel = 'noopener noreferrer';
  link.setAttribute('aria-label', 'Open ' + resource.shortLabel + ' dashboard in a new tab');
  link.append(icon('<path d="M7 17 17 7M7 7h10v10"/>'));
  return link;
}
function cadence(resource) { return resource.cadence?.sourceText || ''; }
function note(message) {
  $('status').textContent = message;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { $('status').textContent = ''; }, 5000);
}
function message(text, label, action) {
  const target = $('catalogue-message');
  target.replaceChildren(); target.hidden = !text;
  if (text) target.append(document.createTextNode(text));
  if (label) target.append(button(label, action, 'btn secondary small'));
}
function syncDisabled() {
  root.querySelectorAll('[data-mutation]').forEach(node => { node.disabled = busy || !!unresolved; });
  $('resource-form').querySelectorAll('input,textarea,button').forEach(node => {
    node.disabled = busy || (!!unresolved && !node.hasAttribute('data-close') && node.id !== 'form-recovery');
  });
  $('confirm-delete').disabled = busy || !!unresolved;
  root.querySelectorAll('[data-close]').forEach(node => { node.disabled = busy; });
  $('grid').setAttribute('aria-busy', String(busy));
}
function setBusy(value) { busy = value; syncDisabled(); }
function focusKey(node) {
  if (!node?.closest('#wcr')) return null;
  if (node.id) return { id: node.id };
  if (node.dataset.category !== undefined) return { category: node.dataset.category };
  const card = node.closest('[data-resource-id]');
  return card && node.dataset.control ? { resource: card.dataset.resourceId, control: node.dataset.control } : null;
}
function restoreFocus(key) {
  if (!key) return;
  if (key.id) { $(key.id)?.focus(); return; }
  if (key.category !== undefined) {
    [...$('filters').querySelectorAll('button')].find(node => node.dataset.category === key.category)?.focus(); return;
  }
  const card = [...$('grid').querySelectorAll('[data-resource-id]')].find(node => node.dataset.resourceId === key.resource);
  [...(card?.querySelectorAll('[data-control]') || [])].find(node => node.dataset.control === key.control)?.focus();
}
function matches(resource, query) {
  const text = [resource.shortLabel, resource.sourceLabel, resource.sourceLinkText, resource.category, resource.description, ...(resource.metricTags || []),
    ...(resource.owner?.names || []), resource.owner?.team, ...(resource.shortcuts || []).map(item => item.shortLabel)].join(' ').toLowerCase();
  return query.split(/\s+/).filter(Boolean).every(token => text.includes(token));
}
function cardMedia(resource) {
  const media = window.WCR_MEDIA || {};
  const valid = file => typeof file === 'string' && file.length <= 160 && !file.includes('..') && /^[a-zA-Z0-9][a-zA-Z0-9._-]*\.(webp|png|jpe?g)$/i.test(file);
  const pool = [...new Set(Object.values(media.resources || {}).map(item => item?.file).filter(valid))].sort();
  let hash = 0;
  for (const char of resource.id) hash = (Math.imul(hash, 31) + char.charCodeAt(0)) >>> 0;
  const files = [...new Set([resource.image, media.resources?.[resource.id]?.file, media.categories?.[resource.category]?.file, pool[hash % pool.length], 'wcr-card-01.webp'].filter(valid))];
  try {
    const base = new URL(root.dataset.mediaBase || 'assets/', window.location.href);
    if (base.origin !== window.location.origin || !/^https?:$/.test(base.protocol) || base.username || base.password) return [];
    return files.map(file => {
      const url = new URL(file, base);
      if (url.origin !== base.origin || !url.pathname.startsWith(base.pathname)) return null;
      if (root.dataset.mediaRevision) url.searchParams.set('wcr', root.dataset.mediaRevision);
      return url.href;
    }).filter(Boolean);
  } catch (_) { return []; }
}
function setCardActions(id, open, restore = false) {
  openActionsId = open ? id : null;
  $('grid').querySelectorAll('[data-resource-id]').forEach(card => {
    const expanded = card.dataset.resourceId === openActionsId;
    card.classList.toggle('actions-open', expanded);
    card.querySelector('.card-menu-toggle')?.setAttribute('aria-expanded', String(expanded));
  });
  if (restore) [...$('grid').querySelectorAll('[data-resource-id]')].find(card => card.dataset.resourceId === id)?.querySelector('.card-menu-toggle')?.focus();
}
// PAL destinations stay separate from the WCR catalogue and its edit controls.
let portfolioSignature = null, portfolioTarget = null;
function portfolioDestination(value) {
  if (typeof value !== 'string' || /[\s\\]/.test(value)) return null;
  if (typeof value === 'string' && /^\/confluence\/pages\/viewpage\.action\?pageId=[1-9][0-9]*$/.test(value)) return value;
  return safeDestination(value);
}
function updatePortfolioPosition() {
  const track = $('portfolio-track'), cards = [...track.children];
  if (!cards.length) return;
  const left = track.scrollLeft, max = Math.max(0, track.scrollWidth - track.clientWidth);
  $('portfolio-prev').disabled = left <= 2;
  $('portfolio-next').disabled = left >= max - 2;
  if (portfolioTarget !== null && Math.abs(left - portfolioTarget) <= 2) portfolioTarget = null;
  const bounds = track.getBoundingClientRect();
  const visible = cards.map((card, index) => ({ index, rect: card.getBoundingClientRect() }))
    .filter(({ rect }) => rect.left + rect.width / 2 >= bounds.left && rect.left + rect.width / 2 <= bounds.right);
  const first = visible[0]?.index ?? 0, last = visible.at(-1)?.index ?? first;
  $('portfolio-position').textContent = (first === last ? String(first + 1) : (first + 1) + '–' + (last + 1)) + ' of ' + cards.length;
}
function movePortfolio(direction) {
  const track = $('portfolio-track'), cards = [...track.children];
  if (!cards.length) return;
  const max = Math.max(0, track.scrollWidth - track.clientWidth);
  const left = portfolioTarget ?? track.scrollLeft;
  const start = cards[0].getBoundingClientRect().left;
  const offsets = cards.map(card => card.getBoundingClientRect().left - start);
  let target;
  if (direction === 'start') target = 0;
  else if (direction === 'end') target = max;
  else if (direction > 0) target = offsets.find(offset => offset > left + 2) ?? max;
  else target = offsets.filter(offset => offset < left - 2).at(-1) ?? 0;
  portfolioTarget = Math.max(0, Math.min(max, target));
  const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  track.scrollTo({ left: portfolioTarget, behavior: reduced ? 'instant' : 'smooth' });
}
function renderPortfolio() {
  const section = catalogue.portfolioMonitoring;
  const signature = JSON.stringify(section || null);
  if (signature === portfolioSignature) return;
  portfolioSignature = signature;
  const track = $('portfolio-track');
  track.replaceChildren(); portfolioTarget = null; track.scrollLeft = 0;
  const landing = portfolioDestination(section?.landingUrl);
  const items = (Array.isArray(section?.items) ? section.items : []).filter(item => portfolioDestination(item.url));
  $('portfolio-monitoring').hidden = !landing || !items.length;
  if (!landing || !items.length) return;
  $('portfolio-title').textContent = section.title;
  track.setAttribute('aria-label', section.title + ' dashboards');
  $('portfolio-landing').href = landing;
  $('portfolio-landing').setAttribute('aria-label', 'View PAL landing page in a new tab');
  items.forEach((item, index) => {
    const card = el('a', 'portfolio-card');
    card.href = portfolioDestination(item.url); card.target = '_blank'; card.rel = 'noopener noreferrer';
    card.dataset.portfolioId = item.id;
    card.setAttribute('aria-label', item.title + ' — open dashboard in a new tab');
    const cover = el('div', 'portfolio-cover');
    const sources = cardMedia(item);
    if (sources.length) {
      const image = document.createElement('img');
      image.alt = ''; image.width = 720; image.height = 360; image.loading = index < 3 ? 'eager' : 'lazy'; image.decoding = 'async';
      let sourceIndex = 0;
      image.addEventListener('error', () => {
        sourceIndex += 1;
        if (sourceIndex < sources.length) image.src = sources[sourceIndex];
        else image.remove();
      });
      image.src = sources[0]; cover.append(image);
    }
    const action = el('span', 'portfolio-open', 'Open dashboard');
    action.append(icon('<path d="M7 17 17 7M7 7h10v10"/>'));
    card.append(cover, el('span', 'portfolio-group', item.group), el('h3', '', item.title), action);
    track.append(card);
  });
  updatePortfolioPosition();
}
function render() {
  if (!catalogue) return;
  renderPortfolio();
  const key = focusKey(document.activeElement);
  const resources = catalogue.resources, query = $('search').value.toLowerCase().trim();
  const visible = resources.filter(resource => (!activeCategory || resource.category === activeCategory) && matches(resource, query));
  $('results-title').textContent = activeCategory || (query ? 'Search results' : 'All resources');
  $('results-count').textContent = visible.length + ' resource' + (visible.length === 1 ? '' : 's');
  $('clear-search').hidden = !$('search').value;
  $('filters').replaceChildren();
  [{ name: '', label: 'All resources' }, ...catalogue.categories.map(category => ({ name: category.name, label: category.name }))].forEach(category => {
    const control = button(category.label, () => { activeCategory = category.name; render(); }, 'filter');
    control.dataset.category = category.name;
    control.setAttribute('aria-pressed', String(activeCategory === category.name));
    control.append(el('span', 'count', category.name ? resources.filter(resource => resource.category === category.name).length : resources.length));
    $('filters').append(control);
  });
  $('grid').replaceChildren();
  if (!visible.some(resource => resource.id === openActionsId)) openActionsId = null;
  visible.forEach((resource, index) => {
    const card = el('article', 'resource'); card.dataset.resourceId = resource.id;
    const cover = el('div', 'resource-cover'), controls = el('div', 'card-controls');
    const sources = cardMedia(resource);
    if (sources.length) {
      const image = document.createElement('img');
      image.alt = ''; image.width = 720; image.height = 360; image.loading = index < 3 ? 'eager' : 'lazy'; image.decoding = 'async';
      let sourceIndex = 0;
      image.addEventListener('error', () => {
        sourceIndex += 1;
        if (sourceIndex < sources.length) image.src = sources[sourceIndex];
        else { image.remove(); card.classList.add('no-media'); }
      });
      image.src = sources[0]; cover.append(image);
    } else card.classList.add('no-media');
    controls.id = 'card-actions-' + resource.id;
    controls.setAttribute('role', 'group'); controls.setAttribute('aria-label', 'Actions for ' + resource.shortLabel);
    const toggle = button('', () => setCardActions(resource.id, openActionsId !== resource.id), 'card-menu-toggle');
    toggle.append(icon('<circle cx="5" cy="12" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/>'));
    toggle.dataset.control = 'menu'; toggle.setAttribute('aria-label', 'Card actions for ' + resource.shortLabel);
    toggle.setAttribute('aria-controls', controls.id); toggle.setAttribute('aria-expanded', String(openActionsId === resource.id));
    card.classList.toggle('actions-open', openActionsId === resource.id);
    const edit = button('Edit', () => openForm(resource), 'card-control');
    edit.prepend(icon('<path d="m14 4 6 6M4 20l5-1L20 8l-5-5L4 14z"/>'));
    edit.setAttribute('aria-label', 'Edit ' + resource.shortLabel); edit.dataset.control = 'edit'; edit.dataset.mutation = 'true';
    const remove = button('Delete', () => confirmDelete(resource), 'card-control delete');
    remove.prepend(icon('<path d="M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7m4-7v7"/>'));
    remove.setAttribute('aria-label', 'Delete ' + resource.shortLabel); remove.dataset.control = 'delete'; remove.dataset.mutation = 'true';
    controls.append(edit, remove); cover.append(toggle, controls);
    const body = el('div', 'resource-body');
    const heading = el('h3', '', resource.shortLabel); heading.id = 'title-' + resource.id;
    card.setAttribute('aria-labelledby', heading.id);
    body.append(el('div', 'category-label', resource.category), heading, el('p', 'description', resource.description));
    if (cadence(resource)) {
      const meta = el('div', 'meta'); meta.append(icon('<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>'), document.createTextNode(cadence(resource))); body.append(meta);
    }
    if (resource.shortcuts?.length) {
      const shortcuts = el('div', 'shortcuts');
      resource.shortcuts.forEach(item => {
        const shortcut = button(item.shortLabel, () => showDetails({ ...item, category: resource.category, owner: resource.owner, cadence: resource.cadence, description: 'Shortcut within ' + resource.shortLabel }), 'shortcut');
        shortcut.setAttribute('aria-label', 'View ' + item.shortLabel + ' shortcut details'); shortcut.dataset.control = 'shortcut-' + item.id; shortcuts.append(shortcut);
      }); body.append(shortcuts);
    }
    const footer = el('footer', 'card-footer'), owner = el('div', 'owner');
    owner.append(el('span', 'owner-label', 'Product owner'), el('span', 'owner-name', resource.owner?.names?.filter(Boolean).join(' / ') || 'Not supplied'));
    if (resource.owner?.team) owner.append(el('span', 'owner-team', resource.owner.team));
    const open = destinationLink(resource), actions = el('div', 'card-actions');
    const details = button('View details', () => showDetails(resource), open ? 'details-secondary' : 'details-action');
    details.setAttribute('aria-label', 'View details for ' + resource.shortLabel); details.dataset.control = 'details';
    if (open) { open.classList.add('card-primary-link'); open.dataset.control = 'open'; actions.append(open, details); }
    else { details.classList.add('card-primary-link'); details.append(icon('<path d="M4 12h16m-6-6 6 6-6 6"/>')); actions.append(details, el('span', 'missing-link', 'Link not supplied')); }
    footer.append(owner, actions); body.append(footer); card.append(cover, body); $('grid').append(card);
  });
  if (!visible.length) {
    const empty = el('div', 'empty');
    if (activeCategory === 'Collateral' && !resources.some(resource => resource.category === 'Collateral') && !query) {
      empty.append(el('h3', '', 'Collateral resources'), el('p', '', 'No resources have been added to this section.'));
    } else empty.append(el('h3', '', 'No matching resources'), el('p', '', 'Try another title, metric or owner, or clear the search and filters.'), button('Clear search and filters', () => clearSearch(true), 'btn secondary'));
    $('grid').append(empty);
  }
  syncDisabled(); restoreFocus(key);
}
function clearSearch(resetCategory = false) { $('search').value = ''; if (resetCategory) activeCategory = ''; render(); $('search').focus(); }
async function loadCatalogue() {
  if (busy) return false;
  setBusy(true);
  try {
    if (!window.WCRStore) throw new Error('The catalogue service could not be loaded. Reload this page.');
    store ||= window.WCRStore.createStore(window.WCR_CONFIG || {});
    catalogue = await store.load();
    if ($('storage-context')) $('storage-context').textContent = window.WCR_CONFIG?.adapter === 'local' ? 'Local WCR workspace · Changes are saved to the resource catalogue.' : 'WCR resource catalogue';
    render(); if (!unresolved) message('');
    return true;
  } catch (error) {
    const text = error.code === 'configuration_required' ? 'Open WCR through its configured local server or Confluence page.' : error.message;
    message(text, 'Retry loading', loadCatalogue);
    if (!catalogue) { $('grid').replaceChildren(el('div', 'empty', 'Resources could not be loaded. Your catalogue has not been changed.')); $('results-count').textContent = ''; }
    return false;
  } finally { setBusy(false); }
}
function showDetails(resource) {
  $('details-title').textContent = resource.shortLabel;
  $('details-subtitle').textContent = resource.category + ' · ' + (resource.type || 'Resource');
  const body = $('details-body'); body.replaceChildren();
  const row = (label, value) => { if (value) body.append(el('p', 'detail-label', label), el('div', 'detail-value', value)); };
  row('Purpose', resource.description);
  row('Product owner', [...(resource.owner?.names || []), resource.owner?.team].filter(Boolean).join(' · '));
  row('Reporting cadence', cadence(resource) || 'Not supplied');
  row('Original source title', /^https?:/i.test(resource.sourceLinkText || '') ? resource.sourceLabel : resource.sourceLinkText || resource.sourceLabel);
  body.append(el('p', 'detail-label', 'Destination'), el('code', 'url', resource.url || 'A destination URL has not been supplied.'));
  const supplied = resource.urlStatus === 'user_supplied_unverified';
  body.append(el('p', 'detail-note', resource.url ? (supplied ? 'This destination was entered in the catalogue and has not been tested.' : 'This URL was transcribed from the source image and has not been tested.') : 'A destination URL is required before this resource can be opened.'));
  const open = destinationLink(resource, 'btn secondary details-open');
  if (open) body.append(open);
  if (resource.metricTags?.length) { const tags = el('div'); resource.metricTags.forEach(tag => tags.append(el('span', 'badge', tag))); body.append(tags); }
  if (resource.sourceDescription?.length || resource.filterNotes?.length || resource.issues?.length) {
    const details = el('details'); details.append(el('summary', '', 'View original source notes'));
    const list = el('ul', 'detail-value'); [...(resource.sourceDescription || []), ...(resource.filterNotes || []), ...(resource.issues || [])].forEach(text => list.append(el('li', '', text))); details.append(list); body.append(details);
  }
  $('details-dialog').showModal();
}
function fillForm(resource, category) {
  const form = $('resource-form'); form.reset();
  form.elements.title.value = resource?.shortLabel || '';
  form.elements.url.value = resource?.url || ''; form.elements.url.required = !resource; $('url-required').hidden = !!resource;
  form.elements.description.value = resource?.description || '';
  form.elements.owner.value = resource?.owner?.names?.join(' / ') || '';
  form.elements.team.value = resource?.owner?.team || '';
  form.elements.cadence.value = resource ? cadence(resource) : '';
  $('category-options').replaceChildren();
  catalogue.categories.forEach(item => {
    const label = el('label'), input = document.createElement('input'); input.type = 'radio'; input.name = 'category'; input.value = item.name; input.required = true; input.checked = item.name === (resource?.category || category);
    label.append(input, document.createTextNode(item.name)); $('category-options').append(label);
  });
}
function clearErrors(kind) { $(kind + '-error').textContent = ''; $(kind + '-recovery').hidden = true; $(kind + '-recovery').onclick = null; }
function openForm(resource, category = activeCategory || 'WCR') {
  if (busy || unresolved || !catalogue || !resource) return;
  formResource = resource ? structuredClone(resource) : null; formRevision = catalogue.revision;
  $('form-title').textContent = 'Edit resource';
  $('form-subtitle').textContent = 'Save changes to the resource catalogue.';
  clearErrors('form'); $('form-draft')?.remove(); fillForm(resource, category); $('form-dialog').showModal();
}
function formValues() {
  const values = new FormData($('resource-form'));
  const title = String(values.get('title') || '').trim(), url = String(values.get('url') || '').trim();
  if (!title) throw new Error('Enter a resource title.');
  if (url) { let parsed; try { parsed = new URL(url); } catch (_) { throw new Error('Enter a complete HTTPS URL.'); } if (parsed.protocol !== 'https:' || parsed.username || parsed.password || /[\s\\]/.test(url)) throw new Error('Use an HTTPS URL without credentials or spaces.'); }
  else if (!formResource) throw new Error('Enter a destination URL.');
  return { shortLabel: title, url: url || null, category: values.get('category'), description: String(values.get('description') || '').trim(),
    owner: { names: String(values.get('owner') || '').split('/').map(name => name.trim()).filter(Boolean), team: String(values.get('team') || '').trim() || null },
    cadence: String(values.get('cadence') || '').trim() };
}
function formOperation() {
  const fields = formValues();
  if (!formResource) throw new Error('Choose a resource to edit.');
  const patch = {};
  for (const key of ['shortLabel', 'url', 'category', 'description']) if (fields[key] !== formResource[key]) patch[key] = fields[key];
  if (JSON.stringify(fields.owner.names) !== JSON.stringify(formResource.owner.names) || fields.owner.team !== formResource.owner.team) patch.owner = { ...formResource.owner, ...fields.owner };
  if (fields.cadence !== cadence(formResource)) patch.cadence = fields.cadence ? { sourceText: fields.cadence } : null;
  return Object.keys(patch).length ? { type: 'update', id: formResource.id, patch, expectedRevision: formRevision } : null;
}
async function reloadConflict(kind) {
  const draft = kind === 'form' ? [...new FormData($('resource-form')).entries()] : null;
  const id = formResource?.id;
  if (!(await loadCatalogue())) return;
  clearErrors(kind);
  if (kind === 'form') {
    const current = id ? catalogue.resources.find(resource => resource.id === id) : null;
    if (id && !current) { $('form-save').disabled = true; $('form-error').textContent = 'This resource was deleted. Your draft is retained below.'; }
    else { formResource = current ? structuredClone(current) : null; formRevision = catalogue.revision; fillForm(current, activeCategory || 'WCR'); $('form-subtitle').textContent = 'Latest values loaded. Review them before saving.'; }
    $('form-draft')?.remove(); const details = el('details'); details.id = 'form-draft'; details.open = true; details.append(el('summary', '', 'Your unsaved draft'));
    const list = el('dl', 'detail-value'); draft.forEach(([key, value]) => { list.append(el('dt', '', key), el('dd', '', value)); }); details.append(list); $('form-error').before(details);
  } else if (kind === 'delete') { $('delete-dialog').close(); note('Latest catalogue loaded. Review the resource before deleting it.'); }
}
function mutationError(error, kind, operation, onSuccess) {
  const target = $(kind + '-error'), recovery = $(kind + '-recovery');
  target.textContent = error.message || 'The change could not be saved.';
  recovery.hidden = false;
  if (error.code === 'revision_conflict' || error.code === 'not_found') {
    target.textContent += ' Load the latest catalogue to review the current values.';
    recovery.textContent = 'Load latest catalogue'; recovery.onclick = () => reloadConflict(kind);
  } else if (['save_uncertain', 'network_error', 'timeout', 'invalid_response'].includes(error.code) || error.status >= 500) {
    unresolved = { operation, kind, onSuccess };
    target.textContent = 'The save could not be confirmed. Retry this same change to check its outcome before making another change.';
    recovery.textContent = 'Retry this change'; recovery.onclick = retryPending;
    message('A catalogue change needs to be checked before further edits.', 'Retry this change', retryPending);
  } else { recovery.textContent = 'Try again'; recovery.onclick = () => mutate(operation, kind, onSuccess); }
}
async function retryPending() { if (unresolved && !busy) await mutate(unresolved.operation, unresolved.kind, unresolved.onSuccess); }
async function mutate(operation, kind, onSuccess) {
  if (busy) return;
  clearErrors(kind); setBusy(true);
  const saveButton = kind === 'form' ? $('form-save') : kind === 'delete' ? $('confirm-delete') : null;
  const oldLabel = saveButton?.textContent; if (saveButton) saveButton.textContent = 'Saving…';
  let succeeded = false;
  try {
    catalogue = await store.mutate(operation); unresolved = null; message(''); render(); succeeded = true;
  } catch (error) { mutationError(error, kind, operation, onSuccess); }
  finally { if (saveButton) saveButton.textContent = oldLabel; setBusy(false); }
  if (succeeded) onSuccess();
}
function confirmDelete(resource) {
  if (busy || unresolved) return;
  deleteResource = resource; deleteRevision = catalogue.revision; clearErrors('delete');
  $('delete-name').textContent = resource.shortLabel; $('delete-dialog').showModal();
}
$('resource-form').addEventListener('submit', event => {
  event.preventDefault(); if (busy || unresolved) return;
  try { const operation = formOperation(); if (!operation) { $('form-dialog').close(); note('No changes to save.'); return; }
    mutate(operation, 'form', () => { $('form-dialog').close(); note('Resource updated.'); restoreFocus({ resource: operation.id, control: 'edit' }); });
  } catch (error) { $('form-error').textContent = error.message; }
});
$('confirm-delete').addEventListener('click', () => { if (deleteResource) mutate({ type: 'delete', id: deleteResource.id, expectedRevision: deleteRevision }, 'delete', () => { $('delete-dialog').close(); note('Resource deleted.'); $('results-title').focus(); }); });
$('search').addEventListener('input', render);
$('search-form').addEventListener('submit', event => { event.preventDefault(); render(); });
$('clear-search').addEventListener('click', () => clearSearch());
$('portfolio-prev').addEventListener('click', () => movePortfolio(-1));
$('portfolio-next').addEventListener('click', () => movePortfolio(1));
$('portfolio-track').addEventListener('scroll', updatePortfolioPosition, { passive: true });
$('portfolio-track').addEventListener('scrollend', () => { portfolioTarget = null; updatePortfolioPosition(); });
['pointerdown', 'wheel', 'touchstart'].forEach(type => $('portfolio-track').addEventListener(type, () => { portfolioTarget = null; }, { passive: true }));
$('portfolio-track').addEventListener('keydown', event => {
  const direction = { ArrowLeft: -1, ArrowRight: 1, Home: 'start', End: 'end' }[event.key];
  if (direction === undefined || event.altKey || event.ctrlKey || event.metaKey) return;
  event.preventDefault(); movePortfolio(direction);
});
if (window.ResizeObserver) new ResizeObserver(() => { portfolioTarget = null; updatePortfolioPosition(); }).observe($('portfolio-track'));
else window.addEventListener('resize', updatePortfolioPosition);
root.querySelectorAll('[data-close]').forEach(control => control.addEventListener('click', () => control.closest('dialog').close()));
root.querySelectorAll('dialog').forEach(dialog => dialog.addEventListener('cancel', event => { if (busy) event.preventDefault(); }));
root.addEventListener('keydown', event => {
  if (event.key === 'Escape' && openActionsId && !event.target.closest('dialog')) {
    event.preventDefault(); setCardActions(openActionsId, false, true);
  }
});
root.addEventListener('pointerdown', event => {
  if (!openActionsId || event.target.closest('dialog')) return;
  const card = event.target.closest('[data-resource-id]');
  if (card?.dataset.resourceId !== openActionsId) setCardActions(openActionsId, false);
});
loadCatalogue();

}());

/* The loader checks synchronous setup, while the UI owns catalogue errors. */
if (document.getElementById("wcr")?.dataset.wcrInitialized === "true") document.getElementById("wcr").dataset.wcrRuntimeReady = "true";
