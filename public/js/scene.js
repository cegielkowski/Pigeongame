import * as THREE from 'three';
import { t } from './i18n.js';
import { createBoard, drawTicker, fontsAndArt } from './memoot.js';
import { HALF, OBSTACLES } from '/shared/constants.js';

const C = {
  asphalt: '#2B2F33', concrete: '#B9B4A7', cream: '#F3E9D2', yellow: '#F5B700', red: '#D7352B',
  green: '#2F7F6F', ink: '#1B1D21', navy: '#23405C', sky: '#8FC7CF', haze: '#F2D3AE', brick: '#9C4F3A',
};
const TITLE = '"Bowlby One", "Arial Black", Impact, sans-serif';
const TEXT = 'Archivo, "Helvetica Neue", Arial, sans-serif';
const SUN = new THREE.Vector3(0.45, 0.72, 0.53).normalize();
const TAU = Math.PI * 2;

const hash = (n) => {
  const s = Math.sin(n * 127.1 + 11.7) * 43758.5453;
  return s - Math.floor(s);
};

// ---------- shared helpers (pigeons.js and fx.js import these) ----------

const euler = new THREE.Euler();
export const at = (x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, sx = 1, sy = sx, sz = sx) =>
  new THREE.Matrix4()
    .makeRotationFromEuler(euler.set(rx, ry, rz))
    .scale(new THREE.Vector3(sx, sy, sz))
    .setPosition(x, y, z);

/** parts: [geometry, matrix, color | (x, y, z) => color, [u0, v0, u1, v1]?] */
export function merge(parts) {
  const out = { position: [], normal: [], color: [], uv: [] };
  const col = new THREE.Color();
  for (const [geo, matrix, color, rect] of parts) {
    const g = geo.index ? geo.toNonIndexed() : geo.clone();
    const local = g.attributes.position.clone();
    g.applyMatrix4(matrix);
    const { position, normal, uv } = g.attributes;
    for (let i = 0; i < position.count; i++) {
      out.position.push(position.getX(i), position.getY(i), position.getZ(i));
      out.normal.push(normal.getX(i), normal.getY(i), normal.getZ(i));
      col.set(typeof color === 'function' ? color(local.getX(i), local.getY(i), local.getZ(i)) : color);
      out.color.push(col.r, col.g, col.b);
      const u = uv.getX(i);
      const v = uv.getY(i);
      if (rect) out.uv.push(rect[0] + u * (rect[2] - rect[0]), rect[1] + v * (rect[3] - rect[1]));
      else out.uv.push(u, v);
    }
  }
  const geo = new THREE.BufferGeometry();
  for (const [name, data] of Object.entries(out)) {
    geo.setAttribute(name, new THREE.Float32BufferAttribute(data, name === 'uv' ? 2 : 3));
  }
  return geo;
}

const fogUniforms = () => THREE.UniformsUtils.clone(THREE.UniformsLib.fog);

export function posterMaterial({ rim = 0 } = {}) {
  return new THREE.ShaderMaterial({
    fog: true,
    uniforms: { ...fogUniforms(), sun: { value: SUN }, rim: { value: rim } },
    vertexShader: `
      attribute vec3 color;
      varying vec3 vCol; varying vec3 vN; varying vec3 vView;
      #include <fog_pars_vertex>
      void main() {
        vec4 p = vec4(position, 1.0);
        vec3 n = normal;
        vCol = color;
        #ifdef USE_INSTANCING
          p = instanceMatrix * p;
          n = mat3(instanceMatrix) * n;
        #endif
        #ifdef USE_INSTANCING_COLOR
          vCol *= instanceColor;
        #endif
        vec4 w = modelMatrix * p;
        vN = mat3(modelMatrix) * n;
        vView = cameraPosition - w.xyz;
        vec4 mvPosition = viewMatrix * w;
        gl_Position = projectionMatrix * mvPosition;
        #include <fog_vertex>
      }`,
    fragmentShader: `
      uniform vec3 sun; uniform float rim;
      varying vec3 vCol; varying vec3 vN; varying vec3 vView;
      #include <fog_pars_fragment>
      void main() {
        vec3 n = normalize(vN);
        float l = dot(n, sun);
        float lit = smoothstep(0.02, 0.07, l) * 0.6 + smoothstep(0.62, 0.67, l) * 0.4;
        vec3 shade = mix(vec3(0.40, 0.50, 0.62), vec3(0.62, 0.66, 0.70), n.y * 0.5 + 0.5);
        vec3 c = vCol * mix(shade, vec3(1.08, 1.03, 0.94), lit);
        float f = 1.0 - max(dot(n, normalize(vView)), 0.0);
        c = mix(c, vec3(1.0, 0.86, 0.64), rim * smoothstep(0.62, 0.72, f) * smoothstep(-0.1, 0.5, n.y));
        gl_FragColor = vec4(c, 1.0);
        #include <colorspace_fragment>
        #include <fog_fragment>
      }`,
  });
}

export function canvasTexture(w, h, draw) {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  draw(canvas.getContext('2d'), w, h);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** One instanced draw of camera-facing quads. Texture is a row of `cols` cells. */
export function createSprites(max, map, cols, aspect = 1) {
  const quad = new THREE.PlaneGeometry(1, 1);
  const geo = new THREE.InstancedBufferGeometry();
  geo.index = quad.index;
  geo.attributes = { position: quad.attributes.position, uv: quad.attributes.uv };
  const attr = (name, size) => {
    const a = new THREE.InstancedBufferAttribute(new Float32Array(max * size), size).setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute(name, a);
    return a;
  };
  const pos = attr('aPos', 4);
  const misc = attr('aMisc', 3);
  const tint = attr('aTint', 3);
  const mesh = new THREE.Mesh(geo, new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: { map: { value: map }, cols: { value: cols }, aspect: { value: aspect } },
    vertexShader: `
      attribute vec4 aPos; attribute vec3 aMisc; attribute vec3 aTint;
      uniform float cols; uniform float aspect;
      varying vec2 vUv; varying vec4 vTint;
      void main() {
        vUv = vec2((uv.x + aMisc.y) / cols, uv.y);
        vTint = vec4(aTint, aMisc.z);
        float s = sin(aMisc.x), c = cos(aMisc.x);
        vec2 q = position.xy * vec2(aspect, 1.0) * aPos.w;
        vec4 mv = viewMatrix * vec4(aPos.xyz, 1.0);
        mv.xy += mat2(c, s, -s, c) * q;
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: `
      uniform sampler2D map; varying vec2 vUv; varying vec4 vTint;
      void main() {
        gl_FragColor = texture2D(map, vUv) * vTint;
        if (gl_FragColor.a < 0.01) discard;
        #include <colorspace_fragment>
      }`,
  }));
  mesh.frustumCulled = false;
  mesh.renderOrder = 5;
  let n = 0;
  return {
    mesh,
    begin() { n = 0; },
    add(x, y, z, size, rot, cell, alpha, r = 1, g = 1, b = 1) {
      if (n >= max) return;
      pos.setXYZW(n, x, y, z, size);
      misc.setXYZ(n, rot, cell, alpha);
      tint.setXYZ(n++, r, g, b);
    },
    end() {
      geo.instanceCount = n;
      mesh.visible = n > 0;
      pos.needsUpdate = misc.needsUpdate = tint.needsUpdate = true;
    },
  };
}

/** Cells: 0 puff, 1 feather, 2 flash star. */
export const particleTexture = () => canvasTexture(384, 128, (g) => {
  g.fillStyle = '#fff';
  for (const [x, y, r] of [[64, 70, 40], [38, 74, 26], [90, 76, 26], [54, 42, 28], [82, 46, 24]]) {
    g.beginPath();
    g.arc(x, y, r, 0, TAU);
    g.fill();
  }
  g.beginPath();
  g.moveTo(192, 8);
  g.quadraticCurveTo(236, 56, 196, 108);
  g.lineTo(192, 124);
  g.lineTo(188, 108);
  g.quadraticCurveTo(150, 60, 192, 8);
  g.fill();
  g.strokeStyle = 'rgba(40,44,50,.55)';
  g.lineWidth = 3;
  g.beginPath();
  g.moveTo(192, 24);
  g.lineTo(192, 122);
  g.stroke();
  g.beginPath();
  for (let i = 0; i < 20; i++) {
    const r = i % 2 ? 22 : 60 - (i % 4) * 7;
    g.lineTo(320 + Math.cos((i / 20) * TAU) * r, 64 + Math.sin((i / 20) * TAU) * r);
  }
  g.fill();
});

// ---------- billboards ----------

export function text(g, key, x, y, size, color, { w = 9999, font = TITLE, weight = 400, align = 'center', line, lw = 0 } = {}) {
  const str = t(key);
  g.font = `${weight} ${size}px ${font}`;
  const k = Math.min(1, w / g.measureText(str).width);
  if (k < 1) g.font = `${weight} ${size * k}px ${font}`;
  g.textAlign = align;
  g.textBaseline = 'middle';
  if (line) {
    g.strokeStyle = line;
    g.lineWidth = lw;
    g.lineJoin = 'round';
    g.strokeText(str, x, y);
  }
  g.fillStyle = color;
  g.fillText(str, x, y);
}

const small = (g, str, x, y, size, color, o) => text(g, str, x, y, size, color, { font: TEXT, weight: 700, ...o });

function rays(g, x, y, a, b, n = 24, turn = 0) {
  g.fillStyle = a;
  g.fillRect(0, 0, 1024, 512);
  g.fillStyle = b;
  for (let i = 0; i < n; i += 2) {
    g.beginPath();
    g.moveTo(x, y);
    g.arc(x, y, 1300, ((i + turn) / n) * TAU, ((i + 1 + turn) / n) * TAU);
    g.fill();
  }
}

function disc(g, x, y, rx, ry, color, rot = 0) {
  g.fillStyle = color;
  g.beginPath();
  g.ellipse(x, y, rx, ry, rot, 0, TAU);
  g.fill();
}

function pigeon2d(g, x, y, s, { body = '#7C8894', head = '#4F5C69', wing = '#A9B4BE', flip = 1 } = {}) {
  g.save();
  g.translate(x, y);
  g.scale(s * flip, s);
  g.strokeStyle = '#E0725C';
  g.lineWidth = 7;
  for (const lx of [-8, 14]) {
    g.beginPath();
    g.moveTo(lx, 40);
    g.lineTo(lx, 84);
    g.lineTo(lx + 20, 84);
    g.stroke();
  }
  g.fillStyle = head;
  g.beginPath();
  g.moveTo(-50, 0);
  g.lineTo(-128, 26);
  g.lineTo(-118, 50);
  g.lineTo(-30, 40);
  g.fill();
  disc(g, 0, 10, 74, 48, body, -0.15);
  g.fillStyle = C.green;
  g.beginPath();
  g.moveTo(22, 4);
  g.lineTo(40, -66);
  g.lineTo(84, -60);
  g.lineTo(72, 22);
  g.fill();
  disc(g, 62, -76, 28, 27, head);
  disc(g, 70, -80, 10, 10, C.yellow);
  disc(g, 72, -80, 5, 5, C.ink);
  g.fillStyle = C.cream;
  g.beginPath();
  g.moveTo(86, -84);
  g.lineTo(118, -68);
  g.lineTo(86, -62);
  g.fill();
  disc(g, -22, 6, 56, 29, wing, 0.12);
  g.strokeStyle = head;
  g.lineWidth = 8;
  for (const wx of [-34, -52]) {
    g.beginPath();
    g.moveTo(wx, -18);
    g.lineTo(wx - 8, 26);
    g.stroke();
  }
  g.restore();
}

function bulbs(g, on, a = '#FFF3C4', b = '#A8741A') {
  for (let i = 0; i < 48; i++) {
    const p = i < 16 ? [32 + i * 64, 18] : i < 32 ? [32 + (i - 16) * 64, 494] : i < 40 ? [18, 50 + (i - 32) * 59] : [1006, 50 + (i - 40) * 59];
    disc(g, p[0], p[1], 11, 11, i % 2 === on ? a : b);
  }
}

function corn(g, x, y, s, rot) {
  g.save();
  g.translate(x, y);
  g.rotate(rot);
  g.scale(s, s);
  disc(g, 0, -20, 62, 170, '#E39A00');
  for (let r = -10; r < 9; r++) {
    for (let c = -3; c <= 3; c++) {
      const yy = r * 16 - 20;
      const half = 58 * Math.sqrt(Math.max(0, 1 - (yy + 20) ** 2 / 168 ** 2));
      if (Math.abs(c * 17) < half) disc(g, c * 17, yy, 8, 7.4, (r + c) % 3 ? '#FFD23C' : '#FFE88A');
    }
  }
  for (const f of [-1, 1]) {
    g.fillStyle = f < 0 ? '#2F7F6F' : '#3E9C7F';
    g.beginPath();
    g.moveTo(0, 190);
    g.quadraticCurveTo(f * 150, 90, f * 84, -80);
    g.quadraticCurveTo(f * 40, 60, 0, 190);
    g.fill();
  }
  g.restore();
}

function adMilho(g, f) {
  rays(g, 780, 250, C.yellow, '#FFCB2E', 28, f);
  g.fillStyle = C.red;
  g.beginPath();
  g.arc(790, 256, 205, 0, TAU);
  g.fill();
  corn(g, 790, 262, 1.18, 0.28);
  text(g, 'MILHO', 60, 170, 190, C.cream, { w: 560, align: 'left', line: C.ink, lw: 22 });
  g.fillStyle = C.ink;
  g.fillRect(56, 268, 520, 96);
  text(g, 'PREMIUM', 76, 318, 86, C.yellow, { w: 480, align: 'left' });
  small(g, 'Grão selecionado direto do chão', 60, 418, 36, C.ink, { w: 540, align: 'left' });
  bulbs(g, f);
}

function adCola(g, f) {
  g.fillStyle = '#1E6F66';
  g.fillRect(0, 0, 1024, 512);
  g.fillStyle = '#2C8E80';
  g.beginPath();
  g.moveTo(0, 340);
  g.bezierCurveTo(300, 200, 620, 520, 1024, 300);
  g.lineTo(1024, 512);
  g.lineTo(0, 512);
  g.fill();
  for (let i = 0; i < 26; i++) {
    const r = 6 + hash(i) * 20;
    disc(g, hash(i + 40) * 1024, ((hash(i + 80) * 512 - f * 40) + 512) % 512, r, r, 'rgba(243,233,210,.22)');
  }
  g.save();
  g.translate(170, 270);
  g.rotate(-0.16);
  g.fillStyle = '#4A1F18';
  g.beginPath();
  g.roundRect(-66, -90, 132, 310, 34);
  g.fill();
  g.beginPath();
  g.roundRect(-28, -210, 56, 150, 14);
  g.fill();
  g.fillStyle = C.yellow;
  g.fillRect(-32, -226, 64, 34);
  g.fillStyle = C.cream;
  g.fillRect(-66, -10, 132, 120);
  pigeon2d(g, -4, 52, 0.52);
  g.restore();
  text(g, 'PRUUU', 640, 180, 230, C.cream, { w: 640, line: '#123F3A', lw: 24 });
  text(g, 'COLA', 700, 330, 130, C.yellow, { w: 420, line: '#123F3A', lw: 18 });
  small(g, f ? 'Arrulhe bem gelado' : 'O gás que estufa o peito', 660, 436, 44, C.cream, { w: 620 });
}

function adPao(g, f) {
  g.fillStyle = C.cream;
  g.fillRect(0, 0, 1024, 512);
  g.fillStyle = '#EAD9B4';
  for (let i = 0; i < 9; i++) g.fillRect(i * 128, 0, 64, 512);
  text(g, 'PÃO DE', 60, 100, 120, C.brick, { w: 560, align: 'left' });
  text(g, 'ONTEM:', 60, 226, 140, C.ink, { w: 560, align: 'left' });
  g.save();
  g.translate(780, 190);
  g.rotate(-0.22);
  disc(g, 0, 12, 214, 96, '#8A4B22');
  disc(g, 0, 0, 210, 90, '#D98E45');
  g.lineWidth = 20;
  g.strokeStyle = '#F6D79B';
  for (const x of [-110, -38, 34, 106]) {
    g.beginPath();
    g.moveTo(x - 20, 40);
    g.lineTo(x + 24, -46);
    g.stroke();
  }
  g.restore();
  g.save();
  g.translate(360, 388);
  g.rotate(-0.05);
  g.fillStyle = f ? C.red : C.yellow;
  g.beginPath();
  for (let i = 0; i < 40; i++) {
    const r = i % 2 ? 1 : 0.86;
    g.lineTo(Math.cos((i / 40) * TAU) * 320 * r, Math.sin((i / 40) * TAU) * 112 * r);
  }
  g.fill();
  text(g, 'HOJE!', 0, 6, 150, f ? C.cream : C.ink, { w: 470 });
  g.restore();
  pigeon2d(g, 850, 400, 0.95, { flip: -1 });
}

const ADS = [
  (g) => {
    g.fillStyle = '#EFEBE0';
    g.fillRect(0, 0, 1024, 512);
    g.fillStyle = '#DDD6C4';
    for (let i = 0; i < 6; i++) g.fillRect(150 + i * 170, 0, 8, 512);
    g.save();
    g.rotate(-0.025);
    text(g, 'VENDO', 50, 104, 130, C.red, { w: 420, align: 'left' });
    text(g, 'TELHADO', 50, 240, 160, C.ink, { w: 660, align: 'left' });
    text(g, 'TRATAR COM CLÁUDIO', 54, 372, 84, C.navy, { w: 760, align: 'left' });
    small(g, 'vista para o milho · aceito migalha', 56, 456, 42, C.ink, { w: 700, align: 'left' });
    g.restore();
    g.fillStyle = C.brick;
    g.beginPath();
    g.moveTo(700, 250);
    g.lineTo(860, 130);
    g.lineTo(1010, 250);
    g.fill();
    pigeon2d(g, 850, 62, 0.72, { flip: -1 });
  },
  (g) => {
    g.fillStyle = C.navy;
    g.fillRect(0, 0, 1024, 512);
    g.strokeStyle = C.yellow;
    g.lineWidth = 8;
    g.strokeRect(30, 30, 964, 452);
    pigeon2d(g, 210, 290, 1.5);
    g.fillStyle = C.red;
    g.beginPath();
    g.moveTo(268, 236);
    g.lineTo(306, 236);
    g.lineTo(296, 330);
    g.lineTo(278, 330);
    g.fill();
    text(g, 'MIGALHA', 670, 130, 120, C.cream, { w: 560 });
    text(g, '& FILHOS', 670, 252, 100, C.yellow, { w: 500 });
    small(g, 'ADVOCACIA DE PRAÇA', 670, 352, 50, C.cream, { w: 560 });
    small(g, 'Bicou? A gente nega.', 670, 420, 44, C.sky, { w: 560 });
  },
  (g) => {
    g.fillStyle = '#6FB7C6';
    g.fillRect(0, 0, 1024, 512);
    disc(g, 820, 120, 90, 90, C.yellow);
    for (const [x, y, s] of [[160, 440, 1], [560, 470, 1.4], [900, 420, 1.1]]) disc(g, x, y, 190 * s, 60 * s, C.cream);
    text(g, 'ASA CURTA', 512, 130, 150, C.cream, { w: 900, line: C.navy, lw: 22 });
    text(g, 'LINHAS AÉREAS', 430, 250, 80, C.navy, { w: 640 });
    small(g, 'A gente vai andando.', 400, 340, 56, C.navy, { w: 600 });
    pigeon2d(g, 830, 330, 1.2);
  },
  (g) => {
    g.fillStyle = '#E8854A';
    g.fillRect(0, 0, 1024, 512);
    g.strokeStyle = C.ink;
    g.lineWidth = 9;
    for (const y of [330, 420]) {
      g.beginPath();
      g.moveTo(0, y);
      g.quadraticCurveTo(512, y + 60, 1024, y - 10);
      g.stroke();
    }
    for (let i = 0; i < 7; i++) pigeon2d(g, 90 + i * 140, 306 + Math.sin(i * 0.45) * 38, 0.56, { flip: i % 3 ? 1 : -1 });
    text(g, 'FIO DE LUZ', 512, 96, 140, C.cream, { w: 880, line: C.ink, lw: 20 });
    small(g, 'RESIDENCIAL · 2 POMBOS POR METRO', 512, 196, 46, C.ink, { w: 880 });
  },
  (g) => {
    g.fillStyle = '#D9C7A0';
    g.fillRect(0, 0, 1024, 512);
    g.fillStyle = C.green;
    g.fillRect(0, 0, 400, 512);
    g.fillStyle = '#7FA79B';
    g.fillRect(110, 390, 180, 122);
    disc(g, 200, 170, 58, 66, '#7FA79B');
    g.beginPath();
    g.moveTo(90, 400);
    g.quadraticCurveTo(110, 240, 200, 236);
    g.quadraticCurveTo(290, 240, 310, 400);
    g.fill();
    disc(g, 216, 118, 44, 14, '#FFFDF4');
    disc(g, 240, 150, 10, 34, '#FFFDF4');
    text(g, 'ESTÁTUA', 706, 120, 130, C.ink, { w: 560 });
    text(g, 'NOVA?', 706, 250, 130, C.red, { w: 440 });
    small(g, 'Seja o primeiro. Capriche.', 706, 370, 48, C.ink, { w: 560 });
  },
  (g) => {
    rays(g, 512, 700, '#D94F70', '#E56A86', 40);
    text(g, 'LOTERIA DO', 512, 90, 90, C.cream, { w: 700 });
    text(g, 'PARA-BRISA', 512, 214, 170, C.yellow, { w: 940, line: '#6B1D36', lw: 22 });
    g.fillStyle = C.navy;
    g.beginPath();
    g.moveTo(240, 460);
    g.lineTo(320, 316);
    g.lineTo(704, 316);
    g.lineTo(784, 460);
    g.fill();
    for (const [x, y, r] of [[470, 380, 34], [560, 410, 22], [620, 356, 16]]) disc(g, x, y, r, r * 0.8, '#FFFDF4');
    small(g, 'Acertou, ganhou', 512, 486, 40, C.cream, { w: 600 });
  },
  (g) => {
    g.fillStyle = C.ink;
    g.fillRect(0, 0, 1024, 512);
    text(g, 'CISQUE.', 60, 104, 130, C.cream, { w: 560, align: 'left' });
    text(g, 'ANDE.', 60, 246, 130, C.cream, { w: 560, align: 'left' });
    text(g, 'NEGUE.', 60, 388, 130, C.yellow, { w: 560, align: 'left' });
    disc(g, 800, 256, 200, 200, C.green);
    pigeon2d(g, 780, 300, 1.55);
  },
  (g) => {
    const box = (x, y, w, h, bg, str, fg, size) => {
      g.fillStyle = bg;
      g.fillRect(x, y, w, h);
      text(g, str, x + w / 2, y + h / 2 + 4, size, fg, { w: w - 24 });
    };
    box(0, 0, 512, 128, C.yellow, 'TÁXI', C.ink, 100);
    box(512, 0, 512, 128, C.red, 'CACHORRO-QUENTE', C.cream, 70);
    box(0, 128, 512, 128, C.cream, 'O MILHO DIÁRIO', C.ink, 70);
    box(512, 128, 512, 128, C.green, 'AV. DO MILHO', C.cream, 70);
    box(0, 256, 512, 128, C.green, 'R. DOS FAROFEIROS', C.cream, 60);
    box(512, 256, 512, 128, C.navy, 'NÃO ALIMENTE OS HUMANOS', C.cream, 60);
    box(0, 384, 512, 128, C.ink, 'PIPOCA GRÁTIS (NÃO)', C.yellow, 60);
    box(512, 384, 512, 128, C.cream, 'SALSICHA R$ 9', C.red, 70);
  },
];

const cell = (i) => {
  const x = (i % 2) / 2;
  const y = 1 - (Math.floor(i / 2) + 1) / 4;
  return [x + 0.001, y + 0.001, x + 0.499, y + 0.249];
};
const sign = (i) => {
  const [x, y] = [0.5 + (i % 2) * 0.25, (3 - Math.floor(i / 2)) / 16];
  return [x + 0.001, y + 0.001, x + 0.249, y + 0.0615];
};


// ---------- ground ----------

const MASK = 56;

function groundMask() {
  const tex = canvasTexture(2048, 2048, (g) => {
    g.fillStyle = '#000';
    g.fillRect(0, 0, 2048, 2048);
    g.globalCompositeOperation = 'lighter';
    g.scale(2048 / MASK, 2048 / MASK);
    g.translate(MASK / 2, MASK / 2);
    const cream = '#f00';
    const yellow = '#0f0';
    const box = (c, x, z, w, d, r = 0) => {
      g.save();
      g.translate(x, z);
      g.rotate(r);
      g.fillStyle = c;
      g.fillRect(-w / 2, -d / 2, w, d);
      g.restore();
    };
    for (let i = 0; i < 13; i++) box(cream, -18 + i * 1.5, 17.2, 0.75, 3.6);
    for (let i = 0; i < 7; i++) box(cream, 17.4, -5.2 + i * 1.5 + 6, 3.4, 0.75);
    box(cream, -6.6, 14.8, 24, 0.3);
    for (let i = 0; i < 6; i++) box(yellow, 10.4, -6 + i * 3.4, 0.22, 2);
    box(yellow, -12.6, 5, 0.18, 18);
    box(yellow, -12.2, 5, 0.18, 18);

    g.save();
    g.translate(0.6, 5.6);
    text(g, 'SÓ', -0.2, -0.6, 3, cream);
    text(g, 'POMBO', -0.2, 2.2, 3.1, cream, { w: 8 });
    g.restore();

    for (const [x, z, r] of [[14.4, 7.6, 0], [-16.2, 6.6, Math.PI]]) {
      g.save();
      g.translate(x, z);
      g.rotate(r);
      g.fillStyle = cream;
      g.beginPath();
      for (const [a, b] of [[-0.16, 2], [-0.16, -0.4], [-0.6, -0.4], [0, -2], [0.6, -0.4], [0.16, -0.4], [0.16, 2]]) g.lineTo(a, b);
      g.fill();
      g.restore();
    }

    g.fillStyle = '#00f';
    const pools = [[-9.6, -8.6, 2.8], [6, 0.5, 2.2], [-2, 15.5, 2.4], [12, -3.6, 2.4], [-15, -2, 2.1], [12.5, -14.6, 1.7], [12.5, 11, 2.7], [-9.5, 10.6, 2.3],
      [-5, 1.6, 1.4], [17, -14, 2.4], [-13, -16, 2.2], [9, 18.4, 1.6], [23, 4, 2.4], [-23, 12, 2.6], [-23.5, -9, 2.2], [4, 23.5, 2.8], [-12, 23, 2]];
    pools.forEach(([x, z, r], k) => {
      g.beginPath();
      for (let i = 0; i <= 40; i++) {
        const a = (i / 40) * TAU;
        const q = r * (0.72 + 0.2 * Math.sin(a * 2 + k) + 0.13 * Math.sin(a * 3 + k * 2.1) + 0.07 * Math.sin(a * 5 + k));
        g.lineTo(x + Math.cos(a) * q * 1.25, z + Math.sin(a) * q * 0.8);
      }
      g.fill();
    });
  });
  tex.colorSpace = THREE.NoColorSpace;
  tex.flipY = false;
  tex.anisotropy = 8;
  return tex;
}

function noiseTexture() {
  const n = 256;
  const data = new Uint8Array(n * n * 4);
  for (let i = 0; i < n * n; i++) {
    const x = i % n;
    const y = Math.floor(i / n);
    let v = 0;
    for (const [f, w] of [[8, 0.5], [32, 0.3], [128, 0.2]]) {
      const u = (x / n) * f;
      const t = (y / n) * f;
      const [a, b] = [Math.floor(u), Math.floor(t)];
      const s = (p, q) => hash(((p % f) + (q % f) * 131 + f * 7) * 1.37);
      const [k, l] = [u - a, t - b].map((q) => q * q * (3 - 2 * q));
      v += w * ((s(a, b) * (1 - k) + s(a + 1, b) * k) * (1 - l) + (s(a, b + 1) * (1 - k) + s(a + 1, b + 1) * k) * l);
    }
    data[i * 4] = v * 255;
    data[i * 4 + 1] = hash(i * 0.731) * 255;
    data[i * 4 + 3] = 255;
  }
  const tex = new THREE.DataTexture(data, n, n);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}

const CUBE_Y = 1.5;

function groundMesh(env) {
  const mat = new THREE.ShaderMaterial({
    fog: true,
    uniforms: {
      ...fogUniforms(),
      mask: { value: groundMask() },
      noise: { value: noiseTexture() },
      env: { value: env },
      time: { value: 0 },
      asphalt: { value: new THREE.Color('#3A4045') },
      slab: { value: new THREE.Color('#8D8B83') },
      cream: { value: new THREE.Color('#E6DCC4') },
      yellow: { value: new THREE.Color(C.yellow) },
    },
    vertexShader: `
      varying vec3 vW;
      #include <fog_pars_vertex>
      void main() {
        vW = (modelMatrix * vec4(position, 1.0)).xyz;
        vec4 mvPosition = viewMatrix * vec4(vW, 1.0);
        gl_Position = projectionMatrix * mvPosition;
        #include <fog_vertex>
      }`,
    fragmentShader: `
      uniform sampler2D mask, noise; uniform samplerCube env; uniform float time;
      uniform vec3 asphalt, slab, cream, yellow;
      varying vec3 vW;
      #include <fog_pars_fragment>
      const float R = 31.0;
      vec3 mirror(vec3 v, vec2 bend, float bias) {
        vec3 r = normalize(vec3(v.x + bend.x, abs(v.y), v.z + bend.y));
        vec2 p = vW.xz;
        float a = max(dot(r.xz, r.xz), 1e-4), b = dot(p, r.xz), c = dot(p, p) - R * R;
        float t = c > 0.0 ? 20.0 : (-b + sqrt(max(b * b - a * c, 0.0))) / a;
        vec3 hit = vW + r * min(t, 400.0) - vec3(0.0, ${CUBE_Y.toFixed(1)}, 0.0);
        return textureCube(env, hit, bias).rgb;
      }
      float line(float v, float w) {
        float f = abs(fract(v) - 0.5), aa = fwidth(v);
        return smoothstep(0.5 - w - aa, 0.5 - w + aa, f) * clamp(w * 4.0 / max(aa, 1e-4), 0.0, 1.0);
      }
      void main() {
        vec2 p = vW.xz;
        vec4 n1 = texture2D(noise, p * 0.11);
        vec4 n2 = texture2D(noise, p * 0.9);
        float grain = texture2D(noise, p * 0.83 + 0.3).g - 0.5;
        vec2 ap = abs(p);
        float edge = max(ap.x, ap.y);
        float inside = step(edge, ${HALF.toFixed(1)});

        vec3 c = asphalt * (0.80 + n1.r * 0.42) * (1.0 + grain * 0.34);
        c = mix(c * 0.74, c, inside);

        float dStair = length((p - vec2(0.0, -16.5)) * vec2(0.92, 1.0));
        float paved = inside * (1.0 - smoothstep(11.0, 11.02 + fwidth(dStair), dStair));
        vec2 q = vec2(p.x + step(0.5, fract(p.y * 0.5)) * 0.8, p.y);
        float id = fract(sin(dot(floor(vec2(q.x / 1.6, p.y)), vec2(12.98, 78.2))) * 437.5);
        vec3 s = slab * (0.82 + id * 0.2 + n1.r * 0.16) * (1.0 + grain * 0.12);
        s *= 1.0 - 0.5 * max(line(q.x / 1.6 + 0.0, 0.012), line(p.y, 0.018));
        c = mix(c, s, paved);
        float lip = smoothstep(0.2, 0.17, abs(dStair - 11.1)) * inside;
        c = mix(c, cream * 0.72, lip);

        vec3 m = texture2D(mask, p / ${MASK.toFixed(1)} + 0.5).rgb;
        float in56 = step(edge, ${(MASK / 2 - 0.2).toFixed(1)});
        float wear = (n2.r - 0.5) * 0.75 + grain * 0.35;
        float aa = 0.06 + fwidth(m.r) * 0.7;
        c = mix(c, cream * 0.9, smoothstep(0.5 - aa, 0.5 + aa, m.r + min(wear, 0.05) * 1.6) * in56);
        c = mix(c, yellow * 0.92, smoothstep(0.44, 0.56, m.g + min(wear, 0.05) * 1.6) * in56);

        float hatch = smoothstep(0.46, 0.5, abs(fract((p.x + p.y) * 0.55) - 0.5) * 2.0);
        float band = step(20.42, edge) * step(edge, 22.3);
        c = mix(c, mix(asphalt * 0.5, yellow * 0.95, hatch), band * step(wear, 0.2));

        vec3 V = normalize(vW - cameraPosition);
        float fres = pow(1.0 - abs(V.y), 3.0);
        vec2 rough = (n2.rg - 0.5) * vec2(0.22);
        vec3 wet = mirror(V, rough, 3.6);
        c = c * (1.0 - 0.25 * fres) + wet * (0.05 + 0.34 * fres);

        float pm = m.b * in56 + (n2.r - 0.5) * 0.12;
        float pool = smoothstep(0.47, 0.53, pm);
        float shore = smoothstep(0.2, 0.5, pm) * (1.0 - pool);
        c *= 1.0 - shore * 0.35;
        vec2 rip = vec2(texture2D(noise, p * 0.35 + time * 0.012).r, texture2D(noise, p.yx * 0.35 - time * 0.015).r) - 0.5;
        vec3 deep = mirror(V, rip * 0.028, 0.0);
        // pure red pool reads as blood
        deep = mix(deep, vec3(dot(deep, vec3(0.3, 0.6, 0.1))), 0.75 * smoothstep(0.1, 0.4, deep.r - max(deep.g, deep.b)));
        c = mix(c, mix(c * 0.42, deep * 0.95, 0.30 + 0.58 * fres), pool);

        gl_FragColor = vec4(c, 1.0);
        #include <colorspace_fragment>
        #include <fog_fragment>
      }`,
  });
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(400, 400).rotateX(-Math.PI / 2), mat);
  mesh.frustumCulled = false;
  return mesh;
}

// ---------- sky and facades ----------

function skyMesh() {
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(230, 32, 16), new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    uniforms: {
      top: { value: new THREE.Color('#5FA9B8') }, mid: { value: new THREE.Color('#B9DAD0') },
      low: { value: new THREE.Color(C.haze) }, glow: { value: new THREE.Color('#FFE9B8') },
    },
    vertexShader: 'varying vec3 vD; void main() { vD = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: `
      uniform vec3 top, mid, low, glow; varying vec3 vD;
      void main() {
        vec3 d = normalize(vD);
        vec2 g = mat2(0.866, 0.5, -0.5, 0.866) * gl_FragCoord.xy / 7.0;
        float dots = length(fract(g) - 0.5) * 1.3;
        float h = d.y * 3.4;
        vec3 c = mix(low, mid, step(dots, smoothstep(0.35, 1.1, h)));
        c = mix(c, top, step(dots, smoothstep(1.3, 2.7, h)));
        float cl = sin(d.x * 7.0 + d.z * 3.0) * sin(d.z * 6.0 - 1.0) + sin(d.y * 46.0 + d.x * 3.0) * 0.5;
        c = mix(c, vec3(0.98, 0.93, 0.82), smoothstep(0.62, 0.66, cl) * smoothstep(0.12, 0.2, d.y));
        float a = dot(d, normalize(vec3(0.05, 0.13, 1.0)));
        c = mix(c, glow, smoothstep(0.978, 0.980, a) * 0.6);
        c = mix(c, vec3(1.0, 0.97, 0.86), smoothstep(0.9925, 0.9930, a));
        gl_FragColor = vec4(c, 1.0);
        #include <colorspace_fragment>
      }`,
  }));
  mesh.frustumCulled = false;
  mesh.renderOrder = -1;
  return mesh;
}

// uv in window units; y < 0 is the shopfront
function facade(x0, x1, z0, z1, h, color, cw, ch) {
  const g = new THREE.BoxGeometry(x1 - x0, h, z1 - z0);
  const { uv, normal } = g.attributes;
  for (let i = 0; i < uv.count; i++) {
    const w = Math.abs(normal.getX(i)) > 0.5 ? z1 - z0 : x1 - x0;
    const roof = normal.getY(i) > 0.5;
    uv.setXY(i, roof ? 0 : uv.getX(i) * Math.max(1, Math.round(w / cw)), roof ? 0 : (uv.getY(i) * h - 5) / ch);
  }
  return [g, at((x0 + x1) / 2, h / 2, (z0 + z1) / 2), color];
}

const facadeMaterial = () => new THREE.ShaderMaterial({
  fog: true,
  uniforms: { ...fogUniforms(), sun: { value: SUN } },
  vertexShader: `
    attribute vec3 color; varying vec3 vCol, vN; varying vec2 vUv; varying float vY;
    #include <fog_pars_vertex>
    void main() {
      vCol = color; vN = normal; vUv = uv; vY = position.y;
      vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
      gl_Position = projectionMatrix * mvPosition;
      #include <fog_vertex>
    }`,
  fragmentShader: `
    uniform vec3 sun; varying vec3 vCol, vN; varying vec2 vUv; varying float vY;
    #include <fog_pars_fragment>
    float box(vec2 f, vec2 a, vec2 b, vec2 aa) {
      vec2 s = smoothstep(a - aa, a + aa, f) * (1.0 - smoothstep(b - aa, b + aa, f));
      return s.x * s.y;
    }
    void main() {
      float l = dot(vN, sun);
      vec3 wall = vCol * mix(vec3(0.46, 0.58, 0.70), vec3(1.05, 1.0, 0.92), smoothstep(0.0, 0.05, l));
      vec2 f = fract(vUv), id = floor(vUv), aa = clamp(fwidth(vUv), 0.001, 0.5);
      float r = fract(sin(dot(id, vec2(12.9898, 78.233)) + vCol.r * 40.0) * 43758.5);
      vec3 glass = mix(vec3(0.10, 0.20, 0.26), vec3(0.32, 0.52, 0.56), step(f.x + f.y * 0.8, 0.8 + r * 0.6));
      glass = mix(glass, vec3(1.0, 0.72, 0.30), step(0.8, r));
      vec3 c = wall;
      if (vUv.y > 0.0) {
        c = mix(c, wall * 1.22, box(f, vec2(0.16, 0.10), vec2(0.84, 0.2), aa));
        c = mix(c, glass, box(f, vec2(0.2, 0.2), vec2(0.8, 0.84), aa));
      } else if (vN.y < 0.5) {
        vec2 s = vec2(fract(vUv.x * 0.5), vY);
        vec2 sa = vec2(aa.x * 0.5, fwidth(vY));
        float k = fract(sin(floor(vUv.x * 0.5) * 9.7 + vCol.g * 50.0) * 91.7);
        vec3 awn = k < 0.33 ? vec3(0.70, 0.07, 0.04) : k < 0.66 ? vec3(0.03, 0.22, 0.17) : vec3(0.9, 0.47, 0.0);
        c = mix(wall * 0.55, vec3(1.0, 0.80, 0.46), box(s, vec2(0.08, 0.5), vec2(0.92, 3.1), sa));
        c = mix(c, vec3(0.08, 0.10, 0.12), box(s, vec2(0.48, 0.3), vec2(0.52, 3.1), sa));
        vec3 stripe = mix(awn, vec3(0.9, 0.82, 0.66), step(0.5, fract(vUv.x * 4.0)));
        c = mix(c, stripe, box(s, vec2(0.03, 3.1), vec2(0.97, 4.1), sa));
      }
      gl_FragColor = vec4(c, 1.0);
      #include <colorspace_fragment>
      #include <fog_fragment>
    }`,
});

// ---------- props ----------

const BOX = new THREE.BoxGeometry(1, 1, 1);
const CYL = new THREE.CylinderGeometry(1, 1, 1, 14);
const CONE = new THREE.CylinderGeometry(0.02, 1, 1, 10);
const BALL = new THREE.SphereGeometry(1, 14, 10);
const BLOB = new THREE.IcosahedronGeometry(1, 1);
const PLANE = new THREE.PlaneGeometry(1, 1);

/** Local frame: long side on x. Pushes into `props` (vertex colour) and `signs` (atlas). */
function kit(props, signs, x, z, ry) {
  const base = at(x, 0, z, 0, ry);
  const put = (geo, m, color, rect) => (rect ? signs : props).push([geo, m.premultiply(base), color, rect]);
  return {
    box: (px, py, pz, w, h, d, color, rx = 0, r = 0, rz = 0) => put(BOX, at(px, py, pz, rx, r, rz, w, h, d), color),
    cyl: (px, py, pz, r, h, color, rx = 0, rz = 0) => put(CYL, at(px, py, pz, rx, 0, rz, r, h, r), color),
    geo: (g, m, color) => put(g, m, color),
    sign: (px, py, pz, w, h, rect, r = 0, rx = 0) => put(PLANE, at(px, py, pz, rx, r, 0, w, h, 1), '#fff', rect),
  };
}

const shape = (points) => new THREE.Shape(points.map((p) => new THREE.Vector2(...p)));

const PROPS = {
  stairs(k, { w, d, h }) {
    const n = 10;
    for (let i = 0; i < n; i++) {
      const top = ((i + 1) / n) * h;
      const z = d / 2 - (i + 0.5) * (d / n);
      k.box(0, top / 2, z, w - 0.3, top, d / n, i % 2 ? '#C92B22' : '#DB3A2E');
      k.box(0, top - 0.025, z + d / n / 2 - 0.03, w - 0.3, 0.06, 0.07, '#FFB59A');
      for (const s of [-0.33, 0, 0.33]) k.box(s * w, top + 0.004, z, 0.05, 0.012, d / n, '#8E1713');
    }
    for (const s of [-1, 1]) {
      const wall = shape([[-d / 2, 0], [d / 2, 0], [d / 2, 0.62], [-d / 2, h]]);
      const g = new THREE.ExtrudeGeometry(wall, { depth: 0.15, bevelEnabled: false });
      k.geo(g, at(s > 0 ? w / 2 : 0.15 - w / 2, 0, 0, 0, -Math.PI / 2), '#7E1512');
      k.box(s * (w / 2 - 0.6), h / 2 + 0.95, 0, 0.06, 0.06, 5.9, C.cream, Math.atan2(h - 0.4, d));
    }
  },
  cart(k, { h }) {
    const [L, W] = [2.6, 1.4];
    k.box(0, 0.72, 0, L, 0.72, W, '#D9DEDC');
    k.box(0, 0.5, 0, L + 0.01, 0.14, W + 0.01, C.red);
    k.box(0, 1.12, 0, L, 0.08, W, '#F2F1EA');
    for (const x of [-0.8, 0.8]) {
      for (const z of [-W / 2 + 0.08, W / 2 - 0.08]) {
        k.cyl(x, 0.34, z, 0.34, 0.12, C.ink, Math.PI / 2);
        k.cyl(x, 0.34, z, 0.2, 0.14, C.yellow, Math.PI / 2);
      }
    }
    k.cyl(0.2, 1.5, 0, 0.035, 0.8, '#8B8F90');
    const wedge = new THREE.ConeGeometry(1, 1, 12, 1).toNonIndexed();
    wedge.computeVertexNormals();
    k.geo(wedge, at(0.2, h - 0.02, 0, 0, 0, 0, 1.12, 0.48, 0.74), (x, y, z) => (Math.floor(((Math.atan2(x, z) + TAU) / TAU) * 12 - 0.01) % 2 ? C.yellow : C.cream));
    k.geo(BALL, at(-0.85, 1.36, 0, 0, 0, 0, 0.09), C.red);
    for (let i = 0; i < 5; i++) {
      k.geo(BALL, at(-1.05 + i * 0.17, 1.2, 0.35, 0, 0, 0, 0.07, 0.06, 0.24), '#E2A559');
      k.geo(BALL, at(-1.05 + i * 0.17, 1.235, 0.35, 0, 0, 0, 0.04, 0.05, 0.27), '#B4432C');
    }
    k.cyl(0.95, 1.3, -0.35, 0.09, 0.3, C.red);
    k.cyl(0.95, 1.3, -0.1, 0.09, 0.3, C.yellow);
    k.sign(0, 0.83, W / 2 + 0.012, 2.2, 0.44, sign(1));
    k.sign(0, 0.83, -W / 2 - 0.012, 2.2, 0.44, sign(7), Math.PI);
  },
  planter(k, { h, x }) {
    const [L, W] = [3.2, 1.2];
    k.box(0, 0.28, 0, L, 0.56, W, C.concrete);
    k.box(0, 0.54, 0, L, 0.1, W, '#D8D2C2');
    k.box(0, 0.05, 0, L - 0.06, 0.1, W - 0.06, '#77746B');
    for (let i = 0; i < 11; i++) {
      const s = 0.2 + hash(i + x) * 0.14;
      k.geo(BLOB, at(-1.35 + i * 0.27, h - 0.12 + hash(i * 3 + x) * 0.1, (hash(i * 7 + x) - 0.5) * 0.55, i, i * 2, 0, s), i % 3 ? '#3C8E62' : '#2C7257');
    }
    for (let i = 0; i < 12; i++) {
      k.geo(BLOB, at(-1.4 + i * 0.255, h + 0.1 + hash(i + 9 + x) * 0.06, (hash(i * 5 + x) - 0.5) * 0.7, i, 0, 0, 0.055), i % 2 ? '#F29A8C' : C.cream);
    }
  },
  bench(k, { h }) {
    const [L, W] = [2.6, 0.8];
    for (const z of [-0.3, -0.1, 0.1, 0.3]) k.box(0, h - 0.04, z, L, 0.08, 0.16, z % 0.3 ? '#C98143' : '#D9914F');
    for (const x of [-1, 1]) {
      k.box(x, 0.23, 0, 0.1, 0.42, W - 0.12, '#23413E');
      k.box(x, 0.03, 0, 0.26, 0.06, W, '#23413E');
    }
  },
  bin(k, { w, h, x }) {
    const r = w / 2;
    k.cyl(0, h * 0.44, 0, r * 0.92, h * 0.86, '#24564D');
    for (let i = 0; i < 14; i++) {
      const a = (i / 14) * TAU;
      k.box(Math.sin(a) * r * 0.93, h * 0.45, Math.cos(a) * r * 0.93, 0.07, h * 0.8, 0.04, '#357A6C', 0, a);
    }
    k.cyl(0, h * 0.9, 0, r, 0.1, '#1B3F39');
    k.cyl(0, 0.05, 0, r, 0.1, '#1B3F39');
    k.geo(BLOB, at(-0.1, h * 0.94, 0.05, 0, 0, 0, 0.27, 0.16, 0.27), '#3A3F45');
    k.box(0.12, h - 0.03, -0.05, 0.42, 0.05, 0.42, C.cream, 0.3, 0.5, 0.15);
    k.cyl(0.05, h, 0.22, 0.07, 0.2, x > 0 ? C.red : C.yellow, 0.5, 0.4);
  },
  hydrant(k, { h }) {
    k.cyl(0, 0.05, 0, 0.3, 0.1, '#B98500');
    k.cyl(0, h * 0.42, 0, 0.17, h * 0.7, C.yellow);
    k.cyl(0, h * 0.74, 0, 0.23, 0.07, '#B98500');
    k.geo(BALL, at(0, h * 0.78, 0, 0, 0, 0, 0.18, 0.16, 0.18), C.cream);
    k.cyl(0, h * 0.96, 0, 0.05, 0.08, '#B98500');
    k.cyl(0, h * 0.5, 0, 0.09, 0.6, C.cream, 0, Math.PI / 2);
    k.cyl(0, h * 0.46, 0.2, 0.11, 0.2, C.cream, Math.PI / 2);
  },
  // long side on x after rotation
  newsbox(k, { h }) {
    [[-0.53, C.navy], [0, C.yellow], [0.53, C.green]].forEach(([x, color], i) => {
      k.box(x, h * 0.6, 0, 0.5, h * 0.78, 0.86, color);
      k.box(x, h * 0.12, 0, 0.12, h * 0.24, 0.3, C.ink);
      k.box(x, 0.03, 0, 0.46, 0.06, 0.7, C.ink);
      for (const s of [1, -1]) {
        k.box(x, h * 0.62, s * 0.435, 0.38, 0.4, 0.02, '#E9E2CF');
        k.box(x, h * 0.6, s * 0.448, 0.3, 0.12, 0.01, '#6C7377');
        k.sign(x, h * 0.9, s * 0.442, 0.46, 0.13, sign(i === 1 ? 2 : 6), s > 0 ? 0 : Math.PI);
      }
    });
    k.sign(0, h + 0.004, 0, 1.4, 0.35, sign(2), 0, -Math.PI / 2);
  },
};

function taxi(k, tone) {
  const side = shape([[-2.2, 0.3], [2.2, 0.3], [2.25, 0.8], [1.25, 0.98], [0.65, 1.52], [-0.95, 1.55], [-1.6, 1.02], [-2.25, 0.95]]);
  const body = new THREE.ExtrudeGeometry(side, { depth: 1.6, bevelSize: 0.08, bevelThickness: 0.1, bevelSegments: 2 });
  k.geo(body, at(0, 0, -0.8), tone);
  for (const s of [-1, 1]) {
    const glass = shape([[1.05, 0.98], [0.56, 1.42], [-0.86, 1.44], [-1.35, 1.02]]);
    k.geo(new THREE.ExtrudeGeometry(glass, { depth: 0.02, bevelEnabled: false }), at(0, 0, s > 0 ? 0.9 : -0.92), '#22414B');
    k.box(-0.15, 1.2, s * 0.915, 0.09, 0.5, 0.03, tone);
    for (let i = 0; i < 18; i++) k.box(-1.7 + i * 0.2, 0.78 + (i % 2) * 0.09, s * 0.905, 0.2, 0.09, 0.02, C.ink);
    for (const x of [-1.35, 1.35]) {
      k.cyl(x, 0.36, s * 0.82, 0.36, 0.24, C.ink, Math.PI / 2);
      k.cyl(x, 0.36, s * 0.84, 0.2, 0.24, '#C9CDCB', Math.PI / 2);
    }
    k.box(2.27, 0.72, s * 0.62, 0.06, 0.18, 0.34, '#FFF2C2');
    k.box(-2.27, 0.8, s * 0.65, 0.06, 0.16, 0.28, C.red);
  }
  k.box(0.98, 1.24, 0, 0.03, 0.5, 1.4, '#22414B', 0, 0, 0.84);
  k.box(-1.3, 1.29, 0, 0.03, 0.55, 1.4, '#22414B', 0, 0, -0.9);
  for (const x of [-2.32, 2.32]) k.box(x, 0.42, 0, 0.12, 0.16, 1.7, '#8E9596');
  k.box(-0.15, 1.72, 0, 0.3, 0.26, 1, C.ink);
  k.sign(0.01, 1.72, 0, 0.94, 0.23, sign(0), Math.PI / 2);
  k.sign(-0.31, 1.72, 0, 0.94, 0.23, sign(0), -Math.PI / 2);
}

function lamp(k) {
  k.cyl(0, 0.2, 0, 0.2, 0.4, '#1F3B38');
  k.cyl(0, 3.2, 0, 0.08, 6.2, '#1F3B38');
  k.box(0.7, 6.2, 0, 1.6, 0.1, 0.12, '#1F3B38');
  k.box(1.4, 6.1, 0, 0.6, 0.14, 0.3, '#FFE7A8');
  k.box(0, 3.55, 0, 0.44, 1.1, 0.34, C.yellow);
  [C.red, '#6B5312', '#2B4F3C'].forEach((c, i) => {
    for (const s of [-1, 1]) k.cyl(0, 3.88 - i * 0.33, s * 0.17, 0.12, 0.05, c, Math.PI / 2);
  });
  for (const s of [0, 1]) {
    k.sign(0, 4.6, 0.02 - s * 0.04, 2, 0.5, sign(3), s * Math.PI);
    k.sign(0.02 - s * 0.04, 5.15, 0, 2, 0.5, sign(4), Math.PI / 2 + s * Math.PI);
  }
}

function litter(k) {
  k.geo(CYL, at(-4.6, 0.012, 4.8, 0, 0, 0, 0.62, 0.012, 0.62), '#5B6063');
  k.geo(CYL, at(-4.6, 0.016, 4.8, 0, 0, 0, 0.5, 0.012, 0.5), '#474C50');
  for (let i = 0; i < 7; i++) k.box(-4.6, 0.024, 4.44 + i * 0.12, 0.7 - Math.abs(i - 3) * 0.12, 0.008, 0.05, '#6C7275');
  for (let i = 0; i < 9; i++) k.box(-22.6 + i * 0.16, 0.02, -8, 0.07, 0.03, 1.4, '#6C7275');
  k.box(-21.96, 0.008, -8, 1.6, 0.012, 1.6, '#15181A');

  const slice = shape([[0, 0.34], [-0.17, -0.12], [0.17, -0.12]]);
  const pizza = new THREE.ExtrudeGeometry(slice, { depth: 0.02, bevelEnabled: false });
  for (const [x, z, r] of [[8.6, -11.4, 1], [-7.4, -13, 2.4]]) {
    const m = (px, py, pz, s) => at(x, 0, z, 0, r).multiply(at(px, py, pz, 0, 0, 0, s, 0.02, s));
    k.geo(pizza, at(x, 0.03, z, -Math.PI / 2, 0, r), '#E8A83A');
    k.geo(BOX, at(x, 0, z, 0, r).multiply(at(0, 0.035, 0.14, 0, 0, 0, 0.38, 0.05, 0.07)), '#B06A32');
    k.geo(CYL, m(0.02, 0.055, 0.03, 0.045), '#A8382A');
    k.geo(CYL, m(-0.03, 0.055, -0.1, 0.035), '#A8382A');
  }
  for (const [x, z, r] of [[-12, -10.5, 0.5], [16.4, 6, 2]]) {
    k.geo(new THREE.CylinderGeometry(0.1, 0.075, 0.27, 12), at(x, 0.095, z, Math.PI / 2, 0, r), '#F6F2E6');
    k.geo(new THREE.CylinderGeometry(0.1, 0.09, 0.12, 12), at(x, 0.1, z, Math.PI / 2, 0, r, 1.02), C.brick);
  }
  for (let i = 0; i < 60; i++) {
    const [x, z] = [(hash(i) - 0.5) * 38, (hash(i + 100) - 0.5) * 38];
    const s = 0.04 + hash(i + 50) * 0.03;
    const kind = i % 4;
    if (kind === 0) k.geo(CYL, at(x, 0.006, z, 0, 0, 0, s, 0.006, s), '#22262A');
    if (kind === 1) k.geo(BOX, at(x, 0.012, z, 0, i, 0, 0.16, 0.006, 0.09), '#7E8F93');
    if (kind === 2) k.geo(CYL, at(x, 0.01, z, 0, 0, 0, 0.035, 0.014, 0.035), i % 8 ? '#7F2A25' : '#3F6F8A');
    if (kind === 3) k.geo(BLOB, at(x, 0.012, z, 0, i, 0, 0.11, 0.008, 0.055), '#8A6B33');
  }
}

function buildings() {
  const list = [];
  const tones = ['#C7714F', '#D9B98A', '#5E8C8A', '#E0A35E', '#8C5A50', '#B9C2B4', '#4F7482', '#CFA08A'];
  const add = (x0, x1, z0, z1, h, i, cw = 2.2, ch = 3) => {
    const c = tones[i % tones.length];
    list.push(facade(x0, x1, z0, z1, h, c, cw, ch));
    const trim = new THREE.Color(c).multiplyScalar(1.15).getStyle();
    list.push(facade(x0 - 0.5, x1 + 0.5, z0 - 0.5, z1 + 0.5, 0.01, trim, cw, ch));
    list.at(-1)[1] = at((x0 + x1) / 2, h, (z0 + z1) / 2, 0, 0, 0, 1, 120, 1);
  };
  const rows = [[-62, -44, 38], [-36, -22, 26], [-21.4, -4, 44], [-3.4, 9, 22], [16, 30, 34], [30.6, 48, 50], [56, 84, 36]];
  rows.forEach(([a, b, h], i) => {
    add(32 + (i % 3) * 0.8, 52, a, b, h, i, 2 + (i % 3) * 0.5, 3 + (i % 2));
    add(-52, -32 - ((i + 1) % 3) * 0.8, a, b, h * (0.75 + hash(i) * 0.6), i + 3, 2 + ((i + 1) % 3) * 0.5, 3 + ((i + 1) % 2));
  });
  add(-8, 8, -52, -36, 58, 5, 2, 3.2);
  add(-30, -15, -70, -48, 40, 1);
  add(15, 30, -74, -50, 48, 4);
  add(-26, -11, 48, 66, 30, 6);
  add(12, 28, 44, 60, 38, 0);
  add(-9, 9, -110, -92, 90, 6);
  add(-34, -14, 92, 112, 56, 2);
  add(16, 34, 96, 118, 70, 3);
  return list;
}

// [cell | animated name, x, y, z, w, h, ry]
const E = -Math.PI / 2;
const W = Math.PI / 2;
const BOARDS = [
  ['memoot', 0, 11.4, -35.7, 15, 7.5, 0],
  [6, 0, 20.4, -35.7, 14, 7, 0],
  [2, 0, 29.6, -35.7, 14, 7, 0],
  ['cola', 31.3, 9.6, -12.5, 15, 7.5, E],
  [3, 31.8, 7.6, 3, 11, 5.5, E],
  ['pao', 31.2, 9.6, 23, 13, 6.5, E],
  [5, 31.6, 18.8, -12.5, 13, 6.5, E],
  [1, 31.6, 17.6, 23, 12, 6, E],
  [4, 31.4, 10, -29, 12, 6, E],
  [0, -31.2, 9.2, -12.5, 15, 7.5, W],
  [2, -31.2, 8, 3, 11, 5.5, W],
  ['milho', -31.8, 10, 23, 13, 6.5, W],
  [1, -31.6, 10, -29, 12, 6, W],
  [3, -31.6, 18.6, -12.5, 13, 6.5, W],
  [6, -31.8, 18.8, 23, 12, 6, W],
  ['pao', -22.5, 11, -47.6, 13, 6.5, 0],
  [5, 22.5, 11, -49.6, 13, 6.5, 0],
  [0, 20, 11.5, 43.6, 14, 7, Math.PI],
  ['cola', -18.5, 11, 47.6, 13, 6.5, Math.PI],
];

const OUTER = [
  [25.4, -13, W], [25.6, 9, W], [25.4, 15.4, -W], [-25.4, -15, -W], [-25.6, 1.5, -W], [-25.4, 15, W],
  [-9, 25.6, 0], [5.4, 25.4, 0], [14, 25.8, Math.PI], [-15, -25.4, 0], [14.5, -25.6, 0],
];

function contactShadows() {
  const parts = [];
  const pad = (x, z, w, d, r = 0, m = 0.45) => parts.push([PLANE, at(x, 0.008, z, -Math.PI / 2, 0, r, w + m * 2, d + m * 2, 1), '#fff']);
  for (const o of OBSTACLES) pad(o.x, o.z, o.w, o.d);
  for (const [x, z, r] of OUTER) pad(x, z, 4.6, 1.9, r, 0.6);
  const tex = canvasTexture(64, 64, (g) => {
    const px = g.createImageData(64, 64);
    for (let i = 0; i < 4096; i++) {
      const f = (v) => Math.min(1, Math.min(v, 63 - v) / 15);
      const a = f(i % 64) * f(Math.floor(i / 64));
      px.data.set([10, 16, 26, 190 * a * a * (3 - 2 * a)], i * 4);
    }
    g.putImageData(px, 0, 0);
  });
  const mesh = new THREE.Mesh(merge(parts), new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false }));
  mesh.renderOrder = 1;
  return mesh;
}

export function createScene(canvas, { reducedMotion = false } = {}) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.5));
  const scene = new THREE.Scene();
  scene.fog = new THREE.Fog(C.haze, 30, 135);
  const camera = new THREE.PerspectiveCamera(58, 1, 0.1, 260);
  camera.position.set(0, 1.95, 14);
  camera.lookAt(0, 1.6, 0);

  const props = [];
  const signs = [];
  const flats = {};
  for (const o of OBSTACLES) {
    PROPS[o.kind](kit(props, signs, o.x, o.z, o.d > o.w ? Math.PI / 2 : 0), o);
  }
  OUTER.forEach(([x, z, r], i) => taxi(kit(props, signs, x, z, r), i % 4 === 3 ? '#E9A400' : C.yellow));
  for (const [x, z, r] of [[22.9, -21.5, 0], [-22.9, -21.5, Math.PI], [22.9, 21.8, 0], [-22.9, 21.8, Math.PI]]) lamp(kit(props, signs, x, z, r));
  const world = kit(props, signs, 0, 0, 0);
  litter(world);

  const edge = HALF + 0.21;
  for (const s of [-1, 1]) {
    for (let i = 0; i < 20; i++) {
      const p = -HALF + 1 + i * 2;
      const c = i % 2 ? C.cream : C.yellow;
      world.box(p, 0.09, s * edge, 2, 0.18, 0.42, c);
      world.box(s * edge, 0.09, p, 0.42, 0.18, 2, c);
    }
    for (const t of [-1, 1]) world.box(s * edge, 0.1, t * edge, 0.44, 0.2, 0.44, C.ink);
    for (let i = 0; i < 9; i++) {
      for (const [x, z] of [[-20.9 + i * 5.225, s * 20.9], [s * 20.9, -20.9 + i * 5.225]]) {
        world.cyl(x, 0.4, z, 0.1, 0.8, '#23413E');
        world.cyl(x, 0.68, z, 0.105, 0.12, C.yellow);
        world.geo(BALL, at(x, 0.8, z, 0, 0, 0, 0.12, 0.09, 0.12), '#23413E');
      }
    }
    world.box(s * 30.3, 0.09, 10, 4.6, 0.18, 150, '#A9A498');
  }
  world.box(0, 0.09, -33, 20, 0.18, 7, '#A9A498');
  world.sign(-19.4, 1.5, -20.9, 1.9, 0.48, sign(5));
  world.box(-19.4, 0.75, -20.95, 0.06, 1.5, 0.06, '#23413E');

  for (const [ad, x, y, z, w, h, r] of BOARDS) {
    const k = kit(props, typeof ad === 'number' ? signs : (flats[ad] ??= []), x, z, r);
    k.box(0, y, -0.2, w + 0.5, h + 0.5, 0.3, '#22313A');
    k.box(0, y - h / 2 - 0.45, 0.25, w * 0.9, 0.12, 0.7, '#22313A');
    k.sign(0, y, 0, w, h, typeof ad === 'number' ? cell(ad) : ad === 'memoot' ? [0, 0, 1, 1] : [0.001, 0.5, 0.999, 1]);
  }
  world.box(0, 6.4, -35.9, 17, 1.5, 0.5, C.ink);

  const city = new THREE.Group();
  const poster = posterMaterial();
  city.add(skyMesh(), new THREE.Mesh(merge(props), poster), new THREE.Mesh(merge(buildings()), facadeMaterial()));

  const redraws = [];
  const screen = (geo, w, h, draw) => {
    const map = canvasTexture(w, h, draw);
    map.anisotropy = 8;
    redraws.push(() => {
      const g = map.image.getContext('2d');
      g.setTransform(1, 0, 0, 1, 0, 0);
      draw(g, w, h);
      map.needsUpdate = true;
    });
    city.add(new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ map })));
    return map;
  };
  const cells = (list, cols) => (g) => list.forEach((draw, i) => {
    g.save();
    g.translate((i % cols) * 1024, Math.floor(i / cols) * 512);
    g.beginPath();
    g.rect(0, 0, 1024, 512);
    g.clip();
    draw(g);
    g.restore();
  });
  screen(merge(signs), 2048, 2048, cells(ADS, 2));
  const flip = (name, list) => screen(merge(flats[name]), 1024, 512 * list.length, cells(list, 1));
  const blink = (draw) => [(g) => draw(g, 0), (g) => draw(g, 1)];
  const blinkers = [
    [flip('milho', blink(adMilho)), 0.55], [flip('cola', blink(adCola)), 2.2], [flip('pao', blink(adPao)), 0.9],
  ];
  const board = createBoard({ reducedMotion });
  const memoot = screen(merge(flats.memoot), 1024, 512, board.draw);
  const [, bx, by, bz, bw] = BOARDS.find(([ad]) => ad === 'memoot');
  const boardBall = new THREE.Sphere(new THREE.Vector3(bx, by, bz), bw * 0.56);
  const frustum = new THREE.Frustum();
  const lens = new THREE.Matrix4();
  const ticker = screen(new THREE.PlaneGeometry(17, 1.25).translate(0, 6.4, -35.6), 4096, 96, drawTicker);
  ticker.wrapS = THREE.RepeatWrapping;
  ticker.repeat.x = 0.16;
  scene.add(city);

  const cubeTarget = new THREE.WebGLCubeRenderTarget(512, {
    generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, type: THREE.HalfFloatType,
  });
  const cube = new THREE.CubeCamera(0.5, 260, cubeTarget);
  cube.position.y = CUBE_Y;
  const bake = () => cube.update(renderer, city);

  const ground = groundMesh(cubeTarget.texture);
  scene.add(ground, contactShadows());

  const steam = createSprites(16, particleTexture(), 3);
  scene.add(steam.mesh);

  fontsAndArt().then(() => {
    redraws.forEach((f) => f());
    ground.material.uniforms.mask.value.dispose();
    ground.material.uniforms.mask.value = groundMask();
    bake();
  }).catch(() => {});

  function resize() {
    const w = canvas.clientWidth || window.innerWidth;
    const h = canvas.clientHeight || window.innerHeight;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.fov = camera.aspect < 1 ? 72 : 58;
    camera.updateProjectionMatrix();
  }

  function update(dt, t) {
    if (!reducedMotion) {
      for (const [map, every] of blinkers) map.offset.y = Math.floor(t / every) % 2 ? -0.5 : 0;
      frustum.setFromProjectionMatrix(lens.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
      if (board.update(t, frustum.intersectsSphere(boardBall))) {
        board.draw(memoot.image.getContext('2d'));
        memoot.needsUpdate = true;
      }
      ticker.offset.x = (t * 0.028) % 1;
      ground.material.uniforms.time.value = t;
    }
    steam.begin();
    for (let i = 0; i < 14; i++) {
      const a = ((reducedMotion ? 0 : t * 0.16) + i / 14) % 1;
      const drift = Math.sin(i * 2.4 + a * 3) * 0.5 * a;
      steam.add(-22 + drift - a * 0.8, 0.2 + a * 5, -8 + Math.cos(i * 1.7) * 0.3, 0.7 + a * 2.6, i + a, 0, 0.42 * (1 - a) * Math.min(1, a * 6), 0.95, 0.9, 0.82);
    }
    steam.end();
  }

  resize();
  bake();
  return { renderer, scene, camera, resize, update };
}
