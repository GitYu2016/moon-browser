import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { collectTask } from '../src/collect.mjs';

const first = 'http://localhost:9000/1';
const second = 'http://localhost:9000/2';
const schema = { version: 'test-1', starts: [first], row: 'tr', columns: [{ name: 'id' }, { name: 'value' }], key: 'id', next: 'a' };

async function fixture(t) {
  const directory = await mkdtemp(join(tmpdir(), 'moon-collection-unit-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const requested = [];
  const responses = new Map([[first, { rows: [['1', '=1+1']], next: second }], [second, { rows: [['1', 'duplicate'], ['2', 'b']], next: null }]]);
  const descriptor = { taskId: directory, workspaceId: 'workspace-1', profileId: 'profile-1', epoch: 1, owner: 'owner-1', state: 'active' };
  const task = {
    id: directory, toJSON: () => ({ ...descriptor }), async renew() {},
    async pages() { return [{ page: 'p1', url: 'about:blank', provenance: 'agent' }]; },
    page(handle) {
      let url;
      return {
        handle, async goto(next) { url = next; requested.push(url); },
        async wait() { return { url, httpStatus: responses.get(url)?.status ?? 200, timeOrigin: 5 }; },
        async evaluate() { return { result: { value: { url, timeOrigin: 5, ...responses.get(url) } } }; },
      };
    },
  };
  return { directory, requested, responses, descriptor, task };
}

test('collection resumes committed rows and republishes damaged artifacts without visiting pages', async t => {
  const { directory, requested, responses, descriptor, task } = await fixture(t);
  const page = responses.get(second);
  responses.set(second, { status: 503 });
  const options = { directory, retries: 0 };
  await assert.rejects(collectTask(task, schema, options), { code: 'HTTP_RESPONSE' });
  await assert.rejects(readFile(join(directory, 'complete.json')), { code: 'ENOENT' });
  await assert.rejects(collectTask(task, { ...schema, version: 'other' }, options), { code: 'CHECKPOINT_MISMATCH' });
  responses.set(second, page);
  descriptor.epoch++;
  descriptor.owner = 'owner-2';
  const completed = await collectTask(task, schema, { ...options, workers: 2 });
  assert.equal(completed.records, 2);
  assert.deepEqual(requested, [first, second, second]);
  const csv = await readFile(join(directory, 'records.csv'), 'utf8');
  assert.match(csv, /"'=1\+1"/);
  await writeFile(join(directory, 'records.csv'), csv.replace('=1+1', '=1+2'));
  assert.deepEqual(await collectTask(task, schema, options), completed);
  assert.equal(await readFile(join(directory, 'records.csv'), 'utf8'), csv);
  assert.deepEqual(requested, [first, second, second]);
});

test('loop, cross-origin next link, and mismatched document do not commit or follow links', async t => {
  const { directory, requested, responses, task } = await fixture(t);
  const options = { directory, retries: 0 };
  for (const [content, code] of [
    [{ next: first }, 'PAGE_LOOP'],
    [{ next: 'https://localhost:9000/2' }, 'ORIGIN_CHANGED'],
    [{ next: second, timeOrigin: 6 }, 'DOCUMENT_CHANGED'],
  ]) {
    responses.set(first, { rows: [['1', 'a']], ...content });
    await assert.rejects(collectTask(task, schema, options), { code });
  }
  assert.deepEqual(requested, [first, first, first]);
  await assert.rejects(readFile(join(directory, 'complete.json')), { code: 'ENOENT' });
});

test('abort fences the page after an in-flight operation returns', async t => {
  const { directory, requested, task } = await fixture(t);
  const stop = new AbortController();
  const page = task.page.bind(task);
  task.page = handle => {
    const worker = page(handle);
    const goto = worker.goto.bind(worker);
    worker.goto = async url => { await goto(url); stop.abort(); };
    worker.wait = () => assert.fail('wait dispatched after abort');
    return worker;
  };
  await assert.rejects(collectTask(task, schema, { directory, signal: stop.signal }), { name: 'AbortError' });
  assert.deepEqual(requested, [first]);
});
