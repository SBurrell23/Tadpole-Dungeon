import {
  ROOM_W, ROOM_H, FLY_COUNT, START_LEN, RESPAWN_MS, GROWTH_POINTS, KILL_POINTS,
  SPAWN_CLEARANCE, MAX_QUEUED_INPUTS, GROW_PER_FLY, GROW_PER_KILL
} from './config.js';
import {
  generateDungeon, DIR_VEC, DIR_LIST, OPP, T_WALL, T_OBST, T_PORTAL
} from './map.js';

const key = (g) => g.r + ',' + g.x + ',' + g.y;

/**
 * The whole game world. Only the host ever calls step(); clients build one of
 * these purely to hold the dungeon (rebuilt from the seed) for rendering.
 */
export class Game {
  constructor(seed) {
    this.snakes = new Map();
    this.reset(seed);
  }

  reset(seed) {
    this.seed = seed >>> 0;
    this._reserved = new Set();
    this.dungeon = generateDungeon(this.seed);
    this.tick = 0;
    this.flies = [];
    const now = Date.now();
    for (const s of this.snakes.values()) {
      s.deaths = 0;
      s.kills = 0;
      s.killPoints = 0;
      s.fliesEaten = 0;
      s.alive = false;
      s.segs = [];
      s.deadUntil = now;
    }
    this.topUpFlies();
  }

  /**
   * Idempotent: clients re-send their join as a heartbeat, so a repeat call
   * must not hand them a free respawn.
   */
  addPlayer(id, name, color) {
    let s = this.snakes.get(id);
    if (s) {
      s.name = name;
      s.color = color;
      return s;
    }
    s = {
      id, name, color,
      segs: [], dir: 'e', inputs: [],
      len: START_LEN, alive: false,
      deaths: 0, kills: 0, killPoints: 0, fliesEaten: 0,
      spawnAt: Date.now(), deadUntil: 0
    };
    this.snakes.set(id, s);
    this.spawn(s, Date.now());
    return s;
  }

  removePlayer(id) {
    this.snakes.delete(id);
  }

  /**
   * Steering is queued rather than overwritten. A tick is 87ms, so a quick tap
   * can easily be pressed and released inside one tick; with a single slot the
   * release would overwrite the press and the turn would never happen. Two
   * slots is enough to keep a tap honest while bounding the input lag.
   */
  setDir(id, dir) {
    const s = this.snakes.get(id);
    if (!s || !s.alive || !DIR_LIST.includes(dir)) return;
    // judge the new input against where the tadpole will be pointing once
    // everything already queued has been applied
    const last = s.inputs.length ? s.inputs[s.inputs.length - 1] : s.dir;
    if (dir === last || dir === OPP[last]) return; // no-op, and no reversing
    s.inputs.push(dir);
    if (s.inputs.length > MAX_QUEUED_INPUTS) s.inputs.shift();
  }

  /**
   * Score is earned per life and lost entirely on death. It counts flies
   * rather than segments, so how fast a tadpole grows can be tuned without
   * changing what the leaderboard says a fly is worth.
   */
  score(s, now) {
    if (!s.alive) return 0;
    const secs = Math.max(0, Math.floor((now - s.spawnAt) / 1000));
    return s.fliesEaten * GROWTH_POINTS + secs + s.killPoints;
  }

  occupied() {
    const set = new Set();
    for (const s of this.snakes.values()) {
      if (!s.alive) continue;
      for (const g of s.segs) set.add(key(g));
    }
    for (const f of this.flies) set.add(key(f));
    return set;
  }

  randomFreeTile(occ) {
    const rooms = this.dungeon.roomList;
    if (!rooms.length) return null;
    for (let i = 0; i < 500; i++) {
      const room = rooms[(Math.random() * rooms.length) | 0];
      const x = 2 + ((Math.random() * (ROOM_W - 4)) | 0);
      const y = 2 + ((Math.random() * (ROOM_H - 4)) | 0);
      if (room.tiles[y * ROOM_W + x] !== 0) continue;
      const g = { r: room.index, x, y };
      if (occ && occ.has(key(g))) continue;
      return g;
    }
    return null;
  }

  spawnFly() {
    const g = this.randomFreeTile(this.occupied());
    if (!g) return false;
    this.flies.push(g);
    return true;
  }

  /** Hold the map at exactly FLY_COUNT flies. */
  topUpFlies() {
    while (this.flies.length > FLY_COUNT) this.flies.pop();
    while (this.flies.length < FLY_COUNT) {
      if (!this.spawnFly()) break;
    }
  }

  /**
   * Look for somewhere to drop a tadpole: room for its body behind it and
   * `clearance` empty tiles straight ahead, free of rock, wall and everybody
   * else. Returns null if nowhere suitable turned up.
   */
  _findSpawn(occ, clearance) {
    for (let attempt = 0; attempt < 400; attempt++) {
      const head = this.randomFreeTile(occ);
      if (!head) return null;
      const dir = DIR_LIST[(Math.random() * 4) | 0];
      const back = DIR_VEC[OPP[dir]];
      const segs = [head];
      let ok = true;

      for (let i = 1; i < START_LEN; i++) {
        const g = { r: head.r, x: head.x + back.dx * i, y: head.y + back.dy * i };
        if (this.dungeon.tile(g.r, g.x, g.y) !== 0 || occ.has(key(g))) { ok = false; break; }
        segs.push(g);
      }

      // tile() reports out-of-room as wall, so this also keeps the run inside
      const fwd = DIR_VEC[dir];
      for (let i = 1; i <= clearance && ok; i++) {
        const g = { r: head.r, x: head.x + fwd.dx * i, y: head.y + fwd.dy * i };
        const t = this.dungeon.tile(g.r, g.x, g.y);
        if (t === T_WALL || t === T_OBST || occ.has(key(g))) ok = false;
      }
      if (ok) return { segs, dir };
    }
    return null;
  }

  /**
   * Spawns claim their body *and* the clear run in front of them until the
   * next tick, so two tadpoles appearing at the same moment — respawning
   * together or joining together — cannot land in each other's way.
   */
  spawn(s, now) {
    const occ = this.occupied();
    for (const k of this._reserved) occ.add(k);
    // Full clearance is the goal; a cramped pond falls back to something
    // smaller rather than leaving somebody dead forever.
    const placed = this._findSpawn(occ, SPAWN_CLEARANCE)
      || this._findSpawn(occ, Math.floor(SPAWN_CLEARANCE / 3));
    if (!placed) { s.deadUntil = now + 500; return; }
    for (const g of placed.segs) this._reserved.add(key(g));
    const fwd = DIR_VEC[placed.dir];
    const head = placed.segs[0];
    for (let i = 1; i <= SPAWN_CLEARANCE; i++) {
      this._reserved.add(key({ r: head.r, x: head.x + fwd.dx * i, y: head.y + fwd.dy * i }));
    }
    s.segs = placed.segs;
    s.dir = placed.dir;
    s.inputs = []; // steering from a previous life must not carry over
    s.len = START_LEN;
    s.alive = true;
    s.spawnAt = now;
    s.killPoints = 0;  // a fresh life starts from nothing
    s.fliesEaten = 0;
  }

  kill(s, now) {
    if (!s || !s.alive) return;
    s.alive = false;
    s.segs = [];
    s.deaths++;
    s.deadUntil = now + RESPAWN_MS;
  }

  /** Where the head lands next tick, or null if that step is fatal. */
  advance(s) {
    const v = DIR_VEC[s.dir];
    const head = s.segs[0];
    let nr = head.r;
    let nx = head.x + v.dx;
    let ny = head.y + v.dy;

    if (nx < 0 || ny < 0 || nx >= ROOM_W || ny >= ROOM_H) {
      const nb = this.dungeon.neighbor(head.r, s.dir);
      if (nb == null) return null; // stepped through a sealed wall
      nr = nb;
      if (nx < 0) nx = ROOM_W - 1; else if (nx >= ROOM_W) nx = 0;
      if (ny < 0) ny = ROOM_H - 1; else if (ny >= ROOM_H) ny = 0;
    }

    const t = this.dungeon.tile(nr, nx, ny);
    if (t === T_WALL || t === T_OBST) return null;
    if (t === T_PORTAL) {
      const exit = this.dungeon.portalAt(nr, nx, ny);
      if (exit) return { r: exit.r, x: exit.x, y: exit.y };
    }
    return { r: nr, x: nx, y: ny };
  }

  step(now) {
    this.tick++;
    this._reserved.clear(); // last tick's spawn corridors are free again
    const doomed = new Set();
    const heads = new Map();

    for (const s of this.snakes.values()) {
      if (!s.alive) continue;
      if (s.inputs.length) {
        const want = s.inputs.shift();
        if (want !== OPP[s.dir]) s.dir = want;
      }
      const h = this.advance(s);
      if (!h) doomed.add(s.id);
      else heads.set(s.id, h);
    }

    for (const s of this.snakes.values()) {
      if (!s.alive || doomed.has(s.id)) continue;
      const h = heads.get(s.id);
      const fi = this.flies.findIndex((f) => f.r === h.r && f.x === h.x && f.y === h.y);
      if (fi >= 0) {
        this.flies.splice(fi, 1);
        s.len += GROW_PER_FLY;
        s.fliesEaten++;
        this.spawnFly();
      }
      s.segs.unshift(h);
      while (s.segs.length > s.len) s.segs.pop();
    }

    // Everything moved simultaneously, so collisions resolve on the new board:
    // head-on hits kill both tadpoles, and any tail (yours included) is fatal.
    const occ = new Map();
    for (const s of this.snakes.values()) {
      if (!s.alive || doomed.has(s.id)) continue;
      for (let i = 0; i < s.segs.length; i++) {
        const k = key(s.segs[i]);
        let list = occ.get(k);
        if (!list) { list = []; occ.set(k, list); }
        list.push({ id: s.id, i });
      }
    }
    const credits = [];
    for (const s of this.snakes.values()) {
      if (!s.alive || doomed.has(s.id)) continue;
      const list = occ.get(key(s.segs[0])) || [];
      const hit = list.filter((e) => e.id !== s.id || e.i > 0);
      if (!hit.length) continue;
      doomed.add(s.id);
      // Swimming into somebody else's tail pays that somebody. Head-on hits
      // (their segment 0) and your own tail pay nobody.
      const killer = hit.find((e) => e.id !== s.id && e.i > 0);
      if (killer) credits.push(killer.id);
    }

    for (const id of doomed) this.kill(this.snakes.get(id), now);
    for (const id of credits) {
      const killer = this.snakes.get(id);
      if (killer && killer.alive) { // no reward if you died in the same tick
        killer.kills++;
        killer.killPoints += KILL_POINTS;
        killer.len += GROW_PER_KILL;
      }
    }
    for (const s of this.snakes.values()) {
      if (!s.alive && now >= s.deadUntil) this.spawn(s, now);
    }
    this.topUpFlies();
  }

  /** Compact wire format: segments flattened into a plain number array. */
  serialize(now, hostId) {
    const snakes = [];
    for (const s of this.snakes.values()) {
      const sg = new Array(s.segs.length * 3);
      for (let i = 0; i < s.segs.length; i++) {
        sg[i * 3] = s.segs[i].r;
        sg[i * 3 + 1] = s.segs[i].x;
        sg[i * 3 + 2] = s.segs[i].y;
      }
      snakes.push({
        id: s.id, n: s.name, c: s.color, sg,
        d: s.dir, a: s.alive, l: s.len,
        sc: this.score(s, now),
        tp: s.alive ? now - s.spawnAt : 0,
        dt: s.deaths,
        k: s.kills,
        fe: s.fliesEaten
      });
    }
    const flies = this.flies.map((f) => [f.r, f.x, f.y]);
    return { t: 'state', tick: this.tick, seed: this.seed, host: hostId, snakes, flies };
  }
}

/** Turn wire snakes back into something the renderer likes. */
export function inflate(state) {
  return state.snakes.map((s) => {
    const segs = [];
    for (let i = 0; i < s.sg.length; i += 3) {
      segs.push({ r: s.sg[i], x: s.sg[i + 1], y: s.sg[i + 2] });
    }
    return {
      id: s.id, name: s.n, color: s.c, dir: s.d, alive: s.a,
      len: s.l, score: s.sc, timeInPond: s.tp, deaths: s.dt, kills: s.k,
      fliesEaten: s.fe, segs
    };
  });
}
