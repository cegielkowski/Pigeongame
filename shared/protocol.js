import { HALF } from './constants.js';

export const PHASE = { LOBBY: 0, PLAY: 1, RESULTS: 2 };

export const F = {
  GAIT: 0b11, PECK: 4, COO: 8, GUN: 16, GROWL: 32, BREAD: 64, SCARED: 128,
};

const HEAD = 9;
const REC = 8;
const TAU = Math.PI * 2;
const SPAN = HALF * 2;

const q16 = (v) => Math.max(0, Math.min(65535, Math.round(((v + HALF) / SPAN) * 65535)));
const u16 = (v) => (v / 65535) * SPAN - HALF;

/** pigeons: iterable of { id: u8, x, z, yaw, flags: u8, thin: 0..1 }; callers sort by id. */
export function encodeFrame({ tick, timeLeft, phase, alive, pigeons }) {
  const buf = new ArrayBuffer(HEAD + pigeons.length * REC);
  const v = new DataView(buf);
  v.setUint8(0, 1);
  v.setUint16(1, tick & 0xffff);
  v.setUint16(3, Math.max(0, Math.round(timeLeft * 10)));
  v.setUint8(5, phase);
  v.setUint8(6, alive);
  v.setUint16(7, pigeons.length);
  let o = HEAD;
  for (const p of pigeons) {
    v.setUint8(o, p.id);
    v.setUint16(o + 1, q16(p.x));
    v.setUint16(o + 3, q16(p.z));
    v.setUint8(o + 5, Math.round((p.yaw / TAU) * 256) & 255);
    v.setUint8(o + 6, p.flags);
    v.setUint8(o + 7, Math.round(p.thin * 255));
    o += REC;
  }
  return buf;
}

export function decodeFrame(buf) {
  const v = new DataView(buf);
  const n = v.getUint16(7);
  const pigeons = new Array(n);
  for (let i = 0, o = HEAD; i < n; i++, o += REC) {
    pigeons[i] = {
      id: v.getUint8(o),
      x: u16(v.getUint16(o + 1)),
      z: u16(v.getUint16(o + 3)),
      yaw: (v.getUint8(o + 5) / 256) * TAU,
      flags: v.getUint8(o + 6),
      thin: v.getUint8(o + 7) / 255,
    };
  }
  return {
    tick: v.getUint16(1),
    timeLeft: v.getUint16(3) / 10,
    phase: v.getUint8(5),
    alive: v.getUint8(6),
    pigeons,
  };
}
