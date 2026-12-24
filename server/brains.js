import {
  BODY_R, BOT_RANGE, HALF, HIT_R, MAX_PLAYERS, OBSTACLES, PECK_REACH, PECK_SEC, RELOAD_SEC, ROUND_SEC, SCARE_R, SCARE_SEC,
} from '../shared/constants.js';
import { F } from '../shared/protocol.js';
import { canSee, dirYaw, quantDir, wrap, yawTo } from '../shared/step.js';

const TAU = Math.PI * 2;

export const TUNE = {
  viewHalf: (55 * Math.PI) / 180,
  nearSense: 3,
  sight: 18,
  lookEvery: 0.2,
  halfLife: 9,
  lostHalfLife: 8,
  growl: 0.08,
  growlThin: 0.25,
  noFlee: 0.6,
  approach: 0.16,
  crumb: 0.06,
  hunchPerSec: 0.018,
  hunch: 0.6,
  quietSec: 25,
  noisyHunch: 0,
  curious: 9,
  stalkAt: 0.3,
  drawAt: 0.85,
  pressureDrop: 0.25,
  witnesses: 2,
  fight: 0.7,
  fewLeft: 0.06,
  endgame: 0.15,
  endgameSec: 60,
  lateHunch: 0.5,
  graceSec: 20,
  grace: 0.3,
  reach: 10.5,
  drawHunger: 0.9,
  confuseSec: 3,
  chaseMemory: 8,
};

const boxes = OBSTACLES.map((o) => ({
  x: o.x, z: o.z, w: o.w / 2 + BODY_R - 0.02, d: o.d / 2 + BODY_R - 0.02,
}));
const EDGE = HALF - BODY_R + 0.02;

const solid = (x, z) => Math.abs(x) > EDGE || Math.abs(z) > EDGE
  || boxes.some((b) => Math.abs(x - b.x) < b.w && Math.abs(z - b.z) < b.d);

const blocked = (self, d) => {
  const s = Math.sin(dirYaw(d));
  const c = Math.cos(dirYaw(d));
  return solid(self.x + s * 0.3, self.z + c * 0.3) || solid(self.x + s * 0.8, self.z + c * 0.8);
};

const dist = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);
const yawOf = (a, b) => yawTo(a.x, a.z, b.x, b.z);

const inView = (self, p) => {
  const d = dist(self, p);
  if (d > TUNE.sight) return false;
  if (d >= TUNE.nearSense && Math.abs(wrap(yawOf(self, p) - self.yaw)) > TUNE.viewHalf) return false;
  return canSee(self.x, self.z, p.x, p.z);
};

function createSteer(rng) {
  let side = 1;
  let sideUntil = 0;
  return (self, world, yaw) => {
    let d = quantDir(yaw);
    for (const p of world.pigeons) {
      const dx = p.x - self.x;
      const dz = p.z - self.z;
      if (p.id === self.id || dx * dx + dz * dz > 0.36) continue;
      const off = wrap(Math.atan2(dx, dz) - yaw);
      if (Math.abs(off) < 1) {
        d = (d + (off > 0 ? -3 : 3) + 32) % 32;
        break;
      }
    }
    if (!blocked(self, d)) return d;
    if (world.t > sideUntil) side = rng() < 0.5 ? 1 : -1;
    // keep one side, else jitters in front of long walls
    sideUntil = world.t + 1.5;
    for (const s of [side, -side]) {
      for (let i = 1; i <= 12; i++) {
        const e = (d + s * i + 64) % 32;
        if (!blocked(self, e)) {
          side = s;
          return e;
        }
      }
    }
    return (d + 16) % 32;
  };
}

/** think's third argument biases walks toward a point; bots stalk with it. */
export function createMobBrain(rng) {
  const rand = (a, b) => a + rng() * (b - a);
  const steer = createSteer(rng);
  const me = {
    appetite: rand(0.25, 0.6),
    ignore: rand(0.05, 0.35),
    calm: rand(0.75, 1.9),
    stride: rand(0.8, 2.4),
    pecky: rand(0.25, 0.5),
    quirk: rand(0.05, 0.4),
    homing: rand(0.2, 0.6),
    cooEvery: rand(0.8, 1.8),
    curvy: rng() < 0.35 ? rand(0, 0.2) : rand(0.3, 1),
    smooth: rng() < 0.75,
    swerve: rand(0.2, 1),
    veer: rand(0.05, 0.8),
    snap: rand(0.7, 4.5),
    dash: 1 - rng() ** 2,
    holder: rng() < 0.45,
    bites: rand(1, 5.5),
    gap: rand(0.05, 0.5),
    linger: rand(0.45, 0.95),
    jog: Math.max(0, rand(-0.08, 0.12)),
  };
  let act = null;
  let moved = false;
  let alarm = null;
  let cooAt = null;
  let stuck = null;
  let hand = null;
  let handAt = 0;
  let t = 0;

  const go = (d, g = 1) => ({ d, g });
  const STAY = { d: -1, g: 0 };

  const still = (sec) => ({ end: t + sec, step: () => STAY });

  const pecks = () => {
    let n = Math.max(1, Math.round(me.bites * rand(0.5, 1.4)));
    const dash = rng() < me.dash;
    let at = t + (dash ? 0 : rand(0.15, 0.4));
    return {
      end: t + n * 1.2 + 2,
      step: () => {
        if (t < at) return { ...STAY, peck: me.holder && n > 0 && at - t < PECK_SEC };
        if (n-- <= 0) return null;
        // early exit: body stays put until the peck ends
        const rest = n > 0 ? (me.holder ? 0 : rand(0.05, 1) * me.gap) : dash ? -0.1 : rand(0.05, 0.4);
        at = t + PECK_SEC + rest;
        return { ...STAY, peck: true };
      },
    };
  };

  const walk = (yaw, sec, g = 1, then) => {
    const curved = g === 1 && rng() < me.curvy;
    let w = rng() < 0.4 ? 0 : rand(-1, 1) * me.swerve;
    let bendAt = t + rand(0.8, 6);
    let last = t;
    return {
      end: t + sec,
      moves: true,
      then,
      step: (self, world) => {
        if (curved) {
          if (t >= bendAt) {
            bendAt = t + rand(0.8, 6);
            w = rng() < 0.4 ? 0 : rand(-1, 1) * me.swerve;
          }
          yaw += w * (t - last);
          last = t;
        }
        const d = steer(self, world, yaw);
        if (blocked(self, quantDir(yaw))) yaw = dirYaw(d);
        return go(d, g);
      },
    };
  };

  const goTo = (find, sec, stop, g = 1, then) => {
    let yaw = 0;
    let aimAt = 0;
    return {
      end: t + sec,
      moves: true,
      step: (self, world) => {
        const p = find(world);
        if (!p) return null;
        const d = dist(self, p);
        if (d <= stop) {
          act = then?.() ?? null;
          return act?.step(self, world) ?? null;
        }
        if (t >= aimAt) {
          yaw = yawOf(self, p);
          aimAt = t + (d < 1.5 ? 0.12 : rand(0.3, 0.8));
        }
        return { ...go(steer(self, world, yaw), g), quick: d < 1.5 };
      },
    };
  };

  const face = (p, hold) => {
    let done = false;
    return {
      end: t + 1 + hold,
      step: (self) => {
        const yaw = yawOf(self, p);
        done ||= Math.abs(wrap(yaw - self.yaw)) < 0.15;
        return done ? STAY : go(quantDir(yaw));
      },
    };
  };

  const zigzag = (yaw) => {
    let d = quantDir(yaw) & ~3;
    let at = 0;
    return {
      end: t + rand(1, 2.5),
      moves: true,
      step: (self, world) => {
        if (t >= at) {
          at = t + rand(0.2, 0.7);
          d = (d + 4 * Math.floor(rand(-2, 3)) + 32) % 32;
        }
        return go(blocked(self, d) ? steer(self, world, dirYaw(d)) : d);
      },
    };
  };

  const pickCrumb = (self, world, max) => {
    const open = world.crumbs
      .map((c) => ({ c, d: dist(self, c) }))
      .filter(({ d }) => d < max)
      .sort((a, b) => a.d - b.d)
      .slice(0, 8);
    const near = open.filter(({ c, d }) => !world.pigeons.some((p) => p.id !== self.id && dist(p, c) < Math.min(d, 0.7)));
    const from = near.length || max < 2 ? near : open;
    return from[Math.floor(rng() * Math.min(3, from.length))]?.c;
  };

  const eat = (crumb, hunger) => goTo(
    (world) => world.crumbs.find((c) => c.id === crumb.id),
    14, PECK_REACH * rand(0.45, 0.85), rng() < (hunger > 0.8 ? 0.3 : 0) + me.jog ? 2 : 1, () => pecks(),
  );

  const next = (self, world, lure) => {
    const wasMoving = moved;
    if (!self.fasting && (rng() > me.ignore || self.hunger > 0.75)) {
      const crumb = self.hunger > me.appetite ? pickCrumb(self, world, 60)
        : rng() < 0.3 ? pickCrumb(self, world, 1.6) : null;
      if (crumb) return eat(crumb, self.hunger);
    }
    if (wasMoving && rng() < me.linger) {
      const food = self.fasting && world.crumbs.some((c) => dist(self, c) < PECK_REACH + 0.1);
      if (!food && rng() < me.pecky) return pecks();
      return still(Math.min(3, rand(0.5, 2.6) * me.calm));
    }

    const others = world.pigeons.filter((p) => p.id !== self.id && dist(p, self) < 7);
    const pal = others[Math.floor(rng() * others.length)];
    const yaw = self.yaw + (rng() + rng() - 1) * Math.PI * me.veer;
    if (rng() < me.quirk) {
      const kind = Math.floor(rng() * 6);
      if (kind === 0) return walk(yaw, rand(5, 9));
      if (kind === 1 && pal) return goTo((w) => w.pigeons.find((p) => p.id === pal.id), rand(3, 5), 0.8);
      if (kind === 2 && pal) return face(pal, rand(0.8, 2.2));
      if (kind === 3) return zigzag(yaw);
      if (kind === 4 && rng() < me.jog * 6) return walk(yaw, rand(0.6, 1.6), 2);
      if (kind === 5) return walk(yaw, rand(0.3, 0.9), 1, () => walk(yaw + rand(2, 4.2), rand(1, 3)));
    }
    if (lure && rng() < 0.8) {
      const d = dist(self, lure);
      const to = yawOf(self, lure);
      if (d > lure.far) return walk(to + rand(-0.45, 0.45), Math.min(rand(1, 4), (d - lure.far + 1) / 1.6));
      if (d < lure.near) return walk(to + Math.PI + rand(-0.9, 0.9), rand(0.8, 1.8));
      return rng() < 0.55 ? face(lure, rand(0.6, 2)) : walk(to + (rng() < 0.5 ? 1 : -1) * rand(0.7, 1.3), rand(0.8, 1.6));
    }
    const food = world.crumbs[Math.floor(rng() * world.crumbs.length)];
    if (food && !self.fasting && rng() < me.homing && dist(self, food) > 5) return walk(yawOf(self, food) + rand(-0.4, 0.4), rand(1.5, 4) * me.stride);
    return walk(yaw, Math.min(9, rand(1, 3.6) * me.stride));
  };

  const hear = (self, shot) => {
    if (shot.id === self.id) return;
    const d = dist(self, shot);
    if (d > SCARE_R) {
      alarm = { at: t + rand(0.15, 0.6), make: () => face(shot, rand(0.6, 1.2)) };
      return;
    }
    const odd = rng() < 0.1;
    const wrong = odd && rng() < 0.5;
    alarm = {
      at: t + (odd && !wrong ? rand(0.9, 1.7) : rand(0.2, 0.8)),
      make: (s) => walk(yawOf(shot, s) + (wrong ? rand(1.6, 4.6) : rand(-0.6, 0.6)), SCARE_SEC * rand(0.75, 1.25), 2),
    };
  };

  const slew = (self, a) => {
    if (!me.smooth || a.g !== 1) {
      hand = null;
      return a;
    }
    const max = me.snap * (a.quick ? 4 : 1) * Math.min(0.2, t - handAt);
    hand = (hand ?? self.yaw) + Math.max(-max, Math.min(max, wrap(dirYaw(a.d) - (hand ?? self.yaw))));
    handAt = t;
    const d = quantDir(hand);
    if (!blocked(self, d)) return { ...a, d };
    hand = dirYaw(a.d);
    return a;
  };

  const unstick = (self) => {
    if (!act.moves) {
      stuck = null;
      return;
    }
    stuck ??= { x: self.x, z: self.z, t };
    if (t - stuck.t < 0.9) return;
    if (dist(self, stuck) < 0.2) act = walk(rng() * TAU, rand(0.7, 1.4));
    stuck = { x: self.x, z: self.z, t };
  };

  return {
    think(self, world, lure) {
      t = world.t;
      cooAt ??= t + rand(1, 16);
      for (const s of world.shots) hear(self, s);
      if (alarm && t >= alarm.at) {
        act = alarm.make(self);
        alarm = null;
      }
      act ??= still(rand(0, 1.5));
      unstick(self);
      let a = null;
      for (let i = 0; i < 4; i++) {
        const cur = act;
        if (t < cur.end) {
          a = cur.step(self, world);
          if (a) break;
        }
        moved = !!cur.moves;
        act = (t >= cur.end && cur.then?.()) || next(self, world, lure);
      }
      const coo = t >= cooAt;
      if (coo) cooAt = t + rand(8, 20) * me.cooEvery;
      a = slew(self, a ?? STAY);
      return { d: a.d, g: a.g, aim: a.d >= 0 ? dirYaw(a.d) : self.yaw, peck: !!a.peck, coo };
    },
  };
}

export function createBotBrain(rng) {
  const rand = (a, b) => a + rng() * (b - a);
  const gauss = () => (rng() + rng() + rng() + rng() - 2) * 1.73;
  const mob = createMobBrain(rng);
  const steer = createSteer(rng);
  const skill = rng();
  const aggression = rng();
  const react = () => rand(0.5, 1.2) - skill * 0.1 * rng();

  const mem = new Map();
  let lookAt = 0;
  let lastLook = null;
  let flinch = null;
  let noise = null;
  let lastFire = -Infinity;
  let target = null;
  let mode = 'blend';
  let draw = null;
  let away = null;
  let left = MAX_PLAYERS;

  const forget = (id) => {
    mem.delete(id);
    if (target === id) target = null;
  };

  const lateness = (world) => Math.max(0, 1 - world.timeLeft / TUNE.endgameSec);

  const look = (self, world) => {
    const { t } = world;
    const dt = lastLook === null ? 0 : t - lastLook;
    lastLook = t;
    for (const m of mem.values()) {
      const half = m.seen ? (m.known ? Infinity : TUNE.halfLife) : TUNE.lostHalfLife;
      m.v *= 0.5 ** (dt / half);
      m.seen = false;
      if (m.v < 0.5) m.known = false;
    }
    const quiet = !noise || t - noise.t > TUNE.quietSec;
    const hunchRate = TUNE.hunchPerSec * (0.5 + aggression) * (quiet ? 1 : TUNE.noisyHunch + TUNE.lateHunch * lateness(world));
    for (const p of world.pigeons) {
      if (p.id === self.id || !inView(self, p)) continue;
      let m = mem.get(p.id);
      if (!m) mem.set(p.id, m = { v: 0, known: false, approach: 0, crumb: 0, growls: 0, gunAt: null, growling: false });
      const was = m.at;
      // ids are on the wire; a human who lost sight would not re-identify one
      if (was && t - was.t > TUNE.confuseSec) {
        m.v *= 0.5;
        m.known = false;
      }
      m.seen = true;
      m.at = { x: p.x, z: p.z, t };
      const near = dist(self, p);

      if (p.flags & (F.GUN | F.BREAD)) {
        m.gunAt ??= t + react();
        if (t >= m.gunAt) {
          m.v = 1;
          m.known = true;
        }
      } else {
        m.gunAt = null;
        m.fight = undefined;
      }

      const growl = !!(p.flags & F.GROWL);
      // long starved: hunters would have eaten
      if (growl && !m.growling && p.thin < TUNE.growlThin) m.v += TUNE.growl * Math.min(4, ++m.growls);
      m.growling = growl;

      const closing = was && t - was.t < 0.5 && dist(was, self) - near > 0.05
        && Math.abs(wrap(yawOf(p, self) - p.yaw)) < 0.25;
      m.approach = closing ? m.approach + dt : 0;
      if (m.approach > 1.2) m.v += TUNE.approach * dt;

      if (p.flags & F.PECK) {
        m.crumb = 0;
        m.growls = 0;
      } else if (world.crumbs.some((c) => dist(c, p) < PECK_REACH)) {
        m.crumb += dt;
        if (m.crumb > 1.2) {
          m.v += TUNE.crumb;
          m.crumb = 0;
        }
      }
      if (rng() < hunchRate * dt) m.v += TUNE.hunch * rand(0.6, 1.4);
      m.v = Math.min(1, m.v);
    }
    if (flinch && !flinch.from && t >= flinch.at) {
      flinch.from = new Map([...mem].filter(([id, m]) => m.seen && id !== flinch.id && dist(m.at, flinch) < SCARE_R * 0.85)
        .map(([id, m]) => [id, m.at]));
      flinch.at = t + 0.8;
    } else if (flinch && t >= flinch.at) {
      for (const [id, from] of flinch.from) {
        const m = mem.get(id);
        const ran = m?.seen ? dist(m.at, from) : Infinity;
        if (ran < 1.6) m.v = Math.min(1, m.v + TUNE.noFlee * (ran < 0.5 ? 1 : 0.6));
      }
      flinch = null;
    }
  };

  const lineClear = (self, world, p) => {
    const yaw = yawOf(self, p);
    const reach = dist(self, p);
    return !world.pigeons.some((q) => {
      if (q.id === p.id || q.id === self.id) return false;
      const d = dist(self, q);
      if (d > reach + 0.3) return false;
      const off = wrap(yawOf(self, q) - yaw);
      return Math.cos(off) > 0 && Math.abs(Math.sin(off) * d) < HIT_R + 0.08;
    });
  };

  const onlookers = (self, world) => world.pigeons.filter((p) => p.id !== self.id && dist(p, self) < 7
    && Math.abs(wrap(yawOf(p, self) - p.yaw)) < TUNE.viewHalf && inView(self, p)).length;

  const canDraw = (self, world) => !world.locked && self.gun === 'hidden' && self.hunger < TUNE.drawHunger
    && world.t - lastFire > RELOAD_SEC - 0.6;

  const startDraw = (self, world, p) => {
    mode = 'draw';
    draw = {
      id: p.id, err: gauss(), errAt: world.t + 0.5, readyAt: null, lostAt: null,
      settle: rand(0.1, 0.5) * (1.3 - skill), giveUp: world.t + rand(3, 5),
    };
  };

  const decide = (self, world) => {
    const { t } = world;
    const elapsed = 1 - world.timeLeft / ROUND_SEC;
    const pressure = Math.min(1, elapsed + aggression * 0.35 + (self.kills === 0 ? 0.15 : 0) + TUNE.fewLeft * (MAX_PLAYERS - left));

    const late = lateness(world);
    const drawAt = TUNE.drawAt - TUNE.pressureDrop * pressure - TUNE.endgame * late
      + (t < TUNE.graceSec ? TUNE.grace : 0);

    let best = null;
    let bestScore = TUNE.stalkAt;
    for (const p of world.pigeons) {
      const m = mem.get(p.id);
      if (!m || t - m.at.t > TUNE.chaseMemory) continue;
      const score = m.v * (1.15 - dist(self, m.at) / 30) + (p.id === target ? 0.08 : 0);
      if (score > bestScore) {
        bestScore = score;
        best = p;
      }
    }
    target = best?.id ?? null;
    if (!best) return;
    const m = mem.get(best.id);
    if (!m.seen) return;
    const d = dist(self, best);
    const armed = best.flags & F.GUN;
    if (armed && m.known && m.fight === undefined) {
      m.fight = d < TUNE.reach && canDraw(self, world) && rng() < TUNE.fight + 0.25 * skill + 0.25 * aggression;
      if (!m.fight) {
        mode = 'away';
        away = { from: { x: best.x, z: best.z }, until: t + rand(0.8, 1.8), run: true };
        return;
      }
    }
    if (armed && m.fight === false) return;
    if (!canDraw(self, world) || !lineClear(self, world, best)) return;
    if (m.known) {
      if (d < TUNE.reach) startDraw(self, world, best);
      return;
    }
    if (d < 1.5 || d > 7 || m.v < drawAt) return;
    if (onlookers(self, world) <= TUNE.witnesses + Math.round(2 * pressure)) startDraw(self, world, best);
  };

  const drawn = (self, world) => {
    const { t } = world;
    const p = world.pigeons.find((q) => q.id === draw.id);
    const visible = p && inView(self, p);
    if (visible) draw.lostAt = null;
    else draw.lostAt ??= t;
    if (!p || self.hunger >= 1 || t > draw.giveUp || (draw.lostAt !== null && t - draw.lostAt > 0.8)) {
      mode = 'away';
      away = { from: { x: self.x, z: self.z + 1 }, until: t + 1.2, run: false };
      return null;
    }
    if (t >= draw.errAt) {
      draw.err = draw.err * 0.5 + gauss() * 0.7;
      draw.errAt = t + 0.4;
    }
    if (visible) {
      const d = dist(self, p);
      draw.aim = wrap(yawOf(self, p) + draw.err * (0.018 + 0.03 * (1 - skill)) * (0.6 + d / 8));
    }
    draw.aim ??= self.yaw;
    const action = { d: -1, g: 0, aim: draw.aim, peck: false, gun: true };
    if (self.gun !== 'ready') return action;
    draw.readyAt ??= t;
    const clear = visible && lineClear(self, world, p);
    if (clear && !world.locked && t - draw.readyAt >= draw.settle && t - lastFire >= RELOAD_SEC
      && dist(self, p) < BOT_RANGE && Math.abs(wrap(self.yaw - draw.aim)) < 0.1) {
      lastFire = t;
      mode = 'away';
      away = { from: { x: p.x, z: p.z }, until: t + rand(3.2, 5), run: true };
      return { ...action, fire: draw.aim };
    }
    if (visible && !clear) {
      action.d = steer(self, world, draw.aim + 1.4);
      action.g = 1;
    }
    return action;
  };

  const leave = (self, world) => {
    if (world.t >= away.until && self.gun === 'hidden') {
      mode = 'blend';
      return null;
    }
    const yaw = steer(self, world, yawOf(away.from, self));
    const g = away.run && self.gun === 'hidden' ? 2 : 1;
    return { d: yaw, g, aim: dirYaw(yaw), peck: false, gun: false };
  };

  return {
    /** read-only: id -> 0..1 */
    suspicion: (id) => mem.get(id)?.v ?? 0,
    think(self, world) {
      const { t } = world;
      for (const e of world.deaths) {
        forget(e.id);
        left = e.left ?? left;
      }
      for (const s of world.shots) {
        noise = { x: s.x, z: s.z, t };
        if (s.id === self.id) continue;
        // mobs react within 0.8 s; judge after that
        flinch = { id: s.id, x: s.x, z: s.z, at: t + 0.9, from: null };
      }
      if (t >= lookAt) {
        lookAt = t + TUNE.lookEvery * rand(0.8, 1.2);
        look(self, world);
        if (mode === 'blend') decide(self, world);
      }
      const at = (target !== null && mem.get(target)?.at)
        || (noise && t - noise.t > 2 && t - noise.t < TUNE.curious && dist(self, noise) < 16 && noise);
      const base = mob.think(self, world, at && { x: at.x, z: at.z, near: 3, far: 6 });
      const over = (mode === 'draw' && drawn(self, world)) || (mode === 'away' && leave(self, world));
      return over ? { ...over, coo: false } : { ...base, gun: false };
    },
  };
}
