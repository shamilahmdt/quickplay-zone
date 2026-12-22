// Pure flight physics for Lunar Lander (no React, no DOM) so it is easy to test.
// Distances are in board units (the board is 500 x 500) and angles are in radians.

export const BOARD = 500;
export const MAX_FUEL = 1000;
export const MAX_SAFE_VERTICAL = 25;
export const MAX_SAFE_HORIZONTAL = 12;
export const MAX_SAFE_TILT = (10 * Math.PI) / 180;

const THRUST = 48;
const TURN_RATE = 2;
const MAIN_BURN = 90;
const RCS_BURN = 15;
const CEILING = 14;

/** Lander outline relative to its centre. The feet are at the bottom corners. */
export const HALF_WIDTH = 11;
export const FOOT_Y = 10;
const TOP_Y = -9;
const HALF_TOP = 7;

export interface Point {
  x: number;
  y: number;
}

export interface Pad {
  x1: number;
  x2: number;
  y: number;
  multiplier: 1 | 2 | 4;
}

export interface Lander extends Point {
  vx: number;
  vy: number;
  /** 0 is upright, positive leans right. */
  angle: number;
}

export interface Controls {
  thrust: boolean;
  left: boolean;
  right: boolean;
}

export type CrashReason = 'terrain' | 'vertical' | 'horizontal' | 'tilt';

export interface Mission {
  level: number;
  gravity: number;
  terrain: Point[];
  pads: Pad[];
  lander: Lander;
  fuel: number;
  phase: 'flying' | 'landed' | 'crashed';
  crashReason: CrashReason | null;
  /** The pad landed on, and the points it paid. */
  landedPad: Pad | null;
  points: number;
}

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

export const getGravity = (level: number): number => Math.min(28, 18 + (level - 1) * 1.5);

export function getPadWidth(multiplier: Pad['multiplier'], level: number): number {
  const base = { 1: 84, 2: 58, 4: 40 }[multiplier];
  return Math.max(base * 0.75, base - (level - 1) * 2);
}

/** Builds jagged ground with one pad of each multiplier, in random order. */
export function createTerrain(level: number, rng: () => number): { terrain: Point[]; pads: Pad[] } {
  const order: Pad['multiplier'][] = [1, 2, 4];
  for (let i = order.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [order[i], order[j]] = [order[j], order[i]];
  }

  const slot = BOARD / order.length;
  const margin = 16;
  const pads = order.map((multiplier, i): Pad => {
    const width = getPadWidth(multiplier, level);
    const x1 = i * slot + margin + rng() * (slot - margin * 2 - width);
    return { x1, x2: x1 + width, y: 350 + rng() * 110, multiplier };
  });

  const terrain: Point[] = [];
  const addRidge = (from: Point, to: Point) => {
    const steps = Math.max(2, Math.round((to.x - from.x) / 16));
    for (let i = 1; i < steps; i++) {
      const t = i / steps;
      terrain.push({
        x: from.x + (to.x - from.x) * t,
        y: clamp(from.y + (to.y - from.y) * t + (rng() - 0.6) * 44, 300, 485),
      });
    }
  };

  let previous: Point = { x: 0, y: 340 + rng() * 100 };
  terrain.push(previous);
  for (const pad of pads) {
    addRidge(previous, { x: pad.x1, y: pad.y });
    terrain.push({ x: pad.x1, y: pad.y }, { x: pad.x2, y: pad.y });
    previous = { x: pad.x2, y: pad.y };
  }
  const end = { x: BOARD, y: 340 + rng() * 100 };
  addRidge(previous, end);
  terrain.push(end);
  return { terrain, pads };
}

export function createMission(level: number, rng: () => number = Math.random): Mission {
  const drift = Math.min(28, 10 + level * 2);
  return {
    level,
    gravity: getGravity(level),
    ...createTerrain(level, rng),
    lander: { x: 80 + rng() * (BOARD - 160), y: 40, vx: (rng() * 2 - 1) * drift, vy: 0, angle: 0 },
    fuel: MAX_FUEL,
    phase: 'flying',
    crashReason: null,
    landedPad: null,
    points: 0,
  };
}

/** Ground height (as a y coordinate) below a given x. */
export function groundAt(terrain: Point[], x: number): number {
  const at = clamp(x, 0, BOARD);
  for (let i = 1; i < terrain.length; i++) {
    const a = terrain[i - 1];
    const b = terrain[i];
    if (at <= b.x) return a.y + ((b.y - a.y) * (at - a.x)) / (b.x - a.x);
  }
  return terrain[terrain.length - 1].y;
}

export function getAltitude({ terrain, lander }: Mission): number {
  return Math.max(0, groundAt(terrain, lander.x) - lander.y - FOOT_Y);
}

/** Converts a point on the lander to board coordinates. */
export function toBoard(lander: Lander, x: number, y: number): Point {
  const cos = Math.cos(lander.angle);
  const sin = Math.sin(lander.angle);
  return { x: lander.x + x * cos - y * sin, y: lander.y + x * sin + y * cos };
}

function touchesGround({ terrain, lander }: Mission): boolean {
  const corners = [
    toBoard(lander, -HALF_WIDTH, FOOT_Y),
    toBoard(lander, HALF_WIDTH, FOOT_Y),
    toBoard(lander, -HALF_TOP, TOP_Y),
    toBoard(lander, HALF_TOP, TOP_Y),
  ];
  if (corners.some((c) => c.y >= groundAt(terrain, c.x))) return true;

  // A sharp peak can poke into the hull between its corners.
  const cos = Math.cos(lander.angle);
  const sin = Math.sin(lander.angle);
  return terrain.some((p) => {
    const dx = p.x - lander.x;
    const dy = p.y - lander.y;
    const y = -dx * sin + dy * cos;
    if (y < TOP_Y || y > FOOT_Y) return false;
    const halfWidth = HALF_TOP + ((HALF_WIDTH - HALF_TOP) * (y - TOP_Y)) / (FOOT_Y - TOP_Y);
    return Math.abs(dx * cos + dy * sin) <= halfWidth;
  });
}

function touchDown(mission: Mission): void {
  const { lander } = mission;
  const feet = [toBoard(lander, -HALF_WIDTH, FOOT_Y), toBoard(lander, HALF_WIDTH, FOOT_Y)];
  const pad = mission.pads.find((p) => feet.every((foot) => foot.x >= p.x1 && foot.x <= p.x2));

  if (!pad) mission.crashReason = 'terrain';
  else if (Math.abs(lander.angle) > MAX_SAFE_TILT) mission.crashReason = 'tilt';
  else if (Math.abs(lander.vy) >= MAX_SAFE_VERTICAL) mission.crashReason = 'vertical';
  else if (Math.abs(lander.vx) >= MAX_SAFE_HORIZONTAL) mission.crashReason = 'horizontal';

  if (!pad || mission.crashReason) {
    mission.phase = 'crashed';
    return;
  }
  mission.phase = 'landed';
  mission.landedPad = pad;
  mission.points = Math.round(mission.fuel) * pad.multiplier;
  Object.assign(lander, { y: pad.y - FOOT_Y, vx: 0, vy: 0, angle: 0 });
}

/** Advances the flight by `dt` seconds. Use small, fixed steps for a stable result. */
export function stepMission(mission: Mission, controls: Controls, dt: number): void {
  if (mission.phase !== 'flying') return;
  const { lander } = mission;

  const turn = mission.fuel > 0 ? Number(controls.right) - Number(controls.left) : 0;
  if (turn !== 0) {
    lander.angle += turn * TURN_RATE * dt;
    // Keep the angle within half a turn, so a full spin still counts as upright.
    lander.angle = Math.atan2(Math.sin(lander.angle), Math.cos(lander.angle));
    mission.fuel = Math.max(0, mission.fuel - RCS_BURN * dt);
  }
  if (controls.thrust && mission.fuel > 0) {
    lander.vx += Math.sin(lander.angle) * THRUST * dt;
    lander.vy -= Math.cos(lander.angle) * THRUST * dt;
    mission.fuel = Math.max(0, mission.fuel - MAIN_BURN * dt);
  }
  lander.vy += mission.gravity * dt;
  lander.x += lander.vx * dt;
  lander.y += lander.vy * dt;

  // The edges of the board stop the lander instead of letting it leave.
  const x = clamp(lander.x, HALF_WIDTH, BOARD - HALF_WIDTH);
  if (x !== lander.x) {
    lander.x = x;
    lander.vx = 0;
  }
  if (lander.y < CEILING) {
    lander.y = CEILING;
    lander.vy = Math.max(0, lander.vy);
  }

  if (touchesGround(mission)) touchDown(mission);
}
