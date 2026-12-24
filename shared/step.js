import {
  ACCEL, BODY_R, CORE_R, DIRS, DT, HALF, HIT_R, OBSTACLES, PECK_SEC, RANGE, RUN, TURN, TURN_AIM, WALK,
} from './constants.js';

const TAU = Math.PI * 2;

export const wrap = (a) => a - TAU * Math.floor((a + Math.PI) / TAU);
export const quantDir = (yaw) => ((Math.round((yaw / TAU) * DIRS) % DIRS) + DIRS) % DIRS;
export const dirYaw = (d) => wrap((d / DIRS) * TAU);
export const yawTo = (ax, az, bx, bz) => Math.atan2(bx - ax, bz - az);

const turn = (from, to, max) => {
  const diff = wrap(to - from);
  return wrap(from + Math.max(-max, Math.min(max, diff)));
};

export const newBody = (x, z, yaw) => ({ x, z, yaw, speed: 0, peckT: 0, gun: false });

/**
 * yaw 0 = +z, yaw PI/2 = +x. intent: { d: -1..31, g: 0|1|2, peck: bool, aim: yaw }
 * Sole movement path for mobs, bots, humans and client prediction.
 */
export function stepBody(b, intent, dt = DT) {
  if (b.peckT > 0) b.peckT = Math.max(0, b.peckT - dt);
  if (b.peckT === 0 && intent.peck && !b.gun) b.peckT = PECK_SEC;

  const moving = intent.d >= 0 && intent.g > 0 && b.peckT === 0;
  const want = moving ? dirYaw(intent.d) : b.yaw;
  let target = 0;
  if (moving) target = intent.g === 2 && !b.gun ? RUN : WALK;

  let heading = want;
  if (b.gun) {
    b.yaw = turn(b.yaw, intent.aim, TURN_AIM * dt);
  } else {
    if (moving && Math.abs(wrap(want - b.yaw)) > 1.1) target *= 0.35;
    b.yaw = turn(b.yaw, want, TURN * dt);
    heading = b.yaw;
  }
  const dv = target - b.speed;
  b.speed += Math.max(-ACCEL * dt, Math.min(ACCEL * dt, dv));

  b.x += Math.sin(heading) * b.speed * dt;
  b.z += Math.cos(heading) * b.speed * dt;
  collide(b);
}

export function collide(b, r = BODY_R) {
  for (const o of OBSTACLES) {
    const dx = b.x - o.x;
    const dz = b.z - o.z;
    const px = o.w / 2 + r - Math.abs(dx);
    const pz = o.d / 2 + r - Math.abs(dz);
    if (px <= 0 || pz <= 0) continue;
    if (px < pz) b.x += dx < 0 ? -px : px;
    else b.z += dz < 0 ? -pz : pz;
  }
  const m = HALF - r;
  b.x = Math.max(-m, Math.min(m, b.x));
  b.z = Math.max(-m, Math.min(m, b.z));
}

/** Distance along the ray to the first tall obstacle, or `max`. */
export function rayObstacles(x, z, yaw, max) {
  const dx = Math.sin(yaw);
  const dz = Math.cos(yaw);
  let best = max;
  for (const o of OBSTACLES) {
    if (o.h < 0.6) continue;
    let t0 = 0;
    let t1 = best;
    for (const [p, v, c, half] of [[x, dx, o.x, o.w / 2], [z, dz, o.z, o.d / 2]]) {
      if (Math.abs(v) < 1e-9) {
        if (Math.abs(p - c) > half) t1 = -1;
        continue;
      }
      const a = (c - half - p) / v;
      const b = (c + half - p) / v;
      t0 = Math.max(t0, Math.min(a, b));
      t1 = Math.min(t1, Math.max(a, b));
    }
    if (t0 <= t1) best = Math.min(best, t0);
  }
  return best;
}

/** Who a shot kills: server verdict and client marker. `at(q)` gives the pose to test. */
export function hitScan(x, z, yaw, targets, at = (q) => q) {
  const [dx, dz] = [Math.sin(yaw), Math.cos(yaw)];
  const wall = rayObstacles(x, z, yaw, RANGE);
  for (const r of [CORE_R, HIT_R]) {
    let len = wall;
    let victim = null;
    for (const q of targets) {
      const p = at(q);
      const [ox, oz] = [p.x - x, p.z - z];
      const along = ox * dx + oz * dz;
      const side = Math.abs(ox * dz - oz * dx);
      if (along <= 0 || side > r) continue;
      const entry = Math.max(0, along - Math.sqrt(r ** 2 - side ** 2));
      if (entry < len) [len, victim] = [entry, q];
    }
    if (victim) return { len, victim };
  }
  return { len: wall, victim: null };
}

export const canSee = (ax, az, bx, bz) => {
  const d = Math.hypot(bx - ax, bz - az);
  return rayObstacles(ax, az, yawTo(ax, az, bx, bz), d) >= d - 1e-6;
};
