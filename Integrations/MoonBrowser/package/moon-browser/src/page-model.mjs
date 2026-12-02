import { collectTask } from './collect.mjs';
import { MoonLocator } from './locator.mjs';

export class MoonTask {
  #transport;
  #descriptor;
  constructor(transport, descriptor) { this.#transport = transport; this.#descriptor = descriptor; }
  toJSON() { return { ...this.#descriptor }; }
  get id() { return this.#descriptor.taskId; }
  get epoch() { return this.#descriptor.epoch; }
  get workspaceId() { return this.#descriptor.workspaceId; }
  scope() { return { taskId: this.id, workspaceId: this.workspaceId, epoch: this.epoch }; }
  page(handle = 'p1') {
    if (!/^p[1-9][0-9]*$/.test(handle)) throw new Error('Expected a p1/p2 page handle.');
    return new MoonPage(this, handle);
  }
  async call(tool, page, args = {}) {
    return this.#transport.call('moon_page', { ...this.scope(), tool, ...(page ? { page } : {}), arguments: args });
  }
  async cdp(page, method, params) { return this.#transport.call('moon_cdp', { ...this.scope(), page, method, params }); }
  collect(schema, options) { return collectTask(this, schema, options); }
  async pages() { return this.call('tabs_list'); }
  async newPage(url = 'about:blank') {
    if (url !== 'about:blank') {
      const parsed = new URL(url);
      if (!['http:', 'https:'].includes(parsed.protocol)) throw new Error('Moon pages require HTTP(S) URLs.');
    }
    const result = await this.call('tab_open', undefined, { url: 'about:blank' });
    const page = this.page(result.page);
    if (url !== 'about:blank') await page.goto(url);
    return page;
  }
  async #lifecycle(action, extra = {}) {
    const result = await this.#transport.call('moon_task', { action, ...this.scope(), ...extra });
    if (result?.taskId) this.#descriptor = result;
    return result;
  }
  renew() { return this.#lifecycle('renew'); }
  handoff() { return this.#lifecycle('handoff'); }
  finish() { return this.#lifecycle('finish'); }
  cleanup(pages) { return this.#lifecycle('cleanup', { pages }); }
  // Window closure validates ownership of every live window in one native call.
  async close() {
    if (this.#descriptor.presentation === 'window') return this.#lifecycle('close');
    const pages = await this.pages();
    if (pages.some(page => page.provenance !== 'agent')) throw new Error('User-owned pages prevent closing this task Space.');
    if (pages.length) await this.cleanup(pages.map(page => page.page));
    return this.#lifecycle('close');
  }
}

export class MoonPage {
  constructor(task, handle) { this.task = task; this.handle = handle; }
  call(tool, args = {}) { return this.task.call(tool, this.handle, args); }
  snapshot(options = {}) { return this.call('page_snapshot', options); }
  getByRole(role, options) { return new MoonLocator(this, role, options); }
  async subscribeEvents() {
    // Use the creating control epoch even if the task object later updates its descriptor.
    const epoch = this.task.epoch;
    const initial = await this.call('page_events', { action: 'subscribe' });
    const send = args => {
      if (this.task.epoch !== epoch) throw new Error('Page event subscription belongs to an earlier control epoch.');
      return this.call('page_events', { subscription: initial.subscription, ...args });
    };
    return Object.freeze({
      ...initial,
      read: (after = initial.cursor) => send({ action: 'read', after }),
      close: () => send({ action: 'unsubscribe' }),
    });
  }
  dialog(action, promptText) { return this.call('page_dialog', { action, ...(promptText === undefined ? {} : { promptText }) }); }
  read(options = {}) { return this.call('page_read', options); }
  goto(url) { return this.call('page_navigate', { url }); }
  wait(options = {}) { return this.call('page_wait', options); }
  screenshot() { return this.call('page_screenshot'); }
  evaluate(expression) { return this.call('page_evaluate', { expression }); }
  click(ref) { return this.call('page_click', { ref }); }
  fill(ref, text) { return this.call('page_fill', { ref, text }); }
  press(key) { return this.call('page_press', { key }); }
  show() { return this.call('tab_show'); }
  close() { return this.task.cleanup([this.handle]); }
  sendCDPMessage(method, params = {}) { return this.task.cdp(this.handle, method, params); }
}
