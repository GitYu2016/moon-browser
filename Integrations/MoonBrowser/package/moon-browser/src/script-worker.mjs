import { readFile } from 'node:fs/promises';
import { installMoon } from './index.mjs';

let moon;
try {
  const file = process.argv[2];
  const code = file !== '-' ? await readFile(file, 'utf8') : await new Promise((resolve, reject) => {
    let text = ''; process.stdin.setEncoding('utf8');
    process.stdin.on('data', chunk => { text += chunk; });
    process.stdin.on('end', () => resolve(text)); process.stdin.on('error', reject);
  });
  moon = await installMoon();
  const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
  await new AsyncFunction('moon', '"use strict";\n' + code)(moon);
} catch (error) { console.error(error.message); process.exitCode = 1; }
finally { moon?.disconnect(); }
