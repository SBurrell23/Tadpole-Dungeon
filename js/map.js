import {
  GRID_W, GRID_H, ROOM_W, ROOM_H,
  DOOR_MIN, DOOR_MAX, CROSS_MIN, CROSS_MAX, PORTAL_PAIRS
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

// Distinct from the pond's blues and greens so a portal never reads as water.
export const PORTAL_COLORS = ['#7de8ff', '#c69bff', '#ffd48a', '#a4ff8a'];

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
    const target = 10 + ri(6); // 10..15 rooms, so the 5x5 lattice keeps gaps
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

    // --- 4. carve walls, doorways and obstacles -----------------------------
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

      const blobs = 4 + ri(5);
      for (let b = 0; b < blobs; b++) {
        let bx = 2 + ri(ROOM_W - 4);
        let by = 2 + ri(ROOM_H - 4);
        const size = 1 + ri(4);
        for (let s = 0; s < size; s++) {
          if (this._obstacleOk(bx, by)) t[by * ROOM_W + bx] = T_OBST;
          const v = DIR_VEC[DIR_LIST[ri(4)]];
          bx = Math.min(ROOM_W - 3, Math.max(2, bx + v.dx));
          by = Math.min(ROOM_H - 3, Math.max(2, by + v.dy));
        }
      }
    }

    // --- 5. portals: 2 pairs, each pair as far apart as the map allows ------
    const available = this.roomList.slice();
    for (let p = 0; p < PORTAL_PAIRS && available.length >= 2; p++) {
      const aIdx = ri(available.length);
      const a = available.splice(aIdx, 1)[0];
      let best = 0;
      let bestD = -1;
      for (let i = 0; i < available.length; i++) {
        const d = Math.abs(available[i].rx - a.rx) + Math.abs(available[i].ry - a.ry);
        if (d > bestD) { bestD = d; best = i; }
      }
      const b = available.splice(best, 1)[0];
      const pa = this._freeTile(a, rnd);
      const pb = this._freeTile(b, rnd);
      if (!pa || !pb) continue;
      a.tiles[pa.y * ROOM_W + pa.x] = T_PORTAL;
      b.tiles[pb.y * ROOM_W + pb.x] = T_PORTAL;
      const color = PORTAL_COLORS[p % PORTAL_COLORS.length];
      const endA = { r: a.index, x: pa.x, y: pa.y };
      const endB = { r: b.index, x: pb.x, y: pb.y };
      this.portals.push({ a: endA, b: endB, color });
      this._portalAt.set(`${endA.r},${endA.x},${endA.y}`, endB);
      this._portalAt.set(`${endB.r},${endB.x},${endB.y}`, endA);
    }
  }

  _obstacleOk(x, y) {
    const inCross = (x >= CROSS_MIN && x <= CROSS_MAX) || (y >= CROSS_MIN && y <= CROSS_MAX);
    return !inCross;
  }

  _freeTile(room, rnd) {
    for (let i = 0; i < 400; i++) {
      const x = 3 + Math.floor(rnd() * (ROOM_W - 6));
      const y = 3 + Math.floor(rnd() * (ROOM_H - 6));
      if (room.tiles[y * ROOM_W + x] !== T_FLOOR) continue;
      if (!this._obstacleOk(x, y)) continue; // keep the door corridors clean
      return { x, y };
    }
    return null;
  }
}

export function generateDungeon(seed) {
  return new Dungeon(seed);
}
