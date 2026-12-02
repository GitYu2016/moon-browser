#!/usr/bin/env node
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { installMoon } from './index.mjs';
import { bundleConfiguration, checkConnectionPaths, packageRoot, resolveConnection } from './connection.mjs';
import { installLauncher } from './installation.mjs';
import { runScript, scriptOptions } from './script-supervisor.mjs';
import { verifySiteScripts } from './skill-assets.mjs';

const [command, ...args] = process.argv.slice(2);
const metadata = JSON.parse(await readFile(join(packageRoot, 'package.json'), 'utf8'));
const help = `Moon browser host ${metadata.version}

  moon run [--timeout-ms <ms>] <file|->
                                   Run local Node code with globalThis.moon (default: 300000 ms)
  moon mcp                         Serve the authorized native MCP protocol
  moon doctor                      Check local executable and socket paths
  moon capabilities                Query the authorized browser's capabilities
  moon skill                       Print the matching browser Skill
  moon guide [en|zh-CN]            Print the matching setup and recovery guide
  moon examples                    Verify and list the bundled local examples
  moon install --bin-dir <path>     Add a symlink to this bundled launcher
  moon uninstall --bin-dir <path>   Remove only this application's symlink
  moon --version                   Print the host version

Bundled commands use the matching application and its data folder.
MOON_EXECUTABLE, MOON_SOCKET and MOON_DATA_DIR override connection paths.
Start Moon and enable MCP before connecting. First use requires browser approval.
`;

let moon;
try {
  if (!command || command === '--help' || command === 'help') {
    console.log(help);
  } else if (command === '--version') {
    console.log(metadata.version);
  } else if (['skill', 'guide', 'examples'].includes(command)) {
    const [language = 'en'] = args;
    if (command === 'guide' ? args.length > 1 || !['en', 'zh-CN'].includes(language) : args.length) {
      throw new Error(`Usage: moon ${command}${command === 'guide' ? ' [en|zh-CN]' : ''}`);
    }
    const bundle = await bundleConfiguration();
    if (bundle && bundle.version !== metadata.version) throw new Error('Moon host versions do not match. Reinstall the app.');
    const skill = join(packageRoot, bundle ? 'skill' : '../../skills/moon-browser');
    if (command === 'examples') {
      const result = await verifySiteScripts(join(skill, 'assets/site-scripts'));
      console.log(JSON.stringify({ hostVersion: metadata.version, status: 'verified', ...result }));
    } else {
      const file = command === 'skill' ? 'SKILL.md' : `references/guide-${language}.md`;
      const content = await readFile(join(skill, file), 'utf8');
      process.stdout.write(command === 'guide' ? `Moon browser host ${metadata.version}\n\n${content}` : content);
    }
  } else if (command === 'install' || command === 'uninstall') {
    if (args.length !== 2 || args[0] !== '--bin-dir') throw new Error(`Usage: moon ${command} --bin-dir <absolute-directory>`);
    const bundle = await bundleConfiguration();
    console.log(JSON.stringify(await installLauncher(bundle?.launcher, args[1], { remove: command === 'uninstall' })));
  } else if (command === 'doctor') {
    if (args.length) throw new Error('Usage: moon doctor');
    const connection = await resolveConnection();
    await checkConnectionPaths(connection);
    console.log(JSON.stringify({ hostVersion: metadata.version, nodeVersion: process.version, ...connection,
      status: 'paths-ready', note: 'Local paths only; use moon capabilities to verify authorization and protocol compatibility.' }));
  } else if (command === 'mcp') {
    if (args.length) throw new Error('Usage: moon mcp');
    const { executable, socket } = await resolveConnection();
    await checkConnectionPaths({ executable, socket });
    const child = spawn(executable, ['--mcp', socket], { stdio: 'inherit' });
    child.on('error', error => { console.error(error.message); process.exitCode = 1; });
    child.on('exit', code => { process.exitCode = code ?? 1; });
    for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => child.kill(signal));
  } else if (command === 'run') {
    process.exitCode = await runScript(scriptOptions(args));
  } else if (command === 'capabilities') {
    if (args.length) throw new Error('Usage: moon capabilities');
    moon = await installMoon();
    for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => { moon.disconnect(); process.exit(1); });
    console.log(JSON.stringify(await moon.capabilities()));
  } else throw new Error(`Unknown Moon command: ${command}. Use moon --help.`);
} catch (error) { console.error(error.message); process.exitCode = 1; }
finally { moon?.disconnect(); }
