# Pombo: rules and protocol

Online browser social-stealth game. Times Square, 7am, just after rain. ~68 pigeons; 8 are hunters
(humans, topped up with bots), the rest are mobs. Hunters hide a gun. Kill hunters, not pigeons. 3 minutes.
UI languages: Brazilian Portuguese and English (`public/js/i18n.js`). Code: English.

**Golden rule: until a hunter draws, nothing on the wire or on screen separates it from a mob.**

## Stack
Node, `ws`, Three.js, Rive (billboard mascot only), plain ES modules, no bundler.
index.html has an import map: `three` -> `/vendor/three/three.module.js`. `server/index.js` maps `/vendor/three/` to
`node_modules/three/build/`, `/vendor/rive/` to `node_modules/@rive-app/canvas-lite/`, `/shared/` to `shared/`, `/` to `public/`.
`scripts/build.js` lays the same URLs out in `dist/` for the CDN.

## Rules (numbers live in shared/constants.js)
- Every pigeon moves only through `stepBody(body, intent)`. Yaw 0 = +z, PI/2 = +x. Ground is x/z, y up, metres.
- All pigeons spawn on the same tick. Ids: random u8 permutation per round, no order correlation. Plumage random for all.
- Guns locked for LOCK_SEC. Draw: GUN flag on at once, can fire after DRAW_SEC. No running or pecking while out.
  After firing: cannot holster for LOCKED_OUT_SEC, then HOLSTER_SEC to put away. RELOAD_SEC between shots.
- Shot: hitscan along the yaw the client sends, RANGE (whole plaza; bots hold fire past BOT_RANGE), blocked by tall obstacles. It leaves only once the body faces the aim (FACE_RAD), within FACE_TICKS. First body within CORE_R dies, else first within HIT_R,
  mob included. Targets are rewound 2 ticks (client interpolation) plus the shooter's RTT, capped at 250 ms.
- Noise: mobs within SCARE_R run away for ~SCARE_SEC, the others freeze ~1 s and look. Shooter is left alone in a circle.
- Killing a mob: bread collar (BREAD flag) for BREAD_SEC, visible to everyone. Only penalty.
- Death is public and truthful: everyone learns whether it was a hunter, and that dead hunter's name.
- Hunger: every pigeon has the same timer; eating a crumb resets it. Past PHASES[].hunger it growls (GROWL flag
  GROWL_SEC every GROWL_EVERY). Mobs use the same rule. A starving hunter can draw but
  cannot fire until it eats (gun out blocks pecking, so holster first). Crumbs live in zones that move every ZONE_SEC; an eaten crumb is replaced in its zone.
- Held peck: random gap between pecks and a longer pause every few, or holding E outs a human.
- Peck eats the nearest crumb within PECK_REACH. Pecking nothing is allowed.
- Starving pigeons get thinner (`thin`, public, same rule for all). STARVE_SEC without food after hunger hits 1: skeleton, dead, hunters too.
  DOOMED mobs stop eating one by one inside FAST_SEC, so the crowd starves away. Hunters dead of hunger give nobody a kill.
- Win: last hunter alive, immediately. At time-up: most real kills among the living; tie: fewer mobs killed, then
  earliest last kill. All living at zero kills: nobody wins, "Os pombos venceram".
- Lost socket: the seat waits 8 s for a `resume` while a mob brain moves the body. After that, or on a clean leave, a bot plays the seat to the end. No public notice.
- A player who sends nothing for 400 s, or only stand-still messages, is removed. Waiting in a private lobby doesn't count.
- No connected human alive: the round ends after BOTS_ONLY_SEC.
- Public matchmaking: join a public room in lobby, else create one. Lobby lasts LOBBY_SEC, then bots fill the seats.
  Private room (`?sala=code`): starts when anyone sends `start`; joiners mid-round watch until the next round.
- After results, the room returns to lobby with whoever stayed. A dead player can leave for a new room at once.

## Wire
Binary frame every tick, always complete, sorted by id, same bytes to every client: shared/protocol.js.

Client -> server (JSON):
`{t:'join',name,room?:string,create?:bool,probe?:bool}` (create = new private room; probe = on Vercel, answer `retry` instead of opening a public room) · `{t:'in',d,g,aim,peck}` on change (d -1..31, g 0..2,
aim yaw, peck held) · `{t:'coo'}` · `{t:'gun',on}` · `{t:'fire',aim}` · `{t:'start'}` · `{t:'bet',id}` · `{t:'next'}` (leave for a new public room) ·
`{t:'resume',token}` (new socket takes over the seat, even while the old one is open) · `{t:'bye'}` (leave now)

Server -> client (JSON):
- `{t:'lobby',room,priv,names:[...],startsIn:sec|null,max}` on every change
- `{t:'round',at:startTick,you:id|null,looks:[[id,plumage]...],crumbs:[[cid,x,z]...],hunters:n}` you is null for a watcher
- `{t:'seat',token,ttl?}` after `join` or `resume`; with `ttl`, open a new socket and `resume` within that many seconds
- a `round` with `resume:true` is a refresh for a swapped socket; it is a new round only if `at` changed. During results the `end` is sent again after it
- `{t:'crumbs',add:[[cid,x,z]],del:[cid]}`
- `{t:'shot',id,x,z,yaw,len,hit:id|-1}` public
- `{t:'die',id,real,name?,starved?,left}` public
- `{t:'you',hunger:0..1,gun:'hidden'|'drawing'|'ready'|'spent'|'holstering',reload:0..1,kills,innocents,bread:sec,starve:sec}` private, on change, at most 5/s
- `{t:'whiz',yaw}` private, a shot passed within WHIZ_DIST
- `{t:'dead',by:id,killer:name,x,z,left,names:[[id,name]]}` private; names of the living hunters, bots unmarked, so the dead can follow them.
  Sent again on `resume`.
  Hunger: `starved:true` instead of `by,killer,x,z`.
  Someone who only joined to watch gets no names: it could be a player's second tab
- `{t:'end',reason:'last'|'time'|'none',winner:index|-1,you:index|-1,betWon?:bool,players:[{id,name,bot,kills,innocents,shots,survived,place,alive,starved,title,crumbs}],near:{name,sec,dist}|null}`
  near: the hunter who stayed closest to you longest without either shooting the other
- `{t:'err',msg,retry?}` `retry`: another instance may hold the room, ask again; else the client returns to the menu; late bets are dropped silently
- `you.hunger` 1 = starving, cannot fire, `you.reload` = fraction left (0 = ready)

Titles (server assigns one each; the pt-BR name is the wire key and the i18n key): Rei da Praça (winner), Inimigo do Milho (most mobs killed, >=2), Sangue-Frio (100% accuracy, >=2 kills),
Pombo Exemplar (survived, zero shots), Boca Nervosa (most coos), Barriga Cheia (most crumbs), Primeira Pena (first to die), Mira de Estagiário (>=2 shots, 0 real kills), Figurante (fallback).

## Module interfaces
```
server/room.js    createRoom({ rng, brains, priv, code, send(playerKey, objOrArrayBuffer) }) ->
                  { join(key, name), leave(key), handle(key, msg, rttSec), step(), phase, playerCount, joinable, empty, expired, priv, code,
                    away(key) a mob brain moves a lost player's body, back(key) undoes it, move(oldKey, newKey) same player on a new socket }
                  No timers, clocks or sockets inside. rng: () => [0,1).
server/brains.js  createMobBrain(rng) / createBotBrain(rng) -> { think(self, world) -> action }
  self:   { id, x, z, yaw, hunger 0..1, gun state, reload, bread, kills }
  world:  { t: secs since round start, timeLeft, locked: bool,
            pigeons: [{ id, x, z, yaw, flags, thin }] public view only, last tick's frame,
            crumbs: [{ id, x, z }], shots: [public shot events since last think], deaths: [public die events] }
  action: { d, g, aim, peck, coo?, gun?: bool, fire?: yaw }
  A brain never receives who is human, a bot or a mob.
public/js/scene.js    createScene(canvas, { reducedMotion }) -> { renderer, scene, camera, resize(), update(dt, t) }
public/js/i18n.js     t(key, vars), lang, setLang(lang), translatePage()
public/js/device.js   buzz(pattern), fullscreen() from a tap on touch, keepAwake(yes)
public/js/memoot.js   live Memoot billboard (Rive mascot from /vendor/rive, drawn to the board texture at 24 fps only while in view) and LED ticker
public/js/pigeons.js  createFlock(scene) -> { setLooks(looks), update(list, dt, t), remove(id), starve(id), setSelf(id|null), setCrumbs(map), reveal(ids, hats), clear() }
                      list: [{ id, x, z, yaw, flags, thin }] already interpolated
public/js/fx.js       createFx(scene, camera, { reducedMotion }) -> { shot({x,z,yaw,len}), burst(x,z,{gold}), shake(k), update(dt) }
```

## Look
Morning after rain, printed-poster feel, flat shapes, bold and funny; not generic neon purple. Asphalt #2B2F33, concrete #B9B4A7, cream #F3E9D2,
taxi yellow #F5B700, sign red #D7352B, neck green #2F7F6F. Billboards parody Brazilian ads ("MILHO PREMIUM"); no real brands. Red means danger.
Type: Bowlby One for titles, Archivo for the rest. Chubby pigeons with a head bob.
