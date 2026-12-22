import { useState, useEffect, useRef, useCallback } from 'react';
import type { FC } from 'react';
import {
  Play,
  Pause,
  RotateCcw,
  Volume2,
  VolumeX,
  Trophy,
  Clock,
  Layers,
  Sparkles,
} from 'lucide-react';
import { storage } from '../../core/storage';
import { audio } from '../../core/audio';
import { useTheme } from '../../context/ThemeContext';
import {
  DIFFICULTY_CONFIGS,
  createDeck,
  formatTime,
} from './memory-match.logic';
import type { Difficulty, CardItem } from './memory-match.logic';

const GAME_ID = 'memory_match';

type GameStatus = 'IDLE' | 'PLAYING' | 'PAUSED' | 'COMPLETED';

export const MemoryMatch: FC = () => {
  const { dark } = useTheme();

  const [difficulty, setDifficulty] = useState<Difficulty>('MEDIUM');
  const [cards, setCards] = useState<CardItem[]>(() => createDeck('MEDIUM'));
  const [flippedIds, setFlippedIds] = useState<number[]>([]);
  const [mismatchIds, setMismatchIds] = useState<number[]>([]);
  const [moves, setMoves] = useState(0);
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const [status, setStatus] = useState<GameStatus>('IDLE');
  const [isChecking, setIsChecking] = useState(false);
  const [muted, setMuted] = useState(audio.getMuted());
  const [newRecord, setNewRecord] = useState<{ time: boolean; moves: boolean }>({
    time: false,
    moves: false,
  });

  const [stats, setStats] = useState(() => storage.getGameStats(GAME_ID));
  const mismatchTimerRef = useRef<number | null>(null);

  const config = DIFFICULTY_CONFIGS[difficulty];
  const matchedPairs = cards.filter((c) => c.isMatched).length / 2;

  const clearPendingTimer = useCallback(() => {
    if (mismatchTimerRef.current !== null) {
      window.clearTimeout(mismatchTimerRef.current);
      mismatchTimerRef.current = null;
    }
  }, []);

  const resetBoard = useCallback(
    (nextDifficulty: Difficulty = difficulty, autoStart = false) => {
      clearPendingTimer();
      setDifficulty(nextDifficulty);
      setCards(createDeck(nextDifficulty));
      setFlippedIds([]);
      setMismatchIds([]);
      setMoves(0);
      setElapsedSeconds(0);
      setIsChecking(false);
      setNewRecord({ time: false, moves: false });
      setStatus(autoStart ? 'PLAYING' : 'IDLE');
      if (autoStart) {
        storage.incrementPlayCount(GAME_ID);
      }
    },
    [clearPendingTimer, difficulty]
  );

  const startGame = useCallback(() => {
    if (status === 'IDLE') {
      storage.incrementPlayCount(GAME_ID);
      setStatus('PLAYING');
    } else if (status === 'PAUSED') {
      setStatus('PLAYING');
    } else if (status === 'COMPLETED') {
      resetBoard(difficulty, true);
    }
  }, [difficulty, resetBoard, status]);

  const togglePause = useCallback(() => {
    if (status === 'PLAYING') {
      setStatus('PAUSED');
    } else if (status === 'PAUSED') {
      setStatus('PLAYING');
    }
  }, [status]);

  const toggleMute = () => {
    const next = audio.toggleMute();
    setMuted(next);
  };

  // Timer tick
  useEffect(() => {
    if (status !== 'PLAYING') return;
    const interval = window.setInterval(() => {
      setElapsedSeconds((prev) => prev + 1);
    }, 1000);
    return () => window.clearInterval(interval);
  }, [status]);

  // Cleanup mismatch timer on unmount
  useEffect(() => {
    return () => clearPendingTimer();
  }, [clearPendingTimer]);

  // Keyboard shortcuts: R to restart, Spacebar to pause/resume
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) {
        return;
      }
      if (e.code === 'Space') {
        e.preventDefault();
        if (status === 'IDLE') {
          startGame();
        } else if (status === 'PLAYING' || status === 'PAUSED') {
          togglePause();
        }
      } else if (e.key === 'r' || e.key === 'R') {
        e.preventDefault();
        resetBoard(difficulty, true);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [difficulty, resetBoard, startGame, status, togglePause]);

  const handleCardClick = (cardId: number) => {
    if (status !== 'PLAYING' || isChecking) return;

    const target = cards.find((c) => c.id === cardId);
    if (!target || target.isFlipped || target.isMatched) return;

    audio.playBrickPaddle();

    const updatedCards = cards.map((c) =>
      c.id === cardId ? { ...c, isFlipped: true } : c
    );
    setCards(updatedCards);

    const nextFlipped = [...flippedIds, cardId];
    setFlippedIds(nextFlipped);

    if (nextFlipped.length === 2) {
      const nextMoves = moves + 1;
      setMoves(nextMoves);
      setIsChecking(true);

      const [firstId, secondId] = nextFlipped;
      const firstCard = updatedCards.find((c) => c.id === firstId)!;
      const secondCard = updatedCards.find((c) => c.id === secondId)!;

      if (firstCard.symbol === secondCard.symbol) {
        // Match found
        audio.playSnakeEat();

        const matchedDeck = updatedCards.map((c) =>
          c.id === firstId || c.id === secondId ? { ...c, isMatched: true } : c
        );
        setCards(matchedDeck);
        setFlippedIds([]);
        setIsChecking(false);

        // Check for board completion
        const allMatched = matchedDeck.every((c) => c.isMatched);
        if (allMatched) {
          setStatus('COMPLETED');
          audio.playSnakeGolden();

          const { isNewBestTime, isNewBestMoves } = storage.updateBestTimeAndMoves(
            GAME_ID,
            difficulty,
            elapsedSeconds,
            nextMoves
          );
          setNewRecord({ time: isNewBestTime, moves: isNewBestMoves });
          setStats(storage.getGameStats(GAME_ID));
        }
      } else {
        // Mismatch: flash & flip back after 700ms
        setMismatchIds([firstId, secondId]);
        audio.playBrickWall();

        mismatchTimerRef.current = window.setTimeout(() => {
          setCards((prev) =>
            prev.map((c) =>
              c.id === firstId || c.id === secondId ? { ...c, isFlipped: false } : c
            )
          );
          setFlippedIds([]);
          setMismatchIds([]);
          setIsChecking(false);
          mismatchTimerRef.current = null;
        }, 700);
      }
    }
  };

  const bestTime = stats.bestTimes?.[difficulty];
  const bestMoves = stats.bestMoves?.[difficulty];

  return (
    <div className="w-full max-w-3xl mx-auto flex flex-col gap-2.5 sm:gap-4 select-none">
      {/* Top Control & Difficulty Bar */}
      <div
        className={`flex flex-wrap items-center justify-between gap-2 p-2 sm:p-3.5 rounded-xl border ${
          dark
            ? 'bg-slate-900 border-slate-800 text-slate-100'
            : 'bg-white border-slate-200 text-slate-900'
        }`}
      >
        {/* Difficulty Selector */}
        <div className="flex items-center gap-1 sm:gap-1.5 flex-wrap">
          {(['EASY', 'MEDIUM', 'HARD'] as Difficulty[]).map((level) => {
            const active = difficulty === level;
            return (
              <button
                key={level}
                onClick={() => resetBoard(level, status === 'PLAYING')}
                className={`min-h-9 sm:min-h-0 px-2.5 py-1 sm:px-3 sm:py-1.5 rounded-lg text-[11px] sm:text-xs font-semibold tracking-wide transition-colors cursor-pointer ${
                  active
                    ? dark
                      ? 'bg-slate-100 text-slate-900'
                      : 'bg-slate-900 text-white'
                    : dark
                    ? 'bg-slate-800 text-slate-300 hover:bg-slate-700'
                    : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                }`}
              >
                {DIFFICULTY_CONFIGS[level].label}
              </button>
            );
          })}
        </div>

        {/* Action Buttons */}
        <div className="flex items-center gap-2">
          {(status === 'PLAYING' || status === 'PAUSED') && (
            <button
              onClick={togglePause}
              className={`flex items-center justify-center gap-1.5 min-h-9 min-w-9 sm:min-h-0 px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                dark
                  ? 'bg-slate-800 hover:bg-slate-700 text-slate-200'
                  : 'bg-slate-100 hover:bg-slate-200 text-slate-700'
              }`}
              title="Pause / Resume (Space)"
            >
              {status === 'PAUSED' ? <Play className="w-3.5 h-3.5" /> : <Pause className="w-3.5 h-3.5" />}
              <span className="hidden sm:inline">{status === 'PAUSED' ? 'Resume' : 'Pause'}</span>
            </button>
          )}

          <button
            onClick={() => resetBoard(difficulty, true)}
            className={`flex items-center justify-center gap-1.5 min-h-9 min-w-9 sm:min-h-0 px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
              dark
                ? 'bg-slate-800 hover:bg-slate-700 text-slate-200'
                : 'bg-slate-100 hover:bg-slate-200 text-slate-700'
            }`}
            title="Restart Board (R)"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Restart</span>
          </button>

          <button
            onClick={toggleMute}
            className={`flex items-center justify-center min-h-9 min-w-9 sm:min-h-0 sm:min-w-0 p-2 rounded-lg transition-colors cursor-pointer ${
              dark
                ? 'bg-slate-800 hover:bg-slate-700 text-slate-300'
                : 'bg-slate-100 hover:bg-slate-200 text-slate-700'
            }`}
            aria-label={muted ? 'Unmute sound' : 'Mute sound'}
          >
            {muted ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
          </button>
        </div>
      </div>

      {/* HUD Telemetry Strip */}
      <div className="grid grid-cols-4 gap-1.5 sm:gap-2.5">
        <div
          className={`flex items-center gap-2 sm:gap-3 p-2 sm:p-3 rounded-xl border ${
            dark ? 'bg-slate-900 border-slate-800' : 'bg-white border-slate-200'
          }`}
        >
          <div className={`hidden sm:flex p-2 rounded-lg ${dark ? 'bg-slate-800 text-slate-300' : 'bg-slate-100 text-slate-600'}`}>
            <Layers className="w-4 h-4" />
          </div>
          <div>
            <div className="text-[10px] sm:text-[11px] uppercase tracking-wider opacity-60 font-semibold">Moves</div>
            <div className="text-sm sm:text-lg font-mono font-bold leading-tight">{moves}</div>
          </div>
        </div>

        <div
          className={`flex items-center gap-2 sm:gap-3 p-2 sm:p-3 rounded-xl border ${
            dark ? 'bg-slate-900 border-slate-800' : 'bg-white border-slate-200'
          }`}
        >
          <div className={`hidden sm:flex p-2 rounded-lg ${dark ? 'bg-slate-800 text-slate-300' : 'bg-slate-100 text-slate-600'}`}>
            <Clock className="w-4 h-4" />
          </div>
          <div>
            <div className="text-[10px] sm:text-[11px] uppercase tracking-wider opacity-60 font-semibold">Time</div>
            <div className="text-sm sm:text-lg font-mono font-bold leading-tight">{formatTime(elapsedSeconds)}</div>
          </div>
        </div>

        <div
          className={`flex items-center gap-2 sm:gap-3 p-2 sm:p-3 rounded-xl border ${
            dark ? 'bg-slate-900 border-slate-800' : 'bg-white border-slate-200'
          }`}
        >
          <div className={`hidden sm:flex p-2 rounded-lg ${dark ? 'bg-slate-800 text-slate-300' : 'bg-slate-100 text-slate-600'}`}>
            <Sparkles className="w-4 h-4" />
          </div>
          <div>
            <div className="text-[10px] sm:text-[11px] uppercase tracking-wider opacity-60 font-semibold">Pairs</div>
            <div className="text-sm sm:text-lg font-mono font-bold leading-tight">
              {matchedPairs}/{config.pairs}
            </div>
          </div>
        </div>

        <div
          className={`flex items-center gap-2 sm:gap-3 p-2 sm:p-3 rounded-xl border ${
            dark ? 'bg-slate-900 border-slate-800' : 'bg-white border-slate-200'
          }`}
        >
          <div className={`hidden sm:flex p-2 rounded-lg ${dark ? 'bg-slate-800 text-slate-300' : 'bg-slate-100 text-slate-600'}`}>
            <Trophy className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <div className="text-[10px] sm:text-[11px] uppercase tracking-wider opacity-60 font-semibold truncate">Best</div>
            <div className="text-[11px] sm:text-sm font-mono font-bold leading-tight truncate">
              {bestTime !== undefined ? formatTime(bestTime) : '--:--'}
              <span className="hidden sm:inline"> · {bestMoves !== undefined ? `${bestMoves}m` : '--'}</span>
            </div>
          </div>
        </div>
      </div>

      {/* Card Grid Arena */}
      <div
        className={`relative rounded-xl border p-2.5 sm:p-5 overflow-hidden ${
          dark
            ? 'bg-slate-950 border-slate-800'
            : 'bg-slate-50 border-slate-200'
        }`}
      >
        <div
          className={`grid ${config.gridClass} gap-2 sm:gap-3 mx-auto ${
            difficulty === 'HARD' ? 'max-w-[300px] sm:max-w-2xl' : 'max-w-[320px] sm:max-w-lg'
          } ${
            status === 'PAUSED' ? 'blur-md opacity-40 pointer-events-none' : ''
          } transition-all duration-200`}
        >
          {cards.map((card) => {
            const isRevealed = card.isFlipped || card.isMatched;
            const isMismatched = mismatchIds.includes(card.id);

            return (
              <button
                key={card.id}
                type="button"
                onClick={() => handleCardClick(card.id)}
                disabled={status !== 'PLAYING' || isRevealed || isChecking}
                aria-label={isRevealed ? `Card ${card.symbol}` : 'Hidden card'}
                className="group relative aspect-square w-full cursor-pointer focus:outline-none"
                style={{ perspective: '1000px' }}
              >
                <div
                  className="relative w-full h-full transition-transform duration-500"
                  style={{
                    transformStyle: 'preserve-3d',
                    transform: isRevealed ? 'rotateY(180deg)' : 'rotateY(0deg)',
                  }}
                >
                  {/* Card Back (Face Down) */}
                  <div
                    className={`absolute inset-0 rounded-lg sm:rounded-xl border flex items-center justify-center transition-colors duration-200 ${
                      dark
                        ? 'bg-slate-800 border-slate-700 group-hover:border-slate-500'
                        : 'bg-slate-200 border-slate-300 group-hover:border-slate-400'
                    }`}
                    style={{ backfaceVisibility: 'hidden' }}
                  >
                    <div
                      className={`w-5 h-5 sm:w-8 sm:h-8 rounded border rotate-45 flex items-center justify-center ${
                        dark ? 'border-slate-600 bg-slate-700/50' : 'border-slate-300 bg-white/60'
                      }`}
                    >
                      <div
                        className={`w-1.5 h-1.5 sm:w-2 sm:h-2 rounded-sm ${
                          dark ? 'bg-slate-500' : 'bg-slate-400'
                        }`}
                      />
                    </div>
                  </div>

                  {/* Card Front (Face Up) */}
                  <div
                    className={`absolute inset-0 rounded-lg sm:rounded-xl border flex items-center justify-center text-2xl sm:text-4xl transition-colors duration-200 ${
                      card.isMatched
                        ? dark
                          ? 'bg-emerald-950/60 border-emerald-600/70'
                          : 'bg-emerald-50 border-emerald-500'
                        : isMismatched
                        ? dark
                          ? 'bg-rose-950/60 border-rose-600/70'
                          : 'bg-rose-50 border-rose-400'
                        : dark
                        ? 'bg-slate-800 border-slate-500'
                        : 'bg-white border-slate-400'
                    }`}
                    style={{
                      backfaceVisibility: 'hidden',
                      transform: 'rotateY(180deg)',
                    }}
                  >
                    <span className={card.isMatched ? 'scale-110 transition-transform duration-300' : ''}>
                      {card.symbol}
                    </span>
                  </div>
                </div>
              </button>
            );
          })}
        </div>

        {/* IDLE Overlay */}
        {status === 'IDLE' && (
          <div className="absolute inset-0 z-10 flex flex-col items-center justify-center bg-slate-950/70 backdrop-blur-sm p-6 text-center text-white">
            <div className="text-4xl mb-3">🃏</div>
            <h2 className="text-2xl sm:text-3xl font-bold tracking-tight mb-2">Memory Match</h2>
            <p className="text-sm text-slate-300 max-w-sm mb-6">
              Flip two cards at a time to find all {config.pairs} matching pairs in the fewest moves and fastest time.
            </p>
            <button
              onClick={startGame}
              className="flex items-center gap-2 px-6 py-3 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white font-semibold shadow-lg shadow-indigo-600/30 transition-all cursor-pointer active:scale-95"
            >
              <Play className="w-4 h-4 fill-current" />
              Start Game
            </button>
          </div>
        )}

        {/* PAUSED Overlay */}
        {status === 'PAUSED' && (
          <div className="absolute inset-0 z-10 flex flex-col items-center justify-center bg-slate-950/65 backdrop-blur-sm p-6 text-center text-white">
            <h2 className="text-2xl font-bold mb-2">Game Paused</h2>
            <p className="text-sm text-slate-300 mb-5">Press Spacebar or click Resume to continue.</p>
            <button
              onClick={togglePause}
              className="flex items-center gap-2 px-6 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white font-semibold shadow-lg transition-all cursor-pointer"
            >
              <Play className="w-4 h-4 fill-current" />
              Resume
            </button>
          </div>
        )}

        {/* COMPLETED Overlay */}
        {status === 'COMPLETED' && (
          <div className="absolute inset-0 z-10 flex flex-col items-center justify-center bg-slate-950/80 backdrop-blur-md p-6 text-center text-white">
            <div className="w-14 h-14 rounded-2xl bg-emerald-500/20 border border-emerald-400/40 flex items-center justify-center mb-3 text-emerald-400">
              <Trophy className="w-7 h-7" />
            </div>
            <h2 className="text-2xl sm:text-3xl font-bold mb-1">Board Cleared!</h2>
            <p className="text-xs uppercase tracking-widest text-indigo-300 font-semibold mb-4">
              {config.label}
            </p>

            <div className="grid grid-cols-2 gap-3 w-full max-w-xs mb-5">
              <div className="bg-slate-900/90 border border-slate-700 rounded-xl p-3">
                <div className="text-[11px] uppercase text-slate-400">Time</div>
                <div className="text-xl font-mono font-bold text-cyan-400">
                  {formatTime(elapsedSeconds)}
                </div>
                {newRecord.time && (
                  <span className="inline-block mt-1 text-[10px] px-2 py-0.5 rounded-full bg-amber-500/20 text-amber-300 font-semibold">
                    New Best!
                  </span>
                )}
              </div>
              <div className="bg-slate-900/90 border border-slate-700 rounded-xl p-3">
                <div className="text-[11px] uppercase text-slate-400">Moves</div>
                <div className="text-xl font-mono font-bold text-indigo-400">{moves}</div>
                {newRecord.moves && (
                  <span className="inline-block mt-1 text-[10px] px-2 py-0.5 rounded-full bg-amber-500/20 text-amber-300 font-semibold">
                    New Best!
                  </span>
                )}
              </div>
            </div>

            <button
              onClick={() => resetBoard(difficulty, true)}
              className="flex items-center gap-2 px-6 py-3 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-semibold shadow-lg shadow-emerald-600/30 transition-all cursor-pointer active:scale-95"
            >
              <RotateCcw className="w-4 h-4" />
              Play Again
            </button>
          </div>
        )}
      </div>
    </div>
  );
};

export default MemoryMatch;
