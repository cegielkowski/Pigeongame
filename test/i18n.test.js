import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { test } from 'node:test';
import { EN } from '../public/js/i18n.js';

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const missing = (keys) => [...new Set(keys)].filter((k) => /\p{L}{2}/u.test(k) && !(k in EN));
const SAME = ['Português', 'Pombo', 'POMBO', 'WASD', 'Shift', 'Esc', 'Tab', 'Enter'];

test('every text in index.html has an English version', () => {
  const body = read('public/index.html').split('<body>')[1];
  const texts = [...body.matchAll(/>([^<]+)</g)].map((m) => m[1].trim());
  const labels = [...body.matchAll(/aria-label="([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(missing([...texts, ...labels]).filter((k) => !SAME.includes(k)), []);
});

test('every accented string and billboard line has an English version', () => {
  const files = [...readdirSync(new URL('../public/js', import.meta.url)).filter((f) => f !== 'i18n.js').map((f) => `public/js/${f}`), 'server/index.js'];
  const names = /const (?:NAMES|BOT_NAMES) = \[[^\]]*\]/g;
  const keys = files.flatMap((f) => [...read(f).replace(names, '').matchAll(/(?<=[(,?:\[] ?|^\s*)'((?:[^'\\\n]|\\.)*[À-ú](?:[^'\\\n]|\\.)*)'/gm)].map((m) => m[1].replaceAll('\\u00a0', '\u00a0')));
  const painted = [...read('public/js/scene.js').matchAll(/(?:text|small)\(g, '([^']+)'/g)].map((m) => m[1]);
  const direct = files.flatMap((f) => [...read(f).matchAll(/\bt\([^;\n]*?\)/g)].flatMap((m) => [...m[0].matchAll(/'([^'\n]+)'/g)].map((s) => s[1].replaceAll('\\u00a0', '\u00a0'))));
  assert.deepEqual(missing([...keys, ...painted, ...direct]).filter((k) => !SAME.includes(k)), []);
});

test('placeholders survive translation', () => {
  const slots = (s) => [...s.matchAll(/\{\w+\}/g)].map((m) => m[0]).sort().join();
  for (const [pt, en] of Object.entries(EN)) assert.equal(slots(en), slots(pt), pt);
});
