import { ROOM_W, ROOM_H, GRID_W, GRID_H } from './config.js';
import { T_WALL, T_OBST, T_PORTAL, DIR_VEC } from './map.js';

/** Draw the one room the local tadpole is currently swimming in. */
export function drawRoom(ctx, canvas, dungeon, roomIndex, snakes, flies, myId, now) {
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

  // pond floor
  const grad = ctx.createLinearGradient(ox, oy, ox, oy + ts * ROOM_H);
  grad.addColorStop(0, '#0d2b33');
  grad.addColorStop(1, '#08181f');
  ctx.fillStyle = grad;
  ctx.fillRect(ox, oy, ts * ROOM_W, ts * ROOM_H);

  // faint tile grid
  ctx.strokeStyle = 'rgba(255,255,255,0.028)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  for (let x = 0; x <= ROOM_W; x++) { ctx.moveTo(px(x) + 0.5, py(0)); ctx.lineTo(px(x) + 0.5, py(ROOM_H)); }
  for (let y = 0; y <= ROOM_H; y++) { ctx.moveTo(px(0), py(y) + 0.5); ctx.lineTo(px(ROOM_W), py(y) + 0.5); }
  ctx.stroke();

  // walls and obstacles
  for (let y = 0; y < ROOM_H; y++) {
    for (let x = 0; x < ROOM_W; x++) {
      const t = room.tiles[y * ROOM_W + x];
      if (t === T_WALL) {
        ctx.fillStyle = '#20505c';
        ctx.fillRect(px(x), py(y), ts, ts);
        ctx.fillStyle = 'rgba(255,255,255,0.07)';
        ctx.fillRect(px(x), py(y), ts, Math.max(1, ts * 0.18));
      } else if (t === T_OBST) {
        ctx.fillStyle = '#6b3550';
        ctx.fillRect(px(x) + 1, py(y) + 1, ts - 2, ts - 2);
        ctx.strokeStyle = '#ff7ab6';
        ctx.lineWidth = Math.max(1, ts * 0.12);
        ctx.beginPath();
        ctx.moveTo(px(x) + ts * 0.3, py(y) + ts * 0.3);
        ctx.lineTo(px(x) + ts * 0.7, py(y) + ts * 0.7);
        ctx.moveTo(px(x) + ts * 0.7, py(y) + ts * 0.3);
        ctx.lineTo(px(x) + ts * 0.3, py(y) + ts * 0.7);
        ctx.stroke();
      }
    }
  }

  // portals
  for (const p of dungeon.portals) {
    for (const end of [p.a, p.b]) {
      if (end.r !== roomIndex) continue;
      const cx = px(end.x) + ts / 2;
      const cy = py(end.y) + ts / 2;
      const spin = (now / 400) % (Math.PI * 2);
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(spin);
      const g = ctx.createRadialGradient(0, 0, 0, 0, 0, ts * 1.1);
      g.addColorStop(0, p.color);
      g.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(0, 0, ts * 1.1, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = p.color;
      ctx.lineWidth = Math.max(1.5, ts * 0.16);
      ctx.beginPath();
      for (let a = 0; a < Math.PI * 3; a += 0.25) {
        const rr = (a / (Math.PI * 3)) * ts * 0.55;
        const vx = Math.cos(a) * rr;
        const vy = Math.sin(a) * rr;
        if (a === 0) ctx.moveTo(vx, vy); else ctx.lineTo(vx, vy);
      }
      ctx.stroke();
      ctx.restore();
    }
  }

  // flies
  for (const f of flies) {
    if (f.r !== roomIndex) continue;
    const cx = px(f.x) + ts / 2;
    const cy = py(f.y) + ts / 2;
    const bob = Math.sin(now / 150 + f.x) * ts * 0.08;
    ctx.fillStyle = 'rgba(255,255,255,0.5)';
    ctx.beginPath();
    ctx.ellipse(cx - ts * 0.22, cy + bob - ts * 0.1, ts * 0.2, ts * 0.11, -0.5, 0, Math.PI * 2);
    ctx.ellipse(cx + ts * 0.22, cy + bob - ts * 0.1, ts * 0.2, ts * 0.11, 0.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#f7f3a0';
    ctx.beginPath();
    ctx.arc(cx, cy + bob, ts * 0.28, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#2b2b1a';
    ctx.beginPath();
    ctx.arc(cx + ts * 0.1, cy + bob - ts * 0.06, ts * 0.07, 0, Math.PI * 2);
    ctx.fill();
  }

  // tadpoles (only the parts inside this room)
  for (const s of snakes) {
    if (!s.alive || !s.segs.length) continue;
    const here = [];
    for (let i = 0; i < s.segs.length; i++) {
      if (s.segs[i].r === roomIndex) here.push({ seg: s.segs[i], i });
    }
    if (!here.length) continue;

    // tail first, so the head paints on top
    for (let k = here.length - 1; k >= 0; k--) {
      const { seg, i } = here[k];
      const cx = px(seg.x) + ts / 2;
      const cy = py(seg.y) + ts / 2;
      const taper = 1 - (i / Math.max(1, s.segs.length)) * 0.55;
      if (i === 0) continue;
      ctx.fillStyle = s.color;
      ctx.globalAlpha = 0.85;
      ctx.beginPath();
      ctx.arc(cx, cy, (ts / 2) * taper, 0, Math.PI * 2);
      ctx.fill();
      ctx.globalAlpha = 1;
    }

    const head = s.segs[0];
    if (head.r === roomIndex) {
      const cx = px(head.x) + ts / 2;
      const cy = py(head.y) + ts / 2;
      if (s.id === myId) {
        ctx.strokeStyle = 'rgba(255,255,255,0.85)';
        ctx.lineWidth = Math.max(1.5, ts * 0.14);
        ctx.beginPath();
        ctx.arc(cx, cy, ts * 0.72, 0, Math.PI * 2);
        ctx.stroke();
      }
      ctx.fillStyle = s.color;
      ctx.beginPath();
      ctx.arc(cx, cy, ts * 0.58, 0, Math.PI * 2);
      ctx.fill();

      const v = DIR_VEC[s.dir] || DIR_VEC.e;
      const ex = ts * 0.2;
      ctx.fillStyle = '#0b1416';
      ctx.beginPath();
      ctx.arc(cx + v.dx * ex - v.dy * ex * 0.8, cy + v.dy * ex + v.dx * ex * 0.8, ts * 0.12, 0, Math.PI * 2);
      ctx.arc(cx + v.dx * ex + v.dy * ex * 0.8, cy + v.dy * ex - v.dx * ex * 0.8, ts * 0.12, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = 'rgba(255,255,255,0.92)';
      ctx.font = `600 ${Math.max(9, Math.floor(ts * 0.85))}px system-ui, sans-serif`;
      ctx.textAlign = 'center';
      ctx.fillText(s.name, cx, cy - ts * 1.05);
    }
  }
  ctx.textAlign = 'left';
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
    ctx.fillStyle = room.index === roomIndex ? '#2f7f77' : '#15343c';
    ctx.fillRect(x, y, size, size);
    ctx.strokeStyle = room.index === roomIndex ? '#8ff0d8' : '#275a63';
    ctx.lineWidth = 1;
    ctx.strokeRect(x + 0.5, y + 0.5, size - 1, size - 1);

    // corridors between rooms
    ctx.strokeStyle = '#275a63';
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
      ctx.fillStyle = portalRooms.get(room.index);
      ctx.beginPath();
      ctx.arc(x + size - size * 0.22, y + size - size * 0.22, size * 0.11, 0, Math.PI * 2);
      ctx.fill();
    }
    if (flyRooms.has(room.index)) {
      ctx.fillStyle = '#f7f3a0';
      ctx.beginPath();
      ctx.arc(x + size * 0.22, y + size * 0.22, size * 0.12, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  // every living tadpole head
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
      ctx.strokeStyle = '#fff';
      ctx.lineWidth = 1.5;
      ctx.stroke();
    }
  }
}
