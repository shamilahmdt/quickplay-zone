import { PROBE_RADIUS, VIEW, getNearestPlanet } from './gravity-orbit.logic';
import type { Game, GameEvent, Point } from './gravity-orbit.logic';

interface Particle extends Point {
  vx: number;
  vy: number;
  age: number;
  life: number;
  size: number;
  color: string;
}

interface Label extends Point {
  text: string;
  age: number;
}

/** Purely visual state: nothing here affects the rules. */
export interface Effects {
  trail: (Point & { age: number })[];
  particles: Particle[];
  labels: Label[];
  time: number;
}

const TRAIL_LIFE_S = 0.9;
const LABEL_LIFE_S = 0.9;
const AIM_LENGTH = 70;

const PALETTES = {
  dark: {
    sky: '#09090b',
    star: '#e8e8ea',
    planet: ['#67e8f9', '#0e7490'],
    done: ['#94a3b8', '#334155'],
    ring: '34, 211, 238',
    probe: '#ffffff',
    trail: '34, 211, 238',
    orb: '#facc15',
    hole: '168, 85, 247',
    holeCore: '#000000',
    rock: '239, 68, 68',
    rockCore: '#450a0a',
    label: '#facc15',
    glow: 14,
  },
  light: {
    sky: '#f8fafc',
    star: '#cbd5e1',
    planet: ['#22d3ee', '#155e75'],
    done: ['#cbd5e1', '#64748b'],
    ring: '14, 116, 144',
    probe: '#0f172a',
    trail: '14, 116, 144',
    orb: '#ca8a04',
    hole: '126, 34, 206',
    holeCore: '#1e1b4b',
    rock: '220, 38, 38',
    rockCore: '#fecaca',
    label: '#854d0e',
    glow: 0,
  },
};

// Fixed pseudo-random stars. Each drifts at its own depth to give parallax.
const STARS = Array.from({ length: 70 }, (_, i) => ({
  x: (i * 197.3) % VIEW,
  y: (i * i * 31.7) % VIEW,
  size: 0.6 + (i % 3) * 0.5,
  depth: 0.1 + (i % 3) * 0.12,
}));

const ROCK_SHAPE = [1, 0.82, 1.05, 0.88, 1.08, 0.8, 1, 0.9];

export const createEffects = (): Effects => ({ trail: [], particles: [], labels: [], time: 0 });

function burst(effects: Effects, at: Point, colors: string[], count: number, speed: number): void {
  for (let i = 0; i < count; i++) {
    const angle = Math.random() * Math.PI * 2;
    const velocity = speed * (0.2 + Math.random() * 0.8);
    effects.particles.push({
      x: at.x,
      y: at.y,
      vx: Math.cos(angle) * velocity,
      vy: Math.sin(angle) * velocity,
      age: 0,
      life: 0.3 + Math.random() * 0.5,
      size: 1 + Math.random() * 2,
      color: colors[i % colors.length],
    });
  }
}

export function applyEvent(effects: Effects, event: GameEvent, probe: Point): void {
  if (event.type === 'end') {
    burst(effects, probe, ['#ef4444', '#f97316', '#a855f7', '#facc15'], 90, 170);
    return;
  }
  effects.labels.push({ ...event.at, text: `+${event.points}`, age: 0 });
  if (event.type === 'orb') burst(effects, event.at, ['#facc15', '#fde047'], 16, 90);
  else burst(effects, probe, ['#22d3ee', '#67e8f9'], 10, 70);
}

export function stepEffects(effects: Effects, game: Game, dt: number): void {
  effects.time += dt;
  for (const point of effects.trail) point.age += dt;
  effects.trail = effects.trail.filter((point) => point.age < TRAIL_LIFE_S);
  if (!game.end) effects.trail.push({ x: game.probe.x, y: game.probe.y, age: 0 });

  for (const p of effects.particles) {
    p.age += dt;
    p.x += p.vx * dt;
    p.y += p.vy * dt;
  }
  effects.particles = effects.particles.filter((p) => p.age < p.life);
  for (const label of effects.labels) label.age += dt;
  effects.labels = effects.labels.filter((label) => label.age < LABEL_LIFE_S);
}

export function drawScene(ctx: CanvasRenderingContext2D, game: Game, effects: Effects, dark: boolean): void {
  const colors = dark ? PALETTES.dark : PALETTES.light;
  const { probe, tether } = game;
  const pulse = (Math.sin(effects.time * 5) + 1) / 2;
  const circle = (x: number, y: number, radius: number) => {
    ctx.beginPath();
    ctx.arc(x, y, radius, 0, Math.PI * 2);
  };

  ctx.fillStyle = colors.sky;
  ctx.fillRect(0, 0, VIEW, VIEW);
  ctx.fillStyle = colors.star;
  for (const star of STARS) {
    const y = (((star.y - game.cameraY * star.depth) % VIEW) + VIEW) % VIEW;
    ctx.fillRect(star.x, y, star.size, star.size);
  }

  ctx.save();
  ctx.translate(0, -game.cameraY);

  // Ring around the planet the probe is using, or could tether to now.
  const active = tether?.planet ?? (game.end ? null : getNearestPlanet(game));
  for (const planet of game.planets) {
    const isActive = planet === active;
    ctx.setLineDash(isActive ? [] : [4, 8]);
    ctx.lineWidth = isActive ? 2 : 1;
    ctx.strokeStyle = `rgba(${colors.ring}, ${isActive ? 0.55 : 0.22})`;
    circle(planet.x, planet.y, planet.range);
    ctx.stroke();
    ctx.setLineDash([]);

    const [light, shade] = planet.orbited ? colors.done : colors.planet;
    const fill = ctx.createRadialGradient(
      planet.x - planet.radius * 0.4,
      planet.y - planet.radius * 0.4,
      planet.radius * 0.1,
      planet.x,
      planet.y,
      planet.radius
    );
    fill.addColorStop(0, light);
    fill.addColorStop(1, shade);
    ctx.shadowColor = light;
    ctx.shadowBlur = planet.orbited ? 0 : colors.glow;
    ctx.fillStyle = fill;
    circle(planet.x, planet.y, planet.radius);
    ctx.fill();
    ctx.shadowBlur = 0;
  }

  for (const hazard of game.hazards) {
    const isHole = hazard.kind === 'blackhole';
    const color = isHole ? colors.hole : colors.rock;
    ctx.fillStyle = `rgba(${color}, ${0.12 + pulse * 0.2})`;
    circle(hazard.x, hazard.y, hazard.radius + 5 + pulse * 5);
    ctx.fill();
    ctx.strokeStyle = `rgb(${color})`;
    ctx.lineWidth = 2.5;
    ctx.fillStyle = isHole ? colors.holeCore : colors.rockCore;
    if (isHole) {
      circle(hazard.x, hazard.y, hazard.radius);
    } else {
      // Jagged outline, so hazards are recognisable by shape as well as colour.
      ctx.beginPath();
      ROCK_SHAPE.forEach((scale, i) => {
        const angle = (i / ROCK_SHAPE.length) * Math.PI * 2 + effects.time * 0.6;
        ctx.lineTo(
          hazard.x + Math.cos(angle) * hazard.radius * scale,
          hazard.y + Math.sin(angle) * hazard.radius * scale
        );
      });
      ctx.closePath();
    }
    ctx.fill();
    ctx.stroke();
    if (isHole) {
      ctx.lineWidth = 1.5;
      for (const offset of [0, Math.PI]) {
        ctx.beginPath();
        ctx.arc(hazard.x, hazard.y, hazard.radius * 0.6, offset - effects.time * 3, offset - effects.time * 3 + 2);
        ctx.stroke();
      }
    }
  }

  for (const orb of game.orbs) {
    ctx.shadowColor = colors.orb;
    ctx.shadowBlur = colors.glow;
    ctx.fillStyle = colors.orb;
    const size = 6 + pulse * 1.5;
    ctx.beginPath();
    ctx.moveTo(orb.x, orb.y - size * 1.4);
    ctx.lineTo(orb.x + size, orb.y);
    ctx.lineTo(orb.x, orb.y + size * 1.4);
    ctx.lineTo(orb.x - size, orb.y);
    ctx.closePath();
    ctx.fill();
    ctx.shadowBlur = 0;
  }

  // Flat ends: round ones overlap and make the see-through trail look beaded.
  ctx.lineCap = 'butt';
  for (let i = 1; i < effects.trail.length; i++) {
    const strength = 1 - effects.trail[i].age / TRAIL_LIFE_S;
    ctx.strokeStyle = `rgba(${colors.trail}, ${strength * 0.8})`;
    ctx.lineWidth = 1 + strength * 4;
    ctx.beginPath();
    ctx.moveTo(effects.trail[i - 1].x, effects.trail[i - 1].y);
    ctx.lineTo(effects.trail[i].x, effects.trail[i].y);
    ctx.stroke();
  }

  if (tether && !game.end) {
    ctx.lineCap = 'round';
    ctx.strokeStyle = `rgba(${colors.ring}, 0.7)`;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(tether.planet.x, tether.planet.y);
    ctx.lineTo(probe.x, probe.y);
    ctx.stroke();

    // Dotted line showing where the probe goes if the player lets go now.
    const speed = Math.hypot(probe.vx, probe.vy) || 1;
    ctx.setLineDash([2, 7]);
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(probe.x, probe.y);
    ctx.lineTo(probe.x + (probe.vx / speed) * AIM_LENGTH, probe.y + (probe.vy / speed) * AIM_LENGTH);
    ctx.stroke();
    ctx.setLineDash([]);
  }

  if (!game.end) {
    ctx.shadowColor = `rgb(${colors.trail})`;
    ctx.shadowBlur = colors.glow;
    ctx.fillStyle = colors.probe;
    circle(probe.x, probe.y, PROBE_RADIUS);
    ctx.fill();
    ctx.shadowBlur = 0;
  }

  for (const p of effects.particles) {
    ctx.globalAlpha = 1 - p.age / p.life;
    ctx.fillStyle = p.color;
    circle(p.x, p.y, p.size);
    ctx.fill();
  }

  ctx.font = 'bold 16px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
  ctx.textAlign = 'center';
  ctx.fillStyle = colors.label;
  for (const label of effects.labels) {
    ctx.globalAlpha = 1 - label.age / LABEL_LIFE_S;
    ctx.fillText(label.text, label.x, label.y - 34 - label.age * 24);
  }
  ctx.restore();
}
