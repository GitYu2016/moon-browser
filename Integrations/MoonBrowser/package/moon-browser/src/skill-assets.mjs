import { createHash } from 'node:crypto';
import { lstat, readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';

export async function verifySiteScripts(directory) {
  const manifest = JSON.parse(await readFile(join(directory, 'manifest.json'), 'utf8'));
  const isRecord = value => value !== null && typeof value === 'object' && !Array.isArray(value);
  if (manifest?.schemaVersion !== 1 || manifest.taskProtocolVersion !== 1 ||
      !isRecord(manifest.examples) || !isRecord(manifest.files) ||
      !Object.keys(manifest.examples).length || !Object.keys(manifest.files).length) {
    throw new Error('Unsupported Moon site-script manifest. Use the examples bundled with the app.');
  }
  for (const [id, scripts] of Object.entries(manifest.examples)) {
    if (!/^[a-z][a-z0-9-]*$/.test(id) || !Array.isArray(scripts) || !scripts.length ||
        scripts.some(name => typeof name !== 'string' || !name.endsWith('.mjs') || !Object.hasOwn(manifest.files, name))) {
      throw new Error(`Invalid Moon example entry: ${id}`);
    }
  }
  const expected = new Set(['manifest.json', ...Object.keys(manifest.files)]);
  const names = await readdir(directory);
  if (names.length !== expected.size || names.some(name => !expected.has(name))) {
    throw new Error('Moon example directory does not match its manifest. Restore the bundled examples.');
  }
  for (const [name, sha256] of Object.entries(manifest.files)) {
    if (!/^[a-z][a-z0-9-]*\.(?:mjs|html)$/.test(name) || typeof sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(sha256)) {
      throw new Error(`Invalid Moon example file entry: ${name}`);
    }
    const file = join(directory, name);
    if (!(await lstat(file)).isFile() || createHash('sha256').update(await readFile(file)).digest('hex') !== sha256) {
      throw new Error(`Moon example failed integrity verification: ${name}`);
    }
  }
  return { directory, taskProtocolVersion: manifest.taskProtocolVersion, examples: manifest.examples };
}
