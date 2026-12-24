export const TICK_HZ = 20;
export const DT = 1 / TICK_HZ;

export const MAX_PLAYERS = 8;
export const ROUND_SEC = 180;
export const LOBBY_SEC = 8;
export const RESULTS_SEC = 15;
export const LOCK_SEC = 10;
export const BOTS_ONLY_SEC = 4;
export const BET_CLOSE_SEC = 8;

export const HALF = 20;
export const BODY_R = 0.28;
export const HIT_R = 0.36;
// bodies crossing this core stop the bullet; HIT_R only forgives a near miss
export const CORE_R = 0.14;

export const WALK = 1.6;
export const RUN = 4.0;
export const ACCEL = 14;
export const TURN = 4.2;
export const TURN_AIM = 9;
export const DIRS = 32;

export const PECK_SEC = 0.6;
export const PECK_REACH = 0.65;
export const COO_SEC = 0.7;
export const COO_COOLDOWN = 2;

export const DRAW_SEC = 0.6;
export const LOCKED_OUT_SEC = 2.5;
export const HOLSTER_SEC = 0.5;
export const RELOAD_SEC = 4;
// a shot waits for the body to face it, so nobody dies to a gun pointed elsewhere
export const FACE_TICKS = 8;
export const FACE_RAD = 0.5;
// corner to corner: whatever you see, you can hit
export const RANGE = Math.ceil(HALF * 2 * Math.SQRT2);
export const BOT_RANGE = 11;
export const WHIZ_DIST = 1;
export const SCARE_R = 8;
export const SCARE_SEC = 2;
export const BREAD_SEC = 15;

export const GROWL_EVERY = 3;
export const GROWL_SEC = 0.8;

export const STARVE_SEC = 40;

export const MOBS = 60;
// these mobs stop eating, one by one, inside FAST_SEC
export const DOOMED = 48;
export const FAST_SEC = [20, 55];

export const PHASES = [
  { from: 0, zones: 4, hunger: 30 },
  { from: 60, zones: 3, hunger: 26 },
  { from: 120, zones: 2, hunger: 25 },
];
export const ZONE_SEC = 20;
export const ZONE_R = 3.5;
export const CRUMBS_PER_ZONE = 14;

export const PLUMAGES = 4;

// kind drives the 3D model; box: w along x, d along z; h >= 0.6 blocks shots and sight
export const OBSTACLES = [
  { kind: 'stairs', x: 0, z: -16.5, w: 14, d: 5, h: 4 },
  { kind: 'cart', x: 9, z: 5, w: 2.6, d: 1.4, h: 2 },
  { kind: 'cart', x: -11, z: -5, w: 1.4, d: 2.6, h: 2 },
  { kind: 'planter', x: -6, z: 7, w: 3.2, d: 1.2, h: 0.8 },
  { kind: 'planter', x: 5, z: -6, w: 1.2, d: 3.2, h: 0.8 },
  { kind: 'planter', x: 13, z: -9, w: 3.2, d: 1.2, h: 0.8 },
  { kind: 'planter', x: -14, z: 13, w: 1.2, d: 3.2, h: 0.8 },
  { kind: 'bench', x: 1, z: 11, w: 2.6, d: 0.8, h: 0.5 },
  { kind: 'bench', x: -3, z: -2, w: 2.6, d: 0.8, h: 0.5 },
  { kind: 'bench', x: 15, z: 13, w: 0.8, d: 2.6, h: 0.5 },
  { kind: 'bin', x: 4, z: 3, w: 0.9, d: 0.9, h: 1.2 },
  { kind: 'bin', x: -9, z: 2, w: 0.9, d: 0.9, h: 1.2 },
  { kind: 'bin', x: 7, z: 15, w: 0.9, d: 0.9, h: 1.2 },
  { kind: 'hydrant', x: -16, z: -12, w: 0.6, d: 0.6, h: 0.9 },
  { kind: 'newsbox', x: 17, z: 1, w: 0.9, d: 1.6, h: 1.3 },
  { kind: 'newsbox', x: -17, z: 4, w: 0.9, d: 1.6, h: 1.3 },
];
