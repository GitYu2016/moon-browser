import { createHash } from 'node:crypto';
import { lstat, mkdir, realpath } from 'node:fs/promises';
import { isAbsolute } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { CollectionError, CollectionStore } from './collection-store.mjs';

const activeTasks = new Set();
const formatVersion = 1;
const workersPerOrigin = 4;
const fail = (code, message) => { throw new CollectionError(code, message); };

function number(value, min, max, name) {
  if (!Number.isInteger(value) || value < min || value > max) throw new RangeError(`${name} must be between ${min} and ${max}.`);
  return value;
}

function selector(value, optional = false) {
  if (value == null && optional) return null;
  if (typeof value !== 'string' || !value.trim() || value.length > 512) throw new TypeError('Expected a CSS selector of at most 512 characters.');
  return value;
}

function pageURL(value) {
  if (typeof value !== 'string' || value.length > 2048) fail('INVALID_URL', 'Expected a bounded HTTP(S) pagination URL.');
  let url;
  try { url = new URL(value); } catch { fail('INVALID_URL', 'Expected a valid HTTP(S) pagination URL.'); }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) fail('INVALID_URL', 'Expected an HTTP(S) URL without credentials.');
  url.hash = '';
  if (url.href.length > 2048) fail('INVALID_URL', 'Pagination URL exceeds 2048 characters.');
  return url;
}

function collectionConfig(schema, { maxPages = 1000, maxRecords = 10_000, maxBytes = 32 * 1024 * 1024 }) {
  const { version, starts, row, columns, key, next, ready, login } = schema;
  if (typeof version !== 'string' || !version.trim() || version.length > 100) throw new TypeError('Set a collection schema version.');
  if (!Array.isArray(starts) || !starts.length || starts.length > 32) throw new TypeError('Set 1–32 pagination start URLs.');
  if (!Array.isArray(columns) || !columns.length || columns.length > 16) throw new TypeError('Set 1–16 collection columns.');
  const names = new Set(['sourceUrl', '__proto__', 'constructor', 'prototype']);
  const fields = columns.map(({ name, selector: css, attribute }) => {
    if (typeof name !== 'string' || !/^[a-z][a-z0-9_]{0,39}$/i.test(name) || names.has(name)) throw new TypeError('Column names must be valid and unique.');
    names.add(name);
    if (attribute != null && (typeof attribute !== 'string' || !/^[a-z][a-z0-9_-]{0,63}$/i.test(attribute))) throw new TypeError('Invalid column attribute.');
    return { name, selector: selector(css, true), attribute: attribute ?? null };
  });
  const keyIndex = fields.findIndex(({ name }) => name === key);
  if (keyIndex < 0) throw new TypeError('key must name a business-key column.');
  const urls = starts.map(value => pageURL(value).href);
  if (new Set(urls).size !== urls.length) throw new TypeError('Start URLs must be unique.');
  return { version, starts: urls, row: selector(row), columns: fields, keyIndex, next: selector(next, true),
    ready: selector(ready, true), login: selector(login, true), maxPages: number(maxPages, 1, 1000, 'maxPages'),
    maxRecords: number(maxRecords, 1, 10_000, 'maxRecords'), maxBytes: number(maxBytes, 256, 32 * 1024 * 1024, 'maxBytes') };
}

// Sent as a fixed inspection program with JSON-encoded selectors. Returned DOM content is data.
function extract({ row, columns, next, login }) {
  const observed = { url: location.href, timeOrigin: performance.timeOrigin };
  if (login && document.querySelector(login)) return { ...observed, error: 'LOGIN_REQUIRED' };
  const elements = document.querySelectorAll(row);
  if (elements.length > 200) return { ...observed, error: 'PAGE_RESULT_LIMIT' };
  const rows = [];
  for (const element of elements) {
    const fields = [];
    for (const column of columns) {
      const node = column.selector ? element.querySelector(column.selector) : element;
      const value = node ? (column.attribute ? node.getAttribute(column.attribute) : node.textContent) : null;
      if (value?.length > 4096) return { ...observed, error: 'PAGE_RESULT_LIMIT' };
      fields.push(value?.trim() ?? null);
    }
    rows.push(fields);
  }
  const link = next ? document.querySelector(next) : null;
  if (link && (!link.matches('a[href]') || !link.getAttribute('href')?.trim())) return { ...observed, error: 'INVALID_NEXT_LINK' };
  const result = { ...observed, rows, next: link?.href ?? null };
  if (new TextEncoder().encode(JSON.stringify(result)).length > 180_000) return { ...observed, error: 'PAGE_RESULT_LIMIT' };
  return result;
}

async function privateDirectory(directory) {
  if (typeof directory !== 'string' || !isAbsolute(directory)) throw new TypeError('Use an absolute collection directory.');
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const info = await lstat(directory);
  if (!info.isDirectory() || info.mode & 0o077 || info.uid !== process.getuid()) {
    fail('CHECKPOINT_UNSAFE', 'Moon collection requires a private directory owned by this user (mode 0700).');
  }
  return realpath(directory);
}

async function pagePool(task, store, size, check) {
  const saved = store.handles();
  const pages = await task.pages();
  const usable = pages.filter(page => page.provenance === 'agent');
  const reused = usable.filter(page => saved.has(page.page));
  const empty = usable.filter(page => !saved.has(page.page) && (!page.url || page.url === 'about:blank'));
  const result = [];
  for (const entry of [...reused, ...empty].slice(0, size)) {
    check();
    store.addHandle(entry.page);
    result.push(task.page(entry.page));
  }
  while (result.length < size) {
    check();
    const page = await task.newPage();
    check();
    store.addHandle(page.handle);
    result.push(page);
  }
  return result;
}

async function readPage(page, { part, next }, run) {
  const { check, config, origins, cooldown, retries, timeoutMs, signal } = run;
  const origin = origins[part];
  for (let attempt = 0; ; attempt++) {
    check();
    while ((cooldown.get(origin) ?? 0) > performance.now()) {
      await sleep(Math.max(1, cooldown.get(origin) - performance.now()), undefined, { signal });
    }
    check();
    await page.goto(next);
    check();
    let info = await page.wait({ timeoutMs });
    check();
    const status = info.httpStatus;
    if (status === 401 || status === 403) fail('LOGIN_REQUIRED', `Site returned HTTP ${status}. Complete sign-in or check permissions before resuming.`);
    if (status === 429 || status >= 500 && status <= 599) {
      // Share cooldown among workers for this origin. Only GET pagination is repeated.
      cooldown.set(origin, Math.max(cooldown.get(origin) ?? 0, performance.now() + (status === 429 ? 1000 : 250) * 2 ** attempt));
      if (attempt < retries) continue;
    }
    if (!Number.isInteger(status) || status < 100 || status > 599) fail('HTTP_STATUS_UNAVAILABLE', 'Chromium did not provide a readable HTTP status for the current document.');
    if (status < 200 || status >= 300) fail('HTTP_RESPONSE', `Collection stopped on HTTP ${status}.`);
    if (pageURL(info.url).origin !== origin) fail('ORIGIN_CHANGED', 'Pagination navigated outside the starting origin. Check sign-in or the pagination configuration.');
    if (config.ready) {
      const selector = config.login ? `${config.ready}, ${config.login}` : config.ready;
      const ready = await page.wait({ selector, state: 'attached', url: info.url, timeoutMs });
      check();
      if (ready.timeOrigin !== info.timeOrigin) fail('DOCUMENT_CHANGED', 'Page changed while waiting for the collection selector.');
    }
    const result = (await page.evaluate(`(${extract.toString()})(${JSON.stringify(config)})`))?.result?.value;
    check();
    if (!result || result.url !== info.url || !Number.isFinite(info.timeOrigin) || result.timeOrigin !== info.timeOrigin) {
      fail('DOCUMENT_CHANGED', 'Collection could not confirm the HTTP response and extracted rows belong to the same document.');
    }
    if (result.error) fail(result.error, `Collection paused at partition ${part + 1}: ${result.error}.`);
    if (!Array.isArray(result.rows) || result.rows.length > 200 || Buffer.byteLength(JSON.stringify(result)) > 180_000 ||
        result.rows.some(row => !Array.isArray(row) || row.length !== config.columns.length ||
          row.some(field => field !== null && (typeof field !== 'string' || field.length > 4096)) || !row[config.keyIndex]?.trim())) {
      fail('INVALID_ROWS', 'Collection rows must have bounded string values and a nonempty business key.');
    }
    const destination = result.next === null ? null : pageURL(result.next);
    if (destination && destination.origin !== origin) fail('ORIGIN_CHANGED', 'Pagination link leaves the starting origin.');
    return { rows: result.rows, url: pageURL(info.url).href, next: destination?.href ?? null };
  }
}

export async function collectTask(task, schema, options = {}) {
  const { directory, workers = 1, retries = 2, timeoutMs = 10_000, signal } = options;
  const config = collectionConfig(schema, options);
  number(workers, 1, 8, 'workers');
  number(retries, 0, 3, 'retries');
  number(timeoutMs, 100, 10_000, 'timeoutMs');
  const descriptor = task.toJSON();
  const binding = { formatVersion, taskId: descriptor.taskId, workspaceId: descriptor.workspaceId,
    profileId: descriptor.profileId, schemaVersion: config.version,
    configHash: createHash('sha256').update(JSON.stringify(config)).digest('hex') };
  if (!binding.taskId || !binding.workspaceId || !binding.profileId) fail('TASK_SCOPE_MISSING', 'Collection requires a Moon task, Workspace and Profile.');
  const check = () => {
    signal?.throwIfAborted();
    const current = task.toJSON();
    if (current.epoch !== descriptor.epoch || current.owner !== descriptor.owner || current.state !== 'active') {
      fail('TASK_CONTROL_CHANGED', 'Moon task control changed. Explicitly resume the same task to continue.');
    }
  };
  check();
  if (activeTasks.has(task.id)) fail('COLLECTION_BUSY', 'This task already has an active collection in this process.');
  activeTasks.add(task.id);
  let store;
  try {
    const path = await privateDirectory(directory);
    check();
    await task.renew();
    check();
    store = await CollectionStore.open(path, binding, config);
    const origins = config.starts.map(value => pageURL(value).origin);
    const run = { check, config, origins, cooldown: new Map(), retries, timeoutMs, signal };
    let frontier = store.frontier();
    let pages = [];
    let renewedAt = performance.now();
    while (frontier.length) {
      check();
      const remaining = config.maxPages - store.state().pages;
      if (!remaining) fail('PAGE_LIMIT', 'Pagination reached the page budget. The checkpoint holds the committed pages.');
      // Keep each origin's slots reserved through navigation, load and extraction.
      const batch = [];
      const byOrigin = new Map();
      for (const visit of frontier) {
        const origin = origins[visit.part];
        const active = byOrigin.get(origin) ?? 0;
        if (active >= workersPerOrigin) continue;
        byOrigin.set(origin, active + 1);
        batch.push(visit);
        if (batch.length === Math.min(workers, remaining)) break;
      }
      if (pages.length) {
        const visible = new Set((await task.pages()).filter(page => page.provenance === 'agent').map(page => page.page));
        if (pages.some(page => !visible.has(page.handle))) fail('PAGE_CONTROL_CHANGED', 'A collection page was closed or handed off. Resume to select a new page pool.');
      }
      if (pages.length < batch.length) pages = await pagePool(task, store, batch.length, check);
      if (performance.now() - renewedAt > 60_000) {
        await task.renew();
        renewedAt = performance.now();
      }
      check();
      // Each partition supplies one URL per wave. Settle all in-flight reads before returning.
      const settled = await Promise.allSettled(batch.map((visit, index) => readPage(pages[index], visit, run)));
      check();
      for (let index = 0; index < settled.length; index++) {
        const entry = settled[index];
        if (entry.status === 'rejected') throw entry.reason;
        store.commit(batch[index], entry.value);
      }
      frontier = store.frontier();
    }
    check();
    return store.finish();
  } finally {
    try { store?.close(); } finally { activeTasks.delete(task.id); }
  }
}
