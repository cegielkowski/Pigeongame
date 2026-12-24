// art, colours and claims come from memoot-ads/brand
import { t } from './i18n.js';
import { text } from './scene.js';

const FREDOKA = 'Fredoka, "Arial Rounded MT Bold", Arial, sans-serif';
const LED = '"Bowlby One", "Arial Black", Impact, sans-serif';
const M = { ink: '#1D1720', brand: '#D42C6A', edge: '#93155F', page: '#FFFBFC', gold: '#FFD56B', soft: '#6B6470', blue: '#134491' };
const AD_SEC = 8;
const TURN = 4;
const FPS = 24;
const [MOOT_W, MOOT_H] = [640, 512];

const svg = (name) => {
  const img = new Image();
  img.src = `/img/memoot/${name}.svg`;
  return img;
};
const logo = svg('logo');
const still = svg('radiant');

export const fontsAndArt = () => Promise.allSettled([
  logo.decode(), still.decode(), document.fonts.load('40px "Bowlby One"'), document.fonts.load('600 40px Fredoka'),
]);

const clamp = (v) => Math.max(0, Math.min(1, v));
const pop = (k) => 1 + 2.7 * (clamp(k) - 1) ** 3 + 1.7 * (clamp(k) - 1) ** 2;
const round = (g, str, x, y, size, color, o) => text(g, str, x, y, size, color, { font: FREDOKA, weight: 600, align: 'left', ...o });

function slab(g, x, y, w, h, r, color, edge, drop = 8) {
  for (const [dy, c] of [[drop, edge], [0, color]]) {
    g.fillStyle = c;
    g.beginPath();
    g.roundRect(x, y + dy, w, h, r);
    g.fill();
  }
}

function card(g, age, tag, lines, foot) {
  const flip = Math.max(0.02, Math.abs(1 - clamp(age / 0.4) * 2));
  g.save();
  g.translate(310, 200);
  g.scale(flip, 1);
  g.translate(-310, -200);
  slab(g, 36, 34, 548, 330, 30, M.page, '#1F61B5', 10);
  slab(g, 70, 62, 196, 50, 25, '#DDF0FE', '#DDF0FE', 0);
  round(g, tag, 168, 89, 32, M.blue, { align: 'center' });
  lines.forEach((s, i) => round(g, s, 70, 170 + i * 80, 74, M.ink, { w: 490 }));
  round(g, foot, 70, 326, 32, M.soft, { w: 490 });
  g.restore();
}

// each ad has two beats; pose is what the Moot does in that beat. line: [text, y, size, color]
const ADS = [
  {
    bg: '#FFE3EC',
    beats: [
      { pose: { mood: 'radiant', fire: 'wave' }, lines: [['Elefante', 98, 122, M.ink], ['não esquece.', 220, 104, M.brand]] },
      { pose: { mood: 'radiant', fire: 'celebrate' }, lines: [['Pombo, sim.', 116, 106, M.ink], ['Baixa o app!', 246, 106, M.brand]] },
    ],
  },
  {
    bg: M.brand,
    beats: [
      { pose: { mood: 'happy', task: 'reading' }, lines: [['Manda', 98, 110, M.page], ['o PDF', 232, 150, M.gold], ['O Moot lê.', 344, 62, M.page]] },
      { pose: { mood: 'happy', task: 'cards' }, lines: [['1 PDF vira', 82, 86, M.page], ['17 flashcards', 196, 100, M.gold], ['+ resumo pronto', 310, 74, M.page]] },
    ],
  },
  {
    bg: '#3CA6FC',
    beats: [
      { pose: { mood: 'happy', on: 'thinking' }, draw: (g, age) => card(g, 0.4 + age, 'PERGUNTA', ['Qual destes', 'pombos é gente?'], 'Pensa rápido.') },
      { pose: { mood: 'happy', fire: 'celebrate' }, draw: (g, age) => card(g, age, 'RESPOSTA', ['Você.', 'Disfarça!'], 'O resto da matéria o Moot te lembra.') },
    ],
  },
  {
    bg: '#FFE8D4',
    beats: [
      { pose: { mood: 'resting' }, lines: [['Seu Moot depois de', 86, 60, M.ink], ['3 dias', 200, 150, M.brand], ['sem revisar', 322, 84, M.ink]] },
      { pose: { mood: 'radiant', fire: 'celebrate' }, lines: [['Revisou?', 128, 122, M.ink], ['Voltou!', 268, 146, M.brand]] },
    ],
  },
];

let runtime;
const loadRuntime = () => (runtime ??= new Promise((resolve, reject) => {
  const s = document.createElement('script');
  s.src = '/vendor/rive/rive.js';
  s.onload = () => resolve(window.rive);
  s.onerror = reject;
  document.head.append(s);
}));

async function loadMoot() {
  const rive = await loadRuntime();
  rive.RuntimeLoader.setWasmUrl('/vendor/rive/rive.wasm');
  rive.RuntimeLoader.setWasmFallbackUrl(null);
  // offscreen: Rive skips a detached <canvas>, it measures zero size
  const canvas = new OffscreenCanvas(MOOT_W, MOOT_H);
  const r = await new Promise((resolve, reject) => {
    const inst = new rive.Rive({
      src: '/img/memoot/moot.riv', canvas, stateMachines: 'Moot', autoplay: true, autoBind: true,
      layout: new rive.Layout({ fit: rive.Fit.Contain }), shouldDisableRiveListeners: true,
      onLoad: () => resolve(inst), onLoadError: reject,
    });
  });
  const vm = r.viewModelInstance;
  return {
    canvas,
    pose({ mood, task = 'none', on, fire }) {
      vm.enum('mood').value = mood;
      vm.enum('task').value = task;
      vm.boolean('thinking').value = on === 'thinking';
      if (fire) vm.trigger(fire).trigger();
    },
    run(yes) { if (yes) r.startRendering(); else r.stopRendering(); },
  };
}

/** update(sec, visible) says whether the board needs a redraw; draw(g) paints 1024x512. */
export function createBoard({ reducedMotion = false } = {}) {
  let moot = null;
  let asked = false;
  let running = true;
  let now = 0;
  let drawnAt = -1;
  let posed = -1;

  function drawMoot(g, k) {
    if (k <= 0) return;
    g.save();
    g.translate(776, 204);
    g.scale(k, k);
    if (moot) g.drawImage(moot.canvas, -270, -216, 540, 432);
    else if (still.naturalWidth) g.drawImage(still, -212, -150, 424, 300);
    g.restore();
  }

  function draw(g) {
    const i = Math.floor(now / AD_SEC) % ADS.length;
    const ad = ADS[i];
    const age = reducedMotion ? AD_SEC / 4 : now % AD_SEC;
    const late = age >= TURN;
    const since = late ? age - TURN : age;
    const beat = ad.beats[late ? 1 : 0];

    g.fillStyle = ADS[(i + ADS.length - 1) % ADS.length].bg;
    g.fillRect(0, 0, 1024, 512);
    const sweep = clamp(age / 0.45) * 1300;
    g.fillStyle = ad.bg;
    g.beginPath();
    g.moveTo(0, 0);
    g.lineTo(sweep, 0);
    g.lineTo(sweep - 240, 512);
    g.lineTo(0, 512);
    g.fill();

    if (beat.draw) beat.draw(g, since);
    else {
      beat.lines.forEach(([str, y, size, color], n) => {
        const k = (since - 0.12 - n * 0.14) / 0.45;
        if (k <= 0) return;
        g.save();
        g.globalAlpha = clamp(k * 2.5);
        g.translate((1 - pop(k)) * -160, 0);
        round(g, str, 48, y, size, color, { w: 520 });
        g.restore();
      });
    }
    drawMoot(g, pop((age - 0.15) / 0.5));

    g.fillStyle = M.page;
    g.fillRect(0, 404, 1024, 108);
    if (logo.naturalWidth) g.drawImage(logo, 32, 416, 83, 88);
    round(g, 'Memoot', 128, 460, 66, M.ink);
    const beatK = reducedMotion ? 1 : 1 + Math.max(0, Math.sin(now * 4)) * 0.025;
    g.save();
    g.translate(716, 455);
    g.scale(beatK, beatK);
    slab(g, -276, -33, 552, 66, 33, M.brand, M.edge, 7);
    round(g, 'Grátis na App Store e Google Play', 0, 2, 34, M.page, { w: 510, align: 'center' });
    g.restore();
  }

  return {
    draw,
    update(sec, visible) {
      if (visible !== running) moot?.run(running = visible);
      if (!visible) return false;
      if (!asked) {
        asked = true;
        // after the game itself: 2 MB of mascot must not delay the first match
        const link = navigator.connection;
        if (!link?.saveData && (link?.effectiveType ?? '4g') === '4g' && (link?.downlink ?? 10) >= 5) setTimeout(() => loadMoot().then((m) => { moot = m; posed = -1; }, () => {}), 1500);
      }
      now = sec;
      const step = Math.floor(sec / TURN) % (ADS.length * 2);
      if (moot && step !== posed) {
        posed = step;
        moot.pose(ADS[step >> 1].beats[step & 1].pose);
      }
      if (sec - drawnAt < 1 / FPS && sec >= drawnAt) return false;
      drawnAt = sec;
      return true;
    },
  };
}

const NEWS = [
  ['MEMOOT', '#FF6B97'], ['SEU PDF VIRA FLASHCARD'], ['ESTUDE MENOS, LEMBRE MAIS'], ['ELEFANTE NÃO ESQUECE'],
  ['BAIXE O MEMOOT', '#FF6B97'], ['GRÁTIS NA APP STORE E GOOGLE PLAY'], ['MEMOOT.COM.BR', '#FF6B97'],
];

/** One loop of the LED strip, squeezed to exactly fill w. */
export function drawTicker(g, w, h) {
  g.fillStyle = '#14171A';
  g.fillRect(0, 0, w, h);
  const gap = 130;
  g.font = `60px ${LED}`;
  const widths = NEWS.map(([s]) => g.measureText(t(s)).width);
  const total = widths.reduce((a, b) => a + b + gap, 0);
  g.save();
  g.scale(w / total, 1);
  let x = gap / 2;
  NEWS.forEach(([s, color = '#FFC52E'], i) => {
    text(g, s, x, h / 2 + 8, 60, color, { font: LED, align: 'left' });
    x += widths[i] + gap;
    if (logo.naturalWidth) g.drawImage(logo, x - gap / 2 - 34, 10, 68, 76);
  });
  g.restore();
}
