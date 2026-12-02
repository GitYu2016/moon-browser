function failure(code, message) {
  return Object.assign(new Error(message), { code });
}

/** Exact semantic selection. Native refs are resolved for one action and never cached. */
export class MoonLocator {
  #page;
  #role;
  #name;
  #frameId;
  constructor(page, role, options) {
    if (typeof role !== 'string' || !role.trim()) throw new TypeError('A locator needs a nonempty AX role.');
    if (!options || typeof options !== 'object' || typeof options.name !== 'string') {
      throw new TypeError('A locator needs an exact accessible name string.');
    }
    // Native snapshot names are capped at 500 Unicode scalars; equality at that boundary is unsafe.
    if ([...options.name].length >= 500) throw new TypeError('Locator name must be shorter than 500 Unicode characters.');
    if (Object.keys(options).some(key => !['name', 'frameId'].includes(key))) throw new TypeError('Unknown locator option. Only name and frameId are supported.');
    if (options.frameId !== undefined && (typeof options.frameId !== 'string' || !options.frameId)) {
      throw new TypeError('Locator frameId must be a nonempty observed frame ID.');
    }
    this.#page = page;
    this.#role = role;
    this.#name = options.name;
    this.#frameId = options.frameId;
  }

  async #act(tool, args) {
    const epoch = this.#page.task.epoch;
    // Role filtering reduces output without excluding other candidates with the exact role.
    const snapshot = await this.#page.snapshot({ scope: 'full_page', query: this.#role });
    if (this.#page.task.epoch !== epoch) {
      throw failure('MOON_LOCATOR_EPOCH', 'Control epoch changed while resolving the locator. Resume only when authorized.');
    }
    if (snapshot?.scope !== 'full_page' || snapshot.truncated !== false || !Array.isArray(snapshot.elements)
        || snapshot.coverage?.complete !== true || !Array.isArray(snapshot.coverage.limitations)
        || snapshot.coverage.limitations.length !== 0) {
      throw failure('MOON_LOCATOR_COVERAGE', 'Snapshot coverage is incomplete. Inspect page.snapshot() and its coverage; locator input was not sent.');
    }
    const matches = snapshot.elements.filter(row => row?.role === this.#role && row.name === this.#name
      && (this.#frameId === undefined || row.frameId === this.#frameId));
    if (!matches.length) throw failure('MOON_LOCATOR_NOT_FOUND', 'No exact role/name match. Inspect a fresh snapshot and use an observed accessible name.');
    if (matches.length !== 1) throw failure('MOON_LOCATOR_AMBIGUOUS', 'Multiple exact role/name matches. Inspect a fresh snapshot; use an observed frameId or an explicit native ref.');
    const target = matches[0];
    if (typeof target.ref !== 'string' || !target.ref || target.disabled === true) {
      throw failure('MOON_LOCATOR_UNACTIONABLE', 'The matching element has no native ref or is disabled. Locator input was not sent.');
    }
    // The native host validates document, frame and epoch again. Never retry a failed input:
    // a response can fail after the page has already received the action.
    return this.#page.call(tool, { ref: target.ref, ...args });
  }

  click() { return this.#act('page_click', {}); }
  fill(text) {
    if (typeof text !== 'string') throw new TypeError('Locator fill text must be a string.');
    return this.#act('page_fill', { text });
  }
}
