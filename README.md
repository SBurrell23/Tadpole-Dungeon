# Tadpole Dungeon

A peer-to-peer multiplayer snake game set in a randomly generated dungeon. No
game server, no build step — just static files and [PeerJS](https://peerjs.com)
for WebRTC data channels.

**Play:** https://sburrell23.github.io/Tadpole-Dungeon/

## How it plays

You are a tadpole that never stops swimming. Steer with the **arrow keys** or
**WASD** (swipe or use the on-screen pad on touch devices).

- Eat a **fly** and you grow one segment longer. Three flies are on the map at
  all times; the minimap shows which rooms they are in.
- **Walls, spikes and tails kill you** — your own tail included.
- Two tadpoles that meet **head-on both pop**.
- **Portals** come in two pairs per map and fling you to the far side of the
  dungeon.
- Death costs you nothing but momentum: you respawn a few seconds later with
  your score banked.

The dungeon is a lattice of rooms with gaps in it, dug fresh every time a new
host takes over. Every room that exists is reachable from every other one, and
you only ever see the room you are in, Binding-of-Isaac style. Your tail keeps
occupying the rooms behind you even when you cannot see it, so a long tadpole
is a hazard several rooms wide.

### Scoring

```
score = 50 per fly eaten + 1 per second spent alive in the pond
```

Score is banked when you die, so the leaderboard shows your running total for
the session rather than just your current run.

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
| `js/render.js` | Canvas drawing for the room view and the minimap |
| `js/main.js` | Lobby, input, host tick loop, leaderboard |

## Deployment

Pushing to `main` publishes the site to GitHub Pages via
`.github/workflows/deploy.yml`. There is nothing to build — the repository root
is uploaded as-is.
