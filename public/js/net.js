import { DT } from '/shared/constants.js';
import { decodeFrame } from '/shared/protocol.js';
import { newBody, stepBody, wrap } from '/shared/step.js';

const HOLD_MS = 8000;
const RETRY_MS = 150;
const LOOKUPS = 16;
const PROBES = 4;

/**
 * One logical connection over many sockets: a lost or expiring socket is swapped for a new one that takes the same seat.
 * `retry` on an error means another server instance may know the room, so ask again.
 */
export function connect({ onOpen, onFrame, onMessage, onStall, onClose }) {
  let live = true;
  let ws = null;
  let token = null;
  let lostAt = 0;
  let lookups = 0;
  let swapping = false;
  let swaps = 0;
  let timer;

  const fail = () => {
    live = false;
    clearTimeout(timer);
    onClose();
  };
  const again = (resume) => {
    if (lostAt && performance.now() - lostAt > HOLD_MS) return fail();
    // still playing on the old socket: no hurry, back off
    const wait = resume && !lostAt ? Math.min(4000, RETRY_MS * 1.5 ** swaps++) : RETRY_MS;
    clearTimeout(timer);
    timer = setTimeout(open, wait, resume);
  };
  const swap = () => {
    if (swapping) return;
    swapping = true;
    open(true);
  };

  function open(resume) {
    const next = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/api/ws`);
    next.binaryType = 'arraybuffer';
    if (!resume) ws = next;
    const drop = () => {
      next.onclose = null;
      next.close();
    };
    next.onopen = () => {
      if (!live) drop();
      else if (resume) next.send(JSON.stringify({ t: 'resume', token }));
      else onOpen({ probe: lookups < PROBES });
    };
    next.onmessage = ({ data }) => {
      if (!live) { drop(); return; }
      if (typeof data !== 'string') {
        if (ws === next) onFrame(decodeFrame(data));
        return;
      }
      const msg = JSON.parse(data);
      if (msg.t === 'seat') {
        if (resume) {
          if (ws) {
            ws.onclose = ws.onmessage = null;
            ws.close();
          }
          ws = next;
          swapping = false;
          swaps = 0;
          lostAt = 0;
          onStall(false);
        }
        token = msg.token;
        clearTimeout(timer);
        if (msg.ttl) timer = setTimeout(swap, msg.ttl * 1000);
      } else if (msg.t === 'err' && msg.retry && (resume || lookups++ < LOOKUPS)) {
        drop();
        again(resume);
      } else if (ws === next) onMessage(msg);
      else if (msg.t === 'err') {
        drop();
        fail();
      }
    };
    next.onclose = ({ code }) => {
      if (!live) return;
      if (ws !== next) { again(true); return; }
      if (!token || code === 1000 || code === 1008) { fail(); return; }
      ws = null;
      lostAt = performance.now();
      onStall(true);
      clearTimeout(timer);
      swapping = false;
      swap();
    };
  }
  open(false);

  const send = (msg) => { if (ws?.readyState === 1) ws.send(JSON.stringify(msg)); };
  return {
    send,
    close() {
      send({ t: 'bye' });
      live = false;
      clearTimeout(timer);
      ws?.close();
    },
  };
}

const mix = (a, b, k) => a + (b - a) * k;
const mixPose = (a, b, k) => ({ x: mix(a.x, b.x, k), z: mix(a.z, b.z, k), yaw: wrap(a.yaw + wrap(b.yaw - a.yaw) * k) });

/** Plays frames `delay` s behind the fastest recent arrival, so late packets do not jerk the clock. */
export function createTimeline(delay = 0.1) {
  let frames = [];
  let lags = [];
  let offset = null;
  const clear = () => { frames = []; lags = []; offset = null; };
  return {
    clear,
    push(frame, now) {
      const last = frames.at(-1);
      let n = frame.tick;
      if (last) {
        // u16 tick wraps
        const d = ((frame.tick - last.tick) << 16) >> 16;
        if (d <= 0 || d > 60) clear();
        else n = last.n + d;
      }
      const t = n * DT;
      frames.push({ n, t, tick: frame.tick, pigeons: frame.pigeons, byId: new Map(frame.pigeons.map((p) => [p.id, p])) });
      if (frames.length > 40) frames.shift();
      lags.push(now - t);
      if (lags.length > 40) lags.shift();
      const best = Math.min(...lags);
      offset = offset === null ? best : mix(offset, best, 0.1);
    },
    sample(now) {
      if (!frames.length) return [];
      const at = now - offset - delay;
      while (frames.length > 2 && frames[1].t <= at) frames.shift();
      const [a, b] = frames;
      if (!b) return a.pigeons;
      const k = Math.max(0, Math.min(1, (at - a.t) / (b.t - a.t)));
      const src = k === 1 ? b : a;
      return src.pigeons.map((p) => {
        const from = a.byId.get(p.id);
        const to = b.byId.get(p.id);
        return from && to ? { id: p.id, flags: p.flags, thin: p.thin, ...mixPose(from, to, k) } : p;
      });
    },
  };
}

/** Own pigeon. No input sequence on the wire: server pose is matched to the closest recent predicted pose. */
export function createPredictor(start) {
  const body = newBody(start.x, start.z, start.yaw);
  let prev = { ...body };
  let past = [{ ...body }];
  return {
    body,
    step(intent) {
      prev = { ...body };
      stepBody(body, intent);
      past.push({ ...body });
      if (past.length > 12) past.shift();
    },
    correct(srv) {
      let ex = Infinity;
      let ez = 0;
      let ey = Infinity;
      for (const p of past) {
        if (Math.hypot(srv.x - p.x, srv.z - p.z) < Math.hypot(ex, ez)) { ex = srv.x - p.x; ez = srv.z - p.z; }
        const dy = wrap(srv.yaw - p.yaw);
        if (Math.abs(dy) < Math.abs(ey)) ey = dy;
      }
      const off = Math.hypot(ex, ez);
      if (off > 1.5) {
        Object.assign(body, { x: srv.x, z: srv.z, yaw: srv.yaw, speed: 0 });
        prev = { ...body };
        past = [{ ...body }];
        return;
      }
      const k = off > 0.03 ? 0.15 : 0;
      const ky = Math.abs(ey) > 0.1 ? 0.2 : 0;
      let dx = ex * k;
      let dz = ez * k;
      if (off < 0.5 && !body.gun) {
        // overshoot before a server peck: hold it, then walk slower; never slide backwards
        if (body.peckT > 0) dx = dz = 0;
        else if (body.speed > 0.05) {
          const [s, c] = [Math.sin(body.yaw), Math.cos(body.yaw)];
          const extra = Math.max(0, -0.5 * body.speed * DT - (dx * s + dz * c));
          dx += extra * s;
          dz += extra * c;
        }
      }
      for (const p of [body, ...past]) {
        p.x += dx;
        p.z += dz;
        p.yaw = wrap(p.yaw + ey * ky);
      }
    },
    pose: (alpha) => mixPose(prev, body, alpha),
  };
}
