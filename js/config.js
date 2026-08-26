// Shared tuning constants for Tadpole Dungeon.

// Every client tries to claim this PeerJS id. Whoever gets it is the host.
export const HOST_ID = 'tadpole-dungeon-pond-v1';

// Dungeon lattice: a GRID_W x GRID_H board of room slots, only some of which
// actually contain a room ("empty spots"). Every placed room is reachable.
export const GRID_W = 5;
export const GRID_H = 5;

// Each room is a ROOM_W x ROOM_H tile arena.
export const ROOM_W = 32;
export const ROOM_H = 32;

// Doorways are a 3-tile gap centred on the wall.
export const DOOR_MIN = 15;
export const DOOR_MAX = 17;
// Obstacles never spawn inside this band, so there is always a clear cross
// corridor linking all four doors of a room.
export const CROSS_MIN = 14;
export const CROSS_MAX = 18;

// Rock-free breathing room, so you never arrive somewhere and immediately die.
export const PORTAL_CLEAR = 10; // tiles N/S/E/W of every portal
export const DOOR_APRON = 8;    // 8x8 square inside every doorway

// Rooms per dungeon, inclusive.
export const MIN_ROOMS = 10;
export const MAX_ROOMS = 15;

export const TICK_MS = 87;       // one snake step (50% faster than the original 130)
export const FLY_COUNT = 3;      // flies alive on the map at any time
export const PORTAL_PAIRS = 2;   // 2 sets of portals per map
export const START_LEN = 4;
export const RESPAWN_MS = 2500;
// Clear tiles a fresh tadpole must have straight ahead of it, so nobody
// spawns with a wall or a rock already in their face.
export const SPAWN_CLEARANCE = 15;
export const DEATH_ANIM_MS = 850;
// Steering inputs held for upcoming ticks. Two keeps a fast tap from being
// swallowed by the key release that follows it, without adding real lag.
export const MAX_QUEUED_INPUTS = 2;

// Score is per-life: it resets to zero the moment you die.
export const GROWTH_POINTS = 50;  // per fly eaten
export const KILL_POINTS = 300;   // for killing another tadpole with your tail

// How much longer you actually get. Kept separate from the points above so
// changing how fast tadpoles grow never quietly changes what a fly is worth.
export const GROW_PER_FLY = 3;
export const GROW_PER_KILL = 5;

/*
 * Tadpole colours: bright enough to pop off the dark water and spread right
 * around the wheel so a crowded pond stays readable. None of them is the exact
 * lantern amber (#D98E4A) that flies wear.
 */
export const COLORS = [
  '#FF6B6B', '#FF8A3D', '#F2C744', '#B8E04F',
  '#6BE04F', '#3FE0A0', '#2FD9C4', '#4FC3F7',
  '#7C9CFF', '#B57BEA', '#F06BC8', '#F2EFE4'
];
