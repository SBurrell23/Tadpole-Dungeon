import { ROOM_W, ROOM_H } from './config.js';

/**
 * Render-side smoothing. The world steps one whole tile per tick, which at this
 * tick rate reads as teleporting, so drawing slides each segment from where it
 * was to where it is now. None of this feeds back into the simulation —
 * collisions and scoring still happen on whole tiles.
 *
 * Sliding slot by slot rather than by segment identity is what makes a body
 * flow: slot 1 moves from where slot 1 was to where slot 0 was, so the whole
 * chain pours forward along its own path.
 */
export function slideSegments(oldSegs, curSegs, dungeon, alpha) {
  return curSegs.map((cur, i) => {
    // Growing adds a segment at the tail. Clamping to the old tail leaves that
    // new segment still while the rest of the body flows forward into it.
    const from = oldSegs[Math.min(i, oldSegs.length - 1)];
    if (!from) return cur;

    if (from.r === cur.r) {
      return {
        r: cur.r,
        x: from.x + (cur.x - from.x) * alpha,
        y: from.y + (cur.y - from.y) * alpha
      };
    }

    // Crossing a doorway: express the old position in the new room's own
    // coordinates, so the tadpole slides in through the gap instead of
    // reappearing on the far side of the map.
    const a = dungeon.rooms[from.r];
    const b = dungeon.rooms[cur.r];
    if (a && b) {
      const dx = a.rx - b.rx;
      const dy = a.ry - b.ry;
      if (Math.abs(dx) + Math.abs(dy) === 1) {
        const fx = from.x + dx * ROOM_W;
        const fy = from.y + dy * ROOM_H;
        return { r: cur.r, x: fx + (cur.x - fx) * alpha, y: fy + (cur.y - fy) * alpha };
      }
    }
    // A portal throws you clear across the map; that one should snap.
    return cur;
  });
}

/** Apply the slide to every tadpole that has somewhere to slide from. */
export function slideSnakes(prevSnakes, curSnakes, dungeon, alpha) {
  if (!dungeon || alpha >= 1 || !prevSnakes.length) return curSnakes;
  const was = new Map(prevSnakes.map((s) => [s.id, s]));

  return curSnakes.map((s) => {
    if (!s.alive || !s.segs.length) return s;
    const old = was.get(s.id);
    // a tadpole that just spawned has nowhere to slide from
    if (!old || !old.alive || !old.segs.length) return s;
    return { ...s, segs: slideSegments(old.segs, s.segs, dungeon, alpha) };
  });
}
