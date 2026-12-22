import { useCallback, useEffect, useRef, useState } from 'react';
import type { FC, FormEvent } from 'react';
import { Award, Flag, Grid3x3, Play, RotateCcw, Volume2, VolumeX } from 'lucide-react';
import { audio } from '../../core/audio';
import { storage } from '../../core/storage';
import { useTheme } from '../../context/ThemeContext';
import {
  COLS,
  ROWS,
  WIN_POINTS,
  chooseColumn,
  createBoard,
  getLandingCell,
  getWinPoints,
  getWinningCells,
  isFull,
  otherPlayer,
  placeDisc,
} from './four-in-a-row.logic';
import type { Board, Difficulty, Player } from './four-in-a-row.logic';

const GAME_ID = 'four_in_a_row';
const LEADERBOARD_SIZE = 10;
/** A short pause, so the bot's move is easy to follow. */
const BOT_DELAY_MS = 550;
const COLUMNS = Array.from({ length: COLS }, (_, col) => col);
const ROW_LIST = Array.from({ length: ROWS }, (_, row) => row);

type Mode = Difficulty | 'friend';
type Status = 'IDLE' | 'PLAYING' | 'ROUND_OVER' | 'GAME_OVER';
type Result = Player | 'draw' | 'stopped';

const MODES: { id: Mode; label: string }[] = [
  { id: 'easy', label: 'Easy bot' },
  { id: 'medium', label: 'Medium bot' },
  { id: 'hard', label: 'Hard bot' },
  { id: 'friend', label: '2 players' },
];

const readRecords = () => {
  const stats = storage.getGameStats(GAME_ID);
  return { score: stats.highScore, streak: Number(stats.bestStreak) || 0 };
};

export const FourInARow: FC = () => {
  const { dark } = useTheme();
  const [mode, setMode] = useState<Mode>('medium');
  const [status, setStatus] = useState<Status>('IDLE');
  const [board, setBoard] = useState<Board>(createBoard);
  const [turn, setTurn] = useState<Player>(1);
  const [starter, setStarter] = useState<Player>(1);
  const [lastCell, setLastCell] = useState(-1);
  const [column, setColumn] = useState(3);
  const [winningCells, setWinningCells] = useState<number[]>([]);
  const [result, setResult] = useState<Result>('draw');
  const [wins, setWins] = useState({ 1: 0, 2: 0, draw: 0 });
  const [score, setScore] = useState(0);
  const [roundPoints, setRoundPoints] = useState(0);
  const [records, setRecords] = useState(readRecords);
  const [leaderboard, setLeaderboard] = useState(() => storage.getLeaderboard(GAME_ID));
  const [askName, setAskName] = useState(false);
  const [name, setName] = useState('');
  const [muted, setMuted] = useState(() => audio.getMuted());

  const wrapperRef = useRef<HTMLDivElement>(null);
  const columnRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const lastDiscRef = useRef<HTMLSpanElement>(null);

  const isFriend = mode === 'friend';
  const isBotTurn = status === 'PLAYING' && !isFriend && turn === 2;
  const canPlay = status === 'PLAYING' && !isBotTurn;

  const startRound = (first: Player) => {
    setBoard(createBoard());
    setLastCell(-1);
    setWinningCells([]);
    setStarter(first);
    setTurn(first);
    setStatus('PLAYING');
  };

  const startGame = () => {
    setScore(0);
    setWins({ 1: 0, 2: 0, draw: 0 });
    setAskName(false);
    setName('');
    storage.incrementPlayCount(GAME_ID);
    startRound(1);
    // Keep the score and the whole board on screen together.
    if (window.innerWidth < 1024) wrapperRef.current?.scrollIntoView({ block: 'start' });
  };

  const showMenu = () => {
    setBoard(createBoard());
    setLastCell(-1);
    setWinningCells([]);
    setStatus('IDLE');
  };

  /** Ends the run of wins against the bot. */
  const endRun = useCallback((finalScore: number) => {
    const lowest = storage.getLeaderboard(GAME_ID)[LEADERBOARD_SIZE - 1]?.score ?? 0;
    setAskName(finalScore > lowest);
    setStatus('GAME_OVER');
  }, []);

  const stopPlaying = () => {
    if (isFriend) {
      showMenu();
      return;
    }
    setResult('stopped');
    endRun(score);
  };

  const play = useCallback(
    (col: number) => {
      const cell = getLandingCell(board, col);
      if (status !== 'PLAYING' || cell === -1) return;
      const next = placeDisc(board, cell, turn);
      const line = getWinningCells(next, cell);
      setBoard(next);
      setLastCell(cell);
      audio.playBrickWall();

      if (line.length > 0) {
        setWinningCells(line);
        setResult(turn);
        if (mode !== 'friend' && turn === 2) {
          audio.playGameOver();
          endRun(score);
          return;
        }
        const newWins = { ...wins, [turn]: wins[turn] + 1 };
        setWins(newWins);
        audio.playLevelUp();
        if (mode !== 'friend') {
          // Save the records right away, so closing the page never loses them.
          const points = getWinPoints(next, mode);
          setRoundPoints(points);
          setScore(score + points);
          storage.updateHighScore(GAME_ID, score + points);
          storage.saveGameStats(GAME_ID, { bestStreak: Math.max(readRecords().streak, newWins[1]) });
          setRecords(readRecords());
        }
        setStatus('ROUND_OVER');
      } else if (isFull(next)) {
        setResult('draw');
        setWins({ ...wins, draw: wins.draw + 1 });
        setStatus('ROUND_OVER');
      } else {
        setTurn(otherPlayer(turn));
      }
    },
    [board, status, turn, mode, wins, score, endRun]
  );

  const saveScore = (event: FormEvent) => {
    event.preventDefault();
    storage.addLeaderboardScore(GAME_ID, { playerName: name.trim() || 'Anonymous Player', score });
    setLeaderboard(storage.getLeaderboard(GAME_ID));
    setAskName(false);
  };

  useEffect(() => {
    if (!isBotTurn) return;
    const timer = setTimeout(() => play(chooseColumn(board, 2, mode)), BOT_DELAY_MS);
    return () => clearTimeout(timer);
  }, [isBotTurn, board, mode, play]);

  // Drop animation for the newest disc.
  useEffect(() => {
    if (lastCell === -1 || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const height = Math.floor(lastCell / COLS) + 1;
    lastDiscRef.current?.animate([{ transform: `translateY(${height * -125}%)` }, { transform: 'none' }], {
      duration: 120 + height * 45,
      easing: 'cubic-bezier(0.5, 0, 0.9, 0.6)',
    });
  }, [lastCell]);

  // Keyboard: arrows move between columns, 1-7 drop directly. Space and Enter press the focused column.
  useEffect(() => {
    if (status !== 'PLAYING') return;
    const focusColumn = (col: number) => {
      setColumn(col);
      columnRefs.current[col]?.focus({ preventScroll: true });
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
        event.preventDefault();
        focusColumn((column + (event.key === 'ArrowLeft' ? COLS - 1 : 1)) % COLS);
      } else if (event.key >= '1' && event.key <= String(COLS) && !event.repeat) {
        focusColumn(Number(event.key) - 1);
        if (canPlay) play(Number(event.key) - 1);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [status, column, canPlay, play]);

  // Start each round on the board, so the keyboard works straight away.
  useEffect(() => {
    if (status === 'PLAYING') columnRefs.current[3]?.focus({ preventScroll: true });
  }, [status]);

  const panel = `rounded-[4px] border ${dark ? 'bg-[#1a1a1c] border-slate-800' : 'bg-white border-slate-200'}`;
  const soft = dark ? 'text-slate-400' : 'text-slate-600';
  const strong = dark ? 'text-white' : 'text-slate-900';
  const heading = `text-xs font-bold uppercase tracking-wider mb-4 flex items-center gap-2 ${soft}`;
  const button =
    'flex items-center justify-center gap-2 font-bold px-4 min-h-11 rounded-[4px] border transition-colors uppercase tracking-wider text-xs cursor-pointer';
  const primary = `${button} ${
    dark
      ? 'bg-white text-black border-white hover:bg-transparent hover:text-white'
      : 'bg-slate-900 text-white border-slate-900 hover:bg-transparent hover:text-slate-900'
  }`;
  const secondary = `${button} ${
    dark
      ? 'bg-[#1a1a1c] text-slate-300 border-slate-700 hover:border-slate-500 hover:text-white'
      : 'bg-slate-100 text-slate-700 border-slate-200 hover:border-slate-400 hover:text-slate-900'
  }`;

  // The two sides differ in shape (solid disc or ring), not only in shade.
  const discStyle: Record<Player, string> = {
    1: dark ? 'bg-white border-white' : 'bg-slate-900 border-slate-900',
    2: dark ? 'bg-slate-800 border-slate-400' : 'bg-white border-slate-500',
  };
  const disc = (player: Player) => (
    <span aria-hidden className={`inline-block w-4 h-4 rounded-full border-[3px] shrink-0 ${discStyle[player]}`} />
  );

  const names: Record<Player, string> = isFriend ? { 1: 'Player 1', 2: 'Player 2' } : { 1: 'You', 2: 'Bot' };
  let message = 'Connect four in any direction';
  if (status === 'PLAYING') {
    if (isFriend) message = `${names[turn]}'s turn`;
    else message = isBotTurn ? 'Bot is thinking...' : 'Your turn';
  } else if (status === 'ROUND_OVER' || status === 'GAME_OVER') {
    if (result === 'draw') message = 'Draw! The board is full';
    else if (result === 'stopped') message = `Run finished with ${score} points`;
    else if (isFriend) message = `${names[result]} wins!`;
    else message = result === 1 ? `You win! +${roundPoints} points` : `Bot wins. Final score: ${score}`;
  }

  const stat = (label: string, value: string | number) => (
    <div className="text-center">
      <div className={`text-[11px] font-semibold leading-4 ${soft}`}>{label}</div>
      <div className={`text-base leading-6 font-bold font-mono ${strong}`}>{value}</div>
    </div>
  );

  const describeCell = (cell: number) => (board[cell] === 0 ? 'empty' : names[board[cell]]);
  const ghostCell = canPlay ? getLandingCell(board, column) : -1;

  return (
    <div
      ref={wrapperRef}
      className="w-full max-w-5xl mx-auto flex flex-col lg:flex-row lg:justify-center gap-3 lg:gap-6 scroll-mt-20 select-none"
    >
      {/* Score, board and round controls */}
      <div className="w-full max-w-[560px] mx-auto lg:mx-0 flex flex-col gap-2">
        <div className={`${panel} p-2 sm:p-3 grid grid-cols-3 gap-1`}>
          {isFriend ? (
            <>
              {stat('Player 1 wins', wins[1])}
              {stat('Draws', wins.draw)}
              {stat('Player 2 wins', wins[2])}
            </>
          ) : (
            <>
              {stat('Score', score)}
              {stat('Wins in a row', wins[1])}
              {stat('Best', records.score)}
            </>
          )}
        </div>

        <p
          role="status"
          className={`min-h-7 flex items-center justify-center gap-2 text-sm font-bold ${
            status === 'GAME_OVER' && result === 2 ? 'text-red-500' : strong
          }`}
        >
          {status === 'PLAYING' && disc(turn)}
          {status !== 'PLAYING' && status !== 'IDLE' && (result === 1 || result === 2) && disc(result)}
          {message}
        </p>

        <div
          className={`relative rounded-[4px] border overflow-hidden p-1.5 sm:p-2 ${
            dark ? 'bg-[#09090b] border-slate-800' : 'bg-slate-200 border-slate-300'
          }`}
        >
          <div className="grid grid-cols-7" role="group" aria-label="Board, 7 columns">
            {COLUMNS.map((col) => (
              <button
                key={col}
                type="button"
                ref={(element) => {
                  columnRefs.current[col] = element;
                }}
                aria-label={`Column ${col + 1}, top to bottom: ${ROW_LIST.map((row) => describeCell(row * COLS + col)).join(', ')}`}
                aria-disabled={!canPlay || getLandingCell(board, col) === -1}
                tabIndex={status === 'IDLE' ? -1 : 0}
                onFocus={() => setColumn(col)}
                onPointerEnter={() => setColumn(col)}
                onClick={() => {
                  setColumn(col);
                  if (canPlay) play(col);
                }}
                className={`flex flex-col gap-1 sm:gap-1.5 p-0.5 sm:p-1 rounded-[4px] touch-manipulation focus:outline-none focus-visible:ring-2 focus-visible:ring-inset ${
                  dark ? 'focus-visible:ring-white' : 'focus-visible:ring-slate-900'
                } ${canPlay ? 'cursor-pointer' : 'cursor-default'} ${
                  canPlay && col === column ? (dark ? 'bg-white/10' : 'bg-slate-900/10') : ''
                }`}
              >
                {ROW_LIST.map((row) => {
                  const cell = row * COLS + col;
                  const owner = board[cell];
                  const isWinner = winningCells.includes(cell);
                  return (
                    <span
                      key={row}
                      className={`relative block w-full aspect-square rounded-full ${dark ? 'bg-[#1f1f23]' : 'bg-slate-50'} ${
                        cell === ghostCell ? `border-2 border-dashed ${dark ? 'border-slate-400' : 'border-slate-500'}` : ''
                      }`}
                    >
                      {owner !== 0 && (
                        <span
                          ref={cell === lastCell ? lastDiscRef : undefined}
                          className={`absolute inset-0 rounded-full border-[5px] sm:border-8 ${discStyle[owner]} ${
                            isWinner ? 'outline-4 -outline-offset-2 outline-emerald-500' : ''
                          } ${winningCells.length > 0 && !isWinner ? 'opacity-40' : ''}`}
                        >
                          {cell === lastCell && !isWinner && (
                            <span
                              className={`absolute inset-0 m-auto w-1.5 h-1.5 rounded-full ${
                                (owner === 1) === dark ? 'bg-slate-900' : 'bg-white'
                              }`}
                            />
                          )}
                        </span>
                      )}
                    </span>
                  );
                })}
              </button>
            ))}
          </div>

          {status === 'IDLE' && (
            <div
              className={`absolute inset-0 z-20 flex flex-col items-center justify-center gap-3 p-4 text-center ${
                dark ? 'bg-[#121214]/95' : 'bg-white/95'
              }`}
            >
              <Grid3x3 className={`hidden sm:block w-10 h-10 ${strong}`} />
              <h3 className={`text-base font-bold uppercase tracking-wider ${strong}`}>Four in a Row</h3>
              <div role="group" aria-label="Opponent" className="grid grid-cols-2 gap-2 w-full max-w-xs">
                {MODES.map(({ id, label }) => (
                  <button
                    key={id}
                    type="button"
                    aria-pressed={mode === id}
                    onClick={() => setMode(id)}
                    className={`${button} ${
                      mode === id
                        ? dark
                          ? 'border-white text-white bg-white/10'
                          : 'border-slate-900 text-slate-900 bg-slate-900/10'
                        : dark
                          ? 'border-slate-700 text-slate-400 hover:text-white'
                          : 'border-slate-300 text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
              <button type="button" onClick={startGame} className={`${primary} w-full max-w-xs`}>
                <Play className="w-3.5 h-3.5 fill-current" /> Start Game
              </button>
            </div>
          )}
        </div>

        {status === 'PLAYING' && (
          <button type="button" onClick={stopPlaying} className={secondary}>
            <Flag className="w-3.5 h-3.5" /> {isFriend ? 'Back to Menu' : 'End Run'}
          </button>
        )}

        {status === 'ROUND_OVER' && (
          <div className="grid grid-cols-2 gap-2">
            <button type="button" onClick={() => startRound(otherPlayer(starter))} className={primary}>
              <Play className="w-3.5 h-3.5 fill-current" /> Next Round
            </button>
            <button type="button" onClick={stopPlaying} className={secondary}>
              <Flag className="w-3.5 h-3.5" /> {isFriend ? 'Back to Menu' : 'End Run'}
            </button>
          </div>
        )}

        {status === 'GAME_OVER' &&
          (askName ? (
            <form onSubmit={saveScore} className="flex flex-col gap-2">
              <label htmlFor="four-in-a-row-name" className={`text-xs font-bold text-center ${soft}`}>
                You made the leaderboard! Enter your name
              </label>
              <div className="flex gap-2">
                <input
                  id="four-in-a-row-name"
                  type="text"
                  maxLength={15}
                  autoComplete="off"
                  placeholder="Your name"
                  value={name}
                  onChange={(event) => setName(event.target.value)}
                  className={`min-w-0 flex-1 rounded-[4px] border px-3 text-base font-medium select-text focus:outline-none ${
                    dark
                      ? 'bg-[#1a1a1c] border-slate-700 text-white placeholder-slate-500 focus:border-white'
                      : 'bg-white border-slate-300 text-slate-900 placeholder-slate-500 focus:border-slate-900'
                  }`}
                />
                <button type="submit" className={primary}>
                  Save
                </button>
                <button type="button" onClick={() => setAskName(false)} className={secondary}>
                  Skip
                </button>
              </div>
            </form>
          ) : (
            <div className="grid grid-cols-2 gap-2">
              <button type="button" onClick={startGame} className={primary}>
                <RotateCcw className="w-3.5 h-3.5" /> Play Again
              </button>
              <button type="button" onClick={showMenu} className={secondary}>
                Change Opponent
              </button>
            </div>
          ))}
      </div>

      {/* Sound, records, rules and leaderboard */}
      <div className="w-full max-w-[560px] mx-auto lg:mx-0 lg:w-80 flex flex-col gap-3 lg:gap-6">
        <button type="button" onClick={() => setMuted(audio.toggleMute())} className={secondary}>
          {muted ? <VolumeX className="w-4 h-4 text-red-500" /> : <Volume2 className="w-4 h-4 text-emerald-500" />}
          {muted ? 'Muted' : 'Sound'}
        </button>

        <div className={`${panel} p-4 lg:p-6`}>
          <h3 className={heading}>Personal Bests</h3>
          <div className="grid grid-cols-2 gap-2">
            {stat('Score', records.score)}
            {stat('Wins in a row', records.streak)}
          </div>
        </div>

        <div className={`${panel} p-4 lg:p-6`}>
          <h3 className={heading}>Scoring</h3>
          <ul className={`text-xs space-y-2 ${soft}`}>
            <li>
              Beat the bot: {WIN_POINTS.easy} (easy), {WIN_POINTS.medium} (medium) or {WIN_POINTS.hard} (hard)
            </li>
            <li>Win early: +1 for every empty space left</li>
            <li>Your score grows until the bot beats you. A draw keeps the run going</li>
          </ul>
        </div>

        <div className={`${panel} p-4 lg:p-6`}>
          <h3 className={heading}>
            <Award className="w-4 h-4" /> Top Strategists
          </h3>
          {leaderboard.length === 0 ? (
            <p className={`text-xs text-center py-4 ${soft}`}>No winning runs yet.</p>
          ) : (
            <ol className="space-y-2">
              {leaderboard.slice(0, 5).map((entry, index) => (
                <li
                  key={entry.date}
                  className={`flex items-center gap-3 py-2 px-3 rounded-[4px] border ${
                    dark ? 'bg-black/20 border-slate-800' : 'bg-slate-50 border-slate-200'
                  }`}
                >
                  <span className={`text-[11px] font-bold font-mono ${soft}`}>{String(index + 1).padStart(2, '0')}</span>
                  <span className={`min-w-0 flex-1 text-xs font-semibold truncate ${strong}`}>{entry.playerName}</span>
                  <span className={`text-xs font-bold font-mono ${strong}`}>{entry.score}</span>
                </li>
              ))}
            </ol>
          )}
        </div>
      </div>
    </div>
  );
};

export default FourInARow;
