import * as THREE from 'three';
import { createSprites, particleTexture } from './scene.js';

const MAX = 160;
const TRACERS = 8;
const [PUFF, FEATHER, STAR] = [0, 1, 2];
const GREYS = [[0.72, 0.77, 0.82], [0.5, 0.56, 0.63], [0.95, 0.92, 0.85]].map((c) => new THREE.Color().setRGB(...c, THREE.SRGBColorSpace));
const GOLDS = ['#FFC21A', '#FFE07A', '#F59A00'].map((c) => new THREE.Color(c));
const FLASH = new THREE.Color('#FFE9A0');
const CORE = new THREE.Color('#FFFDF2');
const SMOKE = new THREE.Color('#E9E2D2');

export function createFx(scene, camera, { reducedMotion = false } = {}) {
  const sprites = createSprites(MAX, particleTexture(), 3);
  sprites.mesh.renderOrder = 7;
  scene.add(sprites.mesh);
  const pool = Array.from({ length: MAX }, () => ({
    age: 1, life: 0, kind: 0, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, size: 0, grow: 0, rot: 0, spin: 0, color: SMOKE, alpha: 1,
  }));
  let next = 0;

  const bar = new THREE.BoxGeometry(1, 1, 1).translate(0, 0, 0.5);
  const tracers = new THREE.InstancedMesh(bar, new THREE.MeshBasicMaterial({ color: '#FFE28A' }), TRACERS);
  tracers.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  tracers.instanceMatrix.array.fill(0);
  tracers.frustumCulled = false;
  tracers.visible = false;
  scene.add(tracers);
  const trails = Array.from({ length: TRACERS }, () => ({ age: 1, x: 0, z: 0, yaw: 0, len: 0 }));
  let nextTrail = 0;

  const TRAIL = 0.28;
  const GUN_Y = 0.42;
  const matrix = new THREE.Matrix4();
  const pos = new THREE.Vector3();
  const scl = new THREE.Vector3();
  const quat = new THREE.Quaternion();
  const UP = new THREE.Vector3(0, 1, 0);
  let trauma = 0;
  let clock = 0;

  function emit(kind, x, y, z, vx, vy, vz, size, grow, life, color, alpha = 1) {
    const p = pool[next];
    next = (next + 1) % MAX;
    p.kind = kind;
    p.x = x; p.y = y; p.z = z;
    p.vx = vx; p.vy = vy; p.vz = vz;
    p.size = size; p.grow = grow; p.life = life; p.age = 0;
    p.rot = Math.random() * 6.28;
    p.spin = (Math.random() - 0.5) * 7;
    p.color = color; p.alpha = alpha;
  }

  const jitter = (k) => (Math.random() - 0.5) * k;

  function shot({ x, z, yaw, len }) {
    const s = Math.sin(yaw);
    const c = Math.cos(yaw);
    // muzzle sits right of body centre; tracer converges on the true ray end
    const mx = x + s * 0.76 - c * 0.37;
    const mz = z + c * 0.76 + s * 0.37;
    const ex = x + s * len;
    const ez = z + c * len;
    const trail = trails[nextTrail];
    nextTrail = (nextTrail + 1) % TRACERS;
    trail.age = 0;
    trail.x = mx;
    trail.z = mz;
    trail.yaw = Math.atan2(ex - mx, ez - mz);
    trail.len = len > 0.8 ? Math.hypot(ex - mx, ez - mz) : 0;
    emit(STAR, mx, GUN_Y, mz, 0, 0, 0, 0.75, -2, 0.1, FLASH);
    emit(STAR, mx, GUN_Y, mz, 0, 0, 0, 0.4, -1, 0.08, CORE);
    for (let i = 0; i < 7; i++) {
      const v = 0.4 + i * 0.28;
      emit(PUFF, mx + jitter(0.08), GUN_Y + jitter(0.08), mz + jitter(0.08), s * v + jitter(0.4), 0.35 + Math.random() * 0.5, c * v + jitter(0.4), 0.16, 0.5, 0.5 + Math.random() * 0.5, SMOKE, 0.75);
    }
    for (let i = 0; i < 3; i++) emit(PUFF, ex, GUN_Y, ez, jitter(1), 0.3 + Math.random() * 0.5, jitter(1), 0.1, 0.5, 0.35, SMOKE, 0.7);
  }

  function burst(x, z, { gold = false } = {}) {
    const colors = gold ? GOLDS : GREYS;
    const n = reducedMotion ? 14 : 34;
    for (let i = 0; i < n; i++) {
      const a = Math.random() * 6.28;
      const v = 0.6 + Math.random() * 2.6;
      emit(FEATHER, x + jitter(0.25), 0.3 + jitter(0.25), z + jitter(0.25), Math.sin(a) * v, 1.4 + Math.random() * 3, Math.cos(a) * v, 0.15 + Math.random() * 0.13, 0, 1.6 + Math.random() * 1.4, colors[i % 3]);
    }
    for (let i = 0; i < 5; i++) emit(PUFF, x + jitter(0.3), 0.3 + jitter(0.2), z + jitter(0.3), jitter(1.2), 0.4, jitter(1.2), 0.3, 0.8, 0.45, colors[1], 0.6);
    if (gold) emit(STAR, x, 0.4, z, 0, 0, 0, 0.7, 4, 0.22, GOLDS[1], 0.9);
  }

  function update(dt) {
    clock += dt;
    sprites.begin();
    for (let i = 0; i < MAX; i++) {
      const p = pool[i];
      if (p.age >= p.life) continue;
      p.age += dt;
      const k = Math.min(1, p.age / p.life);
      if (p.kind === FEATHER) {
        const drag = Math.exp(-2.6 * dt);
        p.vx *= drag;
        p.vz *= drag;
        p.vy = Math.max(-0.75, p.vy * drag - 4.5 * dt);
        if (p.y <= 0.06) p.vx = p.vy = p.vz = p.spin = 0;
        else p.x += Math.sin(p.age * 6 + i) * 0.4 * dt;
      }
      p.x += p.vx * dt;
      p.y = Math.max(0.05, p.y + p.vy * dt);
      p.z += p.vz * dt;
      p.rot += p.spin * dt;
      p.size = Math.max(0.02, p.size + p.grow * dt);
      sprites.add(p.x, p.y, p.z, p.size, p.rot, p.kind, p.alpha * Math.min(1, (1 - k) * (p.kind === STAR ? 9 : 2.5)), p.color.r, p.color.g, p.color.b);
    }
    sprites.end();

    let live = false;
    for (let i = 0; i < TRACERS; i++) {
      const r = trails[i];
      r.age += dt;
      const w = r.age < TRAIL ? 0.05 * (1 - r.age / TRAIL) : 0;
      live ||= w > 0;
      const head = Math.min(r.len, r.age * 26);
      matrix.compose(pos.set(r.x + Math.sin(r.yaw) * head * 0.35, GUN_Y, r.z + Math.cos(r.yaw) * head * 0.35), quat.setFromAxisAngle(UP, r.yaw), scl.set(w, w, w && r.len - head * 0.35));
      matrix.toArray(tracers.instanceMatrix.array, i * 16);
    }
    tracers.visible = live;
    tracers.instanceMatrix.needsUpdate = true;

    if (trauma > 0) {
      trauma = Math.max(0, trauma - dt * 2.2);
      // lens shift, so camera follow code never fights it
      camera.updateProjectionMatrix();
      const a = trauma * trauma * 0.09;
      camera.projectionMatrix.elements[8] += Math.sin(clock * 71) * a;
      camera.projectionMatrix.elements[9] += Math.sin(clock * 93 + 1) * a;
    }
  }

  return {
    shot,
    burst,
    shake(k) { if (!reducedMotion) trauma = Math.min(1, trauma + k); },
    update,
  };
}
