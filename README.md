# Pombo

An online game about pretending to be a pigeon.

Eight hunters share a plaza with sixty ordinary pigeons. Everyone looks the same. You have three minutes to work out which pigeons are people, shoot them, and avoid being worked out yourself.

**Play:** https://pigeongame-two.vercel.app

![The plaza](public/img/og.jpg)

## How it plays

- Walk, peck and coo like the other pigeons. Running and staring get you noticed.
- Drawing the gun shows everyone what you are. Shooting scares off every pigeon nearby, which leaves you standing alone.
- Shoot an ordinary pigeon and you wear its bread around your neck for 15 seconds.
- You have to eat. A hungry pigeon can't shoot, gets thinner, and dies 40 seconds later. So do the others, so the crowd you hide in keeps shrinking.
- The last hunter alive wins. If time runs out, the living hunter with the most kills does.

Bots fill the empty seats, and you find out who they were at the end.

| | Keyboard and mouse | Touch |
|---|---|---|
| Walk / run | `WASD` / hold `Shift` | left thumb / drag it far out |
| Look | mouse or `←` `→` | right thumb |
| Peck, coo | `E`, `Q` | buttons |
| Draw or hide the gun | `Space` | button |
| Shoot | click or `Enter` | hold to aim, release to fire |
| Find yourself | `Tab` | |

The game picks Portuguese or English from the browser. The menu has a switch.

## Run it

Needs Node 22 or newer.

```sh
npm install
npm start        # http://localhost:3333
npm test
npm run sim 40   # 40 bot matches without a browser, prints balance numbers
```

Phones on the same network can join at `http://<your-ip>:3333`. The screen stays awake only over HTTPS, because browsers require it.

## How it works

`server/room.js` runs a whole match at 20 ticks per second and has no clock, socket or timer of its own, so tests and the simulator can step it by hand. Clients send intentions and never positions. Movement lives in `shared/step.js`; the server, the bots and the browser's prediction all call the same function.

Every tick, every player gets the same bytes: position, heading, thinness and a few flags for each pigeon. Nothing in them tells a hidden hunter from an ordinary pigeon, so reading the traffic doesn't help. Bots get that same public view.

Shots are judged against what the shooter saw, up to 250 ms back.

The browser side is Three.js and plain ES modules, with no bundler. [docs/SPEC.md](docs/SPEC.md) has the full rules and the wire protocol, and [AGENTS.md](AGENTS.md) the conventions for changing the code.

## Deploy

On your own machine, `npm start` serves everything on `PORT` (3333). Behind a reverse proxy, set `TRUST_PROXY=1` and have the proxy pass WebSocket upgrades, keep the original `Host` and set `X-Real-IP` itself. Don't expose the Node port in that setup, or clients can fake the header. `MAX_ROOMS` (100), `MAX_CONN_PER_IP` (20) and `MAX_ROOMS_PER_IP` (5) change the limits. On an Apple M3 Max, one process ran 100 full rooms (800 players) on about a third of a core, with 300 MB of memory and 75 Mbit/s going out.

On Vercel, run `vercel link` once, then `vercel deploy --prod`. `npm run build` writes the static files to `dist/`, and `api/ws.js` serves the WebSocket. `vercel.json` pins the server to São Paulo (`gru1`); change that if your players are elsewhere.

What to know about running it there:

- Vercel closes a socket after 300 seconds. The client opens a new one at 240 and takes its seat over without leaving the match.
- Rooms live in the memory of one function instance, and Vercel often runs several, even with a few players. Room links retry up to 16 times to reach the right one. Two strangers who press Play at the same moment can land in different rooms.
- A new deployment ends the matches being played, because the new instance doesn't know them. Deploy when nobody is playing.
- The Hobby plan's 10 GB of monthly origin transfer covers roughly 280 player-hours.

## Assets

The plaza billboards are jokes, except one. Memoot is a real study app, and its name, logo and mascot (`public/img/memoot/`) belong to it.
