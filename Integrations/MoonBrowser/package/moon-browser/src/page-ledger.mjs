import { mkdir, lstat, readFile, writeFile, rename, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import { homedir } from 'node:os';
import { randomUUID } from 'node:crypto';

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export class TaskCredentials {
  constructor(directory = join(homedir(), '.local', 'share', 'moon-browser', 'tasks')) { this.directory = directory; }
  async #path(id) {
    if (!uuid.test(id)) throw new Error('Invalid task UUID.');
    await mkdir(this.directory, { recursive: true, mode: 0o700 });
    const info = await lstat(this.directory);
    if (!info.isDirectory() || (info.mode & 0o077) || (process.getuid && info.uid !== process.getuid())) {
      throw new Error('Moon task credential directory must be owned by this user with mode 0700.');
    }
    return join(this.directory, `${id}.json`);
  }
  async save(task) {
    const path = await this.#path(task.taskId);
    const temp = `${path}.${randomUUID()}.tmp`;
    try {
      await writeFile(temp, JSON.stringify({ taskId: task.taskId, workspaceId: task.workspaceId, resumeToken: task.resumeToken }), { flag: 'wx', mode: 0o600 });
      await rename(temp, path);
    } finally { await unlink(temp).catch(() => {}); }
  }
  async read(id) {
    const path = await this.#path(id);
    const info = await lstat(path);
    if (!info.isFile() || (info.mode & 0o077) || (process.getuid && info.uid !== process.getuid())) throw new Error('Unsafe Moon task credential file.');
    const task = JSON.parse(await readFile(path, 'utf8'));
    if (task.taskId !== id || !uuid.test(task.workspaceId) || !uuid.test(task.resumeToken)) throw new Error('Invalid Moon task credentials.');
    return task;
  }
}
