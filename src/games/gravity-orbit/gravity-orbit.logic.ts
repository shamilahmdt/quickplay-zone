// Pure orbital rules for Gravity Orbit (no React, no DOM) so they are easy to test.
// The view is 500 x 500 units. The probe travels up, so y gets smaller as it goes.

export const VIEW = 500;
export const PROBE_RADIUS = 6;
export const MAX_MULTIPLIER = 5;
const PLANET_POINTS = 10;
const ORB_POINTS = 5;
const ORB_PICKUP = 20;
const MAX_ORBIT = 85;
/** The camera keeps the probe at least this far from the top of the view. */
const CAMERA_OFFSET = 300;
const UNITS_PER_LIGHTYEAR = 10;

export interface Point {
  x: number;
  y: number;
}

export interface Planet extends Point {
  id: number;
  radius: number;
  /** How close the probe must be to tether. */
  range: number;
  orbited: boolean;
}

export interface Hazard extends Point {
  radius: number;
  kind: 'blackhole' | 'asteroid';
}

export interface Orb extends Point {
  collected: boolean;
}

export interface Tether {
  planet: Planet;
  angle: number;
  distance: number;
  direction: 1 | -1;
  /** Total angle travelled around the planet. */
  swept: number;
}

export type EndReason = 'blackhole' | 'asteroid' | 'drift';

export type GameEvent =
  | { type: 'planet'; at: Point; points: number }
  | { type: 'orb'; at: Point; points: number }
  | { type: 'end'; reason: EndReason };

export interface Game {
  probe: Point & { vx: number; vy: number };
  tether: Tether | null;
  holding: boolean;
  /** Stay in orbit without holding. Used at the start and after a pause. */
  latched: boolean;
  planets: Planet[];
  hazards: Hazard[];
  orbs: Orb[];
  /** World y at the top of the view. */
  cameraY: number;
  distance: number;
  score: number;
  streak: number;
  orbSincePlanet: boolean;
  planetsOrbited: number;
  end: EndReason | null;
}

const between = (rng: () => number, min: number, max: number) => min + rng() * (max - min);
const gap = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);

/** Flight speed in units per second. It rises gently with the number of planets orbited. */
export const getSpeed = (planetsOrbited: number): number => Math.min(270, 180 + planetsOrbited * 2.5);

export const getMultiplier = (streak: number): number => Math.min(MAX_MULTIPLIER, Math.max(1, streak));

export function distanceToSegment(p: Point, a: Point, b: Point): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const t = Math.min(1, Math.max(0, ((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy)));
  return gap(p, { x: a.x + dx * t, y: a.y + dy * t });
}

function addPlanet(game: Game, rng: () => number): void {
  const previous = game.planets[game.planets.length - 1];
  const id = previous.id + 1;
  const planet: Planet = {
    id,
    x: between(rng, 120, 380),
    y: previous.y - between(rng, 150, 170) - Math.min(40, id),
    radius: between(rng, 16, 28),
    range: Math.max(100, 130 - id * 0.6),
    orbited: false,
  };
  game.planets.push(planet);

  // Orbs sit near the direct route, so collecting them rewards a good release.
  if (rng() < 0.75) {
    const t = between(rng, 0.45, 0.6);
    game.orbs.push({
      x: previous.x + (planet.x - previous.x) * t + between(rng, -18, 18),
      y: previous.y + (planet.y - previous.y) * t,
      collected: false,
    });
  }

  // Hazards never touch an orbit or the direct route, so there is always a way through.
  if (id < 3 || rng() > Math.min(0.85, 0.35 + id * 0.02)) return;
  const kind = rng() < 0.5 ? 'blackhole' : 'asteroid';
  const radius = kind === 'blackhole' ? 20 : 14;
  for (let attempt = 0; attempt < 8; attempt++) {
    const hazard: Hazard = { x: between(rng, 30, VIEW - 30), y: between(rng, planet.y, previous.y), radius, kind };
    const clearOfOrbits = [previous, planet].every((p) => gap(p, hazard) > MAX_ORBIT + radius + 16);
    if (clearOfOrbits && distanceToSegment(hazard, previous, planet) > radius + 32) {
      game.hazards.push(hazard);
      return;
    }
  }
}

function updateWorld(game: Game, rng: () => number): void {
  while (game.planets[game.planets.length - 1].y > game.cameraY - VIEW) addPlanet(game, rng);
  const visible = (item: Point) => item.y < game.cameraY + VIEW + 150;
  game.planets = game.planets.filter((p) => visible(p) || p === game.tether?.planet);
  game.hazards = game.hazards.filter(visible);
  game.orbs = game.orbs.filter((orb) => !orb.collected && visible(orb));
}

export function createGame(rng: () => number = Math.random): Game {
  const home: Planet = { id: 0, x: VIEW / 2, y: 0, radius: 24, range: 130, orbited: true };
  const distance = 60;
  const game: Game = {
    // Already at orbital speed, so even an instant launch works.
    probe: { x: home.x, y: home.y + distance, vx: -getSpeed(0), vy: 0 },
    tether: { planet: home, angle: Math.PI / 2, distance, direction: 1, swept: 0 },
    holding: false,
    latched: true,
    planets: [home],
    hazards: [],
    orbs: [],
    cameraY: -CAMERA_OFFSET,
    distance: 0,
    score: 0,
    streak: 0,
    orbSincePlanet: false,
    planetsOrbited: 0,
    end: null,
  };
  updateWorld(game, rng);
  return game;
}

/** The planet the probe would tether to right now, if any. */
export function getNearestPlanet({ planets, probe }: Game): Planet | null {
  let nearest: Planet | null = null;
  for (const planet of planets) {
    if (gap(planet, probe) > planet.range) continue;
    if (!nearest || gap(planet, probe) < gap(nearest, probe)) nearest = planet;
  }
  return nearest;
}

function tryTether(game: Game): void {
  const planet = getNearestPlanet(game);
  if (!planet) return;
  const { probe } = game;
  const dx = probe.x - planet.x;
  const dy = probe.y - planet.y;
  game.tether = {
    planet,
    angle: Math.atan2(dy, dx),
    distance: Math.hypot(dx, dy),
    // Keep turning the way the probe was already passing the planet.
    direction: dx * probe.vy - dy * probe.vx >= 0 ? 1 : -1,
    swept: 0,
  };
}

/** Player pressed the button. While it is held, the probe tethers as soon as a planet is in range. */
export function press(game: Game): void {
  if (game.end) return;
  game.holding = true;
  if (!game.tether) tryTether(game);
}

/** Player let go: launch along the tangent of the orbit. */
export function release(game: Game): void {
  if (!game.holding) return;
  game.holding = false;
  game.latched = false;
  game.tether = null;
}

/** Drops the button without launching, so pausing in orbit is safe. */
export function holdForPause(game: Game): void {
  game.holding = false;
  if (game.tether) game.latched = true;
}

function moveProbe(game: Game, dt: number): void {
  const { probe, tether } = game;
  const speed = getSpeed(game.planetsOrbited);
  if (!tether) {
    probe.x += probe.vx * dt;
    probe.y += probe.vy * dt;
    return;
  }
  // Reel the probe smoothly to a comfortable orbit instead of jumping there.
  const target = Math.min(MAX_ORBIT, Math.max(tether.planet.radius + 22, tether.distance));
  tether.distance += (target - tether.distance) * (1 - Math.exp(-6 * dt));
  const turn = (speed / Math.max(tether.distance, 20)) * dt;
  tether.angle += turn * tether.direction;
  tether.swept += turn;
  const cos = Math.cos(tether.angle);
  const sin = Math.sin(tether.angle);
  probe.x = tether.planet.x + cos * tether.distance;
  probe.y = tether.planet.y + sin * tether.distance;
  probe.vx = -sin * speed * tether.direction;
  probe.vy = cos * speed * tether.direction;
}

function getEndReason({ probe, hazards, cameraY }: Game): EndReason | null {
  const hit = hazards.find((h) => gap(h, probe) < h.radius + PROBE_RADIUS);
  if (hit) return hit.kind;
  const offSide = probe.x < -PROBE_RADIUS || probe.x > VIEW + PROBE_RADIUS;
  return offSide || probe.y > cameraY + VIEW + PROBE_RADIUS ? 'drift' : null;
}

/** Advances the game by `dt` seconds. Use small, fixed steps for a stable result. */
export function step(game: Game, dt: number, rng: () => number = Math.random): GameEvent[] {
  if (game.end) return [];
  const events: GameEvent[] = [];
  const { probe } = game;

  if (game.holding && !game.tether) tryTether(game);
  moveProbe(game, dt);

  // A planet counts once, after a quarter turn around it.
  const planet = game.tether?.planet;
  if (planet && !planet.orbited && game.tether && game.tether.swept >= Math.PI / 2) {
    planet.orbited = true;
    game.planetsOrbited++;
    game.score += PLANET_POINTS;
    // Reaching a new planet without an orb on the way breaks the streak.
    if (!game.orbSincePlanet) game.streak = 0;
    game.orbSincePlanet = false;
    events.push({ type: 'planet', at: { x: planet.x, y: planet.y }, points: PLANET_POINTS });
  }

  for (const orb of game.orbs) {
    if (orb.collected || gap(orb, probe) > ORB_PICKUP) continue;
    orb.collected = true;
    game.orbSincePlanet = true;
    game.streak++;
    const points = ORB_POINTS * getMultiplier(game.streak);
    game.score += points;
    events.push({ type: 'orb', at: { x: orb.x, y: orb.y }, points });
  }

  game.distance = Math.max(game.distance, Math.floor(-probe.y / UNITS_PER_LIGHTYEAR));
  const cameraTarget = Math.min(game.cameraY, probe.y - CAMERA_OFFSET);
  game.cameraY += (cameraTarget - game.cameraY) * (1 - Math.exp(-8 * dt));

  game.end = getEndReason(game);
  if (game.end) events.push({ type: 'end', reason: game.end });
  updateWorld(game, rng);
  return events;
}
