import assert from 'node:assert/strict';
import { request } from 'node:http';
import { connect } from 'node:net';
import { after, before, test } from 'node:test';
import { WebSocket } from 'ws';
import { start } from '../server/index.js';
import { LOBBY_SEC } from '../shared/constants.js';
import { PHASE, decodeFrame } from '../shared/protocol.js';

const still = () => ({ think: () => ({ d: -1, g: 0, aim: 0, peck: false }) });
let server;
before(async () => { server = await start(0, { brains: { createMobBrain: still, createBotBrain: still } }); });
after(() => server.close());

async function client(opts, port = server.port) {
  const ws = new WebSocket(`ws://localhost:${port}/`, opts);
  ws.binaryType = 'arraybuffer';
  const seen = [];
  const waits = new Set();
  ws.on('message', (data, isBinary) => {
    seen.push(isBinary ? { t: 'frame', ...decodeFrame(data) } : JSON.parse(data));
    for (const check of waits) check();
  });
  const closed = new Promise((ok) => ws.on('close', ok));
  await new Promise((ok, fail) => ws.on('open', ok).on('error', fail));
  return {
    ws,
    seen,
    closed,
    say: (msg) => ws.send(typeof msg === 'string' ? msg : JSON.stringify(msg)),
    until: (match) => new Promise((ok) => {
      const check = () => {
        const hit = seen.find(match);
        if (hit) { waits.delete(check); ok(hit); }
      };
      waits.add(check);
      check();
    }),
  };
}

const get = (path) => new Promise((ok, fail) => {
  request({ port: server.port, path }, (res) => {
    let body = '';
    res.on('data', (d) => { body += d; }).on('end', () => ok({ status: res.statusCode, type: res.headers['content-type'], body }));
  }).on('error', fail).end();
});

test('two clients share a public room: lobby, round, frames', { timeout: (LOBBY_SEC + 10) * 1000 }, async () => {
  const [a, b] = await Promise.all([client(), client()]);
  a.say({ t: 'join', name: '  Zé\u0000\u202e da Praça com nome enorme ' });
  await a.until((m) => m.t === 'lobby');
  b.say({ t: 'join', name: 'Bia' });
  const lobby = await b.until((m) => m.t === 'lobby');
  assert.deepEqual(lobby.names, ['Zé da Praça com', 'Bia']);
  const [ra, rb] = await Promise.all([a, b].map((c) => c.until((m) => m.t === 'round')));
  assert.notEqual(ra.you, rb.you);
  assert.deepEqual(ra.looks, rb.looks);
  const frame = await a.until((m) => m.t === 'frame' && m.phase === PHASE.PLAY);
  assert.equal(frame.pigeons.length, 68);

  a.say({ t: 'next' });
  const next = await a.until((m) => m.t === 'lobby' && m.room !== lobby.room);
  assert.deepEqual(next.names, ['Zé da Praça com']);
  a.ws.close();
  b.ws.close();
  await Promise.all([a.closed, b.closed]);
  while (server.rooms.size) await new Promise((ok) => setTimeout(ok, 10));
});

test('private room by code; unknown code is a soft error', async () => {
  const [a, b] = await Promise.all([client(), client()]);
  a.say({ t: 'join', name: 'Ana', create: true });
  const { room, priv, startsIn } = await a.until((m) => m.t === 'lobby');
  assert.deepEqual([priv, startsIn], [true, null]);
  b.say({ t: 'join', name: 'Bia', room: 'NOPE' });
  await b.until((m) => m.t === 'err');
  b.say({ t: 'join', name: 'Bia', room: room.toLowerCase() });
  await b.until((m) => m.t === 'lobby' && m.names.length === 2);
  b.say({ t: 'start' });
  await a.until((m) => m.t === 'round');
  a.ws.close();
  b.ws.close();
});

test('malformed, oversized, binary or flooding clients are closed', async () => {
  const bad = [
    '{', 'null', '[]', '{"t":"constructor"}', '{"t":"join"}', '{"t":"in","d":32,"g":1,"aim":0,"peck":false}',
    '{"t":"in","d":1.5,"g":1,"aim":0,"peck":false}', '{"t":"fire","aim":1e999}', '{"t":"bet","id":"1"}',
    JSON.stringify({ t: 'join', name: 'x'.repeat(600) }), Buffer.from('{"t":"coo"}'),
  ];
  for (const msg of bad) {
    const c = await client();
    c.ws.send(msg);
    assert.ok([1008, 1009].includes(await c.closed), String(msg));
  }
  const flood = await client();
  for (let i = 0; i < 80; i++) flood.say({ t: 'coo' });
  assert.equal(await flood.closed, 1008);
});

test('foreign origin and per-IP excess are refused', async () => {
  await assert.rejects(client({ origin: 'http://evil.example' }), /403/);
  const own = await client({ origin: `http://localhost:${server.port}` });
  own.ws.close();
  await own.closed;
  const many = await Promise.allSettled(Array.from({ length: 30 }, () => client()));
  assert.ok(many.some((r) => r.status === 'rejected' && /429/.test(r.reason.message)));
  const open = many.filter((r) => r.status === 'fulfilled').map((r) => r.value);
  assert.ok(open.length <= 20);
  for (const c of open) c.ws.close();
  await Promise.all(open.map((c) => c.closed));
});

test('static files: mime, mounts, no traversal', async () => {
  const js = await get('/shared/constants.js?v=1');
  assert.equal(js.status, 200);
  assert.match(js.type, /javascript/);
  assert.equal((await get('/vendor/three/three.module.js')).status, 200);
  assert.equal((await get('/vendor/rive/rive.js')).status, 200);
  assert.match((await get('/vendor/rive/rive.wasm')).type, /wasm/);
  assert.equal((await get('/img/memoot/moot.riv')).status, 200);
  for (const path of [
    '/../package.json', '/%2e%2e/package.json', '/..%2fpackage.json', '/shared/../package.json',
    '/shared/..%2f..%2fpackage.json', '/shared%2f..%2fserver/index.js', '/vendor/three/../package.json', '/%00', '/%', '/nope.js', '/shared', '//etc/passwd',
  ]) {
    const { status, body } = await get(path);
    assert.ok([403, 404].includes(status), `${path} -> ${status}`);
    assert.equal(body, '');
  }
});

test('non-websocket upgrade and a crashing room leave the server up', async () => {
  const reply = await new Promise((ok) => {
    const s = connect(server.port, 'localhost', () => {
      s.write('GET / HTTP/1.1\r\nHost: x\r\nConnection: Upgrade\r\nUpgrade: h2c\r\n\r\n');
    });
    s.once('data', (d) => { ok(String(d)); s.destroy(); });
  });
  assert.match(reply, /^HTTP\/1\.1 400/);

  const c = await client();
  c.say({ t: 'join', name: 'Ana', create: true });
  const { room } = await c.until((m) => m.t === 'lobby');
  const log = console.error;
  console.error = () => {};
  server.rooms.get(room).step = () => { throw new Error('boom'); };
  await c.until((m) => m.t === 'err');
  console.error = log;
  assert.equal(server.rooms.has(room), false);
  c.say({ t: 'join', name: 'Ana', create: true });
  await c.until((m) => m.t === 'lobby' && m.room !== room);
  c.ws.close();
});

test('a bad or full target keeps the current seat; expired rooms close their sockets', async () => {
  const c = await client();
  c.say({ t: 'join', name: 'Ana', create: true });
  const { room } = await c.until((m) => m.t === 'lobby');
  c.say({ t: 'start' });
  const { you } = await c.until((m) => m.t === 'round');
  c.say({ t: 'join', name: 'Ana', room: 'NOPE' });
  await new Promise((ok) => setTimeout(ok, 200));
  assert.equal(server.rooms.get(room).playerCount, 1);
  const now = c.seen.findLast((m) => m.t === 'frame');
  assert.ok(now.alive === 8 && now.pigeons.some((p) => p.id === you));
  assert.ok(!c.seen.some((m) => m.t === 'err'));

  Object.defineProperty(server.rooms.get(room), 'expired', { value: true });
  assert.equal(await c.closed, 1000);
  assert.match(c.seen.findLast((m) => m.t === 'err').msg, /fechada/);
  assert.equal(server.rooms.has(room), false);
});

test('one IP holds at most five rooms', async () => {
  const all = await Promise.all(Array.from({ length: 6 }, () => client()));
  for (const c of all.slice(0, 5)) {
    c.say({ t: 'join', name: 'Ana', create: true });
    await c.until((m) => m.t === 'lobby');
  }
  all[5].say({ t: 'join', name: 'Ana', create: true });
  assert.match((await all[5].until((m) => m.t === 'err')).msg, /Limite/);
  const first = all[0].seen.find((m) => m.t === 'lobby').room;
  all[0].say({ t: 'join', name: 'Ana', create: true });
  await all[0].until((m) => m.t === 'lobby' && m.room !== first);
  for (const c of all) c.ws.close();
  await Promise.all(all.map((c) => c.closed));
});

test('a mob brain walks for a mute client, who resumes on a pong, then is dropped', { timeout: 10_000 }, async () => {
  const own = await start(0, { brains: { createMobBrain: still, createBotBrain: still }, pingMs: 1200 });
  const c = await client({ autoPong: false }, own.port);
  c.say({ t: 'join', name: 'Ana', create: true });
  c.say({ t: 'start' });
  const { you } = await c.until((m) => m.t === 'round');
  c.say({ t: 'in', d: 0, g: 1, aim: 0, peck: false });
  const gait = () => c.seen.findLast((m) => m.t === 'frame').pigeons.find((p) => p.id === you).flags & 3;
  const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));
  await sleep(500);
  assert.equal(gait(), 1);
  await sleep(1700);
  assert.equal(gait(), 0);
  c.ws.pong();
  await sleep(200);
  assert.equal(gait(), 1);
  assert.equal(await c.closed, 1006);
  await own.close();
});

test('code guessing is cut per IP, even for a right code', async () => {
  const [host, thief] = await Promise.all([client(), client()]);
  host.say({ t: 'join', name: 'Ana', create: true });
  const { room } = await host.until((m) => m.t === 'lobby');
  for (let i = 0; i < 12; i++) thief.say({ t: 'join', name: 'X', room: `BAD${i}` });
  assert.equal(await thief.closed, 1008);
  assert.ok(thief.seen.filter((m) => m.t === 'err').length <= 10);
  const again = await client();
  again.say({ t: 'join', name: 'X', room });
  assert.equal(await again.closed, 1008);
  host.ws.close();
});

test('rewind uses the fastest recent pong', async () => {
  const own = await start(0, { brains: { createMobBrain: still, createBotBrain: still }, pingMs: 150 });
  const c = await client({ autoPong: false }, own.port);
  let slow = 0;
  c.ws.on('ping', () => setTimeout(() => c.ws.pong(), slow));
  c.say({ t: 'join', name: 'Ana', create: true });
  const { room } = await c.until((m) => m.t === 'lobby');
  await new Promise((ok) => setTimeout(ok, 200));
  slow = 100;
  await new Promise((ok) => setTimeout(ok, 450));
  const rtt = await new Promise((ok) => {
    own.rooms.get(room).handle = (_, msg, r) => ok(r);
    c.say({ t: 'fire', aim: 0 });
  });
  assert.ok(rtt > 0 && rtt < 0.05, String(rtt));
  c.ws.close();
  await own.close();
});

test('static files are compressed once and revalidated', async () => {
  const url = `http://localhost:${server.port}/shared/constants.js`;
  const plain = await (await fetch(url, { headers: { 'accept-encoding': 'identity' } })).text();
  for (const enc of ['gzip', 'br']) {
    const res = await fetch(url, { headers: { 'accept-encoding': enc } });
    assert.equal(res.headers.get('content-encoding'), enc);
    assert.ok(Number(res.headers.get('content-length')) < plain.length);
    assert.equal(await res.text(), plain);
    const again = await fetch(url, { headers: { 'accept-encoding': enc, 'if-none-match': res.headers.get('etag') } });
    assert.equal(again.status, 304);
  }
});

test('a dropped socket gets its seat back; a live one can be swapped; a stranger cannot', async () => {
  const own = await start(0, { brains: { createMobBrain: still, createBotBrain: still }, holdMs: 400 });
  const [a, b] = await Promise.all([client({}, own.port), client({}, own.port)]);
  a.say({ t: 'join', name: 'Ana', create: true });
  const { token } = await a.until((m) => m.t === 'seat');
  const { room } = await a.until((m) => m.t === 'lobby');
  b.say({ t: 'join', name: 'Bia', room });
  await b.until((m) => m.t === 'lobby');
  a.say({ t: 'start' });
  const { you } = await a.until((m) => m.t === 'round');
  a.ws.terminate();
  const back = await client({}, own.port);
  back.say({ t: 'resume', token });
  const round = await back.until((m) => m.t === 'round');
  assert.deepEqual([round.you, round.resume], [you, true]);
  const swap = await client({}, own.port);
  swap.say({ t: 'resume', token });
  assert.equal((await swap.until((m) => m.t === 'round')).you, you);
  await swap.until((m) => m.t === 'you');
  back.ws.close();
  await back.closed;
  assert.equal(own.rooms.get(room).playerCount, 2);
  const thief = await client({}, own.port);
  thief.say({ t: 'resume', token: 'nope' });
  await thief.until((m) => m.t === 'err');
  swap.ws.terminate();
  await new Promise((ok) => setTimeout(ok, 700));
  assert.equal(own.rooms.get(room).playerCount, 1);
  await own.close();
});

test('held seats count for their address; idle players are removed', async () => {
  const own = await start(0, { brains: { createMobBrain: still, createBotBrain: still }, holdMs: 1500, idleMs: 600, pingMs: 100 });
  const many = await Promise.all(Array.from({ length: 20 }, () => client({}, own.port)));
  many[0].say({ t: 'join', name: 'Ana', create: true });
  await many[0].until((m) => m.t === 'lobby');
  many[0].ws.terminate();
  await many[0].closed;
  const extra = await client({}, own.port);
  extra.say({ t: 'join', name: 'Ed', create: true });
  assert.ok(await extra.until((m) => m.t === 'err'));
  const { token } = many[0].seen.find((m) => m.t === 'seat');
  extra.say({ t: 'resume', token });
  await extra.until((m) => m.t === 'lobby');
  many[1].say({ t: 'join', name: 'Bia', create: true });
  await new Promise((ok) => { setTimeout(ok, 1000); });
  assert.equal(many[1].ws.readyState, 1, 'waiting for friends is not idling');
  many[1].say({ t: 'start' });
  assert.equal(await many[1].closed, 1000);
  assert.ok(many[1].seen.some((m) => m.t === 'err'));
  await own.close();
});

test('a socket that left and joined again still holds a countable seat', { timeout: 10_000 }, async (t) => {
  const own = await start(0, { brains: { createMobBrain: still, createBotBrain: still }, holdMs: 1500 });
  t.after(() => own.close());
  const c = await client({}, own.port);
  const seats = () => c.seen.filter((m) => m.t === 'seat');
  c.say({ t: 'join', name: 'Ana', create: true });
  await c.until((m) => m.t === 'lobby');
  c.say({ t: 'bye' });
  c.say({ t: 'join', name: 'Ana', create: true });
  await c.until(() => c.seen.filter((m) => m.t === 'lobby').length === 2);
  assert.equal(seats().length, 2);
  c.ws.terminate();
  await c.closed;
  const back = await client({}, own.port);
  back.say({ t: 'resume', token: seats()[1].token });
  assert.ok(await back.until((m) => m.t === 'lobby'));
  await own.close();
});
