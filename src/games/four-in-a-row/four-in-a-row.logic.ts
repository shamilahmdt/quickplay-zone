// Pure rules and bot for Four in a Row (no React, no DOM) so they are easy to test.
// The board is a flat list of cells, row by row from the top left.

export const COLS = 7;
export const ROWS = 6;
export const CELLS = COLS * ROWS;

export type Player = 1 | 2;
export type Cell = 0 | Player;
export type Board = readonly Cell[];
export type Difficulty = 'easy' | 'medium' | 'hard';

/** Base points for beating the bot. Every empty cell left adds one more. */
export const WIN_POINTS: Record<Difficulty, number> = { easy: 50, medium: 100, hard: 200 };

/** How many moves the bot looks ahead. */
const SEARCH_DEPTH: Record<Difficulty, number> = { easy: 1, medium: 3, hard: 6 };
/** Easy overlooks things now and then, so beginners get openings. */
const EASY_MISTAKE_CHANCE = 0.25;
const WIN_VALUE = 100_000;
/** Middle columns first: they are usually stronger, and good moves first makes the search faster. */
const COLUMN_ORDER = [3, 2, 4, 1, 5, 0, 6];

/** Every possible line of four, as cell indexes. */
const LINES: number[][] = [];
for (let row = 0; row < ROWS; row++) {
  for (let col = 0; col < COLS; col++) {
    for (const [dRow, dCol] of [[0, 1], [1, 0], [1, 1], [1, -1]]) {
      const lastRow = row + dRow * 3;
      const lastCol = col + dCol * 3;
      if (lastRow >= ROWS || lastCol < 0 || lastCol >= COLS) continue;
      LINES.push([0, 1, 2, 3].map((i) => (row + dRow * i) * COLS + col + dCol * i));
    }
  }
}
const LINES_THROUGH = Array.from({ length: CELLS }, (_, cell) => LINES.filter((line) => line.includes(cell)));

export const createBoard = (): Board => new Array<Cell>(CELLS).fill(0);

export const otherPlayer = (player: Player): Player => (player === 1 ? 2 : 1);

/** The cell a disc dropped in `col` would land in, or -1 when the column is full. */
export function getLandingCell(board: Board, col: number): number {
  for (let cell = (ROWS - 1) * COLS + col; cell >= 0; cell -= COLS) {
    if (board[cell] === 0) return cell;
  }
  return -1;
}

export function placeDisc(board: Board, cell: number, player: Player): Board {
  const next = [...board];
  next[cell] = player;
  return next;
}

/** All cells that are part of a four made by the disc in `cell`. Empty when there is none. */
export function getWinningCells(board: Board, cell: number): number[] {
  const player = board[cell];
  if (player === 0) return [];
  const won = LINES_THROUGH[cell].filter((line) => line.every((c) => board[c] === player));
  return [...new Set(won.flat())];
}

export const isFull = (board: Board): boolean => board.every((cell) => cell !== 0);

export const getWinPoints = (board: Board, difficulty: Difficulty): number =>
  WIN_POINTS[difficulty] + board.filter((cell) => cell === 0).length;

/** Values open lines for `player`: more discs in a line that is not blocked is better. */
function evaluate(board: Board, player: Player): number {
  let value = 0;
  for (const line of LINES) {
    let own = 0;
    let rival = 0;
    for (const cell of line) {
      if (board[cell] === player) own++;
      else if (board[cell] !== 0) rival++;
    }
    if (own > 0 && rival > 0) continue;
    value += own * own * own - rival * rival * rival;
  }
  return value;
}

/** Negamax with alpha-beta pruning. Quicker wins and slower losses get better values. */
function search(board: Cell[], player: Player, depth: number, alpha: number, beta: number): number {
  if (depth === 0) return evaluate(board, player);
  let best = -Infinity;
  for (const col of COLUMN_ORDER) {
    const cell = getLandingCell(board, col);
    if (cell === -1) continue;
    const value = tryMove(board, cell, player, depth, alpha, beta);
    best = Math.max(best, value);
    alpha = Math.max(alpha, value);
    if (alpha >= beta) break;
  }
  return best === -Infinity ? 0 : best; // No free column: a draw.
}

function tryMove(board: Cell[], cell: number, player: Player, depth: number, alpha: number, beta: number): number {
  board[cell] = player;
  const won = LINES_THROUGH[cell].some((line) => line.every((c) => board[c] === player));
  const value = won ? WIN_VALUE + depth : -search(board, otherPlayer(player), depth - 1, -beta, -alpha);
  board[cell] = 0;
  return value;
}

/** Picks the bot's column. Equally good columns are chosen at random, so games differ. */
export function chooseColumn(
  board: Board,
  player: Player,
  difficulty: Difficulty,
  rng: () => number = Math.random
): number {
  const open = COLUMN_ORDER.filter((col) => getLandingCell(board, col) !== -1);
  if (open.length === 0) return -1;
  const pick = (cols: number[]) => cols[Math.floor(rng() * cols.length)];
  if (difficulty === 'easy' && rng() < EASY_MISTAKE_CHANCE) return pick(open);

  const work = [...board];
  let best = -Infinity;
  let choices: number[] = [];
  for (const col of open) {
    // One below the best value, so a tie is still recognised as a tie.
    const value = tryMove(work, getLandingCell(work, col), player, SEARCH_DEPTH[difficulty], best - 1, Infinity);
    if (value > best) {
      best = value;
      choices = [col];
    } else if (value === best) {
      choices.push(col);
    }
  }
  return pick(choices);
}
