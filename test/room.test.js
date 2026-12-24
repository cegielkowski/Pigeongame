import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as realBrains from '../server/brains.js';
import { createRoom } from '../server/room.js';
import {
  BET_CLOSE_SEC, BOTS_ONLY_SEC, BREAD_SEC, DRAW_SEC, DT, HOLSTER_SEC, LOBBY_SEC, LOCKED_OUT_SEC, LOCK_SEC, MAX_PLAYERS, MOBS, PHASES,
  RELOAD_SEC, RESULTS_SEC, ROUND_SEC, STARVE_SEC, TICK_HZ,
} from '../shared/constants.js';
import { F, PHASE, decodeFrame } from '../shared/protocol.js';

const ticks = (sec) => Math.round(sec * TICK_HZ);
const STILL = { d: -1, g: 0, aim: 0, peck: false };
const both = (create) => ({ createMobBrain: create, createBotBrain: create });
const stillBrains = both(() => ({ think: () => STILL }));

const seeded = (a) => () => {
  a = (a + 0x6d2b79f5) | 0;
  let t = Math.imul(a ^ (a >>> 15), 1 | a);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
};

function setup({ seed = 1, names = ['Ana'], brains = stillBrains, priv = true, pick = (b) => b } = {}) {
  const log = new Map(names.map((n) => [n, []]));
  const g = { log, bodies: null };
  g.room = createRoom({
    rng: seeded(seed),
    priv,
    code: 'TESTE',
    brains,
    assign: (bodies) => (g.bodies = pick(bodies)),
    send: (key, data) => log.get(key).push(data),
  });
  for (const n of names) g.room.join(n, n);
  g.run = (n) => { for (let i = 0; i < n; i++) g.room.step(); };
  g.json = (key = names[0], t) => log.get(key).filter((m) => !(m instanceof ArrayBuffer) && (!t || m.t === t));
  g.frames = (key = names[0]) => log.get(key).filter((m) => m instanceof ArrayBuffer);
  g.last = () => decodeFrame(g.frames().at(-1));
  return g;
}

const put = (p, x, z) => {
  Object.assign(p.body, { x, z });
  p.trail = p.trail.map(() => ({ x, z }));
};

function arena(opts) {
  const g = setup(opts);
  g.room.handle('Ana', { t: 'start' });
  g.bodies.forEach((p, i) => put(p, -18 + (i % 10) * 0.6, 17 + Math.floor(i / 10) * 0.35));
  [g.me] = g.bodies;
  g.mobs = g.bodies.slice(MAX_PLAYERS);
  put(g.me, 0, 4);
  g.do = (msg) => g.room.handle('Ana', msg);
  g.arm = () => {
    g.run(ticks(LOCK_SEC));
    g.do({ t: 'gun', on: true });
    g.run(ticks(DRAW_SEC) + 1);
    assert.equal(g.me.gun, 'ready');
  };
  g.feed = (who = [g.me]) => { for (const p of who) Object.assign(p, { ateAt: g.last().tick, hungryAt: null }); };
  g.fire = (aim = 0) => {
    g.do({ t: 'fire', aim });
    g.run(1);
    return g.json('Ana', 'shot').at(-1);
  };
  return g;
}

test('swapping human and mob labels changes no public byte', (t) => {
  const roaming = (idle, gunner, record) => both((rng) => {
    let act = STILL;
    let until = 0;
    return {
      think(self, world) {
        if (self.id === idle) return STILL;
        if (world.t >= until) {
          until = world.t + rng() * 1.5;
          const d = rng() < 0.3 ? -1 : Math.floor(rng() * 32);
          act = { d, g: d < 0 ? 0 : 1 + Math.floor(rng() * 2), aim: rng() * 6, peck: rng() < 0.4, coo: rng() < 0.1 };
        }
        record?.push({ tick: Math.round(world.t / DT), id: self.id, act });
        if (self.id !== gunner || world.locked) return act;
        return { ...act, gun: true, ...(self.gun === 'ready' && { fire: rng() * 6 }) };
      },
    };
  });
  const probe = setup({ seed: 7 });
  probe.room.handle('Ana', { t: 'start' });
  const [idle, gunner] = [probe.bodies[0].id, probe.bodies[7].id];

  const run = (names, pick, record, replay) => {
    const g = setup({ seed: 7, names, brains: roaming(idle, gunner, record), pick });
    g.room.handle(names[0], { t: 'start' });
    const byId = new Map(names.map((n, i) => [g.bodies[i].id, n]));
    for (let tick = 1; tick < ticks(PHASES[1].from); tick++) {
      for (const r of replay?.get(tick) ?? []) {
        const key = byId.get(r.id);
        if (!key) continue;
        g.room.handle(key, { t: 'in', ...r.act });
        if (r.act.coo) g.room.handle(key, { t: 'coo' });
      }
      g.room.step();
      if (g.json(names[0], 'die').length) break;
    }
    const open = g.json(names[0])
      .filter((m) => ['round', 'crumbs', 'shot'].includes(m.t))
      .map(({ you, ...m }) => JSON.stringify(m));
    return { g, open, frames: g.frames().slice(0, -1).map((f) => Buffer.from(f).toString('hex')) };
  };

  const record = [];
  const a = run(['Ana'], (b) => b, record);
  const b = run(['Bia', 'Caio', 'Duda'], (b) => [...b.slice(20, 23), b[7], ...b.slice(23)], null, Map.groupBy(record, (r) => r.tick));
  assert.notEqual(a.g.bodies[0].id, b.g.bodies[0].id);
  const moved = b.g.bodies.slice(0, 3).every((p) => p.turnedAt > 0);
  assert.ok(moved, 'humans really drove their bodies');
  assert.deepEqual(b.frames, a.frames);
  assert.deepEqual(b.open, a.open);
  const heard = a.open.filter((m) => m.startsWith('{"t":"shot"')).length;
  assert.ok(heard >= 2, `only ${heard} shots before the first death`);
  t.diagnostic(`${a.frames.length} frames, ${a.open.length} public messages, ${heard} shots compared`);
});

test('full match with real brains: no leak, valid winner, consistent kills', (t) => {
  for (const seed of [1, 2, 3]) {
    const names = ['Ana', 'Bia'];
    const g = setup({ seed, names, brains: realBrains, priv: false });
    const spent = [];
    while (g.room.phase !== PHASE.RESULTS) {
      const t0 = performance.now();
      g.run(1);
      if (g.room.phase === PHASE.PLAY) spent.push(performance.now() - t0);
      assert.ok(spent.length <= ticks(ROUND_SEC));
    }
    spent.sort((x, y) => x - y);
    t.diagnostic(`seed ${seed}: ${spent.length} ticks, mean ${(spent.reduce((x, y) => x + y) / spent.length).toFixed(3)} ms, p99 ${spent[Math.floor(spent.length * 0.99)].toFixed(3)} ms`);

    const [fa, fb] = names.map((n) => g.frames(n));
    assert.equal(fa.length, fb.length);
    assert.ok(fa.every((f, i) => Buffer.from(f).equals(Buffer.from(fb[i]))));

    const end = g.json('Ana', 'end')[0];
    const all = g.json('Ana');
    const hunters = new Map(end.players.map((p) => [p.id, p.name]));
    for (const { names: labels, ...m } of all.slice(0, all.indexOf(end))) {
      const text = JSON.stringify(m);
      assert.doesNotMatch(text, /"(bot|human|hunter|mob|seat|brain)"/i);
      if (m.t === 'lobby') continue;
      if (m.t === 'die') assert.equal(m.name, m.real ? hunters.get(m.id) : undefined);
      else for (const name of hunters.values()) assert.ok(!text.includes(name), text);
    }

    const dies = g.json('Ana', 'die');
    const sum = (k) => end.players.reduce((n, p) => n + p[k], 0);
    assert.equal(end.players.length, MAX_PLAYERS);
    assert.equal(sum('kills'), dies.filter((d) => d.real && !d.starved).length);
    assert.equal(sum('innocents'), dies.filter((d) => !d.real && !d.starved).length);
    assert.equal(sum('shots'), g.json('Ana', 'shot').length);
    assert.equal(end.players.filter((p) => p.alive).length, MAX_PLAYERS - dies.filter((d) => d.real).length);
    assert.deepEqual(end.players.map((p) => p.place), [1, 2, 3, 4, 5, 6, 7, 8]);
    assert.ok(end.players.every((p) => p.title));
    if (end.reason === 'none') assert.equal(end.winner, -1);
    else assert.ok(end.players[end.winner].alive);
    assert.equal(end.players[end.you].name, 'Ana');
  }
});

test('round starts from the lobby with 68 pigeons on one tick', () => {
  const g = setup({ priv: false });
  assert.equal(g.json('Ana', 'lobby')[0].startsIn, LOBBY_SEC);
  g.run(ticks(LOBBY_SEC) - 1);
  assert.equal(g.room.phase, PHASE.LOBBY);
  g.run(1);
  assert.equal(g.room.phase, PHASE.PLAY);
  assert.equal(g.room.joinable, false);
  const ids = g.last().pigeons.map((p) => p.id);
  assert.equal(new Set(ids).size, MOBS + MAX_PLAYERS);
  assert.deepEqual(ids, [...ids].sort((a, b) => a - b));
  assert.ok(ids.includes(g.json('Ana', 'round')[0].you));
});

test('gun: lock, draw, fire, lock-out, reload, holster', () => {
  const g = arena();
  const out = () => !!(g.last().pigeons.find((p) => p.id === g.me.id).flags & F.GUN);
  g.do({ t: 'gun', on: true });
  g.run(ticks(LOCK_SEC));
  assert.equal(out(), false);

  g.do({ t: 'gun', on: true });
  g.run(1);
  assert.equal(out(), true);
  g.run(ticks(DRAW_SEC) - 1);
  assert.equal(g.fire().id, g.me.id, 'fires DRAW_SEC after the draw');
  assert.equal(g.json('Ana', 'shot').length, 1);

  g.do({ t: 'gun', on: false });
  g.run(ticks(LOCKED_OUT_SEC) - 1);
  assert.equal(g.me.gun, 'spent');
  g.run(1);
  assert.equal(g.me.gun, 'holstering');
  g.run(ticks(HOLSTER_SEC) - 1);
  assert.equal(out(), true);
  g.run(1);
  assert.equal(out(), false);

  g.do({ t: 'gun', on: true });
  g.run(ticks(RELOAD_SEC - LOCKED_OUT_SEC - HOLSTER_SEC) - 1);
  g.fire();
  assert.equal(g.json('Ana', 'shot').length, 2, 'loaded again exactly RELOAD_SEC later');
  g.run(ticks(RELOAD_SEC) - 2);
  g.fire();
  assert.equal(g.json('Ana', 'shot').length, 2, 'one tick early is dropped');
  g.fire();
  assert.equal(g.json('Ana', 'shot').length, 3);
});

test('killing a mob gives bread; every pigeon in range is flagged scared', () => {
  const g = arena();
  put(g.mobs[0], 0, 8);
  put(g.mobs[1], 2, 6);
  put(g.bodies[1], -2, 6);
  g.arm();
  assert.equal(g.fire().hit, g.mobs[0].id);
  assert.deepEqual(g.json('Ana', 'die'), [{ t: 'die', id: g.mobs[0].id, real: false, left: 8 }]);
  const flags = (p) => g.last().pigeons.find((q) => q.id === p.id).flags;
  assert.ok(flags(g.me) & F.BREAD);
  assert.ok(!(flags(g.me) & F.SCARED));
  assert.ok(flags(g.mobs[1]) & F.SCARED);
  assert.ok(flags(g.bodies[1]) & F.SCARED);
  g.run(ticks(BREAD_SEC) - 1);
  assert.ok(flags(g.me) & F.BREAD);
  g.run(1);
  assert.ok(!(flags(g.me) & F.BREAD));
});

test('obstacle stops the shot; first body takes it; targets are rewound two ticks', () => {
  const g = arena();
  put(g.me, 2, 3);
  put(g.bodies[1], 6, 3);
  g.arm();
  g.me.body.yaw = Math.PI / 2;
  const wall = g.fire(Math.PI / 2);
  assert.equal(wall.hit, -1);
  assert.ok(Math.abs(wall.len - 1.55) < 1e-6);

  g.me.body.yaw = 0;
  put(g.me, 0, 4);
  put(g.bodies[1], 0, 9);
  put(g.mobs[0], 0.1, 7);
  g.run(ticks(RELOAD_SEC));
  assert.equal(g.fire().hit, g.mobs[0].id);

  g.run(ticks(RELOAD_SEC));
  g.bodies[1].body.x = 3;
  const hit = g.fire();
  assert.equal(hit.hit, g.bodies[1].id);
  const die = g.json('Ana', 'die').at(-1);
  assert.equal(die.real, true);
  assert.equal(die.name, g.bodies[1].seat.name);
  assert.equal(die.left, 7);
});

test('a laggy shooter hits what was on their screen, up to 250 ms back', () => {
  for (const [rtt, hits] of [[0, false], [0.2, true]]) {
    const g = arena();
    put(g.me, 0, 4);
    put(g.bodies[1], 0, 9);
    g.arm();
    put(g.bodies[1], 0, 9);
    g.run(1);
    g.bodies[1].body.x = 3;
    g.run(3);
    g.room.handle('Ana', { t: 'fire', aim: 0 }, rtt);
    g.run(1);
    assert.equal(g.json('Ana', 'shot').at(-1).hit === g.bodies[1].id, hits);
  }
});

test('victim gets a private death notice, near miss a whiz', () => {
  const g = arena({ names: ['Ana', 'Bia', 'Caio'] });
  put(g.bodies[1], 0, 9);
  put(g.bodies[2], 0.8, 7);
  g.arm();
  g.fire();
  const [{ names: _, ...dead }, ...more] = g.json('Bia', 'dead');
  assert.deepEqual([dead, more], [{ t: 'dead', by: g.me.id, killer: 'Ana', x: 0, z: 4, left: 7 }, []]);
  assert.deepEqual(g.json('Caio', 'whiz'), [{ t: 'whiz', yaw: 0 }]);
  assert.equal(g.json('Ana', 'dead').length + g.json('Ana', 'whiz').length + g.json('Bia', 'whiz').length, 0);
});

test('last hunter alive wins at once; bets and titles settle; room returns to lobby', () => {
  const g = arena({ names: ['Ana', 'Bia'] });
  g.run(ticks(LOCK_SEC));
  g.do({ t: 'gun', on: true });
  for (let i = 1; i < MAX_PLAYERS; i++) {
    put(g.bodies[i], 0, 8);
    g.run(ticks(RELOAD_SEC));
    assert.equal(g.room.phase, PHASE.PLAY);
    g.feed();
    g.fire();
    if (i === 1) {
      g.room.handle('Bia', { t: 'bet', id: g.me.id });
      g.room.handle('Bia', { t: 'bet', id: g.mobs[0].id });
    }
  }
  assert.equal(g.room.phase, PHASE.RESULTS);
  const [end] = g.json('Bia', 'end');
  assert.equal(end.reason, 'last');
  assert.equal(end.betWon, true);
  assert.equal(end.players[end.winner].id, g.me.id);
  assert.equal(end.players[end.winner].kills, 7);
  assert.equal(end.players[end.winner].title, 'Rei da Praça');
  assert.equal(end.players[end.you].title, 'Primeira Pena');
  assert.equal('betWon' in g.json('Ana', 'end')[0], false);
  g.run(ticks(RESULTS_SEC));
  assert.equal(g.room.phase, PHASE.LOBBY);
  assert.equal(g.json('Ana', 'lobby').at(-1).startsIn, null);
});

test('time-up: kills, then fewer mobs, then earliest last kill; zero kills is nobody', () => {
  const play = (scores) => {
    const g = arena();
    scores.forEach((s, i) => Object.assign(g.bodies[i].seat, s));
    for (let s = 0; s < ROUND_SEC; s++) {
      g.run(ticks(1));
      g.feed(g.bodies);
    }
    const [end] = g.json('Ana', 'end');
    return { reason: end.reason, winner: end.winner < 0 ? null : g.bodies.findIndex((p) => p.id === end.players[end.winner].id) };
  };
  assert.deepEqual(play([{ kills: 1 }, { kills: 2, innocents: 5 }]), { reason: 'time', winner: 1 });
  assert.deepEqual(play([{ kills: 2, innocents: 1 }, { kills: 2, innocents: 0 }]), { reason: 'time', winner: 1 });
  assert.deepEqual(play([{ kills: 1, lastKill: 90 }, { kills: 1, lastKill: 50 }]), { reason: 'time', winner: 1 });
  assert.deepEqual(play([]), { reason: 'none', winner: null });
});

test('a bot plays on for a hunter who leaves', () => {
  const g = arena({ names: ['Ana', 'Bia'] });
  put(g.bodies[1], 0, 8);
  g.arm();
  const before = g.json('Ana').length;
  g.room.leave('Bia');
  g.run(1);
  assert.equal(g.last().alive, 8);
  assert.equal(g.last().pigeons.length, 68);
  assert.ok(g.json('Ana').slice(before).every((m) => m.t === 'you'));
  g.fire();
  assert.deepEqual(g.json('Ana', 'die'), [{ t: 'die', id: g.bodies[1].id, real: true, name: 'Bia', left: 7 }]);
  assert.equal(g.me.seat.kills, 1);
});

test('round shortens when no human is left alive', () => {
  const g = arena({ names: ['Ana', 'Bia'] });
  g.log.set('Obs', []);
  g.room.join('Obs', 'Obs');
  g.room.leave('Ana');
  g.room.leave('Bia');
  g.run(ticks(BOTS_ONLY_SEC));
  assert.equal(g.room.phase, PHASE.PLAY);
  g.run(1);
  assert.equal(g.room.phase, PHASE.RESULTS);
});

test('private room waits for start; late joiner watches', () => {
  const g = setup();
  g.run(ticks(LOBBY_SEC) * 3);
  assert.equal(g.room.phase, PHASE.LOBBY);
  g.room.handle('Ana', { t: 'start' });
  assert.equal(g.room.phase, PHASE.PLAY);
  g.log.set('Bia', []);
  g.room.join('Bia', 'Bia');
  const [round] = g.json('Bia', 'round');
  assert.equal(round.you, null);
  assert.equal(round.looks.length, 68);

  const open = setup({ priv: false });
  open.room.handle('Ana', { t: 'start' });
  assert.equal(open.room.phase, PHASE.LOBBY);
});

test('a held peck shows no longer run and no other rhythm than mobs', () => {
  const g = arena();
  g.do({ t: 'in', d: -1, g: 0, aim: 0, peck: true });
  g.run(ticks(60));
  const line = g.frames().map((f) => (decodeFrame(f).pigeons.find((p) => p.id === g.me.id)?.flags & F.PECK ? 'P' : '.')).join('');
  const runs = line.match(/P+/g).map((r) => r.length);
  const gaps = line.match(/(?<=P)\.+(?=P)/g).map((r) => r.length);
  assert.ok(Math.max(...runs) <= 13, `run of ${Math.max(...runs)}`);
  assert.ok(gaps.every((n) => n >= 1 && n <= ticks(1.5) + 1), String(gaps));
  assert.ok(new Set(gaps).size > 3);
  let row = 1;
  for (const n of gaps) {
    row = n >= ticks(0.5) ? 1 : row + 1;
    assert.ok(row <= 5, `${row} pecks without a rest`);
  }
});

test('bets close near the end and with two hunters left', () => {
  const late = arena({ names: ['Ana', 'Bia'] });
  put(late.bodies[1], 0, 9);
  late.arm();
  late.fire();
  const { feed } = late;
  while (late.last().timeLeft >= BET_CLOSE_SEC) { feed(); late.run(1); }
  late.room.handle('Bia', { t: 'bet', id: late.me.id });
  late.run(ticks(BET_CLOSE_SEC));
  assert.equal('betWon' in late.json('Bia', 'end')[0], false);
  assert.equal(late.json('Bia', 'err').length, 0);

  const few = arena({ names: ['Ana', 'Bia'] });
  few.run(ticks(LOCK_SEC));
  few.do({ t: 'gun', on: true });
  for (let i = 1; i < MAX_PLAYERS - 1; i++) {
    put(few.bodies[i], 0, 8);
    few.run(ticks(RELOAD_SEC));
    few.feed();
    few.fire();
  }
  assert.equal(few.last().alive, 2);
  few.room.handle('Bia', { t: 'bet', id: few.me.id });
  few.run(ticks(ROUND_SEC));
  assert.equal('betWon' in few.json('Bia', 'end')[0], false);
  assert.equal(few.json('Bia', 'err').length, 0);
});

test('only an idle private lobby expires', () => {
  const g = setup();
  g.run(ticks(300));
  g.log.set('Bia', []);
  g.room.join('Bia', 'Bia');
  g.run(ticks(600) - 1);
  assert.equal(g.room.expired, false);
  g.run(1);
  assert.equal(g.room.expired, true);
  g.room.handle('Ana', { t: 'start' });
  assert.equal(g.room.expired, false);
});

test('direction is held 100 ms, a peck tap survives, crumbs reset hunger', () => {
  const g = arena();
  g.do({ t: 'in', d: 3, g: 1, aim: 0, peck: false });
  g.run(1);
  g.do({ t: 'in', d: 9, g: 1, aim: 0, peck: false });
  g.run(1);
  assert.equal(g.me.intent.d, 3);
  g.run(1);
  assert.equal(g.me.intent.d, 9);

  const [, x, z] = g.json('Ana', 'round')[0].crumbs[0];
  put(g.me, x, z);
  g.do({ t: 'in', d: -1, g: 0, aim: 0, peck: true });
  g.do({ t: 'in', d: -1, g: 0, aim: 0, peck: false });
  g.run(1);
  assert.ok(g.last().pigeons.find((p) => p.id === g.me.id).flags & F.PECK);
  assert.equal(g.json('Ana', 'crumbs')[0].del.length, 1);
  assert.equal(g.me.seat.crumbs, 1);

  g.run(ticks(PHASES[0].hunger));
  assert.ok(g.last().pigeons.every((p) => p.flags & F.GROWL), 'same hunger rule for all');
});

test('a starving hunter draws but cannot fire until it eats', () => {
  const g = arena();
  g.arm();
  g.run(ticks(PHASES[0].hunger - LOCK_SEC - DRAW_SEC) - 3);
  assert.ok(g.json('Ana', 'you').at(-1).hunger < 1);
  g.run(8);
  assert.equal(g.json('Ana', 'you').at(-1).hunger, 1);
  assert.equal(g.fire(), undefined);
  assert.equal(g.me.gun, 'ready');

  g.do({ t: 'gun', on: false });
  g.run(ticks(HOLSTER_SEC) + 1);
  const [crumb] = g.json('Ana', 'crumbs').at(-1)?.add ?? g.json('Ana', 'round')[0].crumbs;
  put(g.me, crumb[1], crumb[2]);
  g.do({ t: 'in', ...STILL, peck: true });
  g.do({ t: 'in', ...STILL });
  g.run(ticks(1));
  assert.equal(g.me.seat.crumbs, 1);
  g.do({ t: 'gun', on: true });
  g.run(ticks(DRAW_SEC) + 1);
  assert.ok(g.fire());
});

test('a starving pigeon thins for STARVE_SEC, then dies; a meal resets it; nobody scores', () => {
  const g = arena({ names: ['Ana', 'Bia'] });
  const [ana, bia, bot] = g.bodies;
  const mob = g.mobs[0];
  const thin = (p) => g.last().pigeons.find((q) => q.id === p.id)?.thin;
  const rest = g.bodies.filter((p) => ![ana, bia, mob].includes(p));
  const run = (sec, fed) => {
    for (let s = 0; s < sec; s++) {
      g.run(ticks(1));
      g.feed(fed);
    }
  };
  run(PHASES[0].hunger, rest);
  assert.equal(thin(ana), 0);
  // crosses the phase change: countdown must not jump
  run(STARVE_SEC / 2, rest);
  assert.ok(Math.abs(thin(ana) - 0.5) < 0.05 && thin(mob) === thin(ana), `thin ${thin(ana)}`);
  assert.ok(Math.abs(g.json('Ana', 'you').at(-1).starve - STARVE_SEC / 2) <= 1);
  assert.equal(thin(bot), 0);
  g.feed([bia]);
  run(STARVE_SEC / 2 - 1, rest);
  assert.equal(g.json('Ana', 'die').length, 0);
  run(2, rest);
  const dies = g.json('Bia', 'die').sort((a, b) => a.real - b.real);
  assert.deepEqual(dies, [
    { t: 'die', id: mob.id, real: false, starved: true, left: dies[0].left },
    { t: 'die', id: ana.id, real: true, name: 'Ana', starved: true, left: 7 },
  ]);
  const [{ names: _, ...dead }, ...more] = g.json('Ana', 'dead');
  assert.deepEqual([dead, more], [{ t: 'dead', starved: true, left: 7 }, []]);
  assert.ok(ana.seat.starved && !ana.seat.alive && bia.seat.alive);
  assert.equal(g.bodies.reduce((n, p) => n + (p.seat?.kills ?? 0) + (p.seat?.innocents ?? 0), 0), 0);
});

test('everyone starving on one tick leaves no winner', () => {
  const g = arena();
  g.run(ticks(PHASES[0].hunger + STARVE_SEC + 1));
  assert.equal(g.room.phase, PHASE.RESULTS);
  assert.equal(g.json('Ana', 'end').length, 1);
  assert.equal(g.json('Ana', 'end')[0].winner, -1);
});

test('a shot reaches across the whole plaza', () => {
  const g = arena();
  put(g.me, -10, -13);
  put(g.mobs[0], -10, 16);
  g.arm();
  const far = g.fire();
  assert.equal(far.hit, g.mobs[0].id);
  assert.ok(far.len > 28);
});

test('a pigeon grazed on the way does not steal a shot aimed further', () => {
  const g = arena();
  put(g.me, -10, -13);
  put(g.mobs[0], -10, 14);
  put(g.mobs[1], -9.75, 0);
  g.arm();
  assert.equal(g.fire().hit, g.mobs[0].id);
  g.run(ticks(RELOAD_SEC));
  assert.equal(g.fire().hit, g.mobs[1].id, 'near miss still forgiven when nothing is dead on');
});

test('the dead learn who the living hunters are; a mid-round watcher learns none', () => {
  const g = setup({ names: ['Ana', 'Bia', 'Eva'] });
  g.room.handle('Ana', { t: 'start' });
  const [ana, bia] = g.bodies;
  g.bodies.forEach((p, i) => put(p, -18 + (i % 10) * 0.6, 17 + Math.floor(i / 10) * 0.35));
  put(ana, 0, 4);
  put(bia, 0, 8);
  g.log.set('Leo', []);
  g.room.join('Leo', 'Leo');
  g.run(ticks(LOCK_SEC));
  g.room.handle('Ana', { t: 'gun', on: true });
  g.run(ticks(DRAW_SEC) + 1);
  g.room.handle('Ana', { t: 'fire', aim: 0 });
  g.run(1);
  const { names } = g.json('Bia', 'dead')[0];
  const alive = g.bodies.slice(0, MAX_PLAYERS).filter((p) => p !== bia).map((p) => p.id);
  assert.deepEqual(names.map(([id]) => id).sort(), alive.sort());
  assert.equal(new Map(names).get(ana.id), 'Ana');
  assert.ok(g.log.get('Leo').every((m) => !m.names || m.t === 'lobby'));
  assert.deepEqual(g.json('Ana', 'dead'), []);
});

test('a shot waits until the body faces it', () => {
  const g = arena();
  put(g.mobs[0], 0, -2);
  g.arm();
  assert.equal(g.fire(Math.PI), undefined);
  let yaw;
  for (let i = 0; i < 8 && !g.json('Ana', 'shot').length; i++) {
    ({ yaw } = g.me.body);
    g.run(1);
  }
  assert.equal(g.json('Ana', 'shot')[0].hit, g.mobs[0].id);
  assert.ok(Math.PI - Math.abs(yaw) < 0.5);
});

test('a lost player keeps moving like a mob and gets the body back on return', () => {
  const g = arena();
  g.room.away('Ana');
  assert.ok(g.me.brain);
  g.log.set('Ana2', []);
  g.room.move('Ana', 'Ana2');
  assert.equal(g.me.brain, null);
  assert.equal(g.json('Ana2', 'round')[0].you, g.me.id);
});

test('results are sent again to a socket swapped after the round', () => {
  const g = arena();
  while (!g.json('Ana', 'end').length) g.run(1);
  const [end] = g.json('Ana', 'end');
  g.log.set('Ana2', []);
  g.room.move('Ana', 'Ana2');
  assert.deepEqual(g.json('Ana2', 'end'), [end]);
});

test('a player lost in the lobby starts the round moved by a mob brain', () => {
  const g = setup({ names: ['Ana', 'Bia'] });
  g.room.away('Bia');
  g.room.handle('Ana', { t: 'start' });
  const [ana, bia] = g.bodies;
  assert.deepEqual([ana.brain, !!bia.brain], [null, true]);
  g.room.back('Bia');
  assert.equal(bia.brain, null);
});

test('a shot delayed by turning still hits what the shooter saw', () => {
  for (const [yaw, speed] of [[0, 4], [1.2, 4]]) {
    const g = arena();
    const target = g.mobs[0];
    put(g.me, 0, 0);
    put(target, 0, 8);
    g.arm();
    g.run(3);
    put(target, 0, 8);
    g.me.body.yaw = yaw;
    g.do({ t: 'fire', aim: 0 });
    for (let i = 0; i < 6 && !g.json('Ana', 'shot').length; i++) {
      g.run(1);
      target.body.x += speed / 20;
    }
    assert.equal(g.json('Ana', 'shot')[0].hit, target.id, `yaw ${yaw}`);
  }
});

test('a death missed while offline is told on return', () => {
  const g = arena({ names: ['Ana', 'Bia'] });
  put(g.bodies[1], 0, 9);
  g.arm();
  g.room.away('Bia');
  put(g.bodies[1], 0, 9);
  g.fire();
  g.log.set('Bia2', []);
  g.room.move('Bia', 'Bia2');
  assert.equal(g.json('Bia2', 'dead')[0].killer, 'Ana');
});
