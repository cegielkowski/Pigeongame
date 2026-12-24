import * as THREE from 'three';
import { F } from '/shared/protocol.js';
import { at, canvasTexture, createSprites, merge, posterMaterial } from './scene.js';

const MAX = 90;
const MAX_CRUMBS = 128;
const TAU = Math.PI * 2;
const HIP = 0.2;
const DRAW_T = 0.35;
const BONES_T = 1.5;
const INK = new THREE.Color('#15171B');
const GOLD = new THREE.Color('#FFC21A');
const GREY = new THREE.Color('#666B6E');
const WHITE = new THREE.Color('#fff');

const LOOKS = [
  { body: '#A3B1BE', wing: '#C3CED7', head: '#667788', neck: '#3FA08D', tail: '#7F8D9A' },
  { body: '#6F7D8C', wing: '#8796A5', head: '#4B5866', neck: '#2F9A84', tail: '#56636F' },
  { body: '#F1EADA', wing: '#FFF8E8', head: '#F6EDD8', neck: '#8CC5B2', tail: '#CFC7B6' },
  { body: '#C27B54', wing: '#DE9C70', head: '#96553A', neck: '#B0607A', tail: '#8F5238' },
].map((look) => Object.fromEntries(Object.entries(look).map(([k, v]) => [k, new THREE.Color(v)])));

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const back = (k) => 1 + 2.4 * (k - 1) ** 3 + 1.4 * (k - 1) ** 2;
const ball = (w, h) => new THREE.SphereGeometry(1, w, h);
const zBall = (w, h) => ball(w, h).rotateX(Math.PI / 2);

function shaped(geo, fn) {
  const p = geo.attributes.position;
  const v = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) {
    fn(v.fromBufferAttribute(p, i));
    p.setXYZ(i, v.x, v.y, v.z);
  }
  geo.computeVertexNormals();
  return geo;
}

const bodyGeo = () => merge([[shaped(zBall(14, 12), (v) => {
  const rear = Math.max(0, -v.z);
  const pinch = 1 - 0.5 * rear * rear;
  v.set(v.x * 0.175 * pinch, v.y * 0.158 * pinch + rear * rear * 0.045 + v.z * 0.03, v.z * 0.25);
}), at(), (x, y) => (y < -0.05 ? '#FFFFFF' : '#E6E9EE')]]);

// bars darken the instance tint
const wingGeo = () => merge([[shaped(zBall(8, 18), (v) => {
  const k = (1 - v.z) / 2;
  v.set(v.x * 0.034, v.y * 0.105 * (1 - k * 0.45) - 0.02 + k * 0.02, -k * 0.4 + 0.03);
}), at(), (x, y, z) => ((z < -0.17 && z > -0.215) || (z < -0.255 && z > -0.3) ? '#4A5058' : z < -0.335 ? '#5A6068' : '#FFFFFF')]]);

const tailGeo = () => merge([[shaped(new THREE.BoxGeometry(1, 1, 1, 4, 1, 4), (v) => {
  const k = 0.5 - v.z;
  v.set(v.x * (0.1 + k * 0.1), v.y * 0.03 - k * 0.02, -k * 0.22);
}), at(), (x, y, z) => (z < -0.13 ? '#6A6F76' : '#FFFFFF')]]);

const neckGeo = () => merge([[new THREE.CylinderGeometry(0.066, 0.108, 1, 12, 4, true).translate(0, 0.5, 0), at(),
  (x, y) => (y < 0.3 ? '#C9A6D8' : y < 0.5 ? '#E2D6FF' : '#FFFFFF')]]);

const eyesGeo = () => merge([-1, 1].flatMap((s) => [
  [ball(8, 6), at(s * 0.066, 0.018, 0.028, 0, 0, 0, 0.022, 0.036, 0.036), '#FF9A1F'],
  [ball(6, 5), at(s * 0.081, 0.02, 0.036, 0, 0, 0, 0.012, 0.02, 0.02), '#0D0E10'],
  [ball(5, 4), at(s * 0.091, 0.03, 0.044, 0, 0, 0, 0.005), '#FFFFFF'],
]));

const beakGeo = () => merge([
  [new THREE.ConeGeometry(0.03, 0.095, 8), at(0, -0.014, 0.118, Math.PI / 2 + 0.22), '#3A3E44'],
  [ball(8, 6), at(0, 0.006, 0.084, 0, 0, 0, 0.026, 0.018, 0.024), '#FFFFFF'],
]);

const legGeo = () => merge([
  [new THREE.CylinderGeometry(0.016, 0.014, 0.17, 6), at(0, -0.085, 0), '#E8745C'],
  ...[-0.55, 0, 0.55, Math.PI].map((a) => [new THREE.BoxGeometry(0.02, 0.014, a > 3 ? 0.05 : 0.09),
    at(Math.sin(a) * 0.045, -0.168, Math.cos(a) * (a > 3 ? 0.025 : 0.045), 0, a), '#E8745C']),
]);

const gunGeo = () => {
  const b = (x, y, z, w, h, d, c, rx = 0) => [new THREE.BoxGeometry(w, h, d), at(x, y, z, rx), c];
  return merge([
    b(0, 0.05, 0.13, 0.07, 0.085, 0.44, '#F4F1E6'),
    b(0, -0.005, 0.1, 0.06, 0.04, 0.34, '#8E979C'),
    b(0, 0.05, 0.352, 0.045, 0.05, 0.012, '#15171B'),
    b(0, 0.104, 0.32, 0.016, 0.03, 0.03, '#15171B'),
    b(0, 0.104, -0.07, 0.05, 0.03, 0.03, '#15171B'),
    b(0, 0.055, -0.02, 0.076, 0.05, 0.08, '#8E979C'),
    b(0, -0.08, -0.05, 0.06, 0.17, 0.09, '#D7352B', 0.25),
    [new THREE.TorusGeometry(0.036, 0.009, 5, 10), at(0, -0.045, 0.045, 0, Math.PI / 2), '#8E979C'],
  ]);
};

function breadGeo() {
  const slice = (k) => {
    const s = new THREE.Shape();
    s.moveTo(-0.17 * k, -0.17 * k);
    s.lineTo(0.17 * k, -0.17 * k);
    s.lineTo(0.17 * k, 0.05 * k);
    s.bezierCurveTo(0.27 * k, 0.1 * k, 0.2 * k, 0.21 * k, 0, 0.2 * k);
    s.bezierCurveTo(-0.2 * k, 0.21 * k, -0.27 * k, 0.1 * k, -0.17 * k, 0.05 * k);
    s.holes.push(new THREE.Path().absarc(0, 0, 0.082, 0, TAU, true));
    return s;
  };
  const ext = (k, depth) => new THREE.ExtrudeGeometry(slice(k), { depth, bevelEnabled: false, curveSegments: 10 }).translate(0, 0, -depth / 2);
  return merge([[ext(1.12, 0.055), at(), '#B8692E'], [ext(0.96, 0.064), at(), '#FFE9B8']]);
}

const HATS = {
  cartola: () => [
    [new THREE.CylinderGeometry(0.15, 0.15, 0.018, 18), at(0, 0.008), '#1B1D21'],
    [new THREE.CylinderGeometry(0.1, 0.088, 0.2, 18), at(0, 0.11), '#1B1D21'],
    [new THREE.CylinderGeometry(0.093, 0.091, 0.045, 18), at(0, 0.045), '#D7352B'],
  ],
  coroa: () => [
    [new THREE.CylinderGeometry(0.098, 0.086, 0.07, 16), at(0, 0.035), '#FFC21A'],
    ...Array.from({ length: 6 }, (_, i) => [new THREE.ConeGeometry(0.032, 0.1, 4),
      at(Math.sin((i / 6) * TAU) * 0.078, 0.105, Math.cos((i / 6) * TAU) * 0.078), '#FFC21A']),
    ...Array.from({ length: 6 }, (_, i) => [ball(6, 5),
      at(Math.sin((i / 6) * TAU) * 0.092, 0.036, Math.cos((i / 6) * TAU) * 0.092, 0, 0, 0, 0.016), i % 2 ? '#D7352B' : '#2F7F6F']),
  ],
  bone: () => [
    [new THREE.SphereGeometry(0.1, 16, 8, 0, TAU, 0, Math.PI / 2), at(0, 0, -0.005, 0, 0, 0, 1, 0.95, 1), '#D7352B'],
    [new THREE.CylinderGeometry(0.085, 0.085, 0.016, 14), at(0, 0.012, 0.1, 0.12, 0, 0, 1, 1, 1.25), '#23405C'],
    [ball(6, 5), at(0, 0.096, -0.005, 0, 0, 0, 0.012), '#23405C'],
  ],
  chef: () => [
    [new THREE.CylinderGeometry(0.088, 0.084, 0.09, 16), at(0, 0.045), '#F6F1E4'],
    ...Array.from({ length: 6 }, (_, i) => [ball(10, 8),
      at(Math.sin((i / 6) * TAU) * 0.07, 0.13, Math.cos((i / 6) * TAU) * 0.07, 0, 0, 0, 0.066), '#FFFFFF']),
    [ball(10, 8), at(0, 0.155, 0, 0, 0, 0, 0.09), '#FFFFFF'],
  ],
};

const bonesGeo = () => {
  const c = '#F4EFE0';
  const rib = new THREE.TorusGeometry(1, 0.2, 5, 14);
  return merge([
    [new THREE.CylinderGeometry(0.02, 0.02, 0.42, 6), at(0, 0.3, -0.03, Math.PI / 2 - 0.12), c],
    ...[[0.1, 0.085], [0.035, 0.1], [-0.03, 0.095], [-0.095, 0.075]].map(([z, r]) => [rib, at(0, 0.24, z, 0, 0, 0, r * 0.85, r, 0.1), c]),
    ...[0, 1, 2, 3].map((i) => [ball(6, 5), at(0, 0.33 + i * 0.05, 0.17 + i * 0.012, 0, 0, 0, 0.028), c]),
    [ball(12, 9), at(0, 0.54, 0.2, 0, 0, 0, 0.074, 0.078, 0.086), c],
    ...[-1, 1].map((s) => [ball(8, 6), at(s * 0.056, 0.552, 0.232, 0, 0, 0, 0.026, 0.03, 0.034), '#15171B']),
    [new THREE.ConeGeometry(0.026, 0.1, 6), at(0, 0.525, 0.31, Math.PI / 2 + 0.2), '#D9CFB4'],
    ...[-1, 1].flatMap((s) => [
      [new THREE.CylinderGeometry(0.016, 0.016, 0.22, 5), at(s * 0.06, 0.12, 0), c],
      [new THREE.BoxGeometry(0.07, 0.014, 0.1), at(s * 0.06, 0.012, 0.025), c],
      [new THREE.CylinderGeometry(0.016, 0.01, 0.26, 5), at(s * 0.11, 0.25, -0.06, 1.15), c],
    ]),
  ]);
};

function pileGeo() {
  const f = new THREE.Shape();
  f.moveTo(0, -0.1);
  f.quadraticCurveTo(0.075, 0, 0, 0.11);
  f.quadraticCurveTo(-0.075, 0, 0, -0.1);
  const flat = new THREE.ShapeGeometry(f, 5).rotateX(-Math.PI / 2);
  return merge(Array.from({ length: 20 }, (_, i) => {
    const r = 0.25 * Math.sqrt((i * 0.618) % 1);
    return [flat, at(Math.sin(i * 2.4) * r, 0.022 + (0.3 - r) * 0.16 + i * 0.001, Math.cos(i * 2.4) * r, Math.sin(i) * 0.3, i * 1.9, Math.cos(i * 3) * 0.3),
      ['#FFFFFF', '#D5DAE0', '#9AA2AA'][i % 3]];
  }));
}

const crumbGeo = () => merge([
  [new THREE.IcosahedronGeometry(0.062, 0), at(0, 0.045, 0), '#FFD75E'],
  [new THREE.IcosahedronGeometry(0.044, 0), at(0.062, 0.032, 0.03, 1), '#FFF0B8'],
  [new THREE.IcosahedronGeometry(0.036, 0), at(-0.052, 0.028, 0.042, 2), '#F0A93C'],
]);

// red channel widens the hull: ink is thin, gold is thick
const outlineMaterial = () => new THREE.ShaderMaterial({
  side: THREE.BackSide,
  vertexShader: `
    varying vec3 vCol;
    void main() {
      vCol = instanceColor;
      vec4 mv = viewMatrix * instanceMatrix * vec4(position, 1.0);
      vec3 n = mat3(viewMatrix) * mat3(instanceMatrix) * normal;
      float len = length(n);
      n = len > 1e-5 ? n / len : vec3(0.0);
      mv.xyz += n * (0.006 - mv.z * 0.0016) * (1.0 + 2.2 * instanceColor.r) * step(1e-5, len);
      gl_Position = projectionMatrix * mv;
    }`,
  fragmentShader: `
    varying vec3 vCol;
    void main() {
      gl_FragColor = vec4(vCol, 1.0);
      #include <colorspace_fragment>
    }`,
});

const wordTexture = () => canvasTexture(512, 128, (g) => {
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.lineJoin = 'round';
  [['pruuu', '#F3E9D2', 78], ['ronc', '#F5B700', 72]].forEach(([word, color, size], i) => {
    g.font = `${size}px "Bowlby One", "Arial Black", Impact, sans-serif`;
    g.lineWidth = 16;
    g.strokeStyle = '#1B1D21';
    g.strokeText(word, 128 + i * 256, 66, 230);
    g.fillStyle = color;
    g.fillText(word, 128 + i * 256, 66, 230);
  });
});

export function createFlock(scene) {
  const group = new THREE.Group();
  scene.add(group);
  const poster = posterMaterial({ rim: 0.55 });
  const hull = outlineMaterial();
  const parts = {};
  const animated = [];

  const instanced = (geo, material, count) => {
    const mesh = new THREE.InstancedMesh(geo, material, count);
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    mesh.instanceMatrix.array.fill(0);
    for (let i = 0; i < count; i++) mesh.setColorAt(i, WHITE);
    // instances roam whole arena; one stale sphere would cull them
    mesh.frustumCulled = false;
    group.add(mesh);
    return mesh;
  };
  const part = (name, geo, { per = 1, outline = false } = {}) => {
    const mesh = instanced(geo, poster, MAX * per);
    parts[name] = { mesh, per, line: null };
    animated.push(mesh);
    if (outline) {
      const line = new THREE.InstancedMesh(geo, hull, MAX * per);
      line.instanceMatrix = mesh.instanceMatrix;
      for (let i = 0; i < MAX * per; i++) line.setColorAt(i, INK);
      line.frustumCulled = false;
      group.add(line);
      parts[name].line = line;
    }
  };
  part('body', bodyGeo(), { outline: true });
  part('neck', neckGeo(), { outline: true });
  part('head', merge([[ball(12, 9), at(0, 0, 0, 0, 0, 0, 0.08, 0.084, 0.09), '#fff']]), { outline: true });
  part('wing', wingGeo(), { per: 2, outline: true });
  part('tail', tailGeo(), { outline: true });
  part('leg', legGeo(), { per: 2 });
  part('eyes', eyesGeo());
  part('beak', beakGeo());
  part('gun', gunGeo(), { outline: true });
  part('bread', breadGeo(), { outline: true });
  for (const name of ['gun', 'bread']) {
    parts[name].mesh.visible = parts[name].line.visible = false;
  }

  const hats = Object.fromEntries(Object.entries(HATS).map(([name, make]) => {
    const mesh = instanced(merge(make()), poster, 8);
    mesh.visible = false;
    return [name, mesh];
  }));

  const blob = canvasTexture(64, 64, (g) => {
    const fade = g.createRadialGradient(32, 32, 6, 32, 32, 32);
    fade.addColorStop(0, 'rgba(8,12,20,.72)');
    fade.addColorStop(0.55, 'rgba(8,12,20,.5)');
    fade.addColorStop(1, 'rgba(8,12,20,0)');
    g.fillStyle = fade;
    g.fillRect(0, 0, 64, 64);
  });
  const floor = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
  const flat = (o) => new THREE.MeshBasicMaterial({ transparent: true, depthWrite: false, ...o });
  const shadows = instanced(floor, flat({ map: blob }), MAX);
  shadows.renderOrder = 2;
  animated.push(shadows);
  const rings = instanced(new THREE.RingGeometry(0.4, 0.45, 48).rotateX(-Math.PI / 2), flat({}), 9);
  rings.renderOrder = 3;
  const piles = instanced(pileGeo(), poster, MAX);
  piles.count = 0;
  const bones = instanced(bonesGeo(), poster, MAX);
  const bonesLine = new THREE.InstancedMesh(bones.geometry, hull, MAX);
  bonesLine.instanceMatrix = bones.instanceMatrix;
  for (let i = 0; i < MAX; i++) bonesLine.setColorAt(i, INK);
  bonesLine.frustumCulled = false;
  group.add(bonesLine);
  bones.count = bonesLine.count = 0;
  const skeletons = [];
  const crumbs = instanced(crumbGeo(), poster, MAX_CRUMBS);
  crumbs.count = 0;
  const words = createSprites(MAX, wordTexture(), 2, 2);
  words.mesh.renderOrder = 6;
  group.add(words.mesh);
  document.fonts.load('40px "Bowlby One"').then((faces) => {
    if (!faces.length) return;
    words.mesh.material.uniforms.map.value.dispose();
    words.mesh.material.uniforms.map.value = wordTexture();
  }).catch(() => {});

  const birds = new Map();
  const looks = new Map();
  const gone = new Set();
  const free = Array.from({ length: MAX }, (_, i) => MAX - 1 - i);
  let selfId = null;
  let shown = null;
  let shownHats = null;
  let frame = 0;

  const base = new THREE.Matrix4();
  const torso = new THREE.Matrix4();
  const local = new THREE.Matrix4();
  const world = new THREE.Matrix4();
  const pos = new THREE.Vector3();
  const scl = new THREE.Vector3();
  const quat = new THREE.Quaternion();
  const rot = new THREE.Euler();
  const tint = new THREE.Color();

  const compose = (out, x, y, z, rx, ry, rz, sx, sy, sz) =>
    out.compose(pos.set(x, y, z), quat.setFromEuler(rot.set(rx, ry, rz)), scl.set(sx, sy, sz));
  const place = (mesh, i, parent, x, y, z, rx, ry, rz, sx, sy, sz) => {
    compose(local, x, y, z, rx, ry, rz, sx, sy, sz);
    world.multiplyMatrices(parent, local).toArray(mesh.instanceMatrix.array, i * 16);
  };
  const zero = (mesh, i) => mesh.instanceMatrix.array.fill(0, i * 16, i * 16 + 16);

  function paint(b) {
    const look = LOOKS[looks.get(b.id) ?? 0];
    const lit = shown?.has(b.id);
    for (const [name, { mesh, per, line }] of Object.entries(parts)) {
      tint.copy(look[name] ?? WHITE);
      if (shown && !lit) {
        const l = tint.r * 0.3 + tint.g * 0.6 + tint.b * 0.1;
        tint.copy(GREY).multiplyScalar(0.75 + l * 0.9);
      }
      for (let k = 0; k < per; k++) {
        mesh.setColorAt(b.slot * per + k, tint);
        line?.setColorAt(b.slot * per + k, lit ? GOLD : INK);
      }
      mesh.instanceColor.needsUpdate = true;
      if (line) line.instanceColor.needsUpdate = true;
    }
  }

  function spawn(p) {
    if (!free.length) return null;
    const b = {
      id: p.id, slot: free.pop(), seen: 0, x: p.x, z: p.z, yaw: p.yaw, speed: 0, step: (p.id * 0.37) % 1, seed: (p.id * 0.754877) % 1,
      peck: 0, puff: 0, gun: 0, bread: 0, scare: 0, growl: 0, run: 0, coo: 9, ronc: 9, flags: 0, thin: 0,
    };
    birds.set(p.id, b);
    paint(b);
    return b;
  }

  function drop(b) {
    for (const { mesh, per } of Object.values(parts)) for (let k = 0; k < per; k++) zero(mesh, b.slot * per + k);
    zero(shadows, b.slot);
    free.push(b.slot);
    birds.delete(b.id);
  }

  function say(b, age, life, word, size, hop) {
    if (age >= life) return;
    const k = age / life;
    const pop = Math.max(0.05, back(Math.min(1, age / 0.16)));
    words.add(b.x + Math.sin(k * 5 + b.seed * 6) * 0.05, 0.74 + k * 0.3 + hop, b.z, size * pop, Math.sin(b.seed * 50) * 0.16, word, Math.min(1, (1 - k) * 3.5));
  }

  function pose(b, dt, t) {
    const f = b.flags;
    const ease = (from, to, rate) => from + (to - from) * (1 - Math.exp(-rate * dt));
    b.peck = ease(b.peck, f & F.PECK ? 1 : 0, 16);
    b.puff = ease(b.puff, f & F.COO ? 1 : 0, 14);
    b.growl = ease(b.growl, f & F.GROWL ? 1 : 0, 14);
    b.scare = ease(b.scare, f & F.SCARED ? 1 : 0, 14);
    b.run = ease(b.run, (f & F.GAIT) === 2 ? 1 : 0, 10);
    b.gun = clamp(b.gun + (f & F.GUN ? dt : -dt) / DRAW_T, 0, 1);
    b.bread = clamp(b.bread + (f & F.BREAD ? dt : -dt) / 0.25, 0, 1);

    const lit = shown?.has(b.id);
    const walk = clamp(b.speed / 1.2, 0, 1) * (1 - b.scare * 0.5);
    b.step = (b.step + b.speed * dt * (2.7 - b.run * 0.9)) % 1;
    const s = b.step;
    // head holds still in world space, then snaps forward
    const bob = (s < 0.68 ? 1 - (s / 0.68) * 2 : -1 + ((s - 0.68) / 0.32) * 2) * 0.05 * walk;
    const breathe = Math.sin(t * 2.6 + b.seed * TAU) * 0.006;
    const idle = 1 - walk;
    const glance = Math.sin(t * 0.7 + b.seed * 40) + Math.sin(t * 1.13 + b.seed * 90);
    const look = (glance > 0.7 ? 0.7 : glance < -0.7 ? -0.7 : 0) * idle * (1 - b.peck) * (1 - b.gun);
    b.look = ease(b.look ?? 0, look, 12);
    const flap = Math.max(b.scare, b.run * 0.55);
    const beat = Math.sin(t * 34 + b.seed * 9);
    const wobble = Math.sin(t * 38) * b.growl;
    const hop = lit ? Math.abs(Math.sin(t * 5 + b.seed * 5)) * 0.16 : 0;
    const big = lit ? 1.22 + Math.sin(t * 5 + b.seed * 5) * 0.03 : 1;
    const lift = hop + Math.abs(Math.sin(s * TAU)) * 0.012 * walk + b.scare * Math.max(0, beat) * 0.02;

    compose(base, b.x, lift, b.z, 0, b.yaw, Math.sin(s * TAU) * 0.05 * walk, big, big, big);
    const nod = Math.sin(t * 24) * 0.05 * b.peck;
    const pitch = b.peck * 1.02 + nod + b.puff * 0.2 + b.run * 0.14 - b.gun * 0.12;
    compose(local, 0, HIP, 0, pitch, 0, 0, 1, 1, 1);
    torso.multiplyMatrices(base, local);

    const i = b.slot;
    const slim = 1 - b.thin;
    const fat = 0.45 + 0.55 * slim + breathe * 2 + b.puff * 0.07;
    place(parts.body.mesh, i, torso, 0, 0.075, 0, -0.16, 0, wobble * 0.12, fat * (0.8 + 0.2 * slim) + wobble * 0.09, fat - wobble * 0.07, 1);
    place(parts.tail.mesh, i, torso, 0, 0.09, -0.2, -0.02 + b.puff * 0.45 + b.scare * 0.2, 0, 0, 1 + b.scare * 0.6 + b.puff * 0.5, 1, 1);

    const hx = 0;
    const hy = 0.315 + breathe + b.scare * 0.03 - b.puff * 0.03 - b.peck * 0.04 + b.gun * 0.015;
    const hz = 0.185 + bob + b.peck * 0.1 + b.run * 0.03;
    const nz = 0.09;
    const ny = 0.115;
    const lean = Math.atan2(hz - nz, hy - ny);
    const long = Math.hypot(hz - nz, hy - ny);
    const thick = 0.5 + 0.5 * slim + b.puff * (0.55 + Math.sin(t * 30) * 0.06);
    place(parts.neck.mesh, i, torso, 0, ny, nz, lean, 0, 0, thick, long, thick);
    compose(local, hx, hy, hz, b.peck * 0.35 - pitch * 0.55 * (1 - b.peck), b.look, b.look * 0.25, 1, 1, 1);
    world.multiplyMatrices(torso, local);
    for (const name of ['head', 'eyes', 'beak']) world.toArray(parts[name].mesh.instanceMatrix.array, i * 16);
    const hat = lit && hats[shownHats?.get(b.id)];
    if (hat && hat.count < 8) {
      hat.visible = true;
      place(hat, hat.count++, torso, hx, hy + 0.068, hz - 0.006, -0.08, b.look, 0, 1.15, 1.15, 1.15);
      hat.instanceMatrix.needsUpdate = true;
    }

    const g = b.gun > 0 ? back(b.gun) : 0;
    for (let k = 0; k < 2; k++) {
      const side = k ? 1 : -1;
      const armed = k ? 0 : clamp(g, 0, 1.1);
      const open = flap * (1 - armed) * (1.05 + beat * 0.75) + b.puff * 0.12;
      place(parts.wing.mesh, i * 2 + k, torso, side * (0.056 + 0.086 * slim + b.puff * 0.012), 0.125, 0.09,
        -0.13 * (1 - armed), side * (0.09 - armed * 2.4), side * open, 1, 0.62 + 0.38 * slim + flap * (1 - armed) * 0.6, 1 + flap * (1 - armed) * 0.15);
      const swing = Math.sin(s * TAU + k * Math.PI);
      place(parts.leg.mesh, i * 2 + k, base, side * 0.068, 0.175 + Math.max(0, Math.cos(s * TAU + k * Math.PI)) * 0.035 * walk, -0.005,
        -swing * 0.62 * walk, 0, 0, 1, 1, 1);
    }

    if (g > 0) {
      const kg = Math.max(0.01, g * 1.25);
      place(parts.gun.mesh, i, torso, -0.2 - 0.14 * kg, 0.02 + 0.13 * kg, 0.08 + 0.18 * kg, -pitch - (1 - b.gun) * 5, 0, 0, kg, kg, kg);
      parts.gun.mesh.visible = parts.gun.line.visible = true;
    } else zero(parts.gun.mesh, i);
    if (b.bread > 0) {
      const kb = Math.max(0.01, back(b.bread));
      place(parts.bread.mesh, i, torso, 0, ny + (hy - ny) * 0.55, nz + (hz - nz) * 0.55 + 0.01, -0.12 + lean * 0.4, 0, Math.sin(s * TAU) * 0.12 * walk + 0.08, kb, kb, 1);
      parts.bread.mesh.visible = parts.bread.line.visible = true;
    } else zero(parts.bread.mesh, i);

    const sh = Math.max(0, 1 - hop * 0.35);
    compose(world, b.x, 0.018, b.z, 0, b.yaw, 0, 0.62 * sh * big * (0.6 + 0.4 * slim), 1, 0.84 * sh * big).toArray(shadows.instanceMatrix.array, i * 16);

    b.coo += dt;
    b.ronc += dt;
    say(b, b.coo, 1, 0, 0.27, hop);
    say(b, b.ronc, 0.95, 1, 0.21, hop);
  }

  function ring(x, z, size, color) {
    const i = rings.count++;
    compose(world, x, 0.022, z, 0, 0, 0, size, 1, size).toArray(rings.instanceMatrix.array, i * 16);
    rings.setColorAt(i, color);
  }
  const CREAM = new THREE.Color('#F3E9D2');

  function update(list, dt, t) {
    frame++;
    rings.count = 0;
    words.begin();
    for (const name of ['gun', 'bread']) parts[name].mesh.visible = parts[name].line.visible = false;
    for (const name in hats) {
      hats[name].count = 0;
      hats[name].visible = false;
    }

    for (let i = 0; i < list.length; i++) {
      const p = list[i];
      if (gone.has(p.id)) continue;
      const b = birds.get(p.id) ?? spawn(p);
      if (!b) continue;
      const moved = Math.hypot(p.x - b.x, p.z - b.z);
      if (dt > 0 && moved < 1.5) b.speed += (moved / dt - b.speed) * (1 - Math.exp(-14 * dt));
      if (p.flags & F.COO && !(b.flags & F.COO)) b.coo = 0;
      if (p.flags & F.GROWL && !(b.flags & F.GROWL)) b.ronc = 0;
      b.x = p.x;
      b.z = p.z;
      b.yaw = p.yaw;
      b.flags = p.flags;
      b.thin += ((p.thin ?? 0) - b.thin) * (1 - Math.exp(-4 * dt));
      b.seen = frame;
    }

    for (const b of birds.values()) {
      if (b.seen !== frame) {
        drop(b);
        continue;
      }
      pose(b, dt, t);
      if (b.id === selfId && !shown) ring(b.x, b.z, 1, CREAM);
      if (shown?.has(b.id) && rings.count < 9) ring(b.x, b.z, 1.25 + Math.sin(t * 5) * 0.1, GOLD);
    }
    words.end();
    rattle(dt, t);
    for (let i = 0; i < animated.length; i++) animated[i].instanceMatrix.needsUpdate = true;
    rings.visible = rings.count > 0;
    rings.instanceMatrix.needsUpdate = rings.instanceColor.needsUpdate = true;
  }

  function remove(id) {
    if (gone.has(id)) return;
    gone.add(id);
    const b = birds.get(id);
    if (!b) return;
    const i = piles.count;
    if (i < MAX) {
      compose(world, b.x, 0, b.z, 0, b.seed * TAU, 0, 1, 1, 1).toArray(piles.instanceMatrix.array, i * 16);
      piles.setColorAt(i, LOOKS[looks.get(id) ?? 0].body);
      piles.count = i + 1;
      piles.instanceMatrix.needsUpdate = piles.instanceColor.needsUpdate = true;
    }
    drop(b);
  }

  function rattle(dt, t) {
    skeletons.forEach((s, i) => {
      if (s.age > BONES_T) return;
      s.age += dt;
      const fall = clamp((s.age - 0.9) / 0.4, 0, 1) ** 2;
      const shake = s.age < 0.9 ? Math.sin(t * 60) * 0.07 : 0;
      compose(world, s.x, 0.05 * fall, s.z, 0, s.yaw + shake, s.side * fall * 1.5, 1, 1, 1).toArray(bones.instanceMatrix.array, i * 16);
      bones.instanceMatrix.needsUpdate = true;
    });
    bones.count = bonesLine.count = skeletons.length;
  }

  function starve(id) {
    if (gone.has(id)) return;
    gone.add(id);
    const b = birds.get(id);
    if (!b) return;
    drop(b);
    if (skeletons.length < MAX) skeletons.push({ x: b.x, z: b.z, yaw: b.yaw, side: b.seed < 0.5 ? 1 : -1, age: 0 });
  }

  function setCrumbs(map) {
    let i = 0;
    for (const c of map.values()) {
      if (i >= MAX_CRUMBS) break;
      const x = c.x ?? c[0];
      const z = c.z ?? c[1];
      const s = 0.95 + ((Math.abs(x * 7.3 + z * 3.1)) % 0.4);
      compose(world, x, 0, z, 0, x * 9 + z * 5, 0, s, s, s).toArray(crumbs.instanceMatrix.array, i++ * 16);
    }
    crumbs.count = i;
    crumbs.instanceMatrix.needsUpdate = true;
  }

  function reveal(ids, hatMap = null) {
    shown = new Set(ids);
    shownHats = hatMap instanceof Map ? hatMap : new Map(Object.entries(hatMap ?? {}).map(([id, hat]) => [Number(id), hat]));
    for (const b of birds.values()) paint(b);
  }

  function clear() {
    for (const b of [...birds.values()]) drop(b);
    for (const mesh of animated) mesh.instanceMatrix.needsUpdate = true;
    for (const name in hats) hats[name].visible = false;
    rings.visible = false;
    words.begin();
    words.end();
    gone.clear();
    piles.count = 0;
    skeletons.length = bones.count = bonesLine.count = 0;
    crumbs.count = 0;
    shown = null;
    shownHats = null;
    selfId = null;
  }

  return {
    setLooks(list) {
      clear();
      looks.clear();
      for (const [id, plumage] of list) looks.set(id, plumage);
    },
    update,
    remove,
    starve,
    setSelf(id) { selfId = id; },
    setCrumbs,
    reveal,
    clear,
  };
}
