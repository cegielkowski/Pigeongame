import { transform } from 'esbuild';
import { cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';

// static half of the game for a CDN; same URLs server/index.js serves
const copies = [
  ['public', 'dist'],
  ['shared', 'dist/shared'],
  ['node_modules/@rive-app/canvas-lite/rive.js', 'dist/vendor/rive/rive.js'],
  ['node_modules/@rive-app/canvas-lite/rive.wasm', 'dist/vendor/rive/rive.wasm'],
];
await rm('dist', { recursive: true, force: true });
await mkdir('dist');
for (const [from, to] of copies) await cp(from, to, { recursive: true });

// share images need an absolute URL
const host = process.env.VERCEL_PROJECT_PRODUCTION_URL ?? 'localhost:3333';
const page = await readFile('dist/index.html', 'utf8');
await writeFile('dist/index.html', page.replace('content="/img/og.jpg"', `content="https://${host}/img/og.jpg"`));

// three ships unminified
await mkdir('dist/vendor/three', { recursive: true });
for (const name of ['three.module.js', 'three.core.js']) {
  const { code } = await transform(await readFile(`node_modules/three/build/${name}`, 'utf8'), { minify: true, format: 'esm' });
  await writeFile(`dist/vendor/three/${name}`, code);
}
