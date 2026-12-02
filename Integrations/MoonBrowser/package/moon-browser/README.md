# Moon browser host

The independent Node host connects to Moon through the application's authorized
local MCP bridge. It runs ordinary local Node code. `globalThis.moon` is the client
object installed in the script process, not a web standard or an object exposed to
visited websites. Browser authority remains in Moon.

## Bundled command

Builds include `Contents/Resources/MoonBrowser/bin/moon`. It uses the same signed,
standalone Node runtime shipped for MoonBot; no system Node installation is needed.
The script resolves paths relative to the bundle, including when invoked through a
symlink. Moving the application preserves direct launcher use; an installed symlink
must be removed before moving the application and reinstalled afterward.

```sh
"/Applications/MoonBrowser.app/Contents/Resources/MoonBrowser/bin/moon" --help
"/Applications/MoonBrowser.app/Contents/Resources/MoonBrowser/bin/moon" doctor
"/Applications/MoonBrowser.app/Contents/Resources/MoonBrowser/bin/moon" install --bin-dir "$HOME/.local/bin"
```

These commands apply to an application built with the host. Add the chosen bin
directory to your PATH yourself. Installation only creates the `moon` symlink and
refuses to replace an existing file or another application's command. To undo it:

```sh
moon uninstall --bin-dir "$HOME/.local/bin"
```

Neither build nor `install` edits shell startup files, installs a global Skill, or
registers MCP configuration. `moon skill` prints the bundled Skill for review.
Existing native MCP installer settings remain valid. `moon mcp` delegates stdio to
Moon's native bridge and never exposes arbitrary Node execution as an MCP tool.

## Guides and examples

Use `moon guide en` or `moon guide zh-CN` for the matching installation,
connection and recovery guide. Run `moon examples` to verify the manifest and
locate the three local workshop flows. `moon skill` prints the matching Skill.

## Connection and diagnosis

Start the matching Moon instance and enable MCP in its settings. Bundled commands
locate their own application's executable and default data folder. Development
bundle `app.moonbrowser.Moon.dev` uses `MoonDev`; the other current app identities
use `Moon`, matching native `AppPaths`. Both use `device/mcp.sock` inside that folder.

Overrides, in priority order:

- `MOON_EXECUTABLE`: absolute native executable; if overridden, also specify the
  socket or data directory to avoid guessing another instance's identity.
- `MOON_SOCKET`: absolute socket path shown in Moon settings.
- `MOON_DATA_DIR`: absolute data root for the matching running instance, used when
  `MOON_SOCKET` is absent. This must match the environment used to start Moon.
- `MOON_TASK_STATE_DIR`: private host credentials directory, optional.

`moon doctor` checks local paths and socket type without opening an authorized
session. `moon capabilities` connects, triggers the normal browser approval if
needed, and checks native task protocol version 1 and `moon-mcp-refs-v1` snapshots.
Missing tools and incompatible versions fail before any task is created. An enabled
socket alone does not prove authorization or compatibility.

## Scripts

```sh
moon run - <<'JS'
const task = await moon.createTask('Read');
console.log(task.id);
await task.page().goto('https://example.com');
await task.page().wait();
console.log(await task.page().snapshot());
await task.close();
JS
```

`moon run` evaluates an async function body. Top-level `await` is supported; use
`await import(...)` for modules. Relative module imports resolve from the host
module, so use absolute module paths for application-specific imports. Static
import statements are not supported. `moon run` has a 300,000 ms (five-minute)
default deadline. Set it explicitly for longer work:

```sh
moon run --timeout-ms 900000 collect.mjs
```

`--timeout-ms` accepts an integer from 1 to 86,400,000 and precedes the file or `-`.
The supervisor's timer begins when it launches the script process, so reading the
script/stdin, authorization, connection setup and execution share the budget.
Normal Node startup of the supervisor precedes that timer. Native requests also
retain their own bounded timeouts; raising the script deadline does not renew a
task lease or extend native request limits.

The script runs in a separate process group. On timeout the supervisor sends
SIGTERM, then SIGKILL after a 250 ms grace period if needed. This terminates a
synchronous infinite loop and closes the native transport connection. On worker
exit the supervisor also cleans remaining processes in that group. Actual exit
latency includes startup, scheduling and termination grace; this is not a hard
real-time guarantee. Existing asynchronous handles may keep a script alive after
its function returns, and remain subject to the same deadline.

| Exit status | Meaning |
| --- | --- |
| 0 | Script process completed successfully |
| 1 | CLI setup or script error |
| 124 | Script deadline exceeded |
| 130 / 143 | Supervisor received SIGINT / SIGTERM |

An explicit `process.exit(code)` retains its status. Signal termination of the
worker maps to 128 plus the signal number. Values alone cannot prove business
success; scripts can set their own exit codes.

This is a local process lifetime boundary, not a security sandbox: Node code has
normal local permissions. Deliberately detached subprocesses and a supervisor
killed by SIGKILL are outside this cleanup guarantee. The current implementation
uses POSIX process groups for Moon's macOS host.

Errors go to stderr and exit nonzero; business output is streamed to stdout and
is not rolled back if a later operation fails.

`moon.createTask(name)` opens a Little Window in the Workspace's default Profile
or the `profileId` supplied. Call `await task.close()` when the work is complete.
Script completion disconnects and retains the windows for `await moon.resumeTask(taskId)`
while Moon stays open. Recovery credentials stay in private local files. Use
`task.finish()` to keep the result windows open, or `moon.createTaskSpace(name)`
when a persistent sidebar Space is wanted. Timeout and SIGINT/SIGTERM revoke active ownership; they do not
roll back browser actions or discard already-streamed stdout. Resume explicitly,
read the page and verify any uncertain submission before trying again. A live owner cannot be
replaced by another process even if that process has the recovery credential.

## Resume and locate controls

Each `moon run` invocation has fresh JavaScript variables. Retain the task ID,
then resume and locate controls in the same script. Use exact roles and accessible
names observed in a snapshot:

```js
const task = await moon.resumeTask('saved-task-uuid');
const page = task.page();
await page.getByRole('textbox', { name: 'Contact name' }).fill('Moon Tester');
await page.getByRole('textbox', { name: 'Contact email' }).fill('moon@example.test');
await page.getByRole('button', { name: 'Reserve' }).click();
console.log(await page.read()); // Verify the actual receipt before finishing.
```

`getByRole(role, { name, frameId? })` supports `fill(text)` and `click()`. Each
operation takes a fresh full-page snapshot filtered by role and resolves exactly
one matching accessible name, including after a redraw. It never stores an element
ref between operations. `frameId` may disambiguate frames using an ID from an
observed snapshot. Matching is exact and case-sensitive; regex, substring matching,
auto-wait and action retries are not supported. Names must be shorter than the
native 500-character truncation boundary.

Incomplete coverage (including unavailable cross-process frames), truncated output,
duplicate names, missing controls and disabled or unreferenced controls stop the
operation before input. Inspect a fresh snapshot to choose an explicit ref when
semantic selection cannot establish uniqueness. Native ref-based `fill`/`click`
remain available. A document or ownership change between snapshot and action is
rejected by Moon; a failed input is never automatically replayed. After an uncertain
submit result, inspect the page before deciding whether another action is needed.
Locators cannot bypass handoff, Stop or authorization.

## Snapshots and page events

`page.snapshot()` defaults to `full_page`. Use `{ scope: 'viewport', interactive: true }`
for visible main-frame elements or `{ scope: 'subtree', rootRef }` for an AX subtree.
Check `coverage.limitations` and `truncated` before inferring that an element is absent.
Viewport coverage is partial, including when child-frame geometry is unavailable.
Cross-process frame contents are currently reported as unavailable. Rows carry a
frame ID and document identity. Take a fresh snapshot after navigation, a stale
ref, or `resumeTask()` in another CLI invocation. A new control epoch issues new
refs even if the page still shows the same document.

On Chromium, use `await page.subscribeEvents()` before the action that can raise
an event. Use `await subscription.read(cursor)` with the cursor from the previous
read. A nonzero `dropped` means earlier events fell out of the bounded buffer.
Call `await subscription.close()` when finished. The subscription belongs to its
page and control epoch. With MCP, use `moon_page` with `tool: 'page_events'` and
`action: 'subscribe'`, `'read'`, or `'unsubscribe'` inside `arguments`.

Popup and chooser events report requests. Downloads report page-attributed progress
and terminal state. The application and user settings determine the download location.
For script dialogs, use `page.dialog('accept')` or `page.dialog('dismiss')`.
Raw CDP requires Moon's page JavaScript permission and provides a bounded method
allowlist. Check `await moon.capabilities()` for the available page events.

## Source development

Node 22+ is required; no npm dependencies are installed. With explicit connection
paths, use `node src/run.mjs run -` or import `connectMoon` from `src/index.mjs`.
The source package is private. Only active host source, metadata, this README,
project license and the matching Skill are copied into the application. The frozen
upstream source archive and its fixtures are excluded from the distribution.

## Resumable pagination

`task.collect(schema, options)` collects authorized HTTP(S) pages in the task's
Profile. Enable Moon's page JavaScript permission. Use the bundled launcher or
Node.js 22.13+ with `node:sqlite`. Each start URL starts a sequential partition.
Supply independent partitions to use multiple workers.

```js
const task = await moon.createTask('Read inventory');
console.log(task.id);
const summary = await task.collect({
  version: 'inventory-v1',
  starts: ['https://example.com/inventory?sort=id'],
  row: 'tr[data-id]',
  columns: [
    { name: 'id', attribute: 'data-id' },
    { name: 'name', selector: 'td.name' },
  ],
  key: 'id',
  ready: 'table.inventory',
  next: 'a[rel="next"]',
  login: 'form#sign-in',
}, { directory: '/absolute/path/to/private/inventory', workers: 1 });
console.log(summary);
await task.close();
```

The runner follows same-origin links matched by `next`. An absent next link ends
that partition. Site-specific `ready` and `login` selectors are optional. Missing
fields are `null` in JSONL and empty in CSV. CSV formula-like values are escaped.
The first record by start URL order, page order and row order wins for each
business key. The runner keeps its task pages available for resume and inspection.

On interruption or sign-in failure, resume the task ID and call `collect` again
with the same directory, schema and budgets. The checkpoint binds task, Workspace,
Profile and configuration. It preserves committed pages across control epochs.
Adjust `workers`, `retries` or `timeoutMs` on resume as needed. `signal` accepts an
`AbortSignal` and stops new work after any in-flight browser operation settles.
For an immediate stop, use Moon's Stop control or disconnect. The SDK renews the
active lease during a long collection. HTTP 429 and 5xx get bounded GET retries
with shared per-origin backoff inside this collection. HTTP 401/403 and detected
sign-in pages require user action. Increase throughput only within the site's limits.

Use `complete.json` as the publication marker for `records.jsonl` and `records.csv`.
It records output counts, byte lengths and SHA-256 digests. The private checkpoint
and artifacts can contain page content and URLs. By default the run allows up to
1,000 pages, 10,000 unique records and 32 MiB total CSV and JSONL. Up to eight task
pages may be used. A collection reserves at most four worker slots per origin
through navigation, load and extraction. The native scheduler separately admits
at most four task operations per origin. Redirects, subresources and site scripts
can issue further requests.
