import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, stat, rm, chmod } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { EventEmitter } from 'node:events';
import { PassThrough, Writable } from 'node:stream';
import { MoonTransport } from '../src/browser-runtime.mjs';
import { TaskCredentials } from '../src/page-ledger.mjs';
import { connectMoon } from '../src/index.mjs';

const id = '12345678-1234-4234-8234-123456789000';
const workspace = '12345678-1234-4234-8234-123456789001';
const token = '12345678-1234-4234-8234-123456789002';

function fixture() {
  const calls = [];
  let killed = false;
  const child = new EventEmitter(); child.stdout = new PassThrough(); child.kill = () => { killed = true; };
  child.stdin = new Writable({ write(chunk, _, done) { calls.push(JSON.parse(chunk)); done(); } });
  const transport = new MoonTransport({ executable: '/Moon', socket: '/tmp/moon.sock', spawnProcess(executable, args) {
    assert.equal(executable, '/Moon'); assert.deepEqual(args, ['--mcp', '/tmp/moon.sock']); return child;
  } });
  return { transport, child, calls, killed: () => killed };
}

test('native transport handles fragmented UTF-8 and out-of-order responses', async () => {
  const f = fixture();
  const a = f.transport.request('one'); const b = f.transport.request('two');
  const encoded = Buffer.from(JSON.stringify({ id: f.calls[1].id, result: '月亮' }) + '\n');
  const split = encoded.indexOf(Buffer.from('月')) + 1;
  f.child.stdout.write(encoded.subarray(0, split)); f.child.stdout.write(encoded.subarray(split));
  f.child.stdout.write(JSON.stringify({ id: f.calls[0].id, result: 1 }) + '\n');
  assert.equal(await a, 1); assert.equal(await b, '月亮'); f.transport.close();
});

test('malformed framing and disconnect revoke pending calls', async () => {
  for (const malformed of [true, false]) {
    const f = fixture(); const pending = f.transport.request('waiting');
    const rejected = assert.rejects(pending);
    if (malformed) f.child.stdout.write('invalid\n'); else f.child.emit('exit', 0);
    await rejected; assert.equal(f.killed(), true);
    await assert.rejects(f.transport.request('later'), /closed/);
  }
});

test('oversized unterminated responses terminate the connection', async () => {
  const f = fixture(); const pending = assert.rejects(f.transport.request('waiting'), /limit/);
  f.child.stdout.write(Buffer.alloc(1_048_577, 65)); await pending;
  assert.equal(f.killed(), true);
});

test('credential files remain private and reject path traversal and unsafe permissions', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'moon-host-'));
  try {
    const credentials = new TaskCredentials(directory);
    await credentials.save({ taskId: id, workspaceId: workspace, resumeToken: token });
    assert.equal((await stat(join(directory, `${id}.json`))).mode & 0o777, 0o600);
    assert.equal((await credentials.read(id)).resumeToken, token);
    await assert.rejects(credentials.read('../escape'), /UUID/);
    await chmod(join(directory, `${id}.json`), 0o644);
    await assert.rejects(credentials.read(id), /Unsafe/);
  } finally { await rm(directory, { recursive: true }); }
});

test('tasks capture scope, hide tokens, persist recovery and explicitly resume with fresh epoch', async () => {
  const calls = [];
  let saved;
  const transport = { async initialize() {}, close() {}, async call(name, args) {
    calls.push({ name, args });
    if (args.action === 'create') return { taskId: id, workspaceId: workspace, epoch: 1, resumeToken: token };
    if (args.action === 'inspect') return { epoch: 2 };
    if (args.action === 'resume') return { taskId: id, workspaceId: workspace, epoch: 3 };
    if (args.action === 'finish') return { taskId: id, workspaceId: workspace, epoch: 4, state: 'finished' };
    return {};
  } };
  const credentials = { async save(task) { saved = task; }, async read() { return { taskId: id, workspaceId: workspace, resumeToken: token }; } };
  const moon = await connectMoon({ transport, credentials });
  const task = await moon.createTaskSpace('Read');
  assert.equal(saved.resumeToken, token); assert.equal(JSON.stringify(task).includes(token), false);
  assert.deepEqual(calls[0].args, { action: 'create', name: 'Read' });
  await task.page().snapshot();
  assert.deepEqual(calls.at(-1).args, { taskId: id, workspaceId: workspace, epoch: 1, tool: 'page_snapshot', page: 'p1', arguments: {} });
  const resumed = await moon.resumeTask(id);
  assert.equal(calls.at(-1).args.epoch, 2); assert.equal(resumed.epoch, 3);
  await resumed.finish(); assert.equal(resumed.epoch, 4);
  assert.equal(calls.filter(call => call.args.action === 'cleanup').length, 0);
});

test('close refuses user pages without issuing cleanup', async () => {
  const calls = [];
  const moon = await connectMoon({ credentials: { async save() {} }, transport: {
    async initialize() {}, close() {}, async call(name, args) {
      calls.push(args);
      return args.action === 'create' ? { taskId: id, workspaceId: workspace, epoch: 1, resumeToken: token } : [{ page: 'p1', provenance: 'user' }];
    }
  } });
  const task = await moon.createTaskSpace('Read');
  await assert.rejects(task.close(), /User-owned/);
  assert.equal(calls.some(call => call.action === 'cleanup'), false);
});

test('new pages use an empty card then commit first navigation before returning', async () => {
  const calls = [];
  const moon = await connectMoon({ credentials: { async save() {} }, transport: {
    async initialize() {}, close() {}, async call(name, args) {
      calls.push(args);
      if (args.action === 'create') return { taskId: id, workspaceId: workspace, epoch: 1, resumeToken: token };
      if (args.tool === 'tab_open') return { page: 'p2' };
      return {};
    }
  } });
  const task = await moon.createTaskSpace('Read');
  const page = await task.newPage('https://example.test');
  assert.equal(page.handle, 'p2');
  assert.equal(calls.at(-2).arguments.url, 'about:blank');
  assert.equal(calls.at(-1).tool, 'page_navigate');
  assert.equal(calls.at(-1).page, 'p2');
  const count = calls.length;
  await assert.rejects(task.newPage('file:///etc/passwd'), /HTTP/);
  assert.equal(calls.length, count);
});

test('handshake rejects incompatible native task hosts before exposing a task API', async () => {
  for (const mode of ['compatible', 'missing-tools', 'future-version', 'old-snapshot', 'denied']) {
    let killed = false;
    const calls = [];
    const child = new EventEmitter(); child.stdout = new PassThrough(); child.kill = () => { killed = true; };
    child.stdin = new Writable({ write(chunk, _, done) {
      const request = JSON.parse(chunk); calls.push(request);
      if (request.id) {
        let result = {};
        if (request.method === 'tools/list') result = { tools: mode === 'missing-tools' ? [] : ['moon_task', 'moon_page', 'moon_cdp'].map(name => ({ name })) };
        if (request.method === 'tools/call') result = { isError: mode === 'denied', content: [{ type: 'text', text: mode === 'denied' ? 'Permission denied'
          : JSON.stringify({ protocolVersion: mode === 'future-version' ? 2 : 1, snapshot: mode === 'old-snapshot' ? 'other' : 'moon-mcp-refs-v1' }) }] };
        queueMicrotask(() => child.stdout.write(JSON.stringify({ id: request.id, result }) + '\n'));
      }
      done();
    } });
    const transport = new MoonTransport({ executable: '/Moon', socket: '/socket', spawnProcess: () => child });
    if (mode === 'compatible') await transport.initialize();
    else { await assert.rejects(transport.initialize(), /task host tools|Incompatible|Permission denied/); assert.equal(killed, true); }
    assert.equal(calls.some(request => request.params?.arguments?.action === 'create'), false);
    transport.close();
  }
});

test('scoped snapshot and event cursors use the task page and creating epoch', async () => {
  const calls = [];
  const transport = { async initialize() {}, close() {}, async call(name, args) {
    calls.push({ name, args });
    if (args.action === 'create') return { taskId: id, workspaceId: workspace, epoch: 1, resumeToken: token };
    if (args.action === 'handoff') return { taskId: id, workspaceId: workspace, epoch: 2 };
    if (args.arguments?.action === 'subscribe') return { subscription: token, cursor: 0 };
    return {};
  } };
  const moon = await connectMoon({ transport, credentials: { async save() {} } });
  const task = await moon.createTaskSpace('Observe');
  const page = task.page('p2');
  await page.snapshot({ scope: 'subtree', rootRef: 'ref' });
  assert.deepEqual(calls.at(-1).args.arguments, { scope: 'subtree', rootRef: 'ref' });
  const events = await page.subscribeEvents();
  await events.read(3);
  assert.deepEqual(calls.at(-1).args, { taskId: id, workspaceId: workspace, epoch: 1, tool: 'page_events', page: 'p2',
    arguments: { subscription: token, action: 'read', after: 3 } });
  await page.dialog('dismiss');
  assert.deepEqual(calls.at(-1).args.arguments, { action: 'dismiss' });
  await events.close();
  assert.equal(calls.at(-1).args.arguments.action, 'unsubscribe');
  await task.handoff();
  assert.throws(() => events.read(), /earlier control epoch/);
});
