import { t } from './i18n.js';

const KEY = 'pombo';

const EMPTY = {
  name: '', volume: 0.7, muted: false, hat: null, holstered: false, help: true, titles: {},
  rounds: 0, wins: 0, kills: 0, innocents: 0, crumbs: 0,
  bestSurvival: 0, bestKills: 0, streak: 0, bestStreak: 0,
};

export const TITLES = [
  ['Rei da Praça', 'Vença uma rodada.'],
  ['Inimigo do Milho', 'Seja quem mais matou pombos de verdade, com 2 ou mais.'],
  ['Sangue-Frio', 'Acerte todos os tiros e elimine 2 ou mais caçadores.'],
  ['Pombo Exemplar', 'Sobreviva sem dar um tiro.'],
  ['Boca Nervosa', 'Faça mais pruuu que todo mundo.'],
  ['Barriga Cheia', 'Coma mais migalhas que todo mundo.'],
  ['Primeira Pena', 'Seja o primeiro a morrer.'],
  ['Mira de Estagiário', 'Dê 2 ou mais tiros sem eliminar nenhum caçador.'],
  ['Figurante', 'Passe pela rodada sem chamar atenção.'],
];

export const HATS = [
  { key: 'coroa', name: 'Coroa', stat: 'wins', need: 1, how: '1ª vitória' },
  { key: 'bone', name: 'Boné', stat: 'kills', need: 5, how: '5 caçadores eliminados' },
  { key: 'chef', name: 'Chapéu de chef', stat: 'crumbs', need: 25, how: '25 migalhas comidas' },
  { key: 'cartola', name: 'Cartola', stat: 'rounds', need: 10, how: '10 rodadas jogadas' },
];

const load = () => {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY));
    return { ...EMPTY, ...saved, titles: { ...saved?.titles } };
  } catch {
    return { ...EMPTY, titles: {} };
  }
};

export const data = load();

export function save(patch) {
  Object.assign(data, patch);
  try { localStorage.setItem(KEY, JSON.stringify(data)); } catch { /* storage blocked: session only */ }
}

export const hasHat = (h) => data[h.stat] >= h.need;

export function commitRound({ won = false, kills = 0, innocents = 0, crumbs = 0, survived = 0, title }) {
  const news = [];
  const first = data.rounds === 0;
  const had = HATS.filter(hasHat);
  const streak = won ? data.streak + 1 : 0;
  if (!first && survived > data.bestSurvival) news.push(t('Recorde: {n} s de sobrevivência', { n: Math.floor(survived) }));
  if (!first && kills > data.bestKills) news.push(t(kills === 1 ? 'Recorde: 1 caçador numa rodada' : 'Recorde: {n} caçadores numa rodada', { n: kills }));
  if (streak > 1 && streak > data.bestStreak) news.push(t('Recorde: {n} vitórias seguidas', { n: streak }));
  if (title && !data.titles[title]) news.push(t('Título novo no álbum: {title}', { title: t(title) }));

  const titles = { ...data.titles };
  if (title) titles[title] = (titles[title] ?? 0) + 1;
  save({
    titles, streak,
    rounds: data.rounds + 1,
    wins: data.wins + won,
    kills: data.kills + kills,
    innocents: data.innocents + innocents,
    crumbs: data.crumbs + crumbs,
    bestSurvival: Math.max(data.bestSurvival, survived),
    bestKills: Math.max(data.bestKills, kills),
    bestStreak: Math.max(data.bestStreak, streak),
  });
  for (const h of HATS) {
    if (!hasHat(h) || had.includes(h)) continue;
    news.push(t('Chapéu liberado: {name}', { name: t(h.name) }));
    save({ hat: h.key });
  }
  return news;
}
