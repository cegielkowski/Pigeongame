# Working on Pombo

Social stealth game: hunters hide among pigeons. Read [docs/SPEC.md](docs/SPEC.md) for rules, wire format and module interfaces before changing behavior.

## Commands

```sh
npm start                  # http://localhost:3333
npm test                   # all tests, about 15 s
npm run sim 40             # balance numbers; modes: passive, active, full
npm run build              # static files into dist/, as Vercel does
```

There is no linter and no bundler; the build only copies files and minifies Three.js. The browser loads `public/js` and `shared` as they are.

Pushing to `main` deploys, and a deployment ends matches in progress. Browsers cache `/vendor/` for a day, so change the path there when you upgrade Three.js or Rive.

## Layout

| Path | What |
|---|---|
| `shared/` | constants, wire format, movement and hit test. Runs in Node and in the browser |
| `server/room.js` | match rules. No timers, clock or sockets inside |
| `server/brains.js` | mob and bot behavior |
| `server/index.js` | sockets, rooms, limits, static files |
| `api/ws.js`, `scripts/build.js`, `vercel.json` | Vercel entry points |
| `public/js/` | client: `main` wires it, `net` sockets and prediction, `scene`, `pigeons` and `fx` graphics, `hud`, `input`, `audio` |

## Rules that must hold

1. **A hidden hunter is indistinguishable from a mob**, on the wire and on screen, until it draws. Any new flag, message, timing, animation or sound must be the same for both. A test swaps the labels and compares bytes.
2. **Bots get only the public view.** Never pass a brain who is human, bot or mob.
3. **All movement goes through `stepBody`**, and all shots through `hitScan`. The client uses both, so changing one side alone desyncs it.
4. **Numbers live in `shared/constants.js`.** After changing one, run `npm run sim 40 full` before and after and compare.
5. **Every visible string goes through `t()`** in `public/js/i18n.js`. The Portuguese text is the key; add the English next to it. A test fails on missing ones.
6. A socket can be replaced mid-match (`resume`). Keep per-player state on the room's player, not on the socket.

## Code style

- English code, comments and commits.
- Look for an existing function before writing one. No new dependency for a few lines.
- No comments by default. When a reason isn't visible in the code, one short line saying why.
- New logic comes with a test in `test/`.
- Client changes need a look in a real browser, at desktop size and at phone size.
- No AI attribution in commits, pull requests or code.
