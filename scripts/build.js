import { cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';

// static half of the game for a CDN; same URLs server/index.js serves
const copies = [
  ['public', 'dist'],
  ['shared', 'dist/shared'],
  ['node_modules/three/build/three.module.js', 'dist/vendor/three/three.module.js'],
  ['node_modules/three/build/three.core.js', 'dist/vendor/three/three.core.js'],
  ['node_modules/@rive-app/canvas-lite/rive.js', 'dist/vendor/rive/rive.js'],
  ['node_modules/@rive-app/canvas-lite/rive.wasm', 'dist/vendor/rive/rive.wasm'],
];
await rm('dist', { recursive: true, force: true });
await mkdir('dist');
for (const [from, to] of copies) await cp(from, to, { recursive: true });

// share images need an absolute URL
const host = process.env.VERCEL_PROJECT_PRODUCTION_URL ?? 'localhost:3333';
const page = await readFile('dist/index.html', 'utf8');
await writeFile('dist/index.html', page.replaceAll('__ORIGIN__', `https://${host}`));
