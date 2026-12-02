import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MoonTask } from '../src/page-model.mjs';
import { connectMoon } from '../src/index.mjs';

const descriptor = { taskId: 'task', workspaceId: 'workspace', epoch: 1 };
const row = (ref, name = 'Contact name', frameId = 'main') => ({ role: 'textbox', name, ref, frameId, document: 'doc' });
const snapshot = (elements, extra = {}) => ({ scope: 'full_page', elements, truncated: false,
  coverage: { complete: true, limitations: [] }, ...extra });
function fixture(snapshots, action = async () => 'done') {
  const calls = [];
  const transport = { async call(name, args) {
    calls.push({ name, ...args });
    if (args.tool === 'page_snapshot') return snapshots.shift();
    return action(name, args);
  } };
  const task = new MoonTask(transport, descriptor);
  return { task, page: task.page(), calls, transport };
}

test('locator resolves a fresh native ref for every action, with exact role/name', async () => {
  const f = fixture([snapshot([row('old'), row('prefix', 'Contact name extra')]), snapshot([row('new')])]);
  const options = { name: 'Contact name' };
  const locator = f.page.getByRole('textbox', options);
  options.name = 'changed';
  assert.equal(await locator.fill('First'), 'done');
  assert.equal(await locator.fill('Second'), 'done');
  assert.deepEqual(f.calls.filter(c => c.tool === 'page_fill').map(c => c.arguments),
    [{ ref: 'old', text: 'First' }, { ref: 'new', text: 'Second' }]);
});

test('new process resume uses its new epoch and snapshot rather than an old ref', async () => {
  const f = fixture([snapshot([row('epoch-3')])]);
  const original = f.transport.call.bind(f.transport);
  f.transport.initialize = async () => {};
  f.transport.call = async (name, args) => args.action === 'inspect' ? { epoch: 2 }
    : args.action === 'resume' ? { ...descriptor, epoch: 3 } : original(name, args);
  const moon = await connectMoon({ transport: f.transport, credentials: { read: async () => descriptor } });
  const task = await moon.resumeTask('task');
  await task.page().getByRole('textbox', { name: 'Contact name' }).fill('Restored');
  assert.equal(f.calls.at(-1).epoch, 3);
  assert.equal(f.calls.at(-1).arguments.ref, 'epoch-3');
});

for (const [label, elements, code] of [
  ['duplicate names', [row('a'), row('b')], 'MOON_LOCATOR_AMBIGUOUS'],
  ['missing exact name', [row('a', 'Contact name extra')], 'MOON_LOCATOR_NOT_FOUND'],
  ['wrong role', [{ ...row('a'), role: 'button' }], 'MOON_LOCATOR_NOT_FOUND'],
  ['missing native ref', [{ ...row('a'), ref: undefined }], 'MOON_LOCATOR_UNACTIONABLE'],
  ['disabled control', [{ ...row('a'), disabled: true }], 'MOON_LOCATOR_UNACTIONABLE'],
]) test(`locator rejects ${label} without issuing input`, async () => {
  const f = fixture([snapshot(elements)]);
  await assert.rejects(async () => f.page.getByRole('textbox', { name: 'Contact name' }).fill('No'), { code });
  assert.equal(f.calls.filter(c => c.tool !== 'page_snapshot').length, 0);
});

for (const extra of [
  { truncated: true }, { coverage: { complete: false, limitations: ['unavailable_frame'] } },
  { coverage: { complete: true, limitations: ['output_limit'] } }, { coverage: undefined },
  { scope: 'viewport' }, { elements: null },
]) test(`locator refuses incomplete or invalid coverage: ${JSON.stringify(extra)}`, async () => {
  const f = fixture([snapshot([row('a')], extra)]);
  await assert.rejects(async () => f.page.getByRole('textbox', { name: 'Contact name' }).fill('No'),
    { code: 'MOON_LOCATOR_COVERAGE' });
  assert.equal(f.calls.length, 1);
});

test('frame selection disambiguates observed identical labels without falling back', async () => {
  const f = fixture([snapshot([row('main'), row('child', 'Contact name', 'child')])]);
  await f.page.getByRole('textbox', { name: 'Contact name', frameId: 'child' }).fill('Child');
  assert.equal(f.calls.at(-1).arguments.ref, 'child');
});

test('a native failure is propagated without replaying a potentially applied click', async () => {
  let clicks = 0;
  const failure = new Error('Stale or unknown element ref');
  const f = fixture([snapshot([{ ...row('submit', 'Reserve'), role: 'button' }])], async () => { clicks++; throw failure; });
  await assert.rejects(async () => f.page.getByRole('button', { name: 'Reserve' }).click(), error => error === failure);
  assert.equal(clicks, 1);
  assert.equal(f.calls.length, 2);
});

test('control epoch changes during snapshot prevent sending input', async () => {
  let finishSnapshot;
  const pending = new Promise(resolve => { finishSnapshot = resolve; });
  const f = fixture([pending], async () => ({ ...descriptor, epoch: 2 }));
  const input = f.page.getByRole('textbox', { name: 'Contact name' }).fill('No');
  const rejected = assert.rejects(input, { code: 'MOON_LOCATOR_EPOCH' });
  await f.task.handoff();
  finishSnapshot(snapshot([row('old')]));
  await rejected;
  assert.equal(f.calls.filter(c => c.tool === 'page_fill').length, 0);
});

test('invalid selectors fail locally, including names at the native truncation boundary', () => {
  const f = fixture([]);
  for (const [role, options] of [['', { name: 'Name' }], ['textbox', {}], ['textbox', { name: /Name/ }],
    ['textbox', { name: 'x'.repeat(500) }], ['textbox', { name: 'Name', frameId: '' }],
    ['textbox', { name: 'Name', exact: false }]]) {
    assert.throws(() => f.page.getByRole(role, options), /locator needs|Locator name|Locator frameId|Unknown locator option/);
  }
  assert.equal(f.calls.length, 0);
});
