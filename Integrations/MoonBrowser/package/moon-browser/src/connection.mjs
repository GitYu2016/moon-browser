import { access, readFile, stat } from 'node:fs/promises';
import { constants } from 'node:fs';
import { isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { homedir } from 'node:os';

export const packageRoot = fileURLToPath(new URL('../', import.meta.url));
export async function bundleConfiguration(root = packageRoot) {
  let value;
  try { value = JSON.parse(await readFile(join(root, 'bundle.json'), 'utf8')); }
  catch (error) { if (error.code === 'ENOENT') return undefined; throw error; }
  if (value.schemaVersion !== 1 || !/^[\w-]+$/.test(value.executable) || !['Moon', 'MoonDev'].includes(value.dataFolder)) {
    throw new Error('Unsupported Moon host bundle. Rebuild or reinstall the application.');
  }
  const contents = resolve(root, '../..');
  return { ...value, executable: join(contents, 'MacOS', value.executable), launcher: join(root, 'bin/moon') };
}

export async function resolveConnection({ executable, socket, env = process.env, root = packageRoot, home = homedir() } = {}) {
  const bundle = await bundleConfiguration(root);
  const explicitExecutable = executable ?? env.MOON_EXECUTABLE;
  executable ??= env.MOON_EXECUTABLE ?? bundle?.executable;
  socket ??= env.MOON_SOCKET;
  if (!socket && env.MOON_DATA_DIR) {
    if (!isAbsolute(env.MOON_DATA_DIR)) throw new Error('MOON_DATA_DIR must be absolute.');
    socket = join(env.MOON_DATA_DIR, 'device/mcp.sock');
  }
  // A source checkout has no authoritative app identity: require explicit paths.
  if (!socket && bundle && !explicitExecutable) socket = join(home, 'Library/Application Support', bundle.dataFolder, 'device/mcp.sock');
  if (!executable || !socket || !isAbsolute(executable) || !isAbsolute(socket)) {
    throw new Error('Set absolute MOON_EXECUTABLE and MOON_SOCKET paths from Moon MCP settings (or MOON_DATA_DIR for the matching instance).');
  }
  return { executable, socket };
}

export async function checkConnectionPaths(connection) {
  try { await access(connection.executable, constants.X_OK); }
  catch { throw new Error('Moon executable is missing or not executable. Rebuild Moon or correct MOON_EXECUTABLE.'); }
  try { if (!(await stat(connection.socket)).isSocket()) throw new Error('not socket'); }
  catch { throw new Error('Moon socket is unavailable. Start the matching Moon instance, enable MCP in settings, and check MOON_SOCKET or MOON_DATA_DIR.'); }
}
