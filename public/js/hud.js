import { LOCK_SEC, RELOAD_SEC } from '/shared/constants.js';
import { lang, t } from './i18n.js';
import * as store from './store.js';

const $ = (s) => document.querySelector(s);
const show = (el, yes) => { if (el.hidden === yes) el.hidden = !yes; };
const text = (el, s) => { if (el.textContent !== s) el.textContent = s; };
const make = (tag, content, cls) => {
  const el = document.createElement(tag);
  if (content != null) el.textContent = content;
  if (cls) el.className = cls;
  return el;
};
const plural = (n, one, many) => (n === 1 ? one : many);
const count = (n, one, many) => t(plural(n, one, many), { n });

const meters = (n) => `${n.toLocaleString(lang === 'pt' ? 'pt-BR' : 'en', { maximumFractionDigits: 1 })} m`;

const JOKES = [
  'Ficou com o pão da vítima no pescoço.',
  'A padaria mandou lembranças. E um colar.',
  'Pão francês no pescoço: discreto como uma sirene.',
  'O colar de pão é cortesia da casa.',
];

const ROWS = 9;
const COLS = 4;
const kernels = [];
(function drawCob() {
  const svg = $('#cob');
  const ns = 'http://www.w3.org/2000/svg';
  const add = (tag, attrs) => {
    const el = document.createElementNS(ns, tag);
    for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
    svg.append(el);
    return el;
  };
  add('path', { d: 'M32 2C52 12 55 60 48 112H16C9 60 12 12 32 2z', fill: '#4a4436' });
  for (let r = 0; r < ROWS; r++) {
    const half = [9, 15, 18, 19, 19.5, 19.5, 19, 18, 17][r];
    for (let c = 0; c < COLS; c++) {
      const w = (half * 2) / COLS;
      kernels.push(add('rect', { x: 32 - half + c * w + 0.7, y: 9 + r * 11, width: w - 1.4, height: 9.6, rx: 3, class: 'k' }));
    }
  }
  add('path', { d: 'M32 130C8 124 2 96 8 72c6 14 14 26 24 36 10-10 18-22 24-36 6 24 0 52-24 58z', fill: '#2F7F6F' });
}());

let stampT;
let cardT;

export const hud = {
  screen(name) {
    for (const id of ['menu', 'lobby', 'end', 'lost', 'watch']) show($(`#${id}`), id === name);
    show($('#hud'), name === 'play' || name === 'watch');
    document.body.classList.toggle('playing', name === 'play');
    document.body.classList.toggle('watching', name === 'watch');
    if (name !== 'play' && name !== 'watch') { show($('#stamp'), false); show($('#card'), false); }
    if (name === 'play') { $('#feed').replaceChildren(); document.activeElement?.blur(); }
  },

  time(sec, hunters) {
    const s = Math.ceil(sec);
    text($('#clock'), `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`);
    $('#clock').classList.toggle('late', s <= 20);
    text($('#hunters b'), String(hunters));
    text($('#hunters span'), t(plural(hunters, 'caçador vivo', 'caçadores vivos')));
  },

  you(you, { hungry, lockLeft, stuck, leaving }) {
    text($('#kills b'), String(you.kills));
    text($('#kills span'), t(plural(you.kills, 'eliminado por você', 'eliminados por você')));

    const left = Math.max(0, Math.min(1, 1 - you.hunger));
    const gone = Math.round((1 - left) * kernels.length);
    kernels.forEach((k, i) => k.classList.toggle('off', i < gone));
    $('#hunger').classList.toggle('bad', hungry);
    $('#hunger').setAttribute('aria-label', t('Comida: {n}%', { n: Math.round(left * 100) }));
    text($('#hunger p'), hungry ? t('Coma ou morre em {n}\u00a0s!', { n: you.starve }) : left < 0.25 ? t('Quase com fome') : '');

    const locked = lockLeft > 0;
    const reloading = you.reload > 0;
    const reloadText = t('Recarrega em {n} s', { n: Math.ceil(you.reload * RELOAD_SEC) });
    const state = locked ? t('Travada por {n} s', { n: Math.ceil(lockLeft) })
      : you.gun === 'drawing' ? t('Sacando')
        : you.gun === 'holstering' ? t('Guardando')
          : you.gun === 'hidden' ? (reloading ? reloadText : t('Arma escondida'))
            : leaving ? (stuck > 0 ? t('Vai guardar em {n} s', { n: Math.ceil(stuck) }) : t('Vai guardar'))
              : stuck > 0 ? t('Arma presa na asa por {n} s', { n: Math.ceil(stuck) })
                : hungry ? t('Com fome não atira')
                  : reloading ? reloadText : t('Pronta');
    text($('#gun p'), state);
    $('#ring').style.setProperty('--p', locked ? 1 - lockLeft / LOCK_SEC : 1 - you.reload);
    $('#gun').classList.toggle('ready', !locked && !hungry && !reloading && you.gun === 'ready');
    $('#gun').classList.toggle('off', locked || you.gun === 'hidden');
    $('#gun').setAttribute('aria-label', state);

    const out = you.gun !== 'hidden';
    show($('#cross'), out && you.gun !== 'holstering');
    $('#cross').classList.toggle('wait', you.gun !== 'ready' || reloading || hungry);
    show($('#t-fire'), out);
    $('#t-fire').classList.toggle('wait', you.gun !== 'ready' || reloading || hungry || locked);
    $('#t-gun').disabled = locked;
    text($('#t-gun'), t(!out ? 'Sacar' : leaving ? 'Vai guardar' : 'Guardar'));

    show($('#bread'), you.bread > 0);
    if (you.bread > 0) text($('#bread'), t('Colar de pão: {n} s', { n: Math.ceil(you.bread) }));
  },

  /** at: {x, y} in half-heights from screen centre, or null. */
  mark(at, half) {
    const el = $('#mark');
    show(el, !!at);
    if (!at) return;
    const h = innerHeight / 2;
    const size = Math.max(13, half * h) * 2;
    el.style.width = el.style.height = `${size}px`;
    el.style.transform = `translate(${innerWidth / 2 + at.x * h - size / 2}px, ${h - at.y * h - size / 2}px)`;
  },
  help(open) { show($('#help'), open); show($('#help-tip'), !open); },
  hint(msg) { show($('#hint'), !!msg); if (msg) text($('#hint'), msg); },
  lookHint(yes) { show($('#look'), yes); },

  feed(real, name) {
    const li = make('li', real ? t('ERA GENTE: {name}!', { name }) : t('Era só um pombo.'), real ? 'real' : '');
    $('#feed').append(li);
    while ($('#feed').children.length > 4) $('#feed').firstChild.remove();
    setTimeout(() => li.remove(), 6000);
  },

  starved(name) {
    const li = make('li', t('{name} morreu de fome.', { name }), 'real');
    $('#feed').append(li);
    setTimeout(() => li.remove(), 6000);
  },

  stamp(real, name) {
    const el = $('#stamp');
    clearTimeout(stampT);
    el.hidden = true;
    el.classList.toggle('mob', !real);
    text(el.firstChild, real ? t('ERA GENTE: {name}!', { name }) : t('Era só um pombo.'));
    text(el.lastChild, t(real ? 'Um caçador a menos.' : JOKES[Math.floor(Math.random() * JOKES.length)]));
    void el.offsetWidth;
    el.hidden = false;
    stampT = setTimeout(() => { el.hidden = true; }, real ? 2000 : 2600);
  },

  card(title, sub, ms) {
    clearTimeout(cardT);
    show($('#stamp'), false);
    text($('#card strong'), title);
    text($('#card span'), sub);
    show($('#card'), true);
    cardT = setTimeout(() => show($('#card'), false), ms);
  },

  beat() {
    const v = $('#vignette');
    v.classList.add('beat');
    setTimeout(() => v.classList.remove('beat'), 90);
  },

  feather(side) {
    const f = make('i', null, 'feather');
    f.style.left = `${50 + side * 28}%`;
    document.body.append(f);
    setTimeout(() => f.remove(), 2500);
  },

  bet({ name, placed, mine, canBet, open, botsOnly }) {
    show($('#bet'), !botsOnly);
    text($('#w-name'), name ?? t('Quem vence?'));
    $('#bet').disabled = placed || !canBet || !open;
    text($('#bet'), t(placed ? 'Aposta feita' : 'Apostar neste'));
    text($('#bet-text'), t(botsOnly ? 'Só restam bots. A rodada vai acabar.' : !placed ? (open ? 'Escolha um pombo e aposte.' : 'Apostas encerradas.') : mine ? 'Você apostou neste.' : 'Sua aposta está em outro pombo.'));
  },

  lobby({ names, max, priv, left, link }) {
    text($('#count'), left != null ? t('Começa em {n}', { n: left }) : t(priv ? 'Sala dos amigos' : 'Esperando a rodada acabar'));
    const cells = names.map((n) => make('li', n));
    if (max > names.length) cells.push(make('li', count(max - names.length, '1 vaga', '{n} vagas'), 'free'));
    $('#names').replaceChildren(...cells);
    show($('#invite'), priv);
    show($('#start'), left == null);
    if (priv) $('#link').value = link;
  },

  end({ end, killer, bet, news, won, priv }) {
    const winner = end.players[end.winner];
    const me = end.players[end.you];
    text($('#end h2'), !winner ? t('Os pombos venceram') : won ? t('Você venceu a praça') : t('{name} venceu a praça', { name: winner.name }));
    const bits = [];
    if (me) {
      const title = me.title === 'Figurante' ? '' : t('Você foi {title}', { title: t(me.title) });
      const place = won || !winner ? '' : t('{n}º lugar', { n: me.place });
      for (const line of [title, place]) if (line) bits.push(`${line}.`);
    }
    const hunter = killer && end.players.find((p) => p.id === killer.id);
    if (hunter) bits.push(t('Quem te pegou foi {name}, a {d}.', { name: hunter.name, d: meters(killer.dist) }));
    if (me?.starved) bits.push(t('Você morreu de fome.'));
    if (!winner) bits.push(t('Ninguém eliminou um caçador e ficou vivo.'));
    if (end.reason === 'time' && me?.alive && winner?.kills > me.kills) bits.push(t('O tempo acabou, e venceu quem eliminou mais caçadores.'));
    const alive = end.players.filter((p) => p.alive);
    if (alive.length > 1 && alive.every((p) => p.bot)) bits.push(t('Só sobraram bots, e a rodada acabou mais cedo.'));
    if (end.betWon != null) bits.push(t(end.betWon ? 'Você acertou a aposta.' : 'Sua aposta não venceu.'));
    else if (bet !== null) bits.push(t('Sua aposta chegou tarde e não valeu.'));
    text($('#own'), bits.join(' '));
    show($('#near'), !!end.near);
    if (end.near) {
      text($('#near'), t('Você passou {n} s a {d} de {name}.', { n: Math.round(end.near.sec), d: meters(end.near.dist), name: end.near.name }));
    }
    $('#news').replaceChildren(...news.map((n) => make('li', n)));
    const order = [...end.players].sort((a, b) => a.place - b.place);
    $('#end tbody').replaceChildren(...order.map((p) => {
      const tr = make('tr', null, p === me ? 'me' : '');
      const who = make('td', p === me ? t('{name} (você)', { name: p.name }) : p.name);
      if (p.bot) who.append(make('span', 'BOT', 'bot'));
      tr.append(who, make('td', t(p.title)), make('td', p.kills), make('td', p.innocents), make('td', p.alive ? t('até o fim') : t(p.starved ? '{n} s, de fome' : '{n} s', { n: Math.round(p.survived) })));
      return tr;
    }));
    text($('#e-new'), t(priv ? 'Achar partida pública' : 'Nova partida'));
    $('#end').scrollTop = 0;
    $('#e-new').focus({ preventScroll: true });
  },
  again(sec, priv) { text($('#again'), t(priv ? 'A sala volta em {n} s' : 'Próxima rodada em {n} s', { n: sec })); },

  record() {
    const d = store.data;
    text($('#record'), d.rounds ? t('{a}, {b}, {c} e {d}.', {
      a: count(d.rounds, '1 rodada', '{n} rodadas'), b: count(d.wins, '1 vitória', '{n} vitórias'),
      c: count(d.kills, '1 caçador', '{n} caçadores'), d: count(d.innocents, '1 pombo inocente', '{n} pombos inocentes'),
    }) : '');
  },

  album() {
    $('#titles').replaceChildren(...store.TITLES.map(([name, how]) => {
      const n = store.data.titles[name];
      const li = make('li', null);
      li.append(make('strong', n ? `${t(name)} (${n}×)` : t('{name} (falta)', { name: t(name) })), t(how));
      return li;
    }));
    $('#hats').replaceChildren(...store.HATS.map((h) => {
      const li = make('li', null);
      const has = store.hasHat(h);
      li.append(make('strong', t(h.name)), has ? t(h.how) : t('{how}: {n} de {need}', { how: t(h.how), n: store.data[h.stat], need: h.need }));
      if (has) {
        const on = store.data.hat === h.key;
        const b = make('button', t(on ? 'Usando' : 'Usar'));
        b.setAttribute('aria-pressed', on);
        b.setAttribute('aria-label', `${t(on ? 'Usando' : 'Usar')} ${t(h.name)}`);
        b.onclick = () => { store.save({ hat: on ? null : h.key }); hud.album(); };
        li.append(document.createElement('br'), b);
      }
      return li;
    }));
    if (!$('#album').open) $('#album').showModal();
  },

  sound() {
    const { muted, volume } = store.data;
    text($('#mute'), t(muted ? 'Sem som' : 'Som'));
    $('#mute').setAttribute('aria-pressed', muted);
    $('#mute').setAttribute('aria-label', t('Silenciar'));
    $('#volume').value = volume;
  },
  error(msg) { show($('#error'), !!msg); text($('#error'), msg ?? ''); },
};
