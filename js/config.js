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

export const TICK_MS = 130;      // one snake step
export const FLY_COUNT = 3;      // flies alive on the map at any time
export const PORTAL_PAIRS = 2;   // 2 sets of portals per map
export const START_LEN = 4;
export const RESPAWN_MS = 2500;

// score = GROWTH_POINTS per fly eaten + 1 per second spent in the pond
export const GROWTH_POINTS = 50;

export const COLORS = [
  '#5ee7a0', '#5ec8f5', '#f5d65e', '#f57f5e',
  '#c78ef5', '#f55e9e', '#8ef5e6', '#b6f55e'
];
