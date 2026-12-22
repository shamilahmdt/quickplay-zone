import { BOARD, FOOT_Y, HALF_WIDTH, toBoard } from './lunar-lander.logic';
import type { Controls, Mission } from './lunar-lander.logic';

interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  age: number;
  life: number;
  size: number;
  color: string;
}

export type Particles = Particle[];

const MAX_PARTICLES = 400;
const EXHAUST = ['#22d3ee', '#38bdf8', '#f97316', '#facc15'];
const FIRE = ['#ef4444', '#f97316', '#facc15', '#fb923c'];

const PALETTES = {
  dark: {
    sky: '#09090b',
    star: '#e8e8ea',
    ground: '#18181b',
    ridge: '#94a3b8',
    hull: '#e8e8ea',
    hullFill: '#27272a',
    window: '#22d3ee',
    pads: { 1: '#4ade80', 2: '#22d3ee', 4: '#facc15' },
  },
  light: {
    sky: '#f8fafc',
    star: '#cbd5e1',
    ground: '#cbd5e1',
    ridge: '#334155',
    hull: '#0f172a',
    hullFill: '#ffffff',
    window: '#0891b2',
    pads: { 1: '#15803d', 2: '#0e7490', 4: '#a16207' },
  },
};

// Fixed pseudo-random stars, so they do not move between frames.
const STARS = Array.from({ length: 60 }, (_, i) => ({
  x: (i * 197.3) % BOARD,
  y: (i * i * 31.7) % 330,
  size: 0.6 + (i % 3) * 0.4,
}));

const pick = (colors: string[]) => colors[Math.floor(Math.random() * colors.length)];

export function addExhaust(particles: Particles, { lander, fuel }: Mission, controls: Controls): void {
  if (fuel <= 0) return;
  const emit = (x: number, y: number, dirX: number, dirY: number, speed: number, size: number) => {
    const from = toBoard(lander, x, y);
    const to = toBoard(lander, x + dirX, y + dirY);
    const spread = speed * 0.25;
    particles.push({
      ...from,
      vx: lander.vx + (to.x - from.x) * speed + (Math.random() - 0.5) * spread,
      vy: lander.vy + (to.y - from.y) * speed + (Math.random() - 0.5) * spread,
      age: 0,
      life: 0.25 + Math.random() * 0.35,
      size,
      color: pick(EXHAUST),
    });
  };
  if (controls.thrust) {
    emit(-1.5, FOOT_Y - 3, 0, 1, 110, 2);
    emit(1.5, FOOT_Y - 3, 0, 1, 110, 2);
  }
  // Each side thruster fires away from the direction of the turn.
  if (controls.right && !controls.left) emit(-8, -6, -1, 0, 60, 1.2);
  if (controls.left && !controls.right) emit(8, -6, 1, 0, 60, 1.2);
}

export function addExplosion(particles: Particles, { lander }: Mission): void {
  for (let i = 0; i < 130; i++) {
    const angle = Math.random() * Math.PI * 2;
    const speed = 15 + Math.random() * 130;
    particles.push({
      x: lander.x,
      y: lander.y,
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed - 30,
      age: 0,
      life: 0.5 + Math.random() * 0.9,
      size: 1 + Math.random() * 2.5,
      color: pick(FIRE),
    });
  }
}

export function stepParticles(particles: Particles, gravity: number, dt: number): Particles {
  for (const p of particles) {
    p.age += dt;
    p.vy += gravity * dt;
    p.x += p.vx * dt;
    p.y += p.vy * dt;
  }
  return particles.filter((p) => p.age < p.life).slice(-MAX_PARTICLES);
}

export function drawScene(ctx: CanvasRenderingContext2D, mission: Mission, particles: Particles, dark: boolean): void {
  const colors = dark ? PALETTES.dark : PALETTES.light;
  const { terrain, pads, lander, phase } = mission;

  ctx.fillStyle = colors.sky;
  ctx.fillRect(0, 0, BOARD, BOARD);
  ctx.fillStyle = colors.star;
  for (const star of STARS) ctx.fillRect(star.x, star.y, star.size, star.size);

  ctx.lineJoin = 'round';
  ctx.beginPath();
  terrain.forEach((p, i) => (i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
  ctx.strokeStyle = colors.ridge;
  ctx.lineWidth = 1.5;
  ctx.stroke();
  ctx.lineTo(BOARD, BOARD);
  ctx.lineTo(0, BOARD);
  ctx.closePath();
  ctx.fillStyle = colors.ground;
  ctx.fill();

  ctx.font = 'bold 15px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  for (const pad of pads) {
    const color = colors.pads[pad.multiplier];
    ctx.save();
    ctx.shadowColor = color;
    ctx.shadowBlur = dark ? 10 : 0;
    ctx.fillStyle = color;
    ctx.fillRect(pad.x1, pad.y - 1, pad.x2 - pad.x1, 4);
    ctx.restore();
    ctx.fillStyle = color;
    ctx.fillText(`${pad.multiplier}×`, (pad.x1 + pad.x2) / 2, pad.y + 9);
  }

  for (const p of particles) {
    ctx.globalAlpha = 1 - p.age / p.life;
    ctx.fillStyle = p.color;
    ctx.beginPath();
    ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalAlpha = 1;

  if (phase === 'crashed') return;

  ctx.save();
  ctx.translate(lander.x, lander.y);
  ctx.rotate(lander.angle);
  ctx.strokeStyle = colors.hull;
  ctx.fillStyle = colors.hullFill;
  ctx.lineWidth = 1.5;
  // Legs and feet
  ctx.beginPath();
  for (const side of [-1, 1]) {
    ctx.moveTo(side * 5, 3);
    ctx.lineTo(side * (HALF_WIDTH - 2), FOOT_Y - 1);
    ctx.moveTo(side * (HALF_WIDTH - 5), FOOT_Y - 1);
    ctx.lineTo(side * HALF_WIDTH, FOOT_Y - 1);
  }
  ctx.stroke();
  // Engine bell
  ctx.beginPath();
  ctx.moveTo(-2, 4);
  ctx.lineTo(-4, 8);
  ctx.lineTo(4, 8);
  ctx.lineTo(2, 4);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
  // Cabin
  ctx.beginPath();
  ctx.moveTo(-4, -9);
  ctx.lineTo(4, -9);
  ctx.lineTo(7, -4);
  ctx.lineTo(7, 4);
  ctx.lineTo(-7, 4);
  ctx.lineTo(-7, -4);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = colors.window;
  ctx.beginPath();
  ctx.arc(0, -3, 2.6, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}
