export type Difficulty = 'EASY' | 'MEDIUM' | 'HARD';

export interface DifficultyConfig {
  label: string;
  cols: number;
  rows: number;
  pairs: number;
  gridClass: string;
}

export const DIFFICULTY_CONFIGS: Record<Difficulty, DifficultyConfig> = {
  EASY: {
    label: 'Easy (3×4)',
    cols: 4,
    rows: 3,
    pairs: 6,
    gridClass: 'grid-cols-3 sm:grid-cols-4',
  },
  MEDIUM: {
    label: 'Medium (4×4)',
    cols: 4,
    rows: 4,
    pairs: 8,
    gridClass: 'grid-cols-4',
  },
  HARD: {
    label: 'Hard (4×6)',
    cols: 6,
    rows: 4,
    pairs: 12,
    gridClass: 'grid-cols-4 sm:grid-cols-6',
  },
};

export const CARD_SYMBOLS = [
  '🍎', '🍌', '🍓', '🥑', '🍒', '🍍',
  '🍇', '🍉', '🥝', '🍑', '🍋', '🥥',
];

export interface CardItem {
  id: number;
  symbol: string;
  isFlipped: boolean;
  isMatched: boolean;
}

/**
 * Fisher-Yates shuffle returning a new array.
 */
export function shuffleArray<T>(items: T[]): T[] {
  const arr = [...items];
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

/**
 * Creates a shuffled deck of paired cards for the given difficulty.
 */
export function createDeck(difficulty: Difficulty): CardItem[] {
  const { pairs } = DIFFICULTY_CONFIGS[difficulty];
  const selectedSymbols = shuffleArray(CARD_SYMBOLS).slice(0, pairs);
  const doubled = [...selectedSymbols, ...selectedSymbols];
  const shuffled = shuffleArray(doubled);

  return shuffled.map((symbol, index) => ({
    id: index,
    symbol,
    isFlipped: false,
    isMatched: false,
  }));
}

/**
 * Formats elapsed seconds as MM:SS.
 */
export function formatTime(totalSeconds: number): string {
  const mins = Math.floor(totalSeconds / 60);
  const secs = totalSeconds % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}
