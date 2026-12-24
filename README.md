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

## Architecture

One Node process runs every match and serves the page. The browser draws the plaza and sends what the player wants to do. The server decides what happens.

```mermaid
flowchart LR
  subgraph Browser
    input[input.js] --> main[main.js]
    main --> net["net.js<br>prediction, reconnect"]
    main --> view[scene, pigeons, fx, hud, audio]
  end
  subgraph Server
    index[index.js<br>sockets, rooms, limits] --> room["room.js<br>match rules"]
    room <--> brains["brains.js<br>mobs and bots"]
  end
  net -- "intentions (JSON)" --> index
  index -- "20 frames/s (binary) + events (JSON)" --> net
  shared["shared/<br>movement, hit test, wire format, constants"]
  net -.-> shared
  room -.-> shared
```

**The match.** `server/room.js` holds all the rules and steps 20 times per second. It has no clock, socket or timer of its own, so the tests and the simulator can step whole matches by hand.

**Movement.** Clients send a direction and a gait, never a position. The server and the browser call the same `stepBody` in `shared/step.js`. Your own pigeon is predicted locally, so it reacts at once and is nudged toward the server's answer. The others are drawn 100 ms in the past, between two known frames.

**Hiding in the data.** Every tick, every player gets the same bytes: position, heading, thinness and a few flags for each pigeon. Nothing in them tells a hidden hunter from an ordinary pigeon, so reading the traffic doesn't help the living. A test swaps the labels and compares the bytes. The dead are told who the remaining hunters are, so they can follow their friends.

**Mobs and bots.** Both are small decision makers in `server/brains.js`. They see only that public view and never learn who is human.

**Shooting.** The server rewinds the other pigeons to where the shooter saw them, up to 250 ms of delay, and tests the shot there.

**Dropped connections.** A player belongs to the room, not to a socket. If the connection drops, a mob brain walks the pigeon for up to 8 seconds, so standing still doesn't give the player away. A new socket can take the seat back in that time. After that, a bot plays on.

**The browser side** is Three.js and plain ES modules, with no bundler or framework.

| Path | What |
|---|---|
| `shared/` | constants, wire format, movement and hit test, used on both sides |
| `server/` | match rules, brains, sockets |
| `public/` | the page and the client modules |
| `test/` | tests and the match simulator |

[docs/SPEC.md](docs/SPEC.md) has the full rules and the wire protocol. [AGENTS.md](AGENTS.md) has the conventions for changing the code.

## License

The code is under the [MIT license](LICENSE). The plaza billboards are jokes, except one: Memoot is a real study app. Its name, logo and mascot (`public/img/memoot/`) belong to it and are not covered by the license.
