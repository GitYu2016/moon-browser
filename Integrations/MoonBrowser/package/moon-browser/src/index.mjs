import { MoonTransport } from './browser-runtime.mjs';
import { TaskCredentials } from './page-ledger.mjs';
import { MoonTask } from './page-model.mjs';
import { resolveConnection, checkConnectionPaths } from './connection.mjs';

export async function connectMoon({ executable = process.env.MOON_EXECUTABLE, socket = process.env.MOON_SOCKET,
  transport, credentials = new TaskCredentials(process.env.MOON_TASK_STATE_DIR) } = {}) {
  if (!transport) {
    const connection = await resolveConnection({ executable, socket });
    await checkConnectionPaths(connection);
    transport = new MoonTransport(connection);
  }
  try { await transport.initialize(); }
  catch (error) { transport.close(); throw error; }
  const create = async (action, name, { profileId } = {}) => {
    const created = await transport.call('moon_task', { action, name, ...(profileId ? { profileId } : {}) });
    try { await credentials.save(created); }
    catch (error) {
      if (action === 'createWindow') {
        const { taskId, workspaceId, epoch } = created;
        try { await transport.call('moon_task', { action: 'close', taskId, workspaceId, epoch }); }
        catch { /* The user may have taken control. */ }
      }
      transport.close();
      throw error;
    }
    const { resumeToken, ...descriptor } = created;
    return new MoonTask(transport, descriptor);
  };
  return Object.freeze({
    capabilities: () => transport.call('moon_task', { action: 'capabilities' }),
    createTask: (name, options) => create('createWindow', name, options),
    createTaskSpace: (name, options) => create('create', name, options),
    async resumeTask(taskId) {
      const saved = await credentials.read(taskId);
      const current = await transport.call('moon_task', { action: 'inspect', ...saved });
      const descriptor = await transport.call('moon_task', { action: 'resume', ...saved, epoch: current.epoch });
      return new MoonTask(transport, descriptor);
    },
    disconnect: () => transport.close(),
  });
}

export async function installMoon(options) {
  if (Object.hasOwn(globalThis, 'moon')) throw new Error('globalThis.moon already exists.');
  const moon = await connectMoon(options);
  Object.defineProperty(globalThis, 'moon', { value: moon, configurable: true });
  return moon;
}
