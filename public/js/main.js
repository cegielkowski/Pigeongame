import {
  BET_CLOSE_SEC, DT, HALF, LOCKED_OUT_SEC, LOCK_SEC, OBSTACLES, PECK_SEC, RESULTS_SEC, ROUND_SEC, WALK,
} from '/shared/constants.js';
import { F, PHASE } from '/shared/protocol.js';
import { canSee, hitScan, newBody, quantDir, stepBody, wrap, yawTo } from '/shared/step.js';
import * as THREE from 'three';
import { createFlock } from './pigeons.js';
import { createFx } from './fx.js';
import { createScene } from './scene.js';
import * as audio from './audio.js';
import { buzz, fullscreen, keepAwake } from './device.js';
import { hud } from './hud.js';
import { lang, setLang, t, translatePage } from './i18n.js';
import { createInput } from './input.js';
import { connect, createPredictor, createTimeline } from './net.js';
import * as store from './store.js';

const $ = (id) => document.getElementById(id);
const clock = () => performance.now() / 1000;
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
const NAMES = [
  'Cláudio', 'Marta', 'Jurandir', 'Neide', 'Waldemar', 'Ivone', 'Genésio', 'Sueli', 'Osvaldo', 'Marlene',
  'Adalberto', 'Creuza', 'Valdir', 'Dirce', 'Edson', 'Zuleide', 'Nelson', 'Fátima', 'Gilmar', 'Lurdes',
];
const FRESH = { hunger: 0, gun: 'hidden', reload: 0, kills: 0, innocents: 0, bread: 0, starve: 0 };

translatePage();
const canvas = $('view');
const stage = createScene(canvas, { reducedMotion });
const flock = createFlock(stage.scene);
const fx = createFx(stage.scene, stage.camera, { reducedMotion });
const { camera } = stage;
const timeline = createTimeline();
const pulse = new THREE.Mesh(
  new THREE.RingGeometry(0.86, 1, 48).rotateX(-Math.PI / 2),
  new THREE.MeshBasicMaterial({ color: '#F3E9D2', transparent: true, depthWrite: false }),
);
pulse.visible = false;
stage.scene.add(pulse);
let pulseAt = -9;

const state = {
  screen: 'menu', room: null, priv: false, me: null, hunters: 0, timeLeft: 0, elapsed: 0,
  you: { ...FRESH }, crumbs: new Map(), pigeons: [], watching: null, bet: null, end: null, lobby: null,
};
window.__pombo = { state };

let net = null;
let own = null;
let ownFlags = 0;
let wantGun = false;
let betsShown = true;
let peckSeen = -9;
let stuckTill = 0;
let drawnAt = 0;
let gone = new Set();
let firstTick = null;
let lastTick = 0;
let acc = 0;
let sent = '';
let myHit = -1;
let stalled = false;
let freezeTill = 0;
let committed = true;
let endsAt = 0;
let endTimer = 0;
let lobbyAt = 0;
let nextBeat = 0;
let walked = 0;
let used = {};
let before = new Map();
let reel = 3;
let zoom = 0;
let lift = 0;
const pivot = { x: 0, y: 0.6, z: 0 };

const input = createInput(canvas, {
  draw() {
    if (!own || state.elapsed < LOCK_SEC) return;
    wantGun = !(ownFlags & F.GUN) || state.you.gun === 'holstering' || !wantGun;
    if (!wantGun) store.save({ holstered: true });
    net?.send({ t: 'gun', on: wantGun });
  },
  fire() {
    if (!(ownFlags & F.GUN) || !own) return;
    if (state.you.hunger >= 1) { audio.growl(own.body); buzz([20, 40, 20]); }
    else if (state.you.gun === 'ready') used.fire = true;
    net.send({ t: 'fire', aim: aimYaw() });
  },
  coo() { net?.send({ t: 'coo' }); },
  mute() { audio.setVolume({ muted: !store.data.muted }); hud.sound(); },
  pulse() { pulseAt = clock(); },
  run() { buzz(12); },
  help(open = !store.data.help) {
    if (open !== store.data.help) store.save({ help: open });
    hud.help(open);
  },
  cycle,
});

let extras = [];
function seedExtras() {
  flock.clear();
  extras = Array.from({ length: 38 }, (_, id) => ({
    id, body: newBody((Math.random() - 0.5) * 22, (Math.random() - 0.5) * 18 + 3, Math.random() * 6), intent: { d: -1, g: 0, peck: false, aim: 0 }, next: 0,
  }));
  flock.setLooks(extras.map((e) => [e.id, Math.floor(Math.random() * 4)]));
  flock.setSelf(null);
  flock.setCrumbs(new Map());
}
function stepExtras(t) {
  for (const e of extras) {
    if (t > e.next) {
      const r = Math.random();
      e.intent = { d: r < 0.55 ? Math.floor(Math.random() * 32) : -1, g: 1, peck: r > 0.72, aim: 0 };
      e.next = t + 0.6 + Math.random() * 2;
    }
    stepBody(e.body, e.intent);
  }
}

const betsOpen = () => state.phase === PHASE.PLAY && state.timeLeft >= BET_CLOSE_SEC && state.hunters > 2;

function go(screen) {
  state.screen = screen;
  hud.screen(screen);
  hud.help(store.data.help);
  keepAwake(screen !== 'menu' && screen !== 'lost');
  input.setMode(screen === 'play' ? 'play' : screen === 'watch' ? 'watch' : 'off');
}

function enter(join) {
  hud.error('');
  leaveRoom();
  // so the phone's back button returns to the menu, not to another site
  if (!history.state) history.pushState({ room: true }, '');
  // mid-round joiners get no lobby message
  Object.assign(state, { room: join.room ?? null, priv: !!join.room });
  store.save({ name: $('name').value.trim() || randomName() });
  $('name').value = store.data.name;
  $('play').disabled = $('friends').disabled = true;
  net = connect({
    onOpen: (o) => net.send({ t: 'join', name: store.data.name, ...join, ...o }),
    onFrame, onMessage: (m) => on[m.t]?.(m),
    onStall(yes) { stalled = yes; },
    onClose() {
      net = null;
      stalled = false;
      commit();
      $('play').disabled = $('friends').disabled = false;
      if (state.screen === 'menu') hud.error(t('Não deu para conectar ao servidor. Tente de novo.'));
      else { go('lost'); $('retry').focus(); }
    },
  });
}

function leaveRoom() {
  commit();
  net?.close();
  net = null;
  stalled = false;
  clearTimeout(endTimer);
  Object.assign(state, { me: null, end: null, lobby: null, at: null });
  own = null;
}

function toMenu(error) {
  leaveRoom();
  Object.assign(state, { room: null, priv: false });
  if (history.state) history.back();
  else history.replaceState(null, '', location.pathname);
  $('play').textContent = t('JOGAR');
  $('play').disabled = $('friends').disabled = false;
  hud.record();
  seedExtras();
  go('menu');
  hud.error(error);
}

/** A round left early never gets `end`; count it from what this client knows. */
function commit(result) {
  if (committed) return [];
  committed = true;
  const { kills, innocents } = state.you;
  return store.commitRound(result ?? { kills, innocents, survived: state.diedAt ?? state.elapsed });
}

function nextRoom() {
  commit();
  clearTimeout(endTimer);
  history.replaceState(history.state, '', location.pathname);
  if (net && !stalled) net.send({ t: 'next' });
  else enter({});
}

const on = {
  lobby(m) {
    clearTimeout(endTimer);
    commit();
    if (!extras.length) seedExtras();
    Object.assign(state, { room: m.room, priv: m.priv, lobby: m, me: null, end: null, at: null });
    own = null;
    lobbyAt = clock();
    $('play').disabled = $('friends').disabled = false;
    if (m.priv) history.replaceState(history.state, '', `?sala=${encodeURIComponent(m.room)}`);
    const arrived = state.screen !== 'lobby';
    if (arrived) go('lobby');
    drawLobby();
    if (arrived && m.priv) $('start').focus();
  },

  round(m) {
    if (m.resume) {
      if (m.at === state.at && (state.me === null || state.me === m.you)) {
        state.crumbs = new Map(m.crumbs.map(([id, x, z]) => [id, { x, z }]));
        flock.setCrumbs(state.crumbs);
        sent = '';
        return;
      }
      commit();
    }
    clearTimeout(endTimer);
    timeline.clear();
    flock.clear();
    extras = [];
    gone = new Set();
    before = new Map();
    own = null;
    ownFlags = 0;
    wantGun = false;
    peckSeen = -9;
    stuckTill = 0;
    firstTick = m.at & 0xffff;
    sent = '';
    acc = 0;
    used = {};
    Object.assign(state, {
      at: m.at, me: m.you, hunters: m.hunters, you: { ...FRESH }, watching: null, bet: null, names: new Map(), end: null, killer: null, elapsed: 0, diedAt: null,
      crumbs: new Map(m.crumbs.map(([id, x, z]) => [id, { x, z }])), pigeons: [],
    });
    flock.setLooks(m.looks);
    flock.setSelf(m.you);
    flock.setCrumbs(state.crumbs);
    committed = m.you === null;
    $('play').disabled = $('friends').disabled = false;
    if (m.you === null) { watch(); return; }
    go('play');
    input.pitch = 0.34;
    audio.tick(true);
    input.lock();
  },

  crumbs({ add, del }) {
    for (const id of del) state.crumbs.delete(id);
    for (const [id, x, z] of add) state.crumbs.set(id, { x, z });
    flock.setCrumbs(state.crumbs);
  },

  shot(s) {
    fx.shot(s);
    audio.shot(s);
    audio.flurry(s);
    const mine = s.id === state.me;
    fx.shake(mine ? 1 : Math.max(0.12, 0.7 - Math.hypot(s.x - pivot.x, s.z - pivot.z) / 22));
    myHit = mine ? s.hit : -1;
    if (mine) buzz(45);
    else if (Math.hypot(s.x - pivot.x, s.z - pivot.z) < 9) buzz(18);
    if (mine) stuckTill = clock() + LOCKED_OUT_SEC;
  },

  die(m) {
    const p = state.pigeons.find((q) => q.id === m.id);
    gone.add(m.id);
    if (m.starved) flock.starve(m.id);
    else flock.remove(m.id);
    if (p) fx.burst(p.x, p.z, { gold: m.real });
    state.hunters = m.left;
    if (m.starved) {
      if (p) audio.bones(p);
      if (m.real) hud.starved(m.name);
      if (state.watching === m.id) cycle(1);
      return;
    }
    hud.feed(m.real, m.name);
    if (m.id !== myHit) return;
    myHit = -1;
    hud.stamp(m.real, m.name);
    if (m.real) {
      audio.killReal();
      buzz([40, 50, 110]);
      freezeTill = clock() + 0.09;
    } else audio.killMob();
  },

  you(m) {
    if (m.starve && !state.you.starve) buzz([60, 80, 60]);
    else if (m.starve && m.starve <= 10 && m.starve !== state.you.starve) buzz(30);
    state.you = m;
  },

  whiz({ yaw }) {
    const side = Math.sign(Math.sin(wrap(yaw - input.yaw))) || 1;
    audio.zip(side);
    buzz(25);
    hud.feather(side);
  },

  dead(m) {
    if (state.me === null) return;
    const rel = m.starved ? 0 : wrap(yawTo(pivot.x, pivot.z, m.x, m.z) - input.yaw);
    const where = Math.abs(rel) < Math.PI / 4 ? 'de frente' : Math.abs(rel) > Math.PI * 0.75 ? 'de trás' : rel > 0 ? 'da esquerda' : 'da direita';
    state.diedAt = state.elapsed;
    state.names = new Map(m.names);
    state.killer = m.starved ? null : { id: m.by, dist: Math.hypot(m.x - pivot.x, m.z - pivot.z) };
    state.me = null;
    own = null;
    flock.setSelf(null);
    input.setMode('off');
    audio.lose();
    buzz(280);
    const left = t(m.left === 1 ? 'Resta 1 caçador.' : 'Restam {n} caçadores.', { n: m.left });
    hud.card(
      m.starved ? t('Morreu de fome') : t('{name} te matou', { name: m.killer }),
      m.starved ? left : `${t('O tiro veio {where}.', { where: t(where) })} ${left}`,
      2800,
    );
    endTimer = setTimeout(() => watch(m.by), 2800);
  },

  end(m) {
    if (state.end) return;
    clearTimeout(endTimer);
    const me = m.players[m.you];
    const won = !!me && m.you === m.winner;
    state.end = m;
    state.me = null;
    const news = me ? commit({ won, kills: me.kills, innocents: me.innocents, crumbs: me.crumbs, survived: me.survived, title: me.title }) : [];
    endsAt = clock() + RESULTS_SEC;
    input.setMode('off');
    net.send({ t: 'in', d: -1, g: 0, aim: 0, peck: false });
    flock.setSelf(null);
    flock.reveal(m.players.map((p) => p.id), new Map(me && store.data.hat ? [[me.id, store.data.hat]] : []));
    endTimer = setTimeout(() => {
      go('end');
      if (won) audio.win(); else if (me?.alive) audio.lose();
      hud.end({ end: m, killer: state.killer, bet: state.bet, news, won, priv: state.priv });
    }, 1500);
  },

  err({ msg }) { toMenu(t(msg)); },
};

function onFrame(f) {
  lastTick = f.tick;
  firstTick ??= f.tick;
  timeline.push(f, clock());
  if (state.screen === 'menu' || state.screen === 'lobby') return;
  if (!state.end) {
    state.elapsed = ((lastTick - firstTick) & 0xffff) * DT;
    // the server cuts the clock when no human is left
    state.botsOnly = f.phase === PHASE.PLAY && state.elapsed + f.timeLeft < ROUND_SEC - 2;
    state.timeLeft = f.timeLeft;
    state.phase = f.phase;
    state.hunters = f.alive;
  }
  if (state.screen === 'watch' && betsOpen() !== betsShown) drawBet();
  if (state.me === null) return;
  const p = f.pigeons.find((q) => q.id === state.me);
  if (!p) return;
  if (p.flags & ~ownFlags & F.GUN) drawnAt = clock();
  const pecked = p.flags & ~ownFlags & F.PECK;
  if (p.flags & F.PECK) peckSeen = clock();
  ownFlags = p.flags;
  if (!own) {
    own = createPredictor(p);
    input.yaw = p.yaw;
  } else own.correct(p);
  own.body.gun = !!(p.flags & F.GUN);
  if (pecked && own.body.peckT === 0) own.body.peckT = PECK_SEC;
}

function watch(id) {
  go('watch');
  $('w-new').textContent = t(state.priv ? 'Achar partida pública' : 'Nova partida');
  state.watching = id ?? null;
  if (id == null || gone.has(id)) cycle(1);
  drawBet();
}
function cycle(dir) {
  let ids = state.pigeons.map((p) => p.id).filter((id) => !gone.has(id));
  const players = ids.filter((id) => state.names?.has(id));
  if (players.length) ids = players;
  if (!ids.length) { state.watching = null; return; }
  const i = ids.indexOf(state.watching);
  state.watching = ids[i < 0 ? Math.floor(Math.random() * ids.length) : (i + dir + ids.length) % ids.length];
  drawBet();
}
const drawBet = () => {
  betsShown = betsOpen();
  flock.setSelf(state.watching);
  hud.bet({ name: state.names?.get(state.watching), placed: state.bet !== null, mine: state.bet === state.watching, canBet: state.watching !== null, open: betsShown, botsOnly: state.botsOnly });
};

function project(x, y, z) {
  const v = camera.position.clone().set(x, y, z).project(camera);
  return { x: v.x * camera.aspect, y: v.y, on: v.z < 1 && Math.abs(v.x) < 1 && Math.abs(v.y) < 1 };
}
function aimYaw() {
  const { x, z } = own.body;
  let best = null;
  let near = 1;
  for (const p of state.pigeons) {
    if (p.id === state.me) continue;
    const d = Math.hypot(p.x - x, p.z - z);
    if (d < 0.05) continue;
    const s = project(p.x, 0.24, p.z);
    const camD = Math.hypot(p.x - camera.position.x, p.z - camera.position.z);
    const reach = Math.max(0.1, 0.42 / (camD * Math.tan((camera.fov * Math.PI) / 360)));
    const off = Math.hypot(s.x, s.y) / reach;
    if (s.on && off < near && canSee(x, z, p.x, p.z)) { near = off; best = p; }
  }
  if (best) return yawTo(x, z, best.x, best.z);
  const dir = camera.getWorldDirection(camera.position.clone());
  if (dir.y > -0.01) return input.yaw;
  const k = -camera.position.y / dir.y;
  const gx = camera.position.x + dir.x * k;
  const gz = camera.position.z + dir.z * k;
  return Math.hypot(gx - x, gz - z) < 0.8 ? input.yaw : yawTo(x, z, gx, gz);
}

function markVictim() {
  let victim = null;
  if (own && ownFlags & F.GUN && state.you.gun === 'ready' && state.you.hunger < 1) {
    ({ victim } = hitScan(own.body.x, own.body.z, aimYaw(), state.pigeons.filter((p) => p.id !== state.me)));
  }
  state.mark = victim?.id ?? null;
  const s = victim && project(victim.x, 0.24, victim.z);
  if (!s?.on) { hud.mark(null); return; }
  const d = Math.hypot(victim.x - camera.position.x, victim.z - camera.position.z);
  hud.mark(s, 0.4 / (d * Math.tan((camera.fov * Math.PI) / 360)));
}

const buried = (x, y, z) => Math.abs(x) > HALF + 3 || Math.abs(z) > HALF + 3 || OBSTACLES.some((o) => (
  y < o.h + 0.12 && Math.abs(x - o.x) < o.w / 2 + 0.15 && Math.abs(z - o.z) < o.d / 2 + 0.15));

function placeCamera(dt, target, { dist, height, yaw, pitch, side = 0, drop = 0, shoulder = 0, ease = 1 }) {
  // far jump: cut, no fly-through
  const k = Math.hypot(target.x - pivot.x, target.z - pivot.z) > 5 ? 1 : Math.min(1, ease);
  pivot.x += (target.x - pivot.x) * k;
  pivot.z += (target.z - pivot.z) * k;
  pivot.y = height;
  const eye = { x: pivot.x - Math.cos(yaw) * shoulder, z: pivot.z + Math.sin(yaw) * shoulder };
  const reach = (tilt) => {
    const back = [-Math.sin(yaw) * Math.cos(tilt), Math.sin(tilt), -Math.cos(yaw) * Math.cos(tilt)];
    for (let d = 0.3; d <= dist; d += 0.12) {
      if (buried(eye.x + back[0] * d, pivot.y + back[1] * d, eye.z + back[2] * d)) return { back, free: Math.max(0.35, d - 0.2) };
    }
    return { back, free: dist };
  };
  // cornered: climb over the wall instead of filling the screen with feathers
  let up = 0;
  while (up < 0.9 && pitch + up < 1.3 && reach(pitch + up).free < Math.min(1.7, dist)) up += 0.1;
  lift += (up - lift) * Math.min(1, dt * 9);
  const { back, free } = reach(pitch + lift);
  reel = free < reel ? free : reel + (free - reel) * Math.min(1, dt * 6);
  camera.position.set(eye.x + back[0] * reel, Math.max(0.18, pivot.y + back[1] * reel), eye.z + back[2] * reel);
  camera.lookAt(eye.x + Math.cos(yaw) * side, pivot.y - drop, eye.z - Math.sin(yaw) * side);
  const wide = camera.aspect < 1 ? 74 : 60;
  const fov = wide - zoom * 13;
  if (Math.abs(camera.fov - fov) > 0.01) { camera.fov = fov; camera.updateProjectionMatrix(); }
  camera.updateMatrixWorld();
  audio.setEar(pivot.x, pivot.z, yaw);
}

function listen(list, now) {
  let threat = 0;
  for (const p of list) {
    const was = before.get(p.id) ?? p.flags;
    const up = p.flags & ~was;
    if (up & F.COO) audio.coo(p.id, p);
    if (up & F.PECK) audio.peck(p);
    if (up & F.GROWL) audio.growl(p);
    if (up & F.GUN) audio.draw(p);
    if (was & ~p.flags & F.GUN) audio.holster(p);
    before.set(p.id, p.flags);
    if (!own || !(p.flags & F.GUN) || p.id === state.me) continue;
    const { x, z } = own.body;
    const d = Math.hypot(p.x - x, p.z - z);
    const miss = Math.abs(wrap(yawTo(p.x, p.z, x, z) - p.yaw));
    if (miss < Math.max(d < 13 ? 0.09 : 0.04, 0.45 / d) && project(p.x, 0.25, p.z).on && canSee(p.x, p.z, x, z)) {
      threat = Math.max(threat, 1 - d / 13, 0.1);
    }
  }
  if (threat > 0 && now > nextBeat) {
    nextBeat = now + 60 / (70 + 40 * threat);
    audio.heartbeat(threat);
    hud.beat();
  }
}

function hint() {
  if (!own) return '';
  if (state.elapsed < 4) return 'Este é você. Só você sabe.';
  const touch = document.body.classList.contains('touch');
  if (ownFlags & F.GUN && state.you.hunger >= 1) return touch ? 'Guarde a arma e bique migalhas' : 'Espaço: guardar. E: bicar migalhas';
  if (ownFlags & F.GUN && !store.data.holstered && (used.fire || clock() - drawnAt > 3)) {
    return touch ? 'Guardar: esconder a arma' : 'Espaço: guardar';
  }
  if (store.data.rounds >= 2) return '';
  if (ownFlags & F.GUN) return used.fire ? '' : touch ? 'Segure Atirar e arraste para mirar. Solte para atirar.' : 'Clique ou Enter: atirar';
  if (!used.peck) return touch ? 'Bicar: comer migalhas' : 'E: bicar migalhas';
  if (state.elapsed < LOCK_SEC || state.elapsed > LOCK_SEC + 6 || used.draw) return '';
  return touch ? 'Sacar: só quando achar um caçador' : 'Espaço: sacar, só quando achar um caçador';
}

function stepOwn() {
  const { moving, angle, run, peck } = input.read();
  const out = own.body.gun;
  const last = sent && JSON.parse(sent);
  const intent = {
    d: moving ? quantDir(input.yaw - angle) : -1,
    g: moving ? (run ? 2 : 1) : 0,
    aim: out ? Math.round(aimYaw() * 100) / 100 : last ? last.aim : Math.round(own.body.yaw * 100) / 100,
    peck,
  };
  if (peck) used.peck = true;
  input.aiming = out;
  if (out) used.draw = true;
  const msg = JSON.stringify({ t: 'in', ...intent });
  if (msg !== sent) { net?.send({ t: 'in', ...intent }); sent = msg; }
  // server rests up to 1.5s between pecks; inside that window wait for its PECK flag
  const sure = peck && clock() - peckSeen > 1.7;
  if (sure) peckSeen = clock();
  own.step({ ...intent, peck: sure });
  const { speed } = own.body;
  walked += speed * DT;
  if (walked > (speed > WALK + 0.2 ? 0.42 : 0.26)) { walked = 0; audio.footstep(speed > WALK + 0.2); }
}

let last = clock();
function loop() {
  requestAnimationFrame(loop);
  const now = clock();
  const dt = Math.min(0.1, now - last);
  last = now;
  acc = Math.min(acc + dt, 0.25);
  const backdrop = state.screen === 'menu' || extras.length > 0;

  while (acc >= DT) {
    acc -= DT;
    if (backdrop) stepExtras(now);
    else if (own && state.me !== null) stepOwn();
  }

  input.turn(dt);
  if (now >= freezeTill) {
    if (backdrop) {
      state.pigeons = extras.map(({ id, body: b }) => ({
        id, x: b.x, z: b.z, yaw: b.yaw, flags: (b.speed > 0.1 ? 1 : 0) | (b.peckT > 0 ? F.PECK : 0),
      }));
      placeCamera(dt, { x: 0, z: 3 }, { dist: 6.2, height: 1.1, yaw: Math.PI + (reducedMotion ? 0 : Math.sin(now * 0.07) * 0.3), pitch: 0.13 });
    } else {
      play(now, dt);
    }
    flock.update(state.pigeons, dt, now);
  }
  stage.update(dt, now);
  fx.update(dt);
  stage.renderer.render(stage.scene, camera);
}

function play(now, dt) {
  let list = timeline.sample(now).filter((p) => !gone.has(p.id));
  let me = null;
  if (own && state.me !== null) {
    const pose = own.pose(acc / DT);
    const { speed, peckT } = own.body;
    const gait = speed < 0.1 ? 0 : speed <= WALK + 0.1 ? 1 : 2;
    me = { id: state.me, ...pose, flags: (ownFlags & ~(F.GAIT | F.PECK)) | gait | (peckT > 0 ? F.PECK : 0) };
    list = list.map((p) => (p.id === me.id ? { ...me, thin: p.thin } : p));
  }
  state.pigeons = list;
  const aiming = me && state.you.gun !== 'hidden' && ownFlags & F.GUN;
  zoom += ((aiming ? 1 : 0) - zoom) * Math.min(1, dt * 11);

  if (state.end) {
    const hero = list.find((p) => p.id === (state.end.players[state.end.winner] ?? state.end.players[state.end.you])?.id);
    const narrow = innerWidth <= 640;
    input.yaw += reducedMotion ? 0 : dt * 0.16;
    placeCamera(dt, hero ?? pivot, {
      dist: 3, height: 0.5, yaw: input.yaw, pitch: 0.2, ease: dt * 5,
      side: state.screen === 'end' && !narrow ? 0.85 : 0, drop: state.screen === 'end' && narrow ? 1.5 : 0,
    });
  } else if (me) {
    placeCamera(dt, me, { dist: 2.9 - zoom * 0.7, height: 0.72 + zoom * 0.16, shoulder: zoom * 0.42, yaw: input.yaw, pitch: input.pitch });
  } else {
    const seen = list.find((p) => p.id === state.watching);
    if (!seen && state.screen === 'watch') cycle(1);
    placeCamera(dt, seen ?? pivot, { dist: 3.2, height: 0.65, yaw: input.yaw, pitch: input.pitch, ease: dt * 7 });
  }
  listen(list, now);

  if (state.elapsed < 4 && now - pulseAt > 1) pulseAt = now;
  const beat = (now - pulseAt) / 0.8;
  pulse.visible = !!me && beat < 1;
  if (pulse.visible) {
    pulse.position.set(me.x, 0.03, me.z);
    pulse.scale.setScalar(reducedMotion ? 0.8 : 0.4 + beat * 1.4);
    pulse.material.opacity = 1 - beat ** 2;
  }

  hud.time(state.timeLeft, state.hunters);
  if (state.screen !== 'play') return;
  hud.you(state.you, {
    hungry: state.you.hunger >= 1, lockLeft: Math.max(0, LOCK_SEC - state.elapsed),
    stuck: Math.max(0, stuckTill - now), leaving: !!(ownFlags & F.GUN) && !wantGun,
  });
  hud.hint(state.end || !me ? '' : t(stalled ? 'Reconectando…' : hint()));
  markVictim();
  hud.lookHint(!!me && !input.locked && !input.refused);
}

const randomName = () => `${t('Pombo')} ${NAMES[Math.floor(Math.random() * NAMES.length)]}`;

function drawLobby() {
  const { lobby } = state;
  const left = lobby.startsIn == null ? null : Math.max(0, Math.ceil(lobby.startsIn - (clock() - lobbyAt)));
  if (left !== state.count && left !== null && left <= 3) audio.tick(left === 0);
  state.count = left;
  hud.lobby({ ...lobby, left, link: `${location.origin}/?sala=${encodeURIComponent(lobby.room)}` });
}
let lobbySeen = '';
setInterval(() => {
  if (state.screen === 'lobby') {
    const left = Math.ceil((state.lobby.startsIn ?? 0) - (clock() - lobbyAt));
    if (state.lobby.startsIn != null && `${lobbyAt}:${left}` !== lobbySeen) { lobbySeen = `${lobbyAt}:${left}`; drawLobby(); }
  }
  if (state.screen === 'end') hud.again(Math.max(0, Math.ceil(endsAt - clock())), state.priv);
}, 200);

const invited = () => new URLSearchParams(location.search).get('sala');
const rejoin = () => enter(state.priv && state.room ? { room: state.room } : {});

$('join').addEventListener('submit', (e) => {
  e.preventDefault();
  audio.unlock();
  audio.tick(true);
  fullscreen();
  enter(invited() ? { room: invited() } : {});
});
$('friends').onclick = () => { audio.unlock(); fullscreen(); enter({ create: true }); };
$('dice').onclick = () => { $('name').value = randomName(); };
$('start').onclick = () => { fullscreen(); net?.send({ t: 'start' }); };
$('copy').onclick = async () => {
  try { await navigator.clipboard.writeText($('link').value); } catch { $('link').select(); document.execCommand('copy'); }
  $('copy').textContent = t('Copiado');
  setTimeout(() => { $('copy').textContent = t('Copiar'); }, 1600);
};
$('w-new').onclick = $('e-new').onclick = nextRoom;
$('w-prev').onclick = () => cycle(-1);
$('w-next').onclick = () => cycle(1);
$('bet').onclick = () => {
  if (state.bet !== null || state.watching === null || !betsOpen()) return;
  state.bet = state.watching;
  net?.send({ t: 'bet', id: state.bet });
  drawBet();
};
$('retry').onclick = rejoin;
$('lang').textContent = lang === 'pt' ? 'English' : 'Português';
$('lang').onclick = () => setLang(lang === 'pt' ? 'en' : 'pt');
for (const b of document.querySelectorAll('.leave')) b.onclick = () => toMenu();
$('open-album').onclick = () => hud.album();
$('mute').onclick = () => { audio.unlock(); audio.setVolume({ muted: !store.data.muted }); hud.sound(); };
$('volume').oninput = (e) => { audio.setVolume({ volume: Number(e.target.value), muted: false }); hud.sound(); };

document.addEventListener('visibilitychange', () => {
  if (!document.hidden) return;
  input.release();
  if (state.me !== null && sent) {
    net?.send({ ...JSON.parse(sent), d: -1, g: 0, peck: false });
    sent = '';
  }
});
addEventListener('popstate', () => {
  if (history.state) return;
  history.replaceState(null, '', location.pathname);
  if (state.screen !== 'menu') toMenu();
});
addEventListener('resize', () => stage.resize());

$('name').value = store.data.name || randomName();
if (invited()) $('play').textContent = t('ENTRAR');
hud.sound();
hud.record();
seedExtras();
go('menu');
// disabled in the HTML: an early tap would submit the form and reload
$('play').disabled = $('friends').disabled = false;
stage.resize();
loop();
