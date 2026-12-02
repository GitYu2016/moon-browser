import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, rm, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { createServer } from 'node:net';
import { spawn } from 'node:child_process';

const cli = fileURLToPath(new URL('../src/run.mjs', import.meta.url));
const alive = pid => { try { process.kill(pid, 0); return true; } catch (e) { if (e.code === 'ESRCH') return false; throw e; } };
async function until(predicate, timeout = 3000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) { if (await predicate()) return; await new Promise(r => setTimeout(r, 20)); }
  throw new Error('Condition timed out');
}
async function fixture(t) {
  const folder = await mkdtemp(join(tmpdir(), 'moon-runner-'));
  const socket = join(folder, 'native.sock');
  const server = createServer();
  await new Promise(r => server.listen(socket, r));
  t.after(async () => { await new Promise(r => server.close(r)); await rm(folder, { recursive: true, force: true }); });
  const executable = join(folder, 'native.mjs');
  const pidFile = join(folder, 'bridge.pid');
  await writeFile(executable, `#!${process.execPath}
import { createInterface } from 'node:readline';
import { writeFileSync } from 'node:fs';
writeFileSync(process.env.MOON_TEST_BRIDGE_PID, String(process.pid));
for await (const line of createInterface({ input: process.stdin })) {
 const r = JSON.parse(line);
 if (!('id' in r)) continue;
 if (process.env.MOON_TEST_STALL_INIT) continue;
 const result = r.method === 'initialize' ? {} : r.method === 'tools/list'
   ? { tools: ['moon_task','moon_page','moon_cdp'].map(name => ({name})) }
   : { content: [{type:'text',text:JSON.stringify({protocolVersion:1,snapshot:'moon-mcp-refs-v1'})}] };
 console.log(JSON.stringify({jsonrpc:'2.0',id:r.id,result}));
}
`, { mode: 0o755 });
  const environment = { ...process.env, MOON_EXECUTABLE: executable, MOON_SOCKET: socket,
    MOON_TASK_STATE_DIR: join(folder, 'credentials'), MOON_TEST_BRIDGE_PID: pidFile };
  function run(code, { args = ['run', '--timeout-ms', '800', '-'], env = {}, endInput = true } = {}) {
    const started = performance.now();
    const child = spawn(process.execPath, [cli, ...args], { env: { ...environment, ...env }, stdio: ['pipe', 'pipe', 'pipe'] });
    let stdout = '', stderr = '';
    child.stdout.on('data', b => { stdout += b; }); child.stderr.on('data', b => { stderr += b; });
    child.stdin.on('error', () => {});
    const done = new Promise((resolve, reject) => {
      const guard = setTimeout(() => { child.kill('SIGKILL'); reject(new Error('Outer test watchdog fired')); }, 6000);
      child.on('error', reject);
      child.on('close', (code, signal) => { clearTimeout(guard); resolve({ code, signal, stdout, stderr, ms: performance.now() - started }); });
    });
    if (endInput) child.stdin.end(code); else if (code) child.stdin.write(code);
    t.after(async () => {
      child.kill('SIGKILL'); child.stdin.destroy();
      try { const pid = Number(await readFile(pidFile, 'utf8')); if (alive(pid)) process.kill(pid, 'SIGKILL'); } catch (e) { if (!['ENOENT', 'ESRCH'].includes(e.code)) throw e; }
    });
    return { child, done, output: () => stdout };
  }
  return { folder, run, pidFile };
}

test('default run and explicit deadline preserve stdout and script errors', async t => {
  const f = await fixture(t);
  for (const args of [['run', '-'], ['run', '--timeout-ms', '2000', '-']]) {
    const result = await f.run("console.log('business result');", { args }).done;
    assert.equal(result.code, 0, result.stderr); assert.equal(result.stdout, 'business result\n');
  }
  const scriptFile = join(f.folder, 'script with spaces.mjs');
  await writeFile(scriptFile, "console.log('file result');");
  const fromFile = await f.run('', { args: ['run', '--timeout-ms', '2000', scriptFile] }).done;
  assert.equal(fromFile.code, 0, fromFile.stderr); assert.equal(fromFile.stdout, 'file result\n');
  const failed = await f.run("console.log('partial'); throw new Error('fixture failure');").done;
  assert.equal(failed.code, 1); assert.equal(failed.stdout, 'partial\n'); assert.match(failed.stderr, /fixture failure/);
});

for (const [label, code] of [
  ['synchronous loop', "await new Promise(r => process.stdout.write('partial\\n',r)); while(true) {}"],
  ['unresolved await', "console.log('partial'); await new Promise(() => {});"],
  ['ignored termination', "process.on('SIGTERM',()=>{}); console.log('partial'); setInterval(()=>{},100); await new Promise(()=>{});"],
]) test(`deadline stops ${label}, preserves partial output and revokes the bridge`, async t => {
  const f = await fixture(t); const result = await f.run(code).done;
  assert.equal(result.code, 124, result.stderr); assert.match(result.stderr, /deadline|timed out/i);
  assert.equal(result.stdout, 'partial\n'); assert.ok(result.ms >= 700 && result.ms < 4000, result.ms);
  const pid = Number(await readFile(f.pidFile, 'utf8'));
  await until(() => !alive(pid));
});

test('deadline includes incomplete stdin and native authorization/initialization', async t => {
  const f = await fixture(t);
  const stdin = f.run('', { endInput: false });
  const result = await stdin.done; stdin.child.stdin.destroy();
  assert.equal(result.code, 124); assert.equal(result.stdout, '');
  const pending = await f.run("console.log('should not run');", { env: { MOON_TEST_STALL_INIT: '1' } }).done;
  assert.equal(pending.code, 124); assert.equal(pending.stdout, '');
  await until(async () => !alive(Number(await readFile(f.pidFile, 'utf8'))));
});

for (const [signal, status] of [['SIGINT',130],['SIGTERM',143]]) test(`${signal} interrupts a busy script and its native bridge`, async t => {
  const f = await fixture(t);
  const run = f.run("console.log('ready'); while(true) {}", { args: ['run','--timeout-ms','10000','-'] });
  await until(() => run.output().includes('ready'));
  run.child.kill(signal);
  const result = await run.done;
  assert.equal(result.code, status, result.stderr);
  await until(async () => !alive(Number(await readFile(f.pidFile, 'utf8'))));
});

test('explicit process exit cannot leave the transport bridge behind', async t => {
  const f = await fixture(t);
  const result = await f.run('process.exit(7)').done;
  assert.equal(result.code, 7);
  await until(async () => !alive(Number(await readFile(f.pidFile, 'utf8'))));
});

test('invalid deadline arguments fail before opening a native connection', async t => {
  const f = await fixture(t);
  for (const value of ['0','-1','1.5','NaN','Infinity','86400001','100ms']) {
    const result = await f.run('', { args: ['run','--timeout-ms',value,'-'] }).done;
    assert.equal(result.code,1); assert.match(result.stderr,/timeout-ms/); assert.equal(result.stdout,'');
  }
  await assert.rejects(readFile(f.pidFile), { code: 'ENOENT' });
});


test('ordinary child processes in the script group are stopped on deadline', async t => {
  const f = await fixture(t);
  const childPid = join(f.folder, 'descendant.pid');
  const result = await f.run(`
    const { spawn } = await import('node:child_process');
    const { writeFileSync } = await import('node:fs');
    const child = spawn(process.execPath, ['-e', 'setInterval(()=>{},100)'], { stdio:'ignore' });
    writeFileSync(${JSON.stringify(childPid)}, String(child.pid));
    await new Promise(()=>{});
  `).done;
  assert.equal(result.code, 124, result.stderr);
  await until(async () => !alive(Number(await readFile(childPid, 'utf8'))));
});
