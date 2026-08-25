import {
  GRID_W, GRID_H, ROOM_W, ROOM_H,
  DOOR_MIN, DOOR_MAX, CROSS_MIN, CROSS_MAX, PORTAL_PAIRS,
  PORTAL_CLEAR, DOOR_APRON, MIN_ROOMS, MAX_ROOMS
} from './config.js';
import { mulberry32 } from './rng.js';

export const T_FLOOR = 0;
export const T_WALL = 1;
export const T_OBST = 2;
export const T_PORTAL = 3;

export const DIR_LIST = ['n', 's', 'e', 'w'];
export const DIR_VEC = {
  n: { dx: 0, dy: -1 },
  s: { dx: 0, dy: 1 },
  e: { dx: 1, dy: 0 },
  w: { dx: -1, dy: 0 }
};
export const OPP = { n: 's', s: 'n', e: 'w', w: 'e' };

/*
 * Portal pairs are told apart at a glance, so these are picked for maximum
 * separation from each other: cyan against violet, then rose against lime.
 * All four are hues the pond itself never uses, which is what makes a portal
 * read as a way out rather than as scenery — and none of them is the lantern
 * amber reserved for flies.
 */
export const PORTAL_COLORS = ['#4FD6E8', '#C77DE8', '#FF7BA8', '#B8E04F'];

// Doorways sit mid-wall, and portals sit dead centre of their room.
export const DOOR_CENTER = Math.floor((DOOR_MIN + DOOR_MAX) / 2);
export const CENTER_X = Math.floor(ROOM_W / 2);
export const CENTER_Y = Math.floor(ROOM_H / 2);

const slot = (rx, ry) => ry * GRID_W + rx;
const edgeKey = (a, b) => (a < b ? a + ':' + b : b + ':' + a);

export class Dungeon {
  constructor(seed) {
    this.seed = seed >>> 0;
    this.rooms = new Array(GRID_W * GRID_H).fill(null);
    this.roomList = [];
    this.portals = [];       // [{a:{r,x,y}, b:{r,x,y}, color}]
    this._portalAt = new Map();
    this._build();
  }

  neighbor(roomIndex, dir) {
    const room = this.rooms[roomIndex];
    if (!room || !room.doors[dir]) return null;
    const v = DIR_VEC[dir];
    const nx = room.rx + v.dx;
    const ny = room.ry + v.dy;
    if (nx < 0 || ny < 0 || nx >= GRID_W || ny >= GRID_H) return null;
    const ni = slot(nx, ny);
    return this.rooms[ni] ? ni : null;
  }

  tile(r, x, y) {
    if (x < 0 || y < 0 || x >= ROOM_W || y >= ROOM_H) return T_WALL;
    return this.rooms[r].tiles[y * ROOM_W + x];
  }

  portalAt(r, x, y) {
    return this._portalAt.get(r + ',' + x + ',' + y) || null;
  }

  _build() {
    const rnd = mulberry32(this.seed);
    const ri = (n) => Math.floor(rnd() * n);

    // --- 1. grow a connected blob of room slots -----------------------------
    const used = new Array(GRID_W * GRID_H).fill(false);
    const target = MIN_ROOMS + ri(MAX_ROOMS - MIN_ROOMS + 1); // 10..15, leaving gaps in the 5x5 lattice
    let rx = ri(GRID_W);
    let ry = ri(GRID_H);
    used[slot(rx, ry)] = true;
    const placed = [{ rx, ry }];
    const edges = new Set();

    let guard = 0;
    while (placed.length < target && guard++ < 8000) {
      const base = placed[ri(placed.length)];
      const dir = DIR_LIST[ri(4)];
      const v = DIR_VEC[dir];
      const nx = base.rx + v.dx;
      const ny = base.ry + v.dy;
      if (nx < 0 || ny < 0 || nx >= GRID_W || ny >= GRID_H) continue;
      const ni = slot(nx, ny);
      if (used[ni]) continue;
      used[ni] = true;
      placed.push({ rx: nx, ry: ny });
      edges.add(edgeKey(slot(base.rx, base.ry), ni));
    }

    // --- 2. sprinkle extra doors so the dungeon has loops, not just a tree ---
    for (const p of placed) {
      for (const dir of DIR_LIST) {
        const v = DIR_VEC[dir];
        const nx = p.rx + v.dx;
        const ny = p.ry + v.dy;
        if (nx < 0 || ny < 0 || nx >= GRID_W || ny >= GRID_H) continue;
        const ni = slot(nx, ny);
        if (!used[ni]) continue;
        const k = edgeKey(slot(p.rx, p.ry), ni);
        if (!edges.has(k) && rnd() < 0.3) edges.add(k);
      }
    }

    // --- 3. materialise rooms ----------------------------------------------
    for (const p of placed) {
      const index = slot(p.rx, p.ry);
      this.rooms[index] = {
        index,
        rx: p.rx,
        ry: p.ry,
        doors: { n: false, s: false, e: false, w: false },
        tiles: new Uint8Array(ROOM_W * ROOM_H)
      };
    }
    for (const key of edges) {
      const [a, b] = key.split(':').map(Number);
      const ra = this.rooms[a];
      const rb = this.rooms[b];
      const dir = rb.rx > ra.rx ? 'e' : rb.rx < ra.rx ? 'w' : rb.ry > ra.ry ? 's' : 'n';
      ra.doors[dir] = true;
      rb.doors[OPP[dir]] = true;
    }
    this.roomList = this.rooms.filter(Boolean);

    // --- 4. carve walls and doorways ----------------------------------------
    for (const room of this.roomList) {
      const t = room.tiles;
      for (let y = 0; y < ROOM_H; y++) {
        for (let x = 0; x < ROOM_W; x++) {
          const border = x === 0 || y === 0 || x === ROOM_W - 1 || y === ROOM_H - 1;
          t[y * ROOM_W + x] = border ? T_WALL : T_FLOOR;
        }
      }
      for (let d = DOOR_MIN; d <= DOOR_MAX; d++) {
        if (room.doors.n) t[0 * ROOM_W + d] = T_FLOOR;
        if (room.doors.s) t[(ROOM_H - 1) * ROOM_W + d] = T_FLOOR;
        if (room.doors.w) t[d * ROOM_W + 0] = T_FLOOR;
        if (room.doors.e) t[d * ROOM_W + (ROOM_W - 1)] = T_FLOOR;
      }
      room.portalTiles = [];
    }

    // --- 5. portals: dead centre of their room, pairs as far apart as the
    //        map allows. Placed before the rocks so the rocks can avoid them.
    const available = this.roomList.slice();
    for (let p = 0; p < PORTAL_PAIRS && available.length >= 2; p++) {
      const a = available.splice(ri(available.length), 1)[0];
      let best = 0;
      let bestD = -1;
      for (let i = 0; i < available.length; i++) {
        const d = Math.abs(available[i].rx - a.rx) + Math.abs(available[i].ry - a.ry);
        if (d > bestD) { bestD = d; best = i; }
      }
      const b = available.splice(best, 1)[0];
      const endA = { r: a.index, x: CENTER_X, y: CENTER_Y };
      const endB = { r: b.index, x: CENTER_X, y: CENTER_Y };
      a.tiles[endA.y * ROOM_W + endA.x] = T_PORTAL;
      b.tiles[endB.y * ROOM_W + endB.x] = T_PORTAL;
      a.portalTiles.push({ x: endA.x, y: endA.y });
      b.portalTiles.push({ x: endB.x, y: endB.y });
      this.portals.push({ a: endA, b: endB, color: PORTAL_COLORS[p % PORTAL_COLORS.length] });
      this._portalAt.set(`${endA.r},${endA.x},${endA.y}`, endB);
      this._portalAt.set(`${endB.r},${endB.x},${endB.y}`, endA);
    }

    // --- 6. rocks, kept clear of corridors, doorways and portal exits -------
    for (const room of this.roomList) {
      const t = room.tiles;
      const blobs = 6 + ri(5);
      for (let b = 0; b < blobs; b++) {
        let bx = 2 + ri(ROOM_W - 4);
        let by = 2 + ri(ROOM_H - 4);
        const size = 1 + ri(4);
        for (let s = 0; s < size; s++) {
          if (this._obstacleOk(room, bx, by) && t[by * ROOM_W + bx] === T_FLOOR) {
            t[by * ROOM_W + bx] = T_OBST;
          }
          const v = DIR_VEC[DIR_LIST[ri(4)]];
          bx = Math.min(ROOM_W - 3, Math.max(2, bx + v.dx));
          by = Math.min(ROOM_H - 3, Math.max(2, by + v.dy));
        }
      }
    }
  }

  /** Whether a rock is allowed on this tile of this room. */
  _obstacleOk(room, x, y) {
    // the central cross, so every door links to every other door
    if ((x >= CROSS_MIN && x <= CROSS_MAX) || (y >= CROSS_MIN && y <= CROSS_MAX)) return false;

    // an 8x8 apron just inside each doorway
    const half = Math.floor(DOOR_APRON / 2);
    const lo = DOOR_CENTER - half;
    const hi = DOOR_CENTER + half - 1;
    const across = (v) => v >= lo && v <= hi;
    if (room.doors.n && across(x) && y >= 1 && y <= DOOR_APRON) return false;
    if (room.doors.s && across(x) && y >= ROOM_H - 1 - DOOR_APRON && y <= ROOM_H - 2) return false;
    if (room.doors.w && across(y) && x >= 1 && x <= DOOR_APRON) return false;
    if (room.doors.e && across(y) && x >= ROOM_W - 1 - DOOR_APRON && x <= ROOM_W - 2) return false;

    // ten clear tiles straight out of a portal in every direction, so you
    // never come out of one and run headlong into a rock
    for (const pt of room.portalTiles) {
      if (x === pt.x && Math.abs(y - pt.y) <= PORTAL_CLEAR) return false;
      if (y === pt.y && Math.abs(x - pt.x) <= PORTAL_CLEAR) return false;
    }
    return true;
  }
}

export function generateDungeon(seed) {
  return new Dungeon(seed);
}
