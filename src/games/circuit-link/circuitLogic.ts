// Pure game logic for Circuit Link (no React) so it is easy to test.

export type Difficulty = "easy" | "medium" | "hard";
export type TileKind = "straight" | "corner" | "tee" | "cross" | "source" | "target";

export interface Tile {
  kind: TileKind;
  /** Solved-orientation connection mask (bits: N=1, E=2, S=4, W=8). */
  base: number;
  /** Cumulative quarter-turns clockwise. Never wrapped, so CSS transitions never spin backwards. */
  rot: number;
}

export interface Level {
  size: number;
  source: number;
  tiles: Tile[];
}

export const N = 1;
export const E = 2;
export const S = 4;
export const W = 8;

export const GRID_SIZE: Record<Difficulty, number> = { easy: 4, medium: 5, hard: 6 };

const DIRS = [
  { bit: N, dr: -1, dc: 0, opp: S },
  { bit: E, dr: 0, dc: 1, opp: W },
  { bit: S, dr: 1, dc: 0, opp: N },
  { bit: W, dr: 0, dc: -1, opp: E },
];

/** Rotate a connection mask clockwise by `quarters` quarter-turns. */
export function rotateMask(mask: number, quarters: number): number {
  const q = ((quarters % 4) + 4) % 4;
  let m = mask;
  for (let i = 0; i < q; i++) m = ((m << 1) | (m >> 3)) & 15;
  return m;
}

export function tileMask(tile: Tile): number {
  return tile.kind === "source" ? tile.base : rotateMask(tile.base, tile.rot);
}

function bitCount(m: number): number {
  return (m & 1) + ((m >> 1) & 1) + ((m >> 2) & 1) + ((m >> 3) & 1);
}

function classify(mask: number): TileKind {
  switch (bitCount(mask)) {
    case 1:
      return "target";
    case 2:
      return mask === (N | S) || mask === (E | W) ? "straight" : "corner";
    case 3:
      return "tee";
    default:
      return "cross";
  }
}

/** BFS from the power source. Returns the set of powered tile indexes. */
export function computePowered(tiles: Tile[], size: number, source: number): Set<number> {
  const masks = tiles.map(tileMask);
  const powered = new Set<number>([source]);
  const queue = [source];
  while (queue.length) {
    const i = queue.shift()!;
    const r = Math.floor(i / size);
    const c = i % size;
    for (const d of DIRS) {
      if (!(masks[i] & d.bit)) continue;
      const nr = r + d.dr;
      const nc = c + d.dc;
      if (nr < 0 || nc < 0 || nr >= size || nc >= size) continue;
      const j = nr * size + nc;
      if (powered.has(j) || !(masks[j] & d.opp)) continue;
      powered.add(j);
      queue.push(j);
    }
  }
  return powered;
}

export function targetIndexes(tiles: Tile[]): number[] {
  return tiles.flatMap((t, i) => (t.kind === "target" ? [i] : []));
}

export function countConnected(tiles: Tile[], powered: Set<number>): number {
  return targetIndexes(tiles).filter((i) => powered.has(i)).length;
}

/**
 * Builds a guaranteed-solvable level: grow a random spanning tree from the
 * source, derive each tile's type from its connections, then scramble rotations.
 */
export function generateLevel(difficulty: Difficulty, rng: () => number = Math.random): Level {
  const size = GRID_SIZE[difficulty];
  const total = size * size;
  const source = Math.floor(rng() * total);
  const masks = new Array<number>(total).fill(0);
  const inTree = new Set<number>([source]);
  type Edge = { a: number; b: number; bit: number; opp: number };
  const edges: Edge[] = [];

  const pushEdges = (a: number) => {
    const r = Math.floor(a / size);
    const c = a % size;
    for (const d of DIRS) {
      const nr = r + d.dr;
      const nc = c + d.dc;
      if (nr < 0 || nc < 0 || nr >= size || nc >= size) continue;
      edges.push({ a, b: nr * size + nc, bit: d.bit, opp: d.opp });
    }
  };

  pushEdges(source);
  while (edges.length) {
    // Favor recent edges (long winding paths) but keep some branching.
    const idx = rng() < 0.7 ? edges.length - 1 - Math.floor(rng() * Math.min(3, edges.length)) : Math.floor(rng() * edges.length);
    const [e] = edges.splice(idx, 1);
    if (inTree.has(e.b)) continue;
    masks[e.a] |= e.bit;
    masks[e.b] |= e.opp;
    inTree.add(e.b);
    pushEdges(e.b);
  }

  const solved: Tile[] = masks.map((m, i) => ({
    kind: i === source ? "source" : classify(m),
    base: m,
    rot: 0,
  }));

  // Scramble, rerolling in the rare case the puzzle starts already solved.
  for (let attempt = 0; attempt < 50; attempt++) {
    const tiles = solved.map((t) =>
      t.kind === "source" || t.kind === "cross" ? { ...t } : { ...t, rot: 1 + Math.floor(rng() * 3) }
    );
    const powered = computePowered(tiles, size, source);
    if (countConnected(tiles, powered) < targetIndexes(tiles).length) {
      return { size, source, tiles };
    }
  }
  // Fallback: force one rotation on the first rotatable non-cross tile.
  const tiles = solved.map((t) => ({ ...t }));
  const first = tiles.find((t) => t.kind !== "source" && t.kind !== "cross");
  if (first) first.rot = 1;
  return { size, source, tiles };
}

export function formatTime(ms: number): string {
  const total = Math.floor(ms / 1000);
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${s.toString().padStart(2, "0")}`;
}