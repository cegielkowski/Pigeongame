import * as brains from '../server/brains.js';
import { createRoom } from '../server/room.js';
import { BOTS_ONLY_SEC, DT, GROWL_EVERY, GROWL_SEC, HALF, LOBBY_SEC, LOCK_SEC, MAX_PLAYERS, PHASES, ROUND_SEC } from '../shared/constants.js';
import { decodeFrame, F, PHASE } from '../shared/protocol.js';
import { wrap } from '../shared/step.js';

const seeded = (a) => () => {
  a = (a + 0x6d2b79f5) | 0;
  let t = Math.imul(a ^ (a >>> 15), 1 | a);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const mean = (a) => (a.length ? a.reduce((s, v) => s + v, 0) / a.length : NaN);
const median = (a) => [...a].sort((x, y) => x - y)[Math.floor(a.length / 2)] ?? NaN;
const n2 = (v) => (Number.isFinite(v) ? v.toFixed(2) : '-');

const newStats = () => ({ sec: 0, still: 0, walk: 0, run: 0, turn: 0, path: 0, pecks: 0, coos: 0, growl: 0, crumb: 0, crumbN: 0 });

function wander(rng) {
  let until = 0;
  let msg = null;
  return (t) => {
    if (t < until) return null;
    until = t + 0.5 + rng() * 3;
    const d = rng() < 0.4 ? -1 : Math.floor(rng() * 32);
    msg = { t: 'in', d, g: d < 0 ? 0 : 1, aim: 0, peck: d < 0 && rng() < 0.5 };
    return msg;
  };
}

// bot brain fed only by wire messages, so a win here also proves it needs no hidden info
function hunter(rng, room, key) {
  const brain = brains.createBotBrain(rng);
  const world = { shots: [], deaths: [] };
  const seat = { you: null, info: { hunger: 0, gun: 'hidden', reload: 0, bread: 0, kills: 0 } };
  return {
    world,
    seat,
    act(t, seen, crumbs, timeLeft) {
      const me = seen.get(seat.you);
      if (!me) return;
      const { info } = seat;
      const pigeons = [...seen.values()];
      const a = brain.think(
        { hunger: info.hunger, gun: info.gun, reload: info.reload, bread: info.bread, kills: info.kills, ...me },
        {
          ...world, t, timeLeft, locked: t < LOCK_SEC, pigeons,
          crumbs: [...crumbs].map(([id, [x, z]]) => ({ id, x, z })),
        },
      );
      world.shots = [];
      world.deaths = [];
      room.handle(key, { t: 'in', d: a.d, g: a.g, aim: a.aim, peck: a.peck });
      room.handle(key, { t: 'gun', on: a.gun });
      if (a.coo) room.handle(key, { t: 'coo' });
      if (a.fire !== undefined) room.handle(key, { t: 'fire', aim: a.fire });
    },
  };
}

function playMatch(seed, mode) {
  const rng = seeded(seed);
  const m = { shots: 0, hits: 0, realHits: 0, kills: [], mobsKilled: 0, ms: [], alive: {}, t: 0, end: null, humanDied: null, growl: {}, starved: { real: 0, mob: 0 }, crowd: {} };
  const crumbs = new Map();
  const per = new Map();
  let prev = new Map();
  let you = null;
  let fresh = null;

  const onFrame = (f) => {
    if (f.phase !== PHASE.PLAY || m.end) return;
    m.t += DT;
    m.aliveNow = f.alive;
    for (const s of [60, 120, 175]) if (m.t >= s) m.alive[s] ??= f.alive;
    for (const s of [30, 60, 90, 120, 150, 175]) if (m.t >= s) m.crowd[s] ??= f.pigeons.length - f.alive;
    const now = new Map();
    for (const p of f.pigeons) {
      now.set(p.id, p);
      const q = prev.get(p.id);
      if (!q || p.flags & F.GUN) continue;
      if (!per.has(p.id)) per.set(p.id, newStats());
      const s = per.get(p.id);
      s.sec += DT;
      s[['still', 'walk', 'run'][p.flags & F.GAIT] ?? 'still'] += DT;
      s.turn += Math.abs(wrap(p.yaw - q.yaw));
      s.path += Math.hypot(p.x - q.x, p.z - q.z);
      if (p.flags & F.PECK && !(q.flags & F.PECK)) s.pecks++;
      if (p.flags & F.COO && !(q.flags & F.COO)) s.coos++;
      if (p.flags & F.GROWL) s.growl += DT;
      if (crumbs.size && Math.round(m.t / DT) % 10 === 0) {
        let best = HALF * 3;
        for (const [x, z] of crumbs.values()) best = Math.min(best, Math.hypot(x - p.x, z - p.z));
        s.crumb += best;
        s.crumbN++;
      }
    }
    const g = m.growl[PHASES.findLastIndex((p) => m.t > p.from)] ??= [];
    g.push(new Map(f.pigeons.map((p) => [p.id, p.flags & F.GROWL])));
    prev = now;
  };

  const on = {
    round: (o) => {
      you = o.you;
      for (const [id, x, z] of o.crumbs) crumbs.set(id, [x, z]);
    },
    crumbs: (o) => {
      for (const id of o.del ?? []) crumbs.delete(id);
      for (const [id, x, z] of o.add ?? []) crumbs.set(id, [x, z]);
    },
    shot: (o) => {
      m.shots++;
      if (o.hit >= 0) m.hits++;
    },
    die: (o) => {
      if (o.id === you) m.humanDied = m.t;
      if (o.starved) m.starved[o.real ? 'real' : 'mob']++;
      else if (o.real) {
        m.realHits++;
        m.kills.push(m.t);
      } else m.mobsKilled++;
    },
    end: (o) => {
      m.end = o;
      m.aliveNow = o.players.filter((p) => p.alive).length;
    },
  };

  const pros = new Map();
  const room = createRoom({
    rng, brains, priv: true, code: 'sim',
    send: (key, o) => {
      const pro = pros.get(key);
      if (pro) {
        if (o.t === 'round') pro.seat.you = o.you;
        else if (o.t === 'you') pro.seat.info = o;
        else if (o.t === 'shot') pro.world.shots.push(o);
        else if (o.t === 'die') pro.world.deaths.push(o);
      }
      if (key !== 'h') return;
      if (o instanceof ArrayBuffer) fresh = o;
      else on[o.t]?.(o);
    },
  });
  const keys = Array.from({ length: mode === 'full' ? MAX_PLAYERS : 1 }, (_, i) => (i ? `h${i}` : 'h'));
  for (const key of keys) {
    room.join(key, key);
    if (mode !== 'passive') pros.set(key, hunter(rng, room, key));
  }
  room.handle('h', { t: 'start' });
  const human = wander(rng);
  const limit = (LOBBY_SEC + ROUND_SEC + 10) / DT;
  for (let i = 0; i < limit && !m.end; i++) {
    const msg = pros.size ? null : human(i * DT);
    if (i % 3 === 0) for (const pro of pros.values()) pro.act(m.t, prev, crumbs, ROUND_SEC - m.t);
    if (msg) room.handle('h', msg);
    fresh = null;
    const t0 = performance.now();
    room.step();
    if (you !== null) m.ms.push(performance.now() - t0);
    if (fresh) onFrame(decodeFrame(fresh));
  }
  if (!m.end) throw new Error(`seed ${seed}: match never ended`);
  const bots = new Set(m.end.players.filter((p) => p.bot || mode === 'full').map((p) => p.id));
  const hunters = new Set(m.end.players.map((p) => p.id));
  m.stats = { bot: newStats(), mob: newStats() };
  for (const [id, s] of per) {
    const into = bots.has(id) ? m.stats.bot : hunters.has(id) ? null : m.stats.mob;
    if (into) for (const k in s) into[k] += s[k];
  }
  // GROWL shows GROWL_SEC of every GROWL_EVERY
  for (const k in m.growl) {
    const mobs = m.growl[k].flatMap((g) => [...g].filter(([id]) => !hunters.has(id)).map(([, v]) => (v ? 1 : 0)));
    m.growl[k] = (mean(mobs) * GROWL_EVERY) / GROWL_SEC;
  }
  return m;
}

function main(n, mode) {
  const all = Array.from({ length: n }, (_, i) => playMatch(i + 1, mode));
  const sum = (f) => all.reduce((s, m) => s + f(m), 0);
  const firsts = all.map((m) => m.kills[0]).filter((v) => v !== undefined);
  const reasons = Object.groupBy(all, (m) => m.end.reason);
  console.log(`matches ${n} (${{ passive: '1 passive human + 7 bots', active: '1 bot-driven human + 7 bots', full: '8 bot-driven humans' }[mode]})`);
  console.log('reasons', Object.entries(reasons).map(([k, v]) => `${k}:${v.length}`).join(' '));
  console.log(`length s: median ${n2(median(all.map((m) => m.t)))}  human died in ${all.filter((m) => m.humanDied !== null).length}/${n} (round cut to ${BOTS_ONLY_SEC}s once no human lives), before 20s in ${all.filter((m) => m.humanDied !== null && m.humanDied < 20).length}`);
  console.log(`first hunter kill s: median ${n2(median(firsts))}  matches without one ${n - firsts.length}`);
  for (const s of [60, 120, 175]) {
    const live = all.filter((m) => m.alive[s] !== undefined);
    console.log(`alive at ${s}s: ${n2(mean(live.map((m) => m.alive[s])))} over ${live.length} matches still running`);
  }
  const ends = Object.groupBy(all, (m) => m.aliveNow);
  console.log(`alive at end: ${n2(mean(all.map((m) => m.aliveNow)))}  (${Object.entries(ends).map(([k, v]) => `${k}:${v.length}`).join(' ')})`);
  console.log(`shots/match ${n2(sum((m) => m.shots) / n)}  hit rate ${n2(sum((m) => m.hits) / sum((m) => m.shots))}  hits on real hunters ${n2(sum((m) => m.realHits) / sum((m) => m.hits))}`);
  console.log(`real kills/match ${n2(sum((m) => m.realHits) / n)}  mobs killed/match ${n2(sum((m) => m.mobsKilled) / n)}`);
  console.log(`starved/match: hunters ${n2(sum((m) => m.starved.real) / n)}  mobs ${n2(sum((m) => m.starved.mob) / n)}`);
  console.log(`mobs left: ${[30, 60, 90, 120, 150, 175].map((s) => `${s}s ${n2(mean(all.map((m) => m.crowd[s]).filter(Number.isFinite)))}`).join('  ')}`);
  console.log(`mobs starving by phase: ${PHASES.map((_, k) => n2(mean(all.map((m) => m.growl[k]).filter(Number.isFinite)))).join(' ')}`);
  const ms = all.flatMap((m) => m.ms).sort((a, b) => a - b);
  console.log(`ms per tick: mean ${mean(ms).toFixed(3)}  p99 ${ms[Math.floor(ms.length * 0.99)].toFixed(3)}`);

  const rows = {};
  for (const k of ['mob', 'bot']) {
    const s = newStats();
    for (const m of all) for (const f in s) s[f] += m.stats[k][f];
    rows[k] = {
      still: n2(s.still / s.sec), walk: n2(s.walk / s.sec), run: n2(s.run / s.sec),
      'turn rad/s': n2(s.turn / s.sec), 'speed m/s': n2(s.path / s.sec),
      'pecks/min': n2((s.pecks / s.sec) * 60), 'coos/min': n2((s.coos / s.sec) * 60),
      'growl share': n2(s.growl / s.sec), 'crumb m': n2(s.crumb / s.crumbN),
    };
  }
  console.table(rows);
}

// usage: npm run sim [n] [passive|active|full]; `node --test` also collects files in test/
if (!process.env.NODE_TEST_CONTEXT) main(Number(process.argv[2]) || 40, process.argv[3] ?? 'passive');
