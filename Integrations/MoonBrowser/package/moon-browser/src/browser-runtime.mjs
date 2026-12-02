import metadata from '../package.json' with { type: 'json' };
import { spawn } from 'node:child_process';

const LIMIT = 1_048_576;

/** Native --mcp verifies the socket peer; browser authorization assigns connection ownership. */
export class MoonTransport {
  #child;
  #pending = new Map();
  #buffer = Buffer.alloc(0);
  #next = 0;
  #closed = false;
  constructor({ executable, socket, spawnProcess = spawn }) {
    if (!executable?.startsWith('/') || !socket?.startsWith('/')) {
      throw new Error('Set absolute MOON_EXECUTABLE and MOON_SOCKET paths from Moon MCP settings.');
    }
    this.#child = spawnProcess(executable, ['--mcp', socket], { stdio: ['pipe', 'pipe', 'inherit'] });
    this.#child.stdout.on('data', chunk => this.#receive(chunk));
    this.#child.on('error', error => this.#fail(error));
    this.#child.on('exit', () => this.#fail(new Error('Moon connection closed. Explicitly resume the task in a new session.')));
    this.#child.stdin.on('error', error => this.#fail(error));
  }
  #receive(chunk) {
    this.#buffer = Buffer.concat([this.#buffer, chunk]);
    let end;
    while ((end = this.#buffer.indexOf(10)) >= 0) {
      if (end > LIMIT) return this.#fail(new Error('Moon response exceeds the message limit.'));
      const line = this.#buffer.subarray(0, end);
      this.#buffer = this.#buffer.subarray(end + 1);
      let response;
      try { response = JSON.parse(line.toString('utf8')); }
      catch { return this.#fail(new Error('Invalid Moon response.')); }
      const pending = this.#pending.get(response.id);
      if (!pending) continue;
      this.#pending.delete(response.id);
      clearTimeout(pending.timer);
      if (response.error) pending.reject(new Error(response.error.message));
      else pending.resolve(response.result);
    }
    if (this.#buffer.length > LIMIT) this.#fail(new Error('Moon response exceeds the message limit.'));
  }
  #fail(error) {
    if (this.#closed) return;
    this.#closed = true;
    for (const pending of this.#pending.values()) { clearTimeout(pending.timer); pending.reject(error); }
    this.#pending.clear();
    this.#child.kill();
  }
  request(method, params = {}) {
    if (this.#closed) return Promise.reject(new Error('Moon connection is closed.'));
    const id = ++this.#next;
    const data = JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n';
    if (Buffer.byteLength(data) > LIMIT) return Promise.reject(new Error('Moon request exceeds the message limit.'));
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => this.#fail(new Error('Moon request timed out; connection revoked.')), 125_000);
      this.#pending.set(id, { resolve, reject, timer });
      this.#child.stdin.write(data);
    });
  }
  async initialize() {
    await this.request('initialize', { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'moon-node', version: metadata.version } });
    this.#child.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n');
    try {
      const listed = await this.request('tools/list');
      for (const name of ['moon_task', 'moon_page', 'moon_cdp']) {
        if (!listed?.tools?.some(tool => tool.name === name)) {
          throw new Error('This Moon application does not provide task host tools. Update or rebuild Moon.');
        }
      }
      const capabilities = await this.call('moon_task', { action: 'capabilities' });
      if (capabilities?.protocolVersion !== 1 || capabilities.snapshot !== 'moon-mcp-refs-v1') {
        throw new Error('Incompatible Moon task protocol. Use the host bundled with this Moon application.');
      }
    } catch (error) { this.#fail(error); throw error; }
    return this;
  }
  async call(name, args) {
    const result = await this.request('tools/call', { name, arguments: args });
    const text = result?.content?.filter(item => item.type === 'text').map(item => item.text).join('\n') ?? '';
    if (result?.isError) throw new Error(text || 'Moon operation failed.');
    if (result?.content?.some(item => item.type !== 'text')) return result;
    try { return JSON.parse(text); } catch { return text; }
  }
  close() { this.#fail(new Error('Moon session closed.')); }
}
