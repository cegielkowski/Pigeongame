import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { DT } from '../shared/constants.js';

// browser-absolute imports; point them at the repo for node
const src = readFileSync(new URL('../public/js/net.js', import.meta.url), 'utf8')
  .replaceAll("'/shared/", `'${new URL('../shared/', import.meta.url)}`);
const { createPredictor, createTimeline } = await import(`data:text/javascript,${encodeURIComponent(src)}`);

const frame = (tick, x) => ({ tick: tick & 0xffff, pigeons: [{ id: 1, x, z: 0, yaw: 0, flags: 0, thin: 0.5 }] });

test('timeline stays smooth with jitter and across the tick wrap', () => {
  const tl = createTimeline();
  const jitter = [0, 0.03, 0.01, 0.05, 0.02];
  let prev = null;
  for (let i = 0; i < 100; i++) {
    const at = i * DT + jitter[i % 5];
    tl.push(frame(65500 + i, i * 0.08), at);
    const [p] = tl.sample(i * DT + 0.05);
    if (i > 45) assert.ok(p.x - prev >= 0 && p.x - prev < 0.13, `jump ${p.x - prev} at ${i}`);
    prev = p.x;
  }
});

test('predictor ignores plain latency, blends small errors, snaps big ones', () => {
  const go = { d: 0, g: 2, peck: false, aim: 0 };
  const srv = createPredictor({ x: 0, z: 8, yaw: 0 });
  const own = createPredictor({ x: 0, z: 8, yaw: 0 });
  const late = [];
  for (let i = 0; i < 20; i++) {
    srv.step(go);
    own.step(go);
    late.push({ ...srv.body });
    if (i > 3) own.correct(late[i - 3]);
  }
  assert.ok(Math.abs(own.body.z - srv.body.z) < 0.02);
  own.correct({ x: 0.6, z: own.body.z, yaw: 0 });
  assert.ok(own.body.x > 0.05 && own.body.x < 0.3);
  own.correct({ x: -9, z: -9, yaw: 1 });
  assert.equal(own.body.x, -9);
});

test('predictor absorbs a peck overshoot without moving backwards', () => {
  const own = createPredictor({ x: -10, z: 8, yaw: 0 });
  const walk = { d: 0, g: 1, peck: false, aim: 0 };
  for (let i = 0; i < 20; i++) own.step(walk);
  const srv = { x: -10, z: own.body.z - 0.3, yaw: 0 };
  own.body.peckT = 0.6;
  let z = own.body.z;
  for (let i = 0; i < 40; i++) {
    own.step(walk);
    if (i > 12) srv.z += 0.08;
    own.correct(srv);
    assert.ok(own.body.z >= z - 1e-9, `slid back at ${i}`);
    z = own.body.z;
  }
  for (let i = 0; i < 40; i++) {
    own.step({ ...walk, d: -1, g: 0 });
    own.correct(srv);
  }
  assert.ok(Math.abs(own.body.z - srv.z) < 0.05);
});

test('store counts rounds, records and hats without localStorage', async () => {
  globalThis.location = { search: '?lang=pt' };
  const { commitRound, data } = await import('../public/js/store.js');
  assert.deepEqual(commitRound({ survived: 30, kills: 1, title: 'Figurante' }), ['Título novo no álbum: Figurante']);
  const news = commitRound({ won: true, survived: 180, kills: 3, title: 'Rei da Praça' });
  assert.ok(news.includes('Chapéu liberado: Coroa') && news.includes('Recorde: 3 caçadores numa rodada'));
  assert.equal(data.hat, 'coroa');
  commitRound({ survived: 5 });
  assert.equal(data.streak, 0);
  assert.equal(data.bestStreak, 1);
});
