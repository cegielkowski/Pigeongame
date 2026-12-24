import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { after, before, test } from 'node:test';
import { start } from '../server/index.js';

const still = () => ({ think: () => ({ d: -1, g: 0, aim: 0, peck: false }) });
const src = readFileSync(new URL('../public/js/net.js', import.meta.url), 'utf8')
  .replaceAll("'/shared/", `'${new URL('../shared/', import.meta.url)}`);
const { connect } = await import(`data:text/javascript,${encodeURIComponent(src)}`);
const Native = globalThis.WebSocket;
const sockets = [];
let onResume = () => {};
let server;

before(async () => {
  server = await start(0, { brains: { createMobBrain: still, createBotBrain: still }, holdMs: 700 });
  globalThis.location = { protocol: 'http:', host: `localhost:${server.port}` };
  globalThis.WebSocket = class extends Native {
    constructor(url) { super(url); sockets.push(this); }
    send(data) {
      super.send(data);
      if (data.includes('"resume"')) onResume();
    }
  };
});
after(async () => {
  globalThis.WebSocket = Native;
  await server.close();
});

const wait = (ms) => new Promise((ok) => { setTimeout(ok, ms); });
async function until(check) {
  for (let i = 0; i < 150; i++) {
    if (check()) return;
    await wait(20);
  }
  assert.fail(`timed out: ${check}`);
}

function play(join = { create: true }) {
  const seen = [];
  const net = connect({
    onOpen: () => net.send({ t: 'join', name: 'Ana', ...join }), onFrame() {}, onMessage: (m) => seen.push(m), onStall: (yes) => seen.push({ t: 'stall', yes }), onClose: () => seen.push({ t: 'closed' }),
  });
  return { net, seen };
}

// 3xxx is no clean close for the server, so the seat is held
const cut = () => sockets.at(-1).close(3001);

test('a cut socket is replaced and the round goes on', async () => {
  const { net, seen } = play();
  await until(() => seen.some((m) => m.t === 'lobby'));
  net.send({ t: 'start' });
  await until(() => seen.some((m) => m.t === 'round'));
  const first = seen.find((m) => m.t === 'round');
  cut();
  await until(() => seen.some((m) => m.resume));
  const again = seen.find((m) => m.resume);
  assert.deepEqual([again.you, again.at], [first.you, first.at]);
  assert.deepEqual(seen.filter((m) => m.t === 'stall').map((m) => m.yes), [true, false]);
  net.close();
  await until(() => !server.rooms.size);
});

test('leaving while reconnecting leaves no player behind', async () => {
  const { net, seen } = play();
  await until(() => seen.some((m) => m.t === 'lobby'));
  let asked = false;
  onResume = () => { asked = true; net.close(); };
  cut();
  await until(() => asked);
  onResume = () => {};
  await until(() => !server.rooms.size);
  await until(() => sockets.every((s) => s.readyState === 3));
});

test('a socket cut in the lobby joins the round a friend starts meanwhile', async () => {
  const ana = play();
  await until(() => ana.seen.some((m) => m.t === 'lobby'));
  const { room } = ana.seen.find((m) => m.t === 'lobby');
  const mine = sockets.at(-1);
  const bia = play({ room });
  await until(() => bia.seen.some((m) => m.t === 'lobby'));
  mine.close(3001);
  bia.net.send({ t: 'start' });
  await until(() => ana.seen.some((m) => m.t === 'round') && bia.seen.some((m) => m.t === 'round'));
  const [a, b] = [ana, bia].map(({ seen }) => seen.findLast((m) => m.t === 'round'));
  assert.equal(typeof a.you, 'number');
  assert.equal(a.at, b.at);
  ana.net.close();
  bia.net.close();
});
