import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { constants } from 'node:os';

export function scriptOptions(args) {
  let timeoutMs = 300_000;
  if (args[0] === '--timeout-ms') {
    if (!/^[0-9]+$/.test(args[1] ?? '') || !Number.isSafeInteger(Number(args[1]))
        || Number(args[1]) < 1 || Number(args[1]) > 86_400_000) {
      throw new Error('--timeout-ms must be an integer from 1 to 86400000 milliseconds.');
    }
    timeoutMs = Number(args[1]);
    args = args.slice(2);
  }
  if (args.length !== 1 || (args[0].startsWith('-') && args[0] !== '-')) {
    throw new Error('Usage: moon run [--timeout-ms <milliseconds>] <file|->');
  }
  return { file: args[0], timeoutMs };
}

/** The supervisor owns the clock; user code cannot block its event loop. */
export function runScript({ file, timeoutMs }) {
  // Moon's bundled runtime is currently macOS-only. Process-group cleanup is a POSIX contract.
  if (process.platform === 'win32') throw new Error('Moon script supervision currently requires a POSIX host.');
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [fileURLToPath(new URL('./script-worker.mjs', import.meta.url)), file], {
      detached: true, stdio: 'inherit',
    });
    let outcome;
    let escalation;
    let settled = false;
    const terminateGroup = signal => {
      if (!child.pid) return;
      try { process.kill(-child.pid, signal); }
      catch (error) { if (error.code !== 'ESRCH') console.error(`Moon process cleanup failed: ${error.message}`); }
    };
    const stop = (code, message, signal) => {
      if (settled || outcome !== undefined) return;
      outcome = code;
      console.error(message);
      // The native --mcp child shares this group. Revoke its connection even if JS blocks/ignores signals.
      terminateGroup(signal);
      escalation = setTimeout(() => terminateGroup('SIGKILL'), 250);
    };
    const interrupt = () => stop(130, 'Moon script interrupted. Partial output may exist; inspect before repeating actions.', 'SIGINT');
    const terminate = () => stop(143, 'Moon script terminated. Partial output may exist; inspect before repeating actions.', 'SIGTERM');
    process.on('SIGINT', interrupt);
    process.on('SIGTERM', terminate);
    const deadline = setTimeout(() => stop(124,
      `Moon script deadline exceeded (${timeoutMs} ms). Partial output may exist; inspect before repeating actions.`, 'SIGTERM'), timeoutMs);
    const finish = (code, error) => {
      if (settled) return;
      settled = true;
      clearTimeout(deadline); clearTimeout(escalation);
      process.removeListener('SIGINT', interrupt); process.removeListener('SIGTERM', terminate);
      // Also covers process.exit(), uncaught failures and worker exit before its descendants exit.
      terminateGroup('SIGKILL');
      if (error) reject(error); else resolve(outcome ?? code);
    };
    child.once('error', error => finish(1, error));
    child.once('exit', (code, signal) => finish(code ?? (128 + (constants.signals[signal] ?? 1))));
  });
}
