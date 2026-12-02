import { lstat, mkdir, readlink, symlink, unlink } from 'node:fs/promises';
import { isAbsolute, join, resolve } from 'node:path';

/** Only the link owned by this exact application may be removed. Never replace another CLI. */
export async function installLauncher(launcher, directory, { remove = false } = {}) {
  if (!isAbsolute(directory ?? '')) throw new Error('Pass --bin-dir with an absolute directory.');
  if (!isAbsolute(launcher ?? '')) throw new Error('Install commands require the bundled Moon launcher.');
  const destination = join(directory, 'moon');
  let entry;
  try { entry = await lstat(destination); } catch (error) { if (error.code !== 'ENOENT') throw error; }
  if (entry) {
    if (!entry.isSymbolicLink() || resolve(directory, await readlink(destination)) !== launcher) {
      throw new Error('Another file or application owns this moon command; nothing was changed.');
    }
    if (remove) await unlink(destination);
  } else if (!remove) {
    await mkdir(directory, { recursive: true });
    // symlink fails atomically if another process created the destination meanwhile.
    await symlink(launcher, destination);
  }
  return { command: destination, installed: !remove };
}
