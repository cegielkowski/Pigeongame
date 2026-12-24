import { randomBytes, randomFillSync, randomInt } from 'node:crypto';
import { readFile, stat } from 'node:fs/promises';
import { createServer } from 'node:http';
import { extname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { brotliCompress, constants as zlib, gzip } from 'node:zlib';
import { WebSocketServer } from 'ws';
import { DIRS, DT } from '../shared/constants.js';
import { PHASE } from '../shared/protocol.js';
import * as realBrains from './brains.js';
import { createRoom } from './room.js';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const MOUNTS = [
  ['/vendor/three/', join(ROOT, 'node_modules/three/build')],
  ['/vendor/rive/', join(ROOT, 'node_modules/@rive-app/canvas-lite')],
  ['/shared/', join(ROOT, 'shared')],
  ['/', join(ROOT, 'public')],
];
const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg',
  '.webp': 'image/webp', '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.mp3': 'audio/mpeg',
  '.ogg': 'audio/ogg', '.glb': 'model/gltf-binary', '.webmanifest': 'application/manifest+json',
  '.wasm': 'application/wasm', '.riv': 'application/octet-stream',
};
const MAX_ROOMS = Number(process.env.MAX_ROOMS ?? 100);
const MAX_PER_IP = Number(process.env.MAX_CONN_PER_IP ?? 20);
const MAX_ROOMS_PER_IP = Number(process.env.MAX_ROOMS_PER_IP ?? 5);
// Vercel: sockets die at maxDuration (300 s), and other instances hold other rooms
const CLOUD = !!process.env.VERCEL;
// sockets come from a reverse proxy: trust its client address
const PROXIED = CLOUD || process.env.TRUST_PROXY === '1';
const MAX_OPENS = 20;
const IDLE_MS = 400_000;
const MAX_BAD_CODES = CLOUD ? 80 : 10;
const SWAP_SEC = 240;
const HOLD_MS = 8000;
const CLEAN_CLOSE = [1000, 1005, 1008, 1009];
const WINDOW_MS = 60_000;
const MSG_RATE = 30;
const MSG_BURST = 60;
const SKIP_BYTES = 64 * 1024;
const KILL_BYTES = 1024 * 1024;
const PING_MS = 5000;
const MAX_MISSED = 2;
const MUTE_MS = 2000;
const RTT_SAMPLES = 6;
const TICK_MS = DT * 1000;
const MAX_CATCH_UP = 5;
const CODE_CHARS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

const word = new Uint32Array(1);
const rng = () => randomFillSync(word)[0] / 2 ** 32;

const isInt = (v, min, max) => Number.isInteger(v) && v >= min && v <= max;
const isAim = (v) => Number.isFinite(v) && Math.abs(v) < 1e4;
const isOptional = (v, type) => v === undefined || typeof v === type;
const VALID = {
  join: (m) => typeof m.name === 'string' && isOptional(m.room, 'string') && isOptional(m.create, 'boolean')
    && isOptional(m.probe, 'boolean'),
  in: (m) => isInt(m.d, -1, DIRS - 1) && isInt(m.g, 0, 2) && isAim(m.aim) && typeof m.peck === 'boolean',
  coo: () => true,
  gun: (m) => typeof m.on === 'boolean',
  fire: (m) => isAim(m.aim),
  start: () => true,
  bet: (m) => isInt(m.id, 0, 255),
  next: (m) => m.room === undefined && m.create === undefined,
  resume: (m) => typeof m.token === 'string',
  bye: () => true,
};

function parse(data, isBinary) {
  if (isBinary) return null;
  try {
    const msg = JSON.parse(data);
    return Object.hasOwn(VALID, msg.t) && VALID[msg.t](msg) ? msg : null;
  } catch {
    return null;
  }
}

const cleanName = (raw) => [...raw.replace(/\p{C}/gu, '').trim()].slice(0, 16).join('').trim() || 'Pombo';

const PACKED = /\.(html|js|css|json|svg|webmanifest|wasm|riv)$/;
const PACK = {
  br: (body) => promisify(brotliCompress)(body, { params: { [zlib.BROTLI_PARAM_QUALITY]: 6 } }),
  gzip: promisify(gzip),
};
const packed = new Map();

/** Compressed once per file version, then served from memory. */
async function load(file, accept = '') {
  const { mtimeMs, size } = await stat(file);
  // browsers offer br only over https
  const encoding = PACKED.test(file) ? Object.keys(PACK).find((e) => new RegExp(`\\b${e}\\b`).test(accept)) : undefined;
  const etag = `"${size.toString(36)}-${Math.round(mtimeMs).toString(36)}${encoding ? `-${encoding}` : ''}"`;
  if (!encoding) return { etag, body: () => readFile(file) };
  const key = `${encoding}:${file}`;
  if (packed.get(key)?.etag !== etag) {
    const body = readFile(file).then(PACK[encoding]);
    body.catch(() => packed.delete(key));
    packed.set(key, { etag, body });
  }
  return { etag, encoding, body: () => packed.get(key).body };
}

async function serveStatic(req, res) {
  const fail = (status) => res.writeHead(status, { 'Content-Type': 'text/plain' }).end();
  if (req.method !== 'GET' && req.method !== 'HEAD') return fail(405);
  try {
    let path = decodeURIComponent(req.url.split('?')[0]);
    if (path.endsWith('/')) path += 'index.html';
    const [prefix, dir] = MOUNTS.find(([p]) => path.startsWith(p));
    const file = resolve(dir, `.${sep}${path.slice(prefix.length)}`);
    if (!file.startsWith(dir + sep)) return fail(403);
    const found = await load(file, req.headers['accept-encoding']);
    const headers = { ETag: found.etag, 'Cache-Control': 'no-cache', Vary: 'Accept-Encoding' };
    if (req.headers['if-none-match'] === found.etag) return res.writeHead(304, headers).end();
    const body = await found.body();
    res.writeHead(200, {
      ...headers,
      ...(found.encoding && { 'Content-Encoding': found.encoding }),
      'Content-Type': MIME[extname(file)] ?? 'application/octet-stream',
      'Content-Length': body.length,
      'X-Content-Type-Options': 'nosniff',
    });
    res.end(req.method === 'HEAD' ? undefined : body);
  } catch {
    fail(404);
  }
}

function sameOrigin({ headers }) {
  if (headers.origin === undefined) return true;
  try {
    return new URL(headers.origin).host === headers.host;
  } catch {
    return false;
  }
}

function send(ws, data) {
  if (ws.readyState !== ws.OPEN) return;
  if (ws.bufferedAmount > KILL_BYTES) return ws.terminate();
  if (!(data instanceof ArrayBuffer)) ws.send(JSON.stringify(data));
  else if (ws.bufferedAmount <= SKIP_BYTES) ws.send(data);
}

/** Puts the game on an HTTP server's upgrade event. */
export function attach(server, { brains = realBrains, pingMs = PING_MS, holdMs = HOLD_MS, idleMs = IDLE_MS } = {}) {
  const rooms = new Map();
  const perIp = new Map();
  const badCodes = new Map();
  const opens = new Map();
  const wss = new WebSocketServer({ noServer: true, maxPayload: 512 });
  // token -> socket holding that seat, open or just lost
  const seats = new Map();

  function guard(room, run) {
    try {
      run();
    } catch (err) {
      console.error(`room ${room.code} crashed`, err);
      rooms.delete(room.code);
      for (const ws of new Set([...wss.clients, ...seats.values()])) {
        if (ws.room !== room) continue;
        ws.room = null;
        send(ws, { t: 'err', msg: 'A praça caiu. Entre de novo.' });
      }
    }
  }

  function canOpen(ws) {
    // leaving a room alone in it frees its slot
    const kept = [...rooms.values()].filter((r) => r !== ws.room || r.playerCount > 1);
    return count(opens, ws.ip).n < MAX_OPENS && kept.length < MAX_ROOMS && kept.filter((r) => r.ip === ws.ip).length < MAX_ROOMS_PER_IP;
  }

  function count(map, ip) {
    const now = performance.now();
    let hit = map.get(ip);
    if (!hit || now - hit.since > WINDOW_MS) map.set(ip, hit = { n: 0, since: now });
    return hit;
  }

  function openRoom(priv, ip) {
    count(opens, ip).n++;
    let code;
    do code = Array.from({ length: 5 }, () => CODE_CHARS[randomInt(CODE_CHARS.length)]).join('');
    while (rooms.has(code));
    const room = createRoom({ rng, priv, code, send, brains });
    room.ip = ip;
    rooms.set(code, room);
    return room;
  }

  function leaveRoom(ws) {
    const { room } = ws;
    if (!room) return;
    ws.room = null;
    guard(room, () => room.leave(ws));
    if (room.empty) rooms.delete(room.code);
  }

  function giveSeat(ws, token = randomBytes(12).toString('hex')) {
    if (seats.get(ws.token) === ws) seats.delete(ws.token);
    ws.token = token;
    seats.set(token, ws);
    send(ws, { t: 'seat', token, ...(CLOUD && { ttl: SWAP_SEC }) });
  }

  // held seats count here, not at the upgrade: `resume` must always get through
  const crowded = ({ ip }) => perIp.get(ip) + [...seats.values()].filter((s) => s.gone && s.ip === ip).length > MAX_PER_IP;

  function giveUp(ws) {
    clearTimeout(ws.hold);
    if (seats.get(ws.token) === ws) seats.delete(ws.token);
    leaveRoom(ws);
  }

  function resume(ws, token) {
    const old = seats.get(token);
    const room = old?.room;
    if (!room || rooms.get(room.code) !== room || ws.room) return send(ws, { t: 'err', msg: 'Sala não encontrada.', retry: CLOUD });
    clearTimeout(old.hold);
    old.room = null;
    Object.assign(ws, { room, name: old.name, lastIn: old.lastIn, actedAt: old.actedAt });
    giveSeat(ws, token);
    guard(room, () => room.move(old, ws));
  }

  function onClose(ws, code) {
    ws.gone = true;
    if (!ws.room || CLEAN_CLOSE.includes(code)) return giveUp(ws);
    guard(ws.room, () => ws.room.away(ws));
    ws.hold = setTimeout(giveUp, holdMs, ws);
  }

  // client drops to the menu on any err: a seated player keeps playing instead
  function refuseJoin(ws, msg, retry = false) {
    if (!ws.room) send(ws, { t: 'err', msg, ...(retry && { retry }) });
  }

  function findByCode(ws, code) {
    const bad = count(badCodes, ws.ip);
    const room = bad.n < MAX_BAD_CODES && rooms.get(code.trim().toUpperCase());
    if (room) return room;
    if (++bad.n < MAX_BAD_CODES) refuseJoin(ws, 'Sala não encontrada.', CLOUD);
    else {
      send(ws, { t: 'err', msg: 'Muitas tentativas. Espere um minuto.' });
      ws.close(1008, 'codes');
    }
    return null;
  }

  function enter(ws, { t, room: code, create, probe }) {
    let room = null;
    if (code && !create) {
      room = findByCode(ws, code);
      if (!room) return;
    } else if (!create) room = [...rooms.values()].find((r) => !r.priv && r.joinable);
    // someone may be waiting in another instance's lobby
    if (CLOUD && probe && !room && !create && !code) return refuseJoin(ws, 'Sala não encontrada.', true);
    if (room && room === ws.room) {
      if (room.phase === PHASE.LOBBY) guard(room, () => room.join(ws, ws.name));
      return;
    }
    if (room && !room.joinable) return refuseJoin(ws, 'Sala cheia ou com partida em andamento.');
    if ((!ws.room && crowded(ws)) || (!room && !canOpen(ws))) {
      if (t === 'next') leaveRoom(ws);
      return refuseJoin(ws, 'Limite de salas atingido. Tente daqui a pouco.');
    }
    leaveRoom(ws);
    room ??= openRoom(!!create, ws.ip);
    ws.room = room;
    ws.lastIn = null;
    guard(room, () => room.join(ws, ws.name));
  }

  function expire(room) {
    rooms.delete(room.code);
    for (const ws of new Set([...wss.clients, ...seats.values()])) {
      if (ws.room !== room) continue;
      ws.room = null;
      send(ws, { t: 'err', msg: 'Sala fechada por falta de uso.' });
      ws.close(1000, 'idle');
    }
  }

  // a forgotten tab would keep rounds running, and billed, for ever
  function kickIdle(ws) {
    giveUp(ws);
    send(ws, { t: 'err', msg: 'Você ficou parado e saiu da sala.' });
    ws.close(1000, 'idle');
  }

  function heard(ws) {
    ws.heardAt = performance.now();
    if (!ws.muted) return;
    ws.muted = false;
    // client sends only changes: give its held keys back
    if (!ws.room) return;
    guard(ws.room, () => ws.room.back(ws));
    if (ws.lastIn) guard(ws.room, () => ws.room.handle(ws, ws.lastIn));
  }

  function hushMute(now) {
    for (const ws of wss.clients) {
      if (ws.muted || !ws.missed || !ws.room || now - Math.max(ws.heardAt, ws.waitAt) < MUTE_MS) continue;
      ws.muted = true;
      guard(ws.room, () => ws.room.away(ws));
    }
  }

  function ping(ws) {
    ws.pingAt = performance.now();
    if (!ws.missed++) ws.waitAt = ws.pingAt;
    ws.ping();
  }

  function onPong(ws) {
    if (ws.missed) {
      ws.rtts = [...ws.rtts, (performance.now() - ws.pingAt) / 1000].slice(-RTT_SAMPLES);
      ws.missed = 0;
    }
    heard(ws);
  }

  function onMessage(ws, data, isBinary) {
    if (ws.readyState !== ws.OPEN) return;
    const now = performance.now();
    ws.tokens = Math.min(MSG_BURST, ws.tokens + ((now - ws.seenAt) / 1000) * MSG_RATE) - 1;
    ws.seenAt = now;
    if (ws.tokens < 0) return ws.close(1008, 'rate');
    const msg = parse(data, isBinary);
    if (!msg) return ws.close(1008, 'bad message');
    heard(ws);
    // the client itself sends a stand-still when a round ends or its tab hides
    if (msg.t !== 'in' || msg.g || msg.peck) ws.actedAt = now;
    if (msg.t === 'resume') resume(ws, msg.token);
    else if (msg.t === 'bye') giveUp(ws);
    else if (msg.t === 'join') {
      ws.name = cleanName(msg.name);
      if (seats.get(ws.token) !== ws) giveSeat(ws);
      enter(ws, msg);
    } else if (msg.t === 'next') {
      if (ws.name) enter(ws, msg);
    } else if (ws.room) {
      if (msg.t === 'in') ws.lastIn = msg;
      // min: a client delaying some pongs gains no rewind
      guard(ws.room, () => ws.room.handle(ws, msg, ws.rtts.length ? Math.min(...ws.rtts) : 0));
    }
  }

  server.on('upgrade', (req, socket, head) => {
    socket.on('error', () => socket.destroy());
    const refuse = (status) => socket.end(`HTTP/1.1 ${status}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
    const ip = (PROXIED && req.headers['x-real-ip']) || socket.remoteAddress;
    if (!sameOrigin(req)) return refuse('403 Forbidden');
    if ((perIp.get(ip) ?? 0) >= MAX_PER_IP) return refuse('429 Too Many Requests');
    wss.handleUpgrade(req, socket, head, (ws) => {
      perIp.set(ip, (perIp.get(ip) ?? 0) + 1);
      const now = performance.now();
      Object.assign(ws, {
        ip, room: null, name: '', tokens: MSG_BURST, seenAt: now, heardAt: now, actedAt: now, lastIn: null, muted: false, missed: 0, rtts: [],
      });
      ws.on('error', () => ws.terminate());
      ws.on('pong', () => onPong(ws));
      ping(ws);
      ws.on('message', (data, isBinary) => onMessage(ws, data, isBinary));
      ws.on('close', (code) => {
        const n = perIp.get(ip) - 1;
        if (n) perIp.set(ip, n);
        else perIp.delete(ip);
        onClose(ws, code);
      });
    });
  });

  const pinger = setInterval(() => {
    for (const ws of wss.clients) {
      // waiting for friends is not idling; the lobby has its own expiry
      if (ws.room?.priv && ws.room.phase === PHASE.LOBBY) ws.actedAt = performance.now();
      if (ws.room && performance.now() - ws.actedAt > idleMs) kickIdle(ws);
      else if (ws.missed >= MAX_MISSED) ws.terminate();
      else ping(ws);
    }
    const now = performance.now();
    for (const map of [badCodes, opens]) for (const [ip, { since }] of map) if (now - since > WINDOW_MS) map.delete(ip);
  }, pingMs);

  let due = performance.now() + TICK_MS;
  let timer;
  function loop() {
    const now = performance.now();
    if (now - due > TICK_MS * MAX_CATCH_UP) due = now;
    for (; due <= now; due += TICK_MS) {
      for (const room of rooms.values()) {
        const before = room.phase;
        guard(room, () => room.step());
        if (before === PHASE.PLAY && room.phase === PHASE.RESULTS) console.log(`round over: ${room.playerCount} connected, ${rooms.size} rooms open`);
        if (room.expired) expire(room);
      }
    }
    hushMute(now);
    timer = setTimeout(loop, Math.max(0, due - performance.now()));
  }

  loop();

  return {
    rooms,
    close() {
      clearInterval(pinger);
      clearTimeout(timer);
      for (const ws of seats.values()) clearTimeout(ws.hold);
      for (const ws of wss.clients) ws.removeAllListeners('close').terminate();
    },
  };
}

/** Whole game in one process: static files plus sockets. */
export async function start(port, opts) {
  const server = createServer(serveStatic);
  const game = attach(server, opts);
  await new Promise((ok, fail) => server.once('error', fail).listen(port, ok));
  return {
    port: server.address().port,
    rooms: game.rooms,
    close() {
      game.close();
      server.closeAllConnections();
      return new Promise((done) => server.close(done));
    },
  };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  const { port } = await start(Number(process.env.PORT ?? 3333));
  console.log(`http://localhost:${port}`);
}
