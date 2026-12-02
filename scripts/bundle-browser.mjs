#!/usr/bin/env node
import { cpSync, chmodSync, existsSync, lstatSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { execFileSync } from 'node:child_process';
import { verifySiteScripts } from '../Integrations/MoonBrowser/package/moon-browser/src/skill-assets.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const integration = join(root, 'Integrations/MoonBrowser');

// No second Node distribution: the app's already validated and signed runtime is shared.
export async function bundleBrowser(app, { executable, bundleId } = {}) {
  const contents = join(resolve(app), 'Contents');
  const plist = key => execFileSync('/usr/libexec/PlistBuddy', ['-c', `Print :${key}`, join(contents, 'Info.plist')], { encoding: 'utf8' }).trim();
  executable ??= plist('CFBundleExecutable');
  bundleId ??= plist('CFBundleIdentifier');
  if (!/^[\w-]+$/.test(executable)) throw new Error('Invalid application executable name');
  if (!existsSync(join(contents, 'MacOS', executable))) throw new Error('Bundle Moon executable before its browser host');
  if (!existsSync(join(contents, 'Resources/MoonBot/runtime/bin/node'))) throw new Error('Bundle the application Node runtime first');
  const output = join(contents, 'Resources/MoonBrowser');
  if (existsSync(output)) throw new Error('MoonBrowser host destination already exists; use a fresh staging application');
  await verifySiteScripts(join(integration, 'skills/moon-browser/assets/site-scripts'));
  mkdirSync(output, { recursive: true });
  const copy = (from, to) => cpSync(from, to, { recursive: true, filter(path) {
    if (lstatSync(path).isSymbolicLink()) throw new Error(`Unexpected source symlink: ${path}`);
    return true;
  } });
  for (const name of ['src', 'package.json', 'README.md']) copy(join(integration, 'package/moon-browser', name), join(output, name));
  copy(join(integration, 'skills/moon-browser'), join(output, 'skill'));
  copy(join(root, 'LICENSE'), join(output, 'LICENSE'));
  const version = JSON.parse(readFileSync(join(output, 'package.json'), 'utf8')).version;
  writeFileSync(join(output, 'bundle.json'), JSON.stringify({ schemaVersion: 1, version, executable,
    dataFolder: bundleId === 'app.moonbrowser.Moon.dev' ? 'MoonDev' : 'Moon' }, null, 2) + '\n');
  const launcher = join(output, 'bin/moon');
  mkdirSync(join(output, 'bin'));
  if (existsSync(launcher)) throw new Error('Moon launcher destination already exists');
  writeFileSync(launcher, `#!/bin/sh
set -eu
entry="$0"
# Resolve installed symlinks, including relative targets and application paths with spaces.
while [ -L "$entry" ]; do
  parent="$(CDPATH= cd -- "$(/usr/bin/dirname -- "$entry")" && pwd -P)"
  target="$(/usr/bin/readlink "$entry")"
  case "$target" in /*) entry="$target" ;; *) entry="$parent/$target" ;; esac
done
host="$(CDPATH= cd -- "$(/usr/bin/dirname -- "$entry")/.." && pwd -P)"
node="$host/../MoonBot/runtime/bin/node"
if [ ! -x "$node" ]; then
  echo 'Moon bundled Node runtime is missing. Reinstall or rebuild Moon.' >&2
  exit 1
fi
exec "$node" "$host/src/run.mjs" "$@"
`);
  chmodSync(launcher, 0o755);
  return output;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  if (!process.argv[2]) throw new Error(`Usage: node ${basename(process.argv[1])} <staging.app>`);
  console.log(`Moon browser host staged at ${await bundleBrowser(process.argv[2])}`);
}
