import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, readdir, rename, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { createServer } from 'node:net';
import { bundleBrowser } from '../../../../../scripts/bundle-browser.mjs';
import { bundleConfiguration, checkConnectionPaths, resolveConnection } from '../src/connection.mjs';
import { installLauncher } from '../src/installation.mjs';
import metadata from '../package.json' with { type: 'json' };

async function fixture(t) {
  const folder = await mkdtemp(join(tmpdir(), 'moon-distribution-'));
  t.after(() => rm(folder, { recursive: true, force: true }));
  const app = join(folder, 'Moon with spaces.app');
  const contents = join(app, 'Contents');
  await mkdir(join(contents, 'MacOS'), { recursive: true });
  const executable = join(contents, 'MacOS/Moon');
  await writeFile(executable, '#!/bin/sh\nexit 0\n', { mode: 0o755 });
  await mkdir(join(contents, 'Resources/MoonBot/runtime/bin'), { recursive: true });
  await symlink(process.execPath, join(contents, 'Resources/MoonBot/runtime/bin/node'));
  return { folder, app, contents, executable };
}
const bundleOptions = { executable: 'Moon', bundleId: 'app.moonbrowser.Moon.dev' };

function invoke(command, args = [], env = {}) {
  const clean = { ...process.env, PATH: '/usr/bin:/bin', ...env };
  for (const key of ['MOON_EXECUTABLE', 'MOON_SOCKET', 'MOON_DATA_DIR']) if (!(key in env)) delete clean[key];
  return execFileSync(command, args, { encoding: 'utf8', env: clean, stdio: ['ignore', 'pipe', 'pipe'], timeout: 5000 });
}

test('bundle uses the shared runtime, works after relocation and exports only active host files', async t => {
  const f = await fixture(t);
  const output = await bundleBrowser(f.app, bundleOptions);
  assert.deepEqual((await readdir(output)).sort(), ['LICENSE', 'README.md', 'bin', 'bundle.json', 'package.json', 'skill', 'src']);
  assert.equal((await bundleConfiguration(output)).executable, f.executable);
  assert.equal(await readFile(f.executable, 'utf8'), '#!/bin/sh\nexit 0\n');
  const moved = join(f.folder, 'Moved Moon.app');
  await rename(f.app, moved);
  const launcher = join(moved, 'Contents/Resources/MoonBrowser/bin/moon');
  assert.equal(invoke(launcher, ['--version']).trim(), metadata.version);
  assert.match(invoke(launcher, ['skill']), /name: moon-browser/);
  const bin = join(f.folder, 'user bin');
  invoke(launcher, ['install', '--bin-dir', bin]);
  assert.match(invoke(join(bin, 'moon'), ['--help']), /globalThis.moon/);
  invoke(launcher, ['uninstall', '--bin-dir', bin]);
  assert.deepEqual(await readdir(bin), []);
  // Relative symlinks work without a developer Node or shell configuration.
  await symlink('../Moved Moon.app/Contents/Resources/MoonBrowser/bin/moon', join(bin, 'moon'));
  assert.equal(invoke(join(bin, 'moon'), ['--version']).trim(), metadata.version);
});

test('connection selects matching app data folder and never guesses an overridden executable socket', async t => {
  const f = await fixture(t);
  const root = await bundleBrowser(f.app, bundleOptions);
  assert.deepEqual(await resolveConnection({ root, env: {}, home: '/user' }), {
    executable: f.executable, socket: '/user/Library/Application Support/MoonDev/device/mcp.sock',
  });
  assert.equal((await resolveConnection({ root, env: { MOON_DATA_DIR: '/isolated' } })).socket, '/isolated/device/mcp.sock');
  assert.equal((await resolveConnection({ root, env: { MOON_SOCKET: '/explicit.sock', MOON_DATA_DIR: '/ignored' } })).socket, '/explicit.sock');
  await assert.rejects(resolveConnection({ root, executable: '/different/Moon', env: {} }), /MOON_SOCKET/);
  await assert.rejects(resolveConnection({ root, env: { MOON_DATA_DIR: 'relative' } }), /absolute/);
  await assert.rejects(resolveConnection({ root: f.folder, env: {} }), /MOON_EXECUTABLE/);
  await writeFile(join(root, 'bundle.json'), '{"schemaVersion":999}');
  await assert.rejects(bundleConfiguration(root), /Unsupported/);
});

test('diagnostics distinguish a socket from a regular file and missing executable', async t => {
  const f = await fixture(t);
  const socket = join(f.folder, 'mcp.sock');
  await assert.rejects(checkConnectionPaths({ executable: '/missing/Moon', socket }), /executable is missing/);
  await writeFile(socket, 'not a socket');
  await assert.rejects(checkConnectionPaths({ executable: f.executable, socket }), /socket is unavailable/);
  await rm(socket);
  const server = createServer();
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(socket, resolve); });
  try {
    await checkConnectionPaths({ executable: f.executable, socket });
    await bundleBrowser(f.app, bundleOptions);
    const output = invoke(join(f.contents, 'Resources/MoonBrowser/bin/moon'), ['doctor'], { MOON_SOCKET: socket });
    assert.equal(JSON.parse(output).status, 'paths-ready');
  } finally { await new Promise(resolve => server.close(resolve)); }
});

test('installer refuses files and links owned by other applications', async t => {
  const f = await fixture(t);
  const directory = join(f.folder, 'bin');
  await mkdir(directory);
  const command = join(directory, 'moon');
  await writeFile(command, 'keep me');
  for (const remove of [true, false]) await assert.rejects(installLauncher(f.executable, directory, { remove }), /Another file/);
  assert.equal(await readFile(command, 'utf8'), 'keep me');
  await rm(command); await symlink('/other/application/moon', command);
  for (const remove of [true, false]) await assert.rejects(installLauncher(f.executable, directory, { remove }), /Another file/);
  await assert.rejects(installLauncher(f.executable, 'relative'), /absolute/);
});

test('incomplete distributions and invalid CLI arguments fail with actionable stderr', async t => {
  const f = await fixture(t);
  await bundleBrowser(f.app, bundleOptions);
  const launcher = join(f.contents, 'Resources/MoonBrowser/bin/moon');
  for (const args of [['run'], ['mcp', 'unexpected'], ['install'], ['unknown']]) {
    assert.throws(() => invoke(launcher, args), error => error.status === 1 && error.stdout === '' && /Usage|Unknown/.test(error.stderr));
  }
  await rm(join(f.contents, 'Resources/MoonBot/runtime/bin/node'));
  assert.throws(() => invoke(launcher, ['--help']), error => error.status === 1 && /runtime is missing/.test(error.stderr));
  await assert.rejects(checkConnectionPaths({ executable: f.executable, socket: '/missing.sock' }), /Start the matching Moon/);
});

test('side-by-side launcher upgrade and rollback preserve unrelated configuration', async t => {
  const f = await fixture(t);
  const oldRoot = await bundleBrowser(f.app, bundleOptions);
  const newApp = join(f.folder, 'Candidate Moon.app');
  const newContents = join(newApp, 'Contents');
  await mkdir(join(newContents, 'MacOS'), { recursive: true });
  await mkdir(join(newContents, 'Resources/MoonBot/runtime/bin'), { recursive: true });
  await symlink(f.executable, join(newContents, 'MacOS/Moon'));
  await symlink(process.execPath, join(newContents, 'Resources/MoonBot/runtime/bin/node'));
  const newRoot = await bundleBrowser(newApp, bundleOptions);
  for (const file of ['package.json', 'bundle.json']) {
    const path = join(newRoot, file);
    await writeFile(path, JSON.stringify({ ...JSON.parse(await readFile(path, 'utf8')), version: '9.0.0' }));
  }
  const old = join(oldRoot, 'bin/moon');
  const candidate = join(newRoot, 'bin/moon');
  const bin = join(f.folder, 'clean bin');
  const command = join(bin, 'moon');
  const settings = join(bin, 'agent-config.json');
  await mkdir(bin);
  await writeFile(settings, '{"untouched":true}');
  const update = (launcher, action) => invoke(launcher, [action, '--bin-dir', bin]);
  update(old, 'install');
  const previousVersion = invoke(old, ['--version']);
  assert.equal(invoke(command, ['--version']), previousVersion);
  assert.throws(() => update(candidate, 'install'), /Another file or application/);
  update(old, 'uninstall');
  update(candidate, 'install');
  assert.equal(invoke(command, ['--version']).trim(), '9.0.0');
  assert.throws(() => update(old, 'uninstall'), /Another file or application/);
  update(candidate, 'uninstall');
  update(old, 'install');
  assert.equal(invoke(command, ['--version']), previousVersion);
  update(old, 'uninstall');
  assert.deepEqual(await readdir(bin), ['agent-config.json']);
  assert.equal(await readFile(settings, 'utf8'), '{"untouched":true}');
});

test('bundled examples fail on digest, contract and host version drift', async t => {
  const f = await fixture(t);
  const root = await bundleBrowser(f.app, bundleOptions);
  const launcher = join(root, 'bin/moon');
  const version = invoke(launcher, ['--version']).trim();
  const inventory = JSON.parse(invoke(launcher, ['examples']));
  assert.equal(inventory.hostVersion, version);
  assert.equal(inventory.status, 'verified');
  const script = join(inventory.directory, inventory.examples['read-workshop'][0]);
  const original = await readFile(script);
  await writeFile(script, 'throw new Error("tampered");');
  assert.throws(() => invoke(launcher, ['examples']), /failed integrity verification/);
  await writeFile(script, original);
  const manifestPath = join(inventory.directory, 'manifest.json');
  const manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
  await writeFile(manifestPath, JSON.stringify({ ...manifest, taskProtocolVersion: 999 }));
  assert.throws(() => invoke(launcher, ['examples']), /Unsupported Moon site-script manifest/);
  const config = join(root, 'bundle.json');
  await writeFile(config, JSON.stringify({ ...JSON.parse(await readFile(config, 'utf8')), version: 'different' }));
  for (const command of ['skill', 'guide', 'examples']) {
    assert.throws(() => invoke(launcher, [command]), /host versions do not match/);
  }
});
