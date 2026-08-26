import { ROOM_W, ROOM_H, GRID_W, GRID_H, DEATH_ANIM_MS } from './config.js';
import { T_WALL, T_OBST, T_PORTAL, DIR_VEC } from './map.js';

/**
 * Stable per-tile jitter, so rocks do not shimmer between frames. `salt` pulls
 * a different value for the same tile, which is what lets one rock have its
 * own vertex count, rotation and silhouette.
 */
function tileNoise(r, x, y, salt = 0) {
  let h = (r * 73856093) ^ (x * 19349663) ^ (y * 83492791) ^ ((salt + 1) * 2654435761);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

const ROCK_TONES = ['#3c6058', '#35564f', '#446a60', '#2f4f49'];

/** One rock: an irregular lump whose shape is fixed by its tile coordinates. */
function drawRock(ctx, roomIndex, x, y, ts, px, py) {
  const rnd = (salt) => tileNoise(roomIndex, x, y, salt);
  const cx = px(x) + ts / 2;
  const cy = py(y) + ts / 2;

  const sides = 5 + Math.floor(rnd(0) * 4);      // 5..8 corners
  const spin = rnd(1) * Math.PI * 2;
  const squash = 0.78 + rnd(2) * 0.34;           // some lie flat, some stand up
  const bulk = 0.30 + rnd(3) * 0.09;

  ctx.fillStyle = ROCK_TONES[Math.floor(rnd(4) * ROCK_TONES.length)];
  ctx.beginPath();
  for (let i = 0; i < sides; i++) {
    // jitter the angle as well as the radius, so corners are not evenly spaced
    const a = spin + (Math.PI * 2 * (i + (rnd(20 + i) - 0.5) * 0.45)) / sides;
    const rr = ts * (bulk + rnd(40 + i) * 0.13);
    const vx = cx + Math.cos(a) * rr;
    const vy = cy + Math.sin(a) * rr * squash;
    if (i === 0) ctx.moveTo(vx, vy); else ctx.lineTo(vx, vy);
  }
  ctx.closePath();
  ctx.fill();

  // a damp highlight, offset differently on each rock
  ctx.fillStyle = 'rgba(232,220,192,0.11)';
  ctx.beginPath();
  ctx.ellipse(
    cx + (rnd(5) - 0.6) * ts * 0.2, cy - ts * (0.10 + rnd(6) * 0.12),
    ts * (0.11 + rnd(7) * 0.08), ts * (0.06 + rnd(8) * 0.05),
    rnd(9) * Math.PI, 0, Math.PI * 2
  );
  ctx.fill();

  // the X stays put: it is what marks the rock as lethal
  ctx.strokeStyle = 'rgba(181,96,63,0.95)';
  ctx.lineWidth = Math.max(1, ts * 0.11);
  ctx.beginPath();
  ctx.moveTo(cx - ts * 0.18, cy - ts * 0.18);
  ctx.lineTo(cx + ts * 0.18, cy + ts * 0.18);
  ctx.moveTo(cx + ts * 0.18, cy - ts * 0.18);
  ctx.lineTo(cx - ts * 0.18, cy + ts * 0.18);
  ctx.stroke();
}

/** Five-pointed star, used for flies on the minimap. */
export function starPath(ctx, cx, cy, outer, inner) {
  ctx.beginPath();
  for (let i = 0; i < 10; i++) {
    const rad = i % 2 ? inner : outer;
    const a = (Math.PI / 5) * i - Math.PI / 2;
    const x = cx + Math.cos(a) * rad;
    const y = cy + Math.sin(a) * rad;
    if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
  }
  ctx.closePath();
}

/** Spiral, used for portals both in-room and on the minimap. */
export function swirlPath(ctx, cx, cy, radius, turns = 1.6, phase = 0) {
  const end = Math.PI * 2 * turns;
  ctx.beginPath();
  for (let a = 0; a <= end; a += 0.2) {
    const rr = (a / end) * radius;
    const x = cx + Math.cos(a + phase) * rr;
    const y = cy + Math.sin(a + phase) * rr;
    if (a === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
  }
}

/**
 * The tapering teardrop body: circles at each segment joined by tapering
 * quads. Each blob is filled on its own because one combined path would let
 * the quads and the circles cancel out under the nonzero winding rule, which
 * punches holes in the body. Opaque same-colour fills union seamlessly.
 *
 * `scale` shrinks the whole shape, which is what makes a death dissolve.
 */
function drawBody(ctx, segs, roomIndex, ts, px, py, color, scale = 1) {
  const n = segs.length;
  const radius = (i) => (ts * 0.5) * (1 - (i / Math.max(1, n)) * 0.62) * scale;
  const cx = (seg) => px(seg.x) + ts / 2;
  const cy = (seg) => py(seg.y) + ts / 2;

  ctx.fillStyle = color;
  for (let i = 0; i < n; i++) {
    const seg = segs[i];
    if (seg.r !== roomIndex) continue;
    const x = cx(seg);
    const y = cy(seg);
    const r1 = radius(i);
    if (r1 <= 0.3) continue;
    ctx.beginPath();
    ctx.arc(x, y, r1, 0, Math.PI * 2);
    ctx.fill();

    // Bridge to the next segment, but only when it is genuinely adjacent —
    // after a portal jump consecutive segments are rooms apart. Positions
    // arrive part-way between tiles once the renderer interpolates them, so
    // this is a distance test rather than an equality one: two neighbouring
    // segments are never more than one tile apart, however far a tick has run.
    const nxt = segs[i + 1];
    if (!nxt || nxt.r !== roomIndex) continue;
    if (Math.abs(nxt.x - seg.x) + Math.abs(nxt.y - seg.y) > 1.2) continue;
    const x2 = cx(nxt);
    const y2 = cy(nxt);
    const r2 = radius(i + 1);
    const dx = x2 - x;
    const dy = y2 - y;
    const len = Math.hypot(dx, dy) || 1;
    const ux = -dy / len;
    const uy = dx / len;
    ctx.beginPath();
    ctx.moveTo(x + ux * r1, y + uy * r1);
    ctx.lineTo(x2 + ux * r2, y2 + uy * r2);
    ctx.lineTo(x2 - ux * r2, y2 - uy * r2);
    ctx.lineTo(x - ux * r1, y - uy * r1);
    ctx.closePath();
    ctx.fill();
  }
}

/** A living tadpole: the body, plus the face and name that mark its head. */
function drawTadpole(ctx, s, roomIndex, ts, px, py) {
  drawBody(ctx, s.segs, roomIndex, ts, px, py, s.color);

  const head = s.segs[0];
  if (!head || head.r !== roomIndex) return;
  const hx = px(head.x) + ts / 2;
  const hy = py(head.y) + ts / 2;

  // a soft sheen so the head reads as the front of the shape
  ctx.fillStyle = 'rgba(255,255,255,0.22)';
  ctx.beginPath();
  ctx.arc(hx - ts * 0.1, hy - ts * 0.12, ts * 0.22, 0, Math.PI * 2);
  ctx.fill();

  const v = DIR_VEC[s.dir] || DIR_VEC.e;
  const ex = ts * 0.2;
  ctx.fillStyle = '#0E2A2E';
  ctx.beginPath();
  ctx.arc(hx + v.dx * ex - v.dy * ex * 0.85, hy + v.dy * ex + v.dx * ex * 0.85, ts * 0.12, 0, Math.PI * 2);
  ctx.arc(hx + v.dx * ex + v.dy * ex * 0.85, hy + v.dy * ex - v.dx * ex * 0.85, ts * 0.12, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = 'rgba(232,220,192,0.95)';
  ctx.font = `700 ${Math.max(9, Math.floor(ts * 0.9))}px 'Baloo 2', ui-rounded, system-ui, sans-serif`;
  ctx.textAlign = 'center';
  ctx.fillText(s.name, hx, hy - ts * 1.05);
  ctx.textAlign = 'left';
}

/**
 * A tadpole popping: the body dissolves, a shock ring spreads from the head
 * and a burst of specks scatters. The host wipes the segments the instant
 * somebody dies, so the effect carries its own copy of them.
 */
function drawDeath(ctx, fx, ts, px, py, now) {
  const t = Math.min(1, (now - fx.start) / DEATH_ANIM_MS);
  const ease = 1 - (1 - t) * (1 - t);
  const hx = px(fx.head.x) + ts / 2;
  const hy = py(fx.head.y) + ts / 2;

  // the body fading and shrinking away, still recognisably a tadpole
  ctx.globalAlpha = (1 - t) * 0.8;
  drawBody(ctx, fx.segs, fx.room, ts, px, py, fx.color, 1 - ease * 0.8);

  // shock ring
  ctx.globalAlpha = (1 - t) * 0.85;
  ctx.strokeStyle = fx.color;
  ctx.lineWidth = Math.max(1.5, ts * 0.2 * (1 - t));
  ctx.beginPath();
  ctx.arc(hx, hy, ts * (0.4 + ease * 2.4), 0, Math.PI * 2);
  ctx.stroke();

  // scattering specks
  for (const p of fx.parts) {
    const life = t / p.life;
    if (life >= 1) continue;
    const d = ease * p.speed * ts;
    ctx.globalAlpha = 1 - life;
    ctx.fillStyle = p.pale ? '#E8DCC0' : fx.color;
    ctx.beginPath();
    ctx.arc(hx + Math.cos(p.angle) * d, hy + Math.sin(p.angle) * d, ts * 0.17 * (1 - life * 0.65), 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalAlpha = 1;
}

/** Draw the one room the local tadpole is currently swimming in. */
export function drawRoom(ctx, canvas, dungeon, roomIndex, snakes, flies, myId, now, effects = []) {
  const w = canvas.width;
  const h = canvas.height;
  ctx.clearRect(0, 0, w, h);

  const room = dungeon.rooms[roomIndex];
  const ts = Math.floor(Math.min(w / ROOM_W, h / ROOM_H));
  const ox = Math.floor((w - ts * ROOM_W) / 2);
  const oy = Math.floor((h - ts * ROOM_H) / 2);
  const px = (x) => ox + x * ts;
  const py = (y) => oy + y * ts;

  if (!room) return { ts, ox, oy };

  // still, deep water
  const grad = ctx.createLinearGradient(ox, oy, ox, oy + ts * ROOM_H);
  grad.addColorStop(0, '#0f2f31');
  grad.addColorStop(0.55, '#0b2427');
  grad.addColorStop(1, '#07181b');
  ctx.fillStyle = grad;
  ctx.fillRect(ox, oy, ts * ROOM_W, ts * ROOM_H);

  ctx.strokeStyle = 'rgba(127,176,138,0.045)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  for (let x = 0; x <= ROOM_W; x++) { ctx.moveTo(px(x) + 0.5, py(0)); ctx.lineTo(px(x) + 0.5, py(ROOM_H)); }
  for (let y = 0; y <= ROOM_H; y++) { ctx.moveTo(px(0), py(y) + 0.5); ctx.lineTo(px(ROOM_W), py(y) + 0.5); }
  ctx.stroke();

  for (let y = 0; y < ROOM_H; y++) {
    for (let x = 0; x < ROOM_W; x++) {
      const t = room.tiles[y * ROOM_W + x];
      if (t === T_WALL) {
        const n = tileNoise(roomIndex, x, y);
        ctx.fillStyle = n > 0.6 ? '#245a50' : n > 0.3 ? '#20524a' : '#1c4a44';
        ctx.fillRect(px(x), py(y), ts, ts);
        ctx.fillStyle = 'rgba(127,176,138,0.10)';
        ctx.fillRect(px(x), py(y), ts, Math.max(1, ts * 0.16));
        ctx.fillStyle = 'rgba(7,22,26,0.30)';
        ctx.fillRect(px(x), py(y) + ts - Math.max(1, ts * 0.14), ts, Math.max(1, ts * 0.14));
      } else if (t === T_OBST) {
        drawRock(ctx, roomIndex, x, y, ts, px, py);
      }
    }
  }

  for (const p of dungeon.portals) {
    for (const end of [p.a, p.b]) {
      if (end.r !== roomIndex) continue;
      const cx = px(end.x) + ts / 2;
      const cy = py(end.y) + ts / 2;
      const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, ts * 1.2);
      g.addColorStop(0, p.color);
      g.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.globalAlpha = 0.55;
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(cx, cy, ts * 1.2, 0, Math.PI * 2);
      ctx.fill();
      ctx.globalAlpha = 1;
      ctx.strokeStyle = p.color;
      ctx.lineWidth = Math.max(1.5, ts * 0.15);
      ctx.lineCap = 'round';
      swirlPath(ctx, cx, cy, ts * 0.6, 1.6, (now / 380) % (Math.PI * 2));
      ctx.stroke();
      ctx.lineCap = 'butt';
    }
  }

  for (const f of flies) {
    if (f.r !== roomIndex) continue;
    const cx = px(f.x) + ts / 2;
    const cy = py(f.y) + ts / 2;
    const bob = Math.sin(now / 150 + f.x) * ts * 0.08;
    ctx.fillStyle = 'rgba(232,220,192,0.40)';
    ctx.beginPath();
    ctx.ellipse(cx - ts * 0.22, cy + bob - ts * 0.1, ts * 0.2, ts * 0.11, -0.5, 0, Math.PI * 2);
    ctx.ellipse(cx + ts * 0.22, cy + bob - ts * 0.1, ts * 0.2, ts * 0.11, 0.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#D98E4A';
    ctx.beginPath();
    ctx.arc(cx, cy + bob, ts * 0.28, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#3d2410';
    ctx.beginPath();
    ctx.arc(cx + ts * 0.1, cy + bob - ts * 0.06, ts * 0.07, 0, Math.PI * 2);
    ctx.fill();
  }

  for (const s of snakes) {
    if (!s.alive || !s.segs.length) continue;
    if (!s.segs.some((seg) => seg.r === roomIndex)) continue;
    drawTadpole(ctx, s, roomIndex, ts, px, py);
  }

  let mine = null;
  for (const fx of effects) {
    if (fx.room !== roomIndex) continue;
    drawDeath(ctx, fx, ts, px, py, now);
    if (fx.mine) mine = fx;
  }

  // your own death also washes the pond red, so it is impossible to miss
  if (mine) {
    const t = Math.min(1, (now - mine.start) / DEATH_ANIM_MS);
    const cx = ox + (ts * ROOM_W) / 2;
    const cy = oy + (ts * ROOM_H) / 2;
    const g = ctx.createRadialGradient(cx, cy, ts * 4, cx, cy, ts * ROOM_W * 0.75);
    g.addColorStop(0, 'rgba(181,96,63,0)');
    g.addColorStop(1, `rgba(181,96,63,${(1 - t) * 0.55})`);
    ctx.fillStyle = g;
    ctx.fillRect(ox, oy, ts * ROOM_W, ts * ROOM_H);
  }
  return { ts, ox, oy };
}

/** Dungeon overview: which slots hold rooms, where you are, where the flies are. */
export function drawMinimap(ctx, canvas, dungeon, roomIndex, snakes, flies, myId) {
  const w = canvas.width;
  const h = canvas.height;
  ctx.clearRect(0, 0, w, h);
  const cell = Math.floor(Math.min(w / GRID_W, h / GRID_H));
  const ox = Math.floor((w - cell * GRID_W) / 2);
  const oy = Math.floor((h - cell * GRID_H) / 2);
  const pad = Math.max(1, Math.floor(cell * 0.14));

  const flyRooms = new Set(flies.map((f) => f.r));
  const portalRooms = new Map();
  for (const p of dungeon.portals) {
    portalRooms.set(p.a.r, p.color);
    portalRooms.set(p.b.r, p.color);
  }

  for (const room of dungeon.roomList) {
    const x = ox + room.rx * cell + pad;
    const y = oy + room.ry * cell + pad;
    const size = cell - pad * 2;
    ctx.fillStyle = room.index === roomIndex ? '#2E6B5E' : '#12403C';
    ctx.fillRect(x, y, size, size);
    ctx.strokeStyle = room.index === roomIndex ? '#7FB08A' : '#1d4a4a';
    ctx.lineWidth = 1;
    ctx.strokeRect(x + 0.5, y + 0.5, size - 1, size - 1);

    ctx.strokeStyle = '#2E6B5E';
    ctx.lineWidth = Math.max(1, pad * 0.8);
    const mx = x + size / 2;
    const my = y + size / 2;
    ctx.beginPath();
    if (room.doors.n) { ctx.moveTo(mx, y); ctx.lineTo(mx, y - pad); }
    if (room.doors.s) { ctx.moveTo(mx, y + size); ctx.lineTo(mx, y + size + pad); }
    if (room.doors.w) { ctx.moveTo(x, my); ctx.lineTo(x - pad, my); }
    if (room.doors.e) { ctx.moveTo(x + size, my); ctx.lineTo(x + size + pad, my); }
    ctx.stroke();

    if (portalRooms.has(room.index)) {
      ctx.strokeStyle = portalRooms.get(room.index);
      ctx.lineWidth = Math.max(1, size * 0.075);
      ctx.lineCap = 'round';
      swirlPath(ctx, x + size * 0.76, y + size * 0.76, size * 0.19, 1.5);
      ctx.stroke();
      ctx.lineCap = 'butt';
    }
    if (flyRooms.has(room.index)) {
      ctx.fillStyle = '#D98E4A';
      starPath(ctx, x + size * 0.26, y + size * 0.26, size * 0.2, size * 0.085);
      ctx.fill();
    }
  }

  for (const s of snakes) {
    if (!s.alive || !s.segs.length) continue;
    const room = dungeon.rooms[s.segs[0].r];
    if (!room) continue;
    const x = ox + room.rx * cell + cell / 2;
    const y = oy + room.ry * cell + cell / 2;
    ctx.fillStyle = s.color;
    ctx.beginPath();
    ctx.arc(x, y, cell * 0.13, 0, Math.PI * 2);
    ctx.fill();
    if (s.id === myId) {
      ctx.strokeStyle = '#E8DCC0';
      ctx.lineWidth = 1.5;
      ctx.stroke();
    }
  }
}
