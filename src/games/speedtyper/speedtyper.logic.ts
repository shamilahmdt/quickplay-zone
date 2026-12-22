// Pure game rules for Speed Typer (no React, no DOM) so they are easy to test.
import { WORDS } from './speedtyper.words';

export const MAX_LIVES = 3;
export const POINTS_PER_LETTER = 10;
export const POINTS_PER_LEVEL = 500;
const MAX_ACTIVE_WORDS = 8;
const PEAK_WINDOW_S = 15;
const PEAK_MIN_WINDOW_S = 5;

export interface FallingWord {
  id: number;
  text: string;
  /** Horizontal position, 0 (left) to 1 (right). Independent of board size. */
  x: number;
  /** Fall progress, 0 (top) to 1 (firewall). */
  y: number;
  speedFactor: number;
}

export interface Game {
  words: FallingWord[];
  /** What the player has typed so far, mistakes included. */
  buffer: string;
  /** The word the player is part-way through. */
  targetId: number | null;
  score: number;
  lives: number;
  elapsed: number;
  spawnTimer: number;
  nextId: number;
  correctKeys: number;
  totalKeys: number;
  clearedChars: number;
  recentClears: { at: number; chars: number }[];
  peakWpm: number;
}

export type KeyResult =
  | { type: 'ignored' }
  | { type: 'hit' }
  | { type: 'miss' }
  | { type: 'clear'; word: FallingWord; points: number };

export function createGame(): Game {
  return {
    words: [],
    buffer: '',
    targetId: null,
    score: 0,
    lives: MAX_LIVES,
    elapsed: 0,
    spawnTimer: 0,
    nextId: 1,
    correctKeys: 0,
    totalKeys: 0,
    clearedChars: 0,
    recentClears: [],
    peakWpm: 0,
  };
}

export const getLevel = (score: number): number => 1 + Math.floor(score / POINTS_PER_LEVEL);

/** Seconds a word takes to fall from the top to the firewall. */
export const getFallTime = (level: number): number => Math.max(4.5, 13 * 0.93 ** (level - 1));

/** Seconds between spawns. */
export const getSpawnInterval = (level: number): number => Math.max(0.9, 2.6 * 0.92 ** (level - 1));

export const getMaxWordLength = (level: number): number => Math.min(12, 5 + level);

export function getAccuracy(game: Game): number {
  return game.totalKeys === 0 ? 100 : Math.round((game.correctKeys / game.totalKeys) * 100);
}

/** Average speed over the whole run, using the standard five characters per word. */
export function getWpm(game: Game): number {
  return game.elapsed < 1 ? 0 : Math.round(game.clearedChars / 5 / (game.elapsed / 60));
}

export function commonPrefixLength(a: string, b: string): number {
  let i = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i++;
  return i;
}

/** Picks a word that cannot be confused with one already on the board. */
export function pickWord(active: FallingWord[], level: number, rng: () => number): string | null {
  const maxLength = getMaxWordLength(level);
  const clash = (a: string, b: string) => a.startsWith(b) || b.startsWith(a);
  const safe = WORDS.filter((w) => w.length <= maxLength && !active.some((a) => clash(a.text, w)));
  const initials = new Set(active.map((a) => a.text[0]));
  const unique = safe.filter((w) => !initials.has(w[0]));
  const pool = unique.length > 0 ? unique : safe;
  return pool.length > 0 ? pool[Math.floor(rng() * pool.length)] : null;
}

function clearBuffer(game: Game): void {
  game.buffer = '';
  game.targetId = null;
}

/** Advances the game by `dt` seconds and returns the words that hit the firewall. */
export function step(game: Game, dt: number, rng: () => number = Math.random): FallingWord[] {
  if (game.lives <= 0) return [];
  game.elapsed += dt;
  const level = getLevel(game.score);

  const fall = dt / getFallTime(level);
  for (const word of game.words) word.y += fall * word.speedFactor;

  const landed = game.words.filter((w) => w.y >= 1);
  if (landed.length > 0) {
    game.words = game.words.filter((w) => w.y < 1);
    game.lives = Math.max(0, game.lives - landed.length);
    if (landed.some((w) => w.id === game.targetId)) clearBuffer(game);
    if (game.lives === 0) return landed;
  }

  game.spawnTimer -= dt;
  // An empty board spawns at once, so fast typists are never left waiting.
  if ((game.spawnTimer <= 0 || game.words.length === 0) && game.words.length < MAX_ACTIVE_WORDS) {
    const text = pickWord(game.words, level, rng);
    if (text) {
      game.words.push({ id: game.nextId++, text, x: rng(), y: 0, speedFactor: 0.94 + rng() * 0.12 });
    }
    game.spawnTimer = getSpawnInterval(level);
  }
  return landed;
}

function recordClear(game: Game, chars: number): void {
  game.clearedChars += chars;
  game.recentClears.push({ at: game.elapsed, chars });
  game.recentClears = game.recentClears.filter((c) => game.elapsed - c.at <= PEAK_WINDOW_S);
  const windowSeconds = Math.min(PEAK_WINDOW_S, Math.max(PEAK_MIN_WINDOW_S, game.elapsed));
  const windowChars = game.recentClears.reduce((sum, c) => sum + c.chars, 0);
  game.peakWpm = Math.max(game.peakWpm, Math.round(windowChars / 5 / (windowSeconds / 60)));
}

/** Handles one typed character. A word clears as soon as its last letter is typed. */
export function typeChar(game: Game, char: string): KeyResult {
  const key = char.toLowerCase();
  if (game.lives <= 0 || !/^[a-z]$/.test(key)) return { type: 'ignored' };

  game.totalKeys++;
  const next = game.buffer + key;
  const matches = game.words.filter((w) => w.text.startsWith(next));

  if (matches.length === 0) {
    // A wrong first letter is not kept, so there is nothing to delete.
    if (game.buffer) game.buffer = next;
    return { type: 'miss' };
  }

  game.correctKeys++;
  // If several words match, aim for the one closest to the firewall.
  const target = matches.reduce((lowest, w) => (w.y > lowest.y ? w : lowest));
  if (target.text !== next) {
    game.buffer = next;
    game.targetId = target.id;
    return { type: 'hit' };
  }

  const points = target.text.length * POINTS_PER_LETTER;
  game.words = game.words.filter((w) => w.id !== target.id);
  game.score += points;
  recordClear(game, target.text.length);
  clearBuffer(game);
  return { type: 'clear', word: target, points };
}

export function backspace(game: Game): void {
  game.buffer = game.buffer.slice(0, -1);
  if (!game.buffer) game.targetId = null;
}

/** Space / Enter. Finished words clear themselves, so this drops an unfinished attempt. */
export function submit(game: Game): void {
  clearBuffer(game);
}
