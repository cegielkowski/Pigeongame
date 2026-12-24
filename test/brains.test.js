import test from 'node:test';
import assert from 'node:assert/strict';
import { createBotBrain, createMobBrain } from '../server/brains.js';
import { DT, HALF, SCARE_R } from '../shared/constants.js';
import { F } from '../shared/protocol.js';
import { newBody, stepBody } from '../shared/step.js';

const seeded = (a) => () => {
  a = (a + 0x6d2b79f5) | 0;
  let t = Math.imul(a ^ (a >>> 15), 1 | a);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

const selfOf = (p, over) => ({ hunger: 0, gun: 'hidden', reload: 1, bread: 0, kills: 0, ...p, ...over });
const worldOf = (t, pigeons, over) => ({
  t, timeLeft: 180 - t, locked: false, pigeons, crumbs: [], shots: [], deaths: [], ...over,
});

function checkAction(a) {
  assert.ok(Number.isInteger(a.d) && a.d >= -1 && a.d <= 31, `d ${a.d}`);
  assert.ok([0, 1, 2].includes(a.g), `g ${a.g}`);
  assert.ok(Number.isFinite(a.aim), `aim ${a.aim}`);
  assert.equal(typeof a.peck, 'boolean');
  if (a.fire !== undefined) assert.ok(Number.isFinite(a.fire));
}

function flock(rng, n, make) {
  return Array.from({ length: n }, (_, id) => ({
    id, brain: make(id), body: newBody((rng() - 0.5) * 30, (rng() - 0.5) * 30, rng() * 6 - 3),
  }));
}
const view = (list) => list.map(({ id, body }) => ({ id, x: body.x, z: body.z, yaw: body.yaw, flags: 0 }));

test('long random runs give finite valid actions and never fire while locked or unready', () => {
  let fired = 0;
  for (let seed = 1; seed <= 4; seed++) {
    const rng = seeded(seed);
    const list = flock(rng, 30, (id) => (id % 2 ? createBotBrain(rng) : createMobBrain(rng)));
    const guns = list.map(() => 'hidden');
    for (let i = 0; i < 3600; i++) {
      const pigeons = view(list);
      for (const p of pigeons) p.flags = rng() < 0.05 ? Math.floor(rng() * 256) & ~F.GUN : 0;
      for (const id of [0, 2]) if ((i + id * 50) % 300 < 120) pigeons[id].flags |= F.GUN;
      const crumbs = Array.from({ length: 8 }, (_, id) => ({ id: id + (i >> 7), x: (id - 4) * 3, z: 2 }));
      const shots = rng() < 0.002 ? [{ id: 3, x: pigeons[3].x, z: pigeons[3].z, yaw: 1, len: 5, hit: -1 }] : [];
      const locked = i < 200 || rng() < 0.2;
      for (const one of list) {
        const gun = guns[one.id];
        const self = selfOf(pigeons[one.id], { hunger: rng(), gun });
        const a = one.brain.think(self, worldOf(i * DT, pigeons, { crumbs, shots, locked }));
        checkAction(a);
        if (a.fire !== undefined) {
          fired++;
          assert.ok(!locked && gun === 'ready', `fired locked=${locked} gun=${gun}`);
        }
        if (a.fire !== undefined) guns[one.id] = 'spent';
        else if (rng() < 0.08) guns[one.id] = a.gun ? (gun === 'hidden' ? 'drawing' : 'ready') : 'hidden';
        one.body.gun = guns[one.id] !== 'hidden';
        stepBody(one.body, a);
        assert.ok(Math.abs(one.body.x) <= HALF && Math.abs(one.body.z) <= HALF);
      }
    }
  }
  assert.ok(fired > 20, `fire path barely exercised: ${fired}`);
});

test('bot shoots a visible gunman once unlocked and ready, never before', () => {
  let hits = 0;
  const drew = new Set();
  for (let seed = 1; seed <= 40; seed++) {
    for (const mode of ['open', 'locked', 'unready']) {
      const bot = createBotBrain(seeded(seed));
      const body = newBody(0, 2, 0);
      let gun = 'hidden';
      let fire;
      for (let t = 0; t < 4 && fire === undefined; t += DT) {
        const me = { id: 1, x: body.x, z: body.z, yaw: body.yaw };
        const pigeons = [{ ...me, flags: 0 }, { id: 2, x: 0, z: 7, yaw: 0, flags: F.GUN }];
        const a = bot.think(selfOf(me, { gun }), worldOf(t, pigeons, { locked: mode === 'locked' && gun !== 'hidden' }));
        fire = a.fire;
        if (a.gun) {
          drew.add(mode);
          gun = mode !== 'unready' && gun !== 'hidden' ? 'ready' : 'drawing';
        }
        body.gun = gun !== 'hidden';
        stepBody(body, a);
      }
      if (mode !== 'open') assert.equal(fire, undefined, mode);
      else if (fire !== undefined) hits++;
    }
  }
  assert.equal(drew.size, 3);
  assert.ok(hits >= 20, `only ${hits}/40 fired back`);
});

test('bot suspicion ignores pigeons it cannot see, and catches the ones it can', () => {
  const watch = (me, other, seed) => {
    const bot = createBotBrain(seeded(seed));
    for (let t = 0; t < 4; t += DT) {
      bot.think(selfOf({ id: 1, ...me }), worldOf(t, [{ id: 1, ...me, flags: 0 }, { id: 2, ...other, flags: F.GUN | F.BREAD }], {
        shots: t === 0 ? [{ id: 2, x: other.x, z: other.z, yaw: 0, len: 12, hit: -1 }] : [],
      }));
    }
    return bot.suspicion(2);
  };
  for (let seed = 1; seed <= 20; seed++) {
    assert.equal(watch({ x: 9, z: 2, yaw: 0 }, { x: 9, z: 8, yaw: 0 }, seed), 0, 'behind the cart');
    assert.equal(watch({ x: 0, z: 2, yaw: 0 }, { x: 0, z: -5, yaw: 0 }, seed), 0, 'behind my back');
    assert.equal(watch({ x: 0, z: 2, yaw: 0 }, { x: 0, z: 8, yaw: 0 }, seed), 1, 'in plain view');
  }
});

test('mobs near a shot run away', () => {
  let near = 0;
  let fled = 0;
  for (let seed = 1; seed <= 60; seed++) {
    const rng = seeded(seed);
    const mob = createMobBrain(rng);
    const body = newBody(-1 + rng() * 2, 2 + rng() * 2, rng() * 6);
    const shot = { id: 9, x: 0, z: 0, yaw: 0, len: 12, hit: -1 };
    const start = Math.hypot(body.x, body.z);
    assert.ok(start < SCARE_R);
    for (let i = 0; i < 50; i++) {
      const a = mob.think(selfOf({ id: 1, ...body }), worldOf(20 + i * DT, [{ id: 1, ...body, flags: 0 }], { shots: i ? [] : [shot] }));
      stepBody(body, a);
    }
    near++;
    if (Math.hypot(body.x, body.z) > start + 2) fled++;
  }
  assert.ok(fled / near > 0.8, `${fled}/${near} fled`);
});

test('mobs do not get stuck: every one keeps covering ground', () => {
  const rng = seeded(7);
  const list = flock(rng, 60, () => createMobBrain(rng));
  const marks = new Map(list.map((o) => [o.id, new Set()]));
  for (let i = 0; i < 2400; i++) {
    const pigeons = view(list);
    for (const o of list) {
      stepBody(o.body, o.brain.think(selfOf(pigeons[o.id]), worldOf(i * DT, pigeons)));
      marks.get(o.id).add(`${Math.round(o.body.x / 2)},${Math.round(o.body.z / 2)}`);
    }
  }
  for (const [id, cells] of marks) assert.ok(cells.size >= 8, `mob ${id} covered ${cells.size} cells`);
});

test('starving bot neither draws nor fires', () => {
  for (const [hunger, gunOf] of [[1, 'hidden'], [0.95, 'hidden'], [1, 'ready']]) {
    for (let seed = 1; seed <= 20; seed++) {
      const bot = createBotBrain(seeded(seed));
      const me = { id: 1, x: 0, z: 2, yaw: 0 };
      const pigeons = [{ ...me, flags: 0 }, { id: 2, x: 0, z: 7, yaw: 0, flags: F.GUN }];
      let drew = false;
      for (let t = 0; t < 6; t += DT) {
        // third case: fed until drawn, then starving
        const fed = gunOf === 'ready' && !drew;
        const a = bot.think(selfOf(me, { hunger: fed ? 0 : hunger, gun: drew ? gunOf : 'hidden' }), worldOf(t, pigeons));
        assert.equal(a.fire, undefined);
        if (gunOf === 'hidden') assert.ok(!a.gun, 'drew while hungry');
        drew ||= !!a.gun;
      }
    }
  }
});
