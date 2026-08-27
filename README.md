# Tadpole Dungeon

A peer-to-peer multiplayer snake game set in a randomly generated dungeon. No
game server, no build step — just static files and [PeerJS](https://peerjs.com)
for WebRTC data channels.

**Play:** https://sburrell23.github.io/Tadpole-Dungeon/

## How it plays

You are a tadpole that never stops swimming. Steer with the **arrow keys** or
**WASD** (swipe or use the on-screen pad on touch devices).

You steer with the most recently pressed key you are still holding. Hold Up,
press Left, and you turn left; let go of Left while Up is still down and you go
straight back to Up without having to press it again. Steering is queued a
couple of ticks deep, so a tap too quick to survive a single tick still turns
you.

- Eat a **fly** and you grow **three** segments longer. Three flies are on the
  map at all times; the minimap marks their rooms with a star.
- **Walls, rocks and tails kill you** — your own tail included.
- Two tadpoles that meet **head-on both pop**.
- Somebody swimming into *your* tail is worth **300 points and 5 segments**.
- **Portals** come in two pairs per map and fling you to the far side of the
  dungeon. The minimap marks their rooms with a swirl in the pair's colour.
- Death wipes your score, with a pop you can see from across the room. You
  respawn a few seconds later starting from zero, always with at least 15 clear
  tiles ahead of you so you never appear facing a rock.

The world steps one whole tile at a time, but the drawing does not: each
segment slides from where it was to where it is now across the tick, so a
tadpole reads as swimming rather than blinking between squares. That is purely
cosmetic — collisions and scoring still happen on whole tiles, so what you see
never disagrees with what the host decides.

The dungeon is a lattice of rooms with gaps in it, dug fresh every time a new
host takes over. Every room that exists is reachable from every other one, and
you only ever see the room you are in, Binding-of-Isaac style. Your tail keeps
occupying the rooms behind you even when you cannot see it, so a long tadpole
is a hazard several rooms wide.

### Scoring

```
score = 50 per fly eaten
      +  1 per second spent alive in the pond
      + 300 per tadpole killed by your tail
```

Score counts flies rather than segments, so how fast tadpoles grow can be tuned
without quietly changing what a fly is worth on the leaderboard.

Score belongs to your current life only — dying resets you to zero, so a long
survivor at the top of the leaderboard has genuinely stayed alive.

### Look and feel

The game wears **"Silt & Lantern"**, direction 1A from the
[Tadpole Depths colour & type study](https://claude.ai/design/p/9f9c1fa9-643f-4238-a19e-15ced8ddfe3f):
Baloo 2 over Nunito Sans on muted blue-green — `#0E2A2E`, `#12403C`, `#2E6B5E`,
`#7FB08A`, `#E8DCC0`.

Lantern amber `#D98E4A` is the palette's only warm note, so the game spends it
the way the study prescribes — on things you act on. Flies wear it, and so do
the primary button and the host badge. Nothing decorative is allowed to use it.
Hazard marks use a darkened cousin, `#B5603F`, so a rock reads as dangerous
without competing with the objective.

### Audio

The background track loops from `assets/`, and the effects (eating, dying,
portals, kills) are synthesised at runtime with the Web Audio API rather than
shipped as files. Both have their own volume slider in an Audio panel you can open from the
lobby or from the status line in game, and the settings persist. Browsers only allow audio to start inside a user gesture, so
playback begins when you hit **Enter the Pond**.

## How the networking works

The first player to load the page claims a fixed PeerJS id and becomes the
**host**; everybody else fails to claim it and connects to whoever holds it.
The host owns the only authoritative copy of the world: it runs the simulation
on a fixed tick, and clients do nothing but send their steering input and draw
the state that comes back. The map itself is never transmitted — only its seed
is, and every peer regenerates an identical dungeon from it.

The host is marked on the leaderboard.

### When the host leaves

WebRTC does not reliably report a peer that vanishes, so clients also watch for
the state stream going quiet. When the host is gone, every remaining client runs
the same deterministic election — hashing the last roster they all saw against
the last tick number — so they independently agree on the same winner without
needing to negotiate. The winner claims the host id, digs a fresh dungeon, and
everyone else reconnects to it. Scores carry across the handover.

## Running locally

Any static file server will do — ES modules will not load over `file://`.

```bash
python -m http.server 8231
```

Then open http://localhost:8231 in two or more tabs. Each tab is a separate
player, which is also the easiest way to test host migration: close the tab
that shows the `HOST` badge and watch another take over.

## Layout

| Path | What it does |
| --- | --- |
| `js/config.js` | All the tuning constants in one place |
| `js/map.js` | Seeded dungeon generation — rooms, doors, obstacles, portals |
| `js/game.js` | The authoritative simulation: movement, collisions, scoring |
| `js/net.js` | PeerJS plumbing, heartbeats, host election |
| `js/interp.js` | Slides tadpoles between ticks so movement looks smooth |
| `js/render.js` | Canvas drawing for the room view and the minimap |
| `js/audio.js` | Looping music plus runtime-synthesised chip sounds |
| `js/main.js` | Lobby, input, host tick loop, leaderboard |

## Deployment

Pushing to `main` publishes the site to GitHub Pages via
`.github/workflows/deploy.yml`. There is nothing to build — the repository root
is uploaded as-is.
