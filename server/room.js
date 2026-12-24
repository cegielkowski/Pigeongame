import {
  FACE_RAD, FACE_TICKS,
  BET_CLOSE_SEC, BODY_R, BOTS_ONLY_SEC, BREAD_SEC, COO_COOLDOWN, COO_SEC, CRUMBS_PER_ZONE, DOOMED, DRAW_SEC, DT, FAST_SEC,
  GROWL_EVERY, GROWL_SEC, HALF, HOLSTER_SEC, LOBBY_SEC, LOCKED_OUT_SEC, LOCK_SEC, MAX_PLAYERS, MOBS, PECK_REACH, PECK_SEC,
  PHASES, PLUMAGES, RELOAD_SEC, RESULTS_SEC, ROUND_SEC, SCARE_R, SCARE_SEC, STARVE_SEC, TICK_HZ, WALK, WHIZ_DIST,
  ZONE_R, ZONE_SEC,
} from '../shared/constants.js';
import { F, PHASE, decodeFrame, encodeFrame } from '../shared/protocol.js';
import { collide, hitScan, newBody, stepBody, wrap } from '../shared/step.js';

const TAU = Math.PI * 2;
const HOLD_TICKS = 2;
const YOU_TICKS = 4;
const REWIND_TICKS = 2;
// past 250 ms, shooter eats the lag: slow pong must not buy more
const MAX_LAG_TICKS = 5;
const NEAR_MIN_SEC = 3;
const NEAR_DIST = 3;
const LOBBY_IDLE_SEC = 600;
const PECK_GAP = [0.05, 0.4];
const PECK_REST = [0.5, 1.5];
const SPAWN_GAP = 0.7;

const BOT_NAMES = [
  'Pombo Correio', 'Asa Delta', 'Zé Arrulho', 'Dona Pomba', 'Milho Verde', 'Bico Doce', 'Farofa', 'Pena Dura',
  'Pirão', 'Cagão da Praça', 'Tia Rola', 'Pastel de Feira', 'Seu Migalha', 'Coxinha', 'Pão Dormido', 'Juca Asinha',
  'Rolinha Brava', 'Capitão Bico', 'Quirera', 'Beto Voador', 'Pipoca', 'Vovô Grasnado', 'Pombo Sem Dono', 'Paçoca',
];

const ticks = (sec) => Math.round(sec * TICK_HZ);
const dist = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);
const round2 = (v) => Math.round(v * 100) / 100;

function shuffle(list, rng) {
  for (let i = list.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [list[i], list[j]] = [list[j], list[i]];
  }
  return list;
}

// sfc32; 128-bit seed, else a mob's walk brute-forces its brain
function fork(rng) {
  let [a, b, c, d] = Array.from({ length: 4 }, () => (rng() * 2 ** 32) | 0);
  const next = () => {
    const t = (((a + b) | 0) + d) | 0;
    d = (d + 1) | 0;
    a = b ^ (b >>> 9);
    b = (c + (c << 3)) | 0;
    c = ((c << 21) | (c >>> 11)) + t | 0;
    return (t >>> 0) / 2 ** 32;
  };
  for (let i = 0; i < 12; i++) next();
  return next;
}

function place(rng, margin, gap, others) {
  let spot;
  for (let i = 0; i < 40; i++) {
    const span = HALF - margin;
    spot = { x: (rng() * 2 - 1) * span, z: (rng() * 2 - 1) * span };
    collide(spot);
    if (others.every((o) => dist(o, spot) >= gap)) break;
  }
  return spot;
}

const byRank = (a, b) => b.alive - a.alive
  || (a.alive ? b.kills - a.kills || a.innocents - b.innocents || a.lastKill - b.lastKill : b.diedAt - a.diedAt);

function giveTitles(seats, winner) {
  const most = (key, min) => {
    const top = seats.reduce((a, b) => (b[key] > a[key] ? b : a));
    return top[key] >= min ? top : null;
  };
  const first = seats.filter((s) => !s.alive).sort((a, b) => a.diedAt - b.diedAt)[0];
  const [corn, coos, crumbs] = [most('innocents', 2), most('coos', 1), most('crumbs', 1)];
  for (const s of seats) {
    if (s === winner) s.title = 'Rei da Praça';
    else if (s === corn) s.title = 'Inimigo do Milho';
    else if (s.kills >= 2 && s.kills === s.shots) s.title = 'Sangue-Frio';
    else if (s.alive && !s.shots) s.title = 'Pombo Exemplar';
    else if (s === coos) s.title = 'Boca Nervosa';
    else if (s === crumbs) s.title = 'Barriga Cheia';
    else if (s === first) s.title = 'Primeira Pena';
    else if (s.shots >= 2 && !s.kills) s.title = 'Mira de Estagiário';
    else s.title = 'Figurante';
  }
}

/** assign(bodies, rng) orders the bodies that get a hunter; humans take the first ones. */
export function createRoom({ rng, priv = false, code, send, brains, assign = shuffle }) {
  const players = new Map();
  let phase = PHASE.LOBBY;
  let tick = 0;
  let phaseEnd = ticks(LOBBY_SEC);
  let idleAt = ticks(LOBBY_IDLE_SEC);
  let started = 0;
  let left = 0;
  let pigeons = [];
  let seats = [];
  let crumbs = new Map();
  let nextCrumb = 0;
  let crumbRng;
  let delta;
  let view = [];
  let shots = [];
  let deaths = [];

  const elapsed = () => tick - started;
  const locked = () => phase !== PHASE.PLAY || elapsed() < ticks(LOCK_SEC);
  const stage = () => PHASES.findLast((p) => elapsed() >= ticks(p.from));
  const crumbList = () => [...crumbs.values()];
  const wireCrumb = (c) => [c.id, round2(c.x), round2(c.z)];
  const hungerOf = (p) => Math.min(1, (tick - p.ateAt) / ticks(stage().hunger));
  const starvedFor = (p) => (p.hungryAt === null ? 0 : tick - p.hungryAt);
  const reloadOf = (p) => Math.max(0, p.reloadAt - tick) / ticks(RELOAD_SEC);
  const breadOf = (p) => Math.max(0, p.breadTill - tick) * DT;

  function broadcast(msg) {
    for (const key of players.keys()) send(key, msg);
  }

  function sendLobby() {
    broadcast({
      t: 'lobby',
      room: code,
      priv,
      names: [...players.values()].map((p) => p.name),
      startsIn: priv ? null : Math.max(0, Math.ceil((phaseEnd - tick) * DT)),
      max: MAX_PLAYERS,
    });
  }

  function sendRound(player, resume = false) {
    send(player.key, {
      t: 'round',
      at: started,
      you: (resume && !player.seat?.alive ? null : player.seat?.id) ?? null,
      ...(resume && { resume }),
      looks: pigeons.map((p) => [p.id, p.plumage]),
      crumbs: crumbList().map(wireCrumb),
      hunters: left,
    });
  }

  function toLobby() {
    phase = PHASE.LOBBY;
    phaseEnd = tick + ticks(LOBBY_SEC);
    idleAt = tick + ticks(LOBBY_IDLE_SEC);
    pigeons = [];
    seats = [];
    left = 0;
    crumbs.clear();
    for (const p of players.values()) p.seat = null;
    sendLobby();
  }

  function layCrumbs() {
    delta.del.push(...crumbs.keys());
    crumbs.clear();
    const zones = [];
    for (let i = 0; i < stage().zones; i++) {
      const zone = place(crumbRng, ZONE_R, ZONE_R * 2, zones);
      zones.push(zone);
      for (let j = 0; j < CRUMBS_PER_ZONE; j++) dropCrumb(zone);
    }
  }

  function dropCrumb(zone) {
    const a = crumbRng() * TAU;
    const r = Math.sqrt(crumbRng()) * ZONE_R;
    const crumb = { id: nextCrumb++, x: zone.x + Math.sin(a) * r, z: zone.z + Math.cos(a) * r, zone };
    collide(crumb);
    crumbs.set(crumb.id, crumb);
    delta.add.push(wireCrumb(crumb));
  }

  function spawn(id, others) {
    const { x, z } = place(rng, BODY_R, SPAWN_GAP, others);
    const yaw = wrap(rng() * TAU);
    const own = fork(rng);
    return {
      id,
      x,
      z,
      plumage: Math.floor(rng() * PLUMAGES),
      rank: rng(),
      rng: own,
      peckRng: fork(own),
      peckAt: 0,
      pecksLeft: 0,
      body: newBody(x, z, yaw),
      trail: Array.from({ length: REWIND_TICKS + MAX_LAG_TICKS + 1 }, () => ({ x, z })),
      seat: null,
      brain: null,
      thinkAt: tick + Math.floor(own() * 3),
      sawShots: 0,
      sawDeaths: 0,
      want: { d: -1, g: 0, aim: yaw, peck: false },
      intent: { d: -1, g: 0, aim: yaw, peck: false },
      turnedAt: -HOLD_TICKS,
      tapPeck: false,
      wantCoo: false,
      cooAt: -Infinity,
      wantGun: false,
      fire: null,
      gun: 'hidden',
      gunAt: 0,
      lockTill: 0,
      reloadAt: 0,
      breadTill: 0,
      scaredTill: 0,
      ateAt: tick,
      hungryAt: null,
      fastAt: Infinity,
      dead: false,
    };
  }

  function startRound() {
    phase = PHASE.PLAY;
    started = tick;
    phaseEnd = tick + ticks(ROUND_SEC);
    left = MAX_PLAYERS;
    shots = [];
    deaths = [];
    delta = { add: [], del: [] };

    const ids = shuffle(Array.from({ length: 256 }, (_, i) => i), rng).slice(0, MOBS + MAX_PLAYERS);
    pigeons = [];
    for (const id of ids) pigeons.push(spawn(id, pigeons));
    crumbRng = fork(rng);
    layCrumbs();
    delta = { add: [], del: [] };

    const hosts = assign([...pigeons], rng).slice(0, MAX_PLAYERS);
    const humans = [...players.values()];
    const botNames = shuffle([...BOT_NAMES], rng);
    seats = hosts.map((p, i) => {
      const player = humans[i] ?? null;
      const seat = {
        id: p.id, p, player, name: player?.name ?? botNames.pop(), bot: !player, alive: true, diedAt: 0, starved: false,
        kills: 0, innocents: 0, shots: 0, coos: 0, crumbs: 0, lastKill: 0, near: new Map(), foes: new Set(),
      };
      if (player) Object.assign(player, { seat, youAt: -YOU_TICKS, youLast: '' });
      p.seat = seat;
      return seat;
    });
    for (const p of pigeons) {
      if (!p.seat) p.brain = brains.createMobBrain(p.rng);
      else if (p.seat.bot) p.brain = brains.createBotBrain(p.rng);
      else if (p.seat.player.lost) p.brain = brains.createMobBrain(p.rng);
    }
    const doomed = pigeons.filter((p) => !p.seat).sort((a, b) => a.rank - b.rank).slice(0, DOOMED);
    const [from, to] = FAST_SEC;
    doomed.forEach((p, i) => { p.fastAt = tick + ticks(from + ((to - from) * i) / DOOMED); });
    pigeons.sort((a, b) => a.id - b.id);
    view = decodeFrame(frame()).pigeons;
    for (const player of humans) {
      player.bet = player.end = player.dead = null;
      sendRound(player);
    }
  }

  function finish(reason) {
    seats.sort(byRank);
    const none = !seats[0].alive || (reason === 'time' && !seats[0].kills);
    const winner = none ? null : seats[0];
    giveTitles(seats, winner);
    const list = seats.map((s, i) => ({
      id: s.id, name: s.name, bot: s.bot, kills: s.kills, innocents: s.innocents, shots: s.shots, starved: s.starved,
      survived: round2(((s.alive ? tick : s.diedAt) - started) * DT), place: i + 1, alive: s.alive, title: s.title,
      crumbs: s.crumbs,
    }));
    for (const player of players.values()) {
      send(player.key, player.end = {
        t: 'end',
        reason: none ? 'none' : reason,
        winner: none ? -1 : 0,
        you: seats.indexOf(player.seat),
        ...(player.bet !== null && { betWon: winner?.id === player.bet }),
        players: list,
        near: nearest(player.seat),
      });
    }
    phase = PHASE.RESULTS;
    phaseEnd = tick + ticks(RESULTS_SEC);
    for (const p of pigeons) p.wantGun = false;
  }

  function nearest(seat) {
    let best = null;
    for (const [other, n] of seat?.near ?? []) {
      if (!seat.foes.has(other) && (!best || n.ticks > best.ticks)) best = { ...n, name: other.name };
    }
    if (!best || best.ticks < ticks(NEAR_MIN_SEC)) return null;
    return { name: best.name, sec: round2(best.ticks * DT), dist: round2(best.sum / best.ticks) };
  }

  function trackNear() {
    for (const { seat } of players.values()) {
      if (!seat?.alive) continue;
      for (const other of seats) {
        if (other === seat || !other.alive) continue;
        const d = dist(seat.p.body, other.p.body);
        if (d > NEAR_DIST) continue;
        const n = seat.near.get(other) ?? { ticks: 0, sum: 0 };
        n.ticks++;
        n.sum += d;
        seat.near.set(other, n);
      }
    }
  }

  function think(p) {
    p.thinkAt = tick + 2 + Math.floor(p.rng() * 2);
    const { x, z, yaw } = p.body;
    const action = p.brain.think(
      {
        id: p.id, x, z, yaw, hunger: hungerOf(p), gun: p.gun, reload: reloadOf(p), bread: breadOf(p),
        kills: p.seat?.kills ?? 0, fasting: tick >= p.fastAt,
      },
      {
        t: elapsed() * DT, timeLeft: (phaseEnd - tick) * DT, locked: locked(), pigeons: view, crumbs: crumbList(),
        shots: shots.slice(p.sawShots), deaths: deaths.slice(p.sawDeaths),
      },
    );
    p.sawShots = shots.length;
    p.sawDeaths = deaths.length;
    steer(p, action);
    if (action.coo) p.wantCoo = true;
    if (action.gun !== undefined) setGun(p, action.gun);
    if (action.fire !== undefined) p.fire = { aim: action.fire, lag: 0, at: tick, till: tick + FACE_TICKS };
  }

  function steer(p, { d, g, aim, peck }) {
    p.want = { d, g, aim: Number.isFinite(aim) ? aim : p.want.aim, peck: !!peck };
    if (peck) p.tapPeck = true;
  }

  function setGun(p, on) {
    if (p.seat && (!on || !locked())) p.wantGun = on;
  }

  function applyIntent(p) {
    const { want, intent } = p;
    intent.aim = want.aim;
    // held key would chain pecks forever; no mob does
    intent.peck = (want.peck || p.tapPeck) && tick >= p.peckAt;
    p.tapPeck = false;
    if ((want.d !== intent.d || want.g !== intent.g) && tick - p.turnedAt >= HOLD_TICKS) {
      intent.d = want.d;
      intent.g = want.g;
      p.turnedAt = tick;
    }
    if (p.wantCoo && tick - p.cooAt >= ticks(COO_COOLDOWN)) {
      p.cooAt = tick;
      if (p.seat && phase === PHASE.PLAY) p.seat.coos++;
    }
    p.wantCoo = false;
  }

  function restBeak(p) {
    const rand = ([min, max]) => min + p.peckRng() * (max - min);
    if (!p.pecksLeft || tick - p.peckAt > ticks(PECK_REST[0])) p.pecksLeft = 2 + Math.floor(p.peckRng() * 4);
    p.pecksLeft--;
    // +1: float residue keeps peckT > 0 one extra tick
    p.peckAt = tick + ticks(PECK_SEC) + 1 + ticks(rand(p.pecksLeft ? PECK_GAP : PECK_REST));
  }

  function stepGun(p) {
    if (tick >= p.gunAt) {
      if (p.gun === 'drawing') p.gun = 'spent';
      else if (p.gun === 'holstering') p.gun = 'hidden';
    }
    if (p.gun === 'spent' && tick >= p.reloadAt) p.gun = 'ready';
    if (p.gun === 'hidden' && p.wantGun) {
      p.gun = 'drawing';
      p.gunAt = tick + ticks(DRAW_SEC);
    } else if (!p.wantGun && !['hidden', 'holstering'].includes(p.gun) && tick >= p.lockTill) {
      p.gun = 'holstering';
      p.gunAt = tick + ticks(HOLSTER_SEC);
    }
    p.body.gun = p.gun !== 'hidden';
  }

  function shoot(p, { aim, lag }) {
    const back = MAX_LAG_TICKS - lag;
    const { x, z } = p.body;
    const yaw = wrap(aim);
    const [dx, dz] = [Math.sin(yaw), Math.cos(yaw)];
    const { len, victim } = hitScan(x, z, yaw, pigeons.filter((q) => q !== p), (q) => q.trail[back]);

    p.gun = 'spent';
    p.lockTill = tick + ticks(LOCKED_OUT_SEC);
    p.reloadAt = tick + ticks(RELOAD_SEC);
    p.seat.shots++;
    const shot = { t: 'shot', id: p.id, x, z, yaw, len, hit: victim?.id ?? -1 };
    shots.push(shot);
    broadcast(shot);

    for (const q of pigeons) {
      if (q === p) continue;
      // everyone in range, hunters too: flag on mobs only would out the rest
      if (dist(q.body, p.body) <= SCARE_R) q.scaredTill = tick + ticks(SCARE_SEC);
      if (q === victim || !q.seat?.player) continue;
      const [ox, oz] = [q.trail[back].x - x, q.trail[back].z - z];
      const along = Math.max(0, Math.min(len, ox * dx + oz * dz));
      if (Math.hypot(ox - dx * along, oz - dz * along) <= WHIZ_DIST) send(q.seat.player.key, { t: 'whiz', yaw });
    }
    if (victim) {
      kill(victim, p);
      if (left <= 1) finish('last');
    }
  }

  function starve() {
    // own clock: phase change shortens hunger, must not skip the countdown
    for (const p of pigeons) if (hungerOf(p) >= 1) p.hungryAt ??= tick;
    for (const p of pigeons.filter((q) => starvedFor(q) >= ticks(STARVE_SEC))) kill(p, null);
    if (left <= 1) finish('last');
  }

  function kill(q, by) {
    const { seat } = q;
    q.dead = true;
    pigeons = pigeons.filter((o) => o !== q);
    if (seat) {
      dropSeat(seat);
      seat.starved = !by;
    }
    if (seat && by) {
      by.seat.kills++;
      by.seat.lastKill = tick;
      by.seat.foes.add(seat);
      seat.foes.add(by.seat);
    } else if (by) {
      by.seat.innocents++;
      by.breadTill = tick + ticks(BREAD_SEC);
    }
    const die = { t: 'die', id: q.id, real: !!seat, ...(seat && { name: seat.name }), ...(!by && { starved: true }), left };
    deaths.push(die);
    broadcast(die);
    if (seat?.player) send(seat.player.key, seat.player.dead = { t: 'dead', ...(by ? { by: by.id, killer: by.seat.name, x: by.body.x, z: by.body.z } : { starved: true }), left, names: seats.filter((o) => o.alive).map((o) => [o.id, o.name]) });
  }

  function dropSeat(seat) {
    seat.alive = false;
    seat.diedAt = tick;
    left--;
  }

  function eat(p) {
    let best = null;
    let reach = PECK_REACH;
    for (const c of crumbs.values()) {
      const d = dist(c, p.body);
      if (d <= reach) [best, reach] = [c, d];
    }
    if (!best) return;
    crumbs.delete(best.id);
    delta.del.push(best.id);
    dropCrumb(best.zone);
    p.ateAt = tick;
    p.hungryAt = null;
    if (p.seat && phase === PHASE.PLAY) p.seat.crumbs++;
  }

  function flagsOf(p) {
    const { speed, peckT } = p.body;
    let flags = speed < 0.1 ? 0 : speed <= WALK + 0.1 ? 1 : 2;
    if (peckT > 0) flags |= F.PECK;
    if (tick - p.cooAt < ticks(COO_SEC)) flags |= F.COO;
    if (p.gun !== 'hidden') flags |= F.GUN;
    if (p.hungryAt !== null && starvedFor(p) % ticks(GROWL_EVERY) < ticks(GROWL_SEC)) flags |= F.GROWL;
    if (tick < p.breadTill) flags |= F.BREAD;
    if (tick < p.scaredTill) flags |= F.SCARED;
    return flags;
  }

  function frame() {
    return encodeFrame({
      tick,
      timeLeft: phase === PHASE.LOBBY && priv ? 0 : (phaseEnd - tick) * DT,
      phase,
      alive: left,
      pigeons: pigeons.map((p) => ({
        id: p.id, x: p.body.x, z: p.body.z, yaw: p.body.yaw, flags: flagsOf(p),
        thin: Math.min(1, starvedFor(p) / ticks(STARVE_SEC)),
      })),
    });
  }

  function sendYou(player) {
    if (!player.seat?.alive || tick - player.youAt < YOU_TICKS) return;
    const { p } = player.seat;
    const msg = {
      // floor: 1 must mean starving, client blocks fire on it
      t: 'you', hunger: Math.floor(hungerOf(p) * 100) / 100, gun: p.gun, reload: round2(reloadOf(p)), kills: p.seat.kills,
      innocents: p.seat.innocents, bread: Math.ceil(breadOf(p)),
      starve: p.hungryAt !== null ? Math.ceil(STARVE_SEC - starvedFor(p) * DT) : 0,
    };
    const last = JSON.stringify(msg);
    if (last === player.youLast) return;
    Object.assign(player, { youAt: tick, youLast: last });
    send(player.key, msg);
  }

  function simulate() {
    delta = { add: [], del: [] };
    if (phase === PHASE.PLAY && elapsed() && elapsed() % ticks(ZONE_SEC) === 0) layCrumbs();
    for (const p of pigeons) if (p.brain && tick >= p.thinkAt) think(p);
    for (const p of pigeons) {
      applyIntent(p);
      stepGun(p);
    }
    const shooters = pigeons.filter((p) => p.fire !== null);
    // random order: a same-tick duel must not favour low ids
    if (shooters.length > 1) shuffle(shooters, rng);
    for (const p of shooters) {
      const able = !p.dead && p.gun === 'ready' && !locked() && hungerOf(p) < 1;
      const facing = Math.abs(wrap(p.fire.aim - p.body.yaw)) < FACE_RAD;
      if (able && facing) shoot(p, { ...p.fire, lag: Math.min(MAX_LAG_TICKS, p.fire.lag + tick - p.fire.at) });
      else if (able && tick < p.fire.till) {
        p.intent.aim = p.fire.aim;
        continue;
      }
      p.fire = null;
    }
    for (const p of pigeons) {
      stepBody(p.body, p.intent);
      if (p.body.peckT === PECK_SEC) {
        restBeak(p);
        eat(p);
      }
      p.trail.shift();
      p.trail.push({ x: p.body.x, z: p.body.z });
    }
    if (phase === PHASE.PLAY) starve();
    if (delta.add.length || delta.del.length) broadcast({ t: 'crumbs', ...delta });
  }

  function step() {
    tick++;
    if (phase === PHASE.LOBBY) {
      if (!priv && players.size && tick >= phaseEnd) startRound();
    } else {
      simulate();
      if (phase === PHASE.PLAY) {
        trackNear();
        if (![...players.values()].some((p) => p.seat?.alive)) {
          phaseEnd = Math.min(phaseEnd, tick + ticks(BOTS_ONLY_SEC));
        }
        if (tick >= phaseEnd) finish('time');
      } else if (tick >= phaseEnd) toLobby();
    }
    const buf = frame();
    view = decodeFrame(buf).pigeons;
    broadcast(buf);
    for (const player of players.values()) sendYou(player);
  }

  function join(key, name) {
    const player = { key, name, seat: null, bet: null, youAt: 0, youLast: '' };
    players.set(key, player);
    idleAt = tick + ticks(LOBBY_IDLE_SEC);
    if (phase === PHASE.LOBBY) sendLobby();
    else sendRound(player);
  }

  /** Socket lost, seat held: standing dead still would out a human. */
  function away(key) {
    const player = players.get(key);
    if (!player) return;
    player.lost = true;
    const p = player.seat?.alive && player.seat.p;
    if (p) Object.assign(p, { brain: brains.createMobBrain(p.rng), wantGun: false, fire: null, thinkAt: tick, sawShots: shots.length, sawDeaths: deaths.length });
  }

  function back(key) {
    const player = players.get(key);
    if (!player) return;
    player.lost = false;
    if (!player.seat?.alive || !player.seat.p.brain) return;
    player.seat.p.brain = null;
    steer(player.seat.p, { d: -1, g: 0, peck: false });
  }

  /** Same player, new socket. */
  function move(from, to) {
    const player = players.get(from);
    players.delete(from);
    players.set(to, Object.assign(player, { key: to, youLast: '' }));
    back(to);
    if (phase === PHASE.LOBBY) sendLobby();
    else {
      // the client ignores a death it already knows
      if (player.dead) send(to, player.dead);
      sendRound(player, true);
      if (phase === PHASE.RESULTS && player.end) send(to, player.end);
    }
  }

  function leave(key) {
    const player = players.get(key);
    if (!player) return;
    players.delete(key);
    const { seat } = player;
    if (phase === PHASE.LOBBY) sendLobby();
    if (!seat) return;
    seat.player = null;
    if (!seat.alive) return;
    // a bot plays on: a leaver must not hand anyone the round
    seat.bot = true;
    Object.assign(seat.p, {
      brain: brains.createBotBrain(seat.p.rng), wantGun: false, fire: null, thinkAt: tick, sawShots: shots.length, sawDeaths: deaths.length,
    });
  }

  function handle(key, msg, rtt = 0) {
    const player = players.get(key);
    if (!player) return;
    const p = player.seat?.alive ? player.seat.p : null;
    if (msg.t === 'start') {
      if (priv && phase === PHASE.LOBBY) startRound();
    } else if (msg.t === 'bet') {
      const open = phase === PHASE.PLAY && phaseEnd - tick >= ticks(BET_CLOSE_SEC) && left > 2;
      if (open && !p) player.bet ??= msg.id;
    } else if (!p) return;
    else if (msg.t === 'in') steer(p, msg);
    else if (msg.t === 'coo') p.wantCoo = true;
    else if (msg.t === 'gun') setGun(p, msg.on);
    else if (msg.t === 'fire') p.fire = { aim: msg.aim, lag: Math.min(MAX_LAG_TICKS, Math.round(rtt / DT)), at: tick + 1, till: tick + FACE_TICKS };
  }

  return {
    join,
    move,
    away,
    back,
    leave,
    handle,
    step,
    code,
    priv,
    get phase() { return phase; },
    get playerCount() { return players.size; },
    get joinable() { return players.size < MAX_PLAYERS && (priv || phase === PHASE.LOBBY); },
    get empty() { return players.size === 0; },
    get expired() { return priv && phase === PHASE.LOBBY && tick >= idleAt; },
  };
}
