import * as store from './store.js';

const RANGE = { draw: 6, growl: 10, coo: 12, peck: 5, flurry: 16, shot: 90 };
const MAX_VOICES = 28;

let ctx;
let master;
let gate;
let echo;
let noiseBuf;
let voices = 0;
let ear = { x: 0, z: 0, yaw: 0 };

const level = () => (store.data.muted ? 0 : store.data.volume ** 1.5);

export function setVolume({ volume = store.data.volume, muted = store.data.muted }) {
  store.save({ volume, muted });
  master?.gain.setTargetAtTime(level(), ctx.currentTime, 0.02);
}

export function setEar(x, z, yaw) { ear = { x, z, yaw }; }

export function unlock() {
  if (ctx) { ctx.resume().catch(() => {}); return; }
  const Ctx = window.AudioContext ?? window.webkitAudioContext;
  if (!Ctx) return;
  ctx = new Ctx();
  const limiter = ctx.createDynamicsCompressor();
  limiter.threshold.value = -8;
  limiter.ratio.value = 16;
  limiter.attack.value = 0.002;
  limiter.release.value = 0.12;
  master = ctx.createGain();
  master.gain.value = level();
  gate = ctx.createGain();
  gate.connect(limiter).connect(master).connect(ctx.destination);

  echo = ctx.createGain();
  const delay = ctx.createDelay(1);
  delay.delayTime.value = 0.23;
  const back = ctx.createGain();
  back.gain.value = 0.42;
  const dull = ctx.createBiquadFilter();
  dull.frequency.value = 1100;
  echo.connect(delay).connect(dull).connect(back).connect(delay);
  dull.connect(gate);

  noiseBuf = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
  const ch = noiseBuf.getChannelData(0);
  for (let i = 0; i < ch.length; i++) ch[i] = Math.random() * 2 - 1;
  ambience();
}

function ambience() {
  const src = ctx.createBufferSource();
  src.buffer = noiseBuf;
  src.loop = true;
  src.playbackRate.value = 0.6;
  const low = ctx.createBiquadFilter();
  low.frequency.value = 190;
  const g = ctx.createGain();
  g.gain.value = 0.11;
  const sway = ctx.createOscillator();
  sway.frequency.value = 0.07;
  const depth = ctx.createGain();
  depth.gain.value = 0.045;
  sway.connect(depth).connect(g.gain);
  src.connect(low).connect(g).connect(gate);
  src.start();
  sway.start();
  const horn = () => {
    const out = voice({ gain: 0.018, pan: Math.random() * 1.6 - 0.8, dur: 0.6 });
    if (out) for (const f of [311, 392]) tone(out, { type: 'sawtooth', f: [[0, f], [0.4, f * 0.985]], a: 0.03, dur: 0.4, low: 700 });
    setTimeout(horn, 14000 + Math.random() * 26000);
  };
  setTimeout(horn, 9000);
}

/** Output node with pan and distance gain; null when silent, out of range or over the cap. */
function voice({ at, range = 12, floor = 0, gain = 1, pan = 0, dur = 1, wet = 0 }) {
  if (!ctx || ctx.state !== 'running' || voices >= MAX_VOICES) return null;
  if (at) {
    const dx = at.x - ear.x;
    const dz = at.z - ear.z;
    const d = Math.hypot(dx, dz);
    if (d > range && !floor) return null;
    gain *= Math.max(floor, (1 - Math.min(1, d / range)) ** 1.4);
    pan = d < 0.3 ? 0 : ((-dx * Math.cos(ear.yaw) + dz * Math.sin(ear.yaw)) / d) * Math.min(1, d / 2) * 0.85;
  }
  if (gain < 0.002) return null;
  const g = ctx.createGain();
  g.gain.value = gain;
  const p = ctx.createStereoPanner();
  p.pan.value = pan;
  g.connect(p).connect(gate);
  if (wet) {
    const w = ctx.createGain();
    w.gain.value = wet;
    p.connect(w).connect(echo);
  }
  voices++;
  setTimeout(() => { voices--; p.disconnect(); g.disconnect(); }, dur * 1000 + 250);
  return g;
}

function shape(param, points, t0) {
  param.setValueAtTime(points[0][1], t0 + points[0][0]);
  for (const [t, v] of points.slice(1)) param.linearRampToValueAtTime(v, t0 + t);
}

function env(out, { t = 0, a = 0.005, dur, gain = 1 }) {
  const t0 = ctx.currentTime + t;
  const g = ctx.createGain();
  g.gain.setValueAtTime(0, t0);
  g.gain.linearRampToValueAtTime(gain, t0 + a);
  g.gain.exponentialRampToValueAtTime(0.0008, t0 + Math.max(a + 0.01, dur));
  g.connect(out);
  return { g, t0 };
}

function tone(out, { type = 'sine', f, low, ...e }) {
  const { g, t0 } = env(out, e);
  const o = ctx.createOscillator();
  o.type = type;
  shape(o.frequency, f, t0);
  if (low) {
    const lp = ctx.createBiquadFilter();
    lp.frequency.value = low;
    o.connect(lp).connect(g);
  } else o.connect(g);
  o.start(t0);
  o.stop(t0 + e.dur + 0.05);
}

function hiss(out, { type = 'bandpass', f, q = 1, ...e }) {
  const { g, t0 } = env(out, e);
  const s = ctx.createBufferSource();
  s.buffer = noiseBuf;
  s.loop = true;
  const b = ctx.createBiquadFilter();
  b.type = type;
  b.Q.value = q;
  shape(b.frequency, f, t0);
  s.connect(b).connect(g);
  s.start(t0, Math.random() * 1.5);
  s.stop(t0 + e.dur + 0.05);
}

// throat model: low tone + 2nd harmonic, rolled "r" as fast AM that relaxes into a hum
function pru(out, { pitch, roll, dur, t = 0, bend = [0.82, 1.14, 0.92], gain = 1 }) {
  const t0 = ctx.currentTime + t;
  const body = ctx.createGain();
  body.gain.setValueAtTime(0, t0);
  body.gain.linearRampToValueAtTime(gain * 0.75, t0 + 0.05);
  body.gain.linearRampToValueAtTime(gain, t0 + dur * 0.45);
  body.gain.linearRampToValueAtTime(0, t0 + dur);
  const am = ctx.createGain();
  am.gain.value = 0.62;
  const lfo = ctx.createOscillator();
  shape(lfo.frequency, [[0, roll], [dur * 0.4, roll * 0.9], [dur, roll * 0.55]], t0);
  const depth = ctx.createGain();
  shape(depth.gain, [[0, 0.38], [dur * 0.35, 0.34], [dur * 0.65, 0.1], [dur, 0.06]], t0);
  lfo.connect(depth).connect(am.gain);
  const throat = ctx.createBiquadFilter();
  throat.type = 'lowpass';
  throat.Q.value = 3;
  shape(throat.frequency, [[0, pitch * 1.5], [dur * 0.4, pitch * 2.6], [dur, pitch * 1.3]], t0);
  throat.connect(am).connect(body).connect(out);
  const nodes = [lfo];
  for (const [mult, amp, type] of [[1, 0.8, 'triangle'], [2.01, 0.22, 'sine'], [0.5, 0.18, 'sine']]) {
    const o = ctx.createOscillator();
    o.type = type;
    shape(o.frequency, [[0, pitch * mult * bend[0]], [dur * 0.35, pitch * mult * bend[1]], [dur, pitch * mult * bend[2]]], t0);
    const g = ctx.createGain();
    g.gain.value = amp;
    o.connect(g).connect(throat);
    nodes.push(o);
  }
  for (const n of nodes) { n.start(t0); n.stop(t0 + dur + 0.05); }
}

const seeded = (id, salt) => {
  const v = Math.sin(id * 127.1 + salt * 311.7) * 43758.5453;
  return v - Math.floor(v);
};

export function coo(id, at) {
  const out = voice({ at, range: RANGE.coo, gain: 0.55, dur: 1 });
  if (!out) return;
  const v = { pitch: 265 + seeded(id, 1) * 130, roll: 19 + seeded(id, 2) * 10, dur: 0.56 + seeded(id, 3) * 0.2 };
  if (seeded(id, 4) > 0.55) {
    pru(out, { ...v, dur: 0.16, pitch: v.pitch * 0.86, gain: 0.6 });
    pru(out, { ...v, t: 0.19 });
  } else pru(out, v);
}

export function peck(at) {
  const out = voice({ at, range: RANGE.peck, gain: 0.22, dur: 0.1 });
  if (!out) return;
  hiss(out, { f: [[0, 2600 + Math.random() * 900]], q: 3, dur: 0.035, gain: 0.9 });
  tone(out, { f: [[0, 420], [0.04, 180]], dur: 0.05, gain: 0.5 });
}

export function footstep(run) {
  const out = voice({ gain: run ? 0.075 : 0.04, pan: Math.random() * 0.2 - 0.1, dur: 0.1 });
  if (out) hiss(out, { f: [[0, 1500 + Math.random() * 700]], q: 1.4, dur: 0.045 });
}

export function bones(at) {
  const out = voice({ at, range: RANGE.growl, gain: 0.6, dur: 1.4 });
  if (!out) return;
  for (const [i, t] of [0, 0.09, 0.2, 0.75, 0.82, 0.92, 1.05].entries()) {
    const f = 900 + ((i * 397) % 700);
    tone(out, { type: 'triangle', t, f: [[0, f], [0.05, f * 0.7]], a: 0.002, dur: 0.07, gain: 0.5 });
  }
}

export function growl(at) {
  const out = voice({ at, range: RANGE.growl, gain: 0.7, dur: 0.9 });
  if (!out) return;
  for (let i = 0; i < 5; i++) {
    const f = 62 + Math.random() * 40;
    tone(out, { type: 'sawtooth', t: i * 0.13, f: [[0, f], [0.1, f * 1.5], [0.2, f * 0.7]], a: 0.04, dur: 0.22, gain: 0.5, low: 330 });
  }
}

export function draw(at) {
  const out = voice({ at, range: RANGE.draw, gain: 0.6, dur: 0.6 });
  if (!out) return;
  for (const [t, f] of [[0, 2300], [0.19, 3300]]) {
    hiss(out, { t, f: [[0, f]], q: 9, dur: 0.06, gain: 1.6 });
    tone(out, { type: 'square', t, f: [[0, f * 0.62], [0.03, f * 0.5]], dur: 0.045, gain: 0.22 });
    tone(out, { t, f: [[0, 210], [0.04, 120]], dur: 0.06, gain: 0.5 });
  }
}

export function holster(at) {
  const out = voice({ at, range: RANGE.draw, gain: 0.35, dur: 0.3 });
  if (out) hiss(out, { f: [[0, 1900], [0.12, 700]], q: 2, dur: 0.14 });
}

export function shot(at) {
  const out = voice({ at, range: RANGE.shot, floor: 0.3, gain: 1.5, dur: 1.2, wet: 0.75 });
  if (!out) return;
  hiss(out, { type: 'lowpass', f: [[0, 9000], [0.09, 1500], [0.5, 240]], a: 0.001, dur: 0.6, gain: 1.4 });
  tone(out, { f: [[0, 170], [0.12, 46], [0.4, 32]], a: 0.001, dur: 0.42, gain: 1.3 });
  hiss(out, { type: 'highpass', f: [[0, 3500]], a: 0.001, dur: 0.04, gain: 0.9 });
}

export function flurry(at) {
  const out = voice({ at, range: RANGE.flurry, floor: 0.12, gain: 0.5, dur: 1.5 });
  if (!out) return;
  for (let i = 0; i < 16; i++) {
    const f = 500 + Math.random() * 900;
    hiss(out, { t: 0.08 + i * 0.065 + Math.random() * 0.03, f: [[0, f], [0.06, f * 0.55]], q: 1.1, a: 0.014, dur: 0.075, gain: 0.75 * (1 - i / 18) });
  }
}

export function zip(pan) {
  for (const s of [-1, 1]) {
    const out = voice({ gain: 0.5, pan: pan * s * -1, dur: 0.3 });
    if (out) hiss(out, { t: s < 0 ? 0 : 0.05, f: [[0, s < 0 ? 6200 : 3800], [0.12, s < 0 ? 4000 : 1300]], q: 7, a: 0.01, dur: 0.14, gain: 1.6 });
  }
}

export function killReal() {
  if (!ctx) return;
  const t = ctx.currentTime + 0.13;
  gate.gain.setValueAtTime(0, t);
  gate.gain.setValueAtTime(1, t + 0.08);
  const out = voice({ gain: 0.6, dur: 2.8, wet: 0.2 });
  if (!out) return;
  for (const [m, a, d] of [[1, 1, 2.4], [2.02, 0.5, 1.7], [2.74, 0.32, 1.1], [5.1, 0.12, 0.5]]) {
    tone(out, { t: 0.22, f: [[0, 147 * m]], dur: d, gain: a * 0.6 });
  }
}

export function killMob() {
  const out = voice({ gain: 0.6, dur: 1.4 });
  if (out) pru(out, { t: 0.35, pitch: 330, roll: 13, dur: 0.75, bend: [1.12, 0.95, 0.55] });
}

export function heartbeat(strength) {
  const out = voice({ gain: 0.35 + strength * 0.4, dur: 0.4 });
  if (!out) return;
  tone(out, { f: [[0, 72], [0.1, 42]], dur: 0.14, gain: 1.2 });
  tone(out, { t: 0.17, f: [[0, 60], [0.1, 38]], dur: 0.15, gain: 0.8 });
}

export function tick(high) {
  const out = voice({ gain: 0.14, dur: 0.1 });
  if (out) tone(out, { type: 'triangle', f: [[0, high ? 990 : 660]], dur: 0.07 });
}

const sting = (notes, type, step) => {
  const out = voice({ gain: 0.3, dur: 2.4, wet: 0.25 });
  if (!out) return;
  notes.forEach((f, i) => tone(out, { type, t: i * step, f: [[0, f], [0.3, f]], a: 0.012, dur: i === notes.length - 1 ? 1 : 0.28, gain: 0.55, low: 1700 }));
};
export const win = () => sting([392, 392, 523, 659, 784], 'sawtooth', 0.14);
export const lose = () => {
  sting([294, 277, 262, 196], 'triangle', 0.26);
  const out = voice({ gain: 0.4, dur: 2 });
  if (out) pru(out, { t: 1.05, pitch: 290, roll: 15, dur: 0.6, bend: [1.05, 0.9, 0.6] });
};
