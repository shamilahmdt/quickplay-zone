import { useCallback, useEffect, useRef, useState } from 'react';
import type { FC, FormEvent, KeyboardEvent as ReactKeyboardEvent, ReactNode } from 'react';
import { Award, Heart, Keyboard, Pause, Play, RotateCcw, Volume2, VolumeX } from 'lucide-react';
import { audio } from '../../core/audio';
import { storage } from '../../core/storage';
import { useTheme } from '../../context/ThemeContext';
import {
  MAX_LIVES,
  backspace,
  commonPrefixLength,
  createGame,
  getAccuracy,
  getLevel,
  getWpm,
  step,
  submit,
  typeChar,
} from './speedtyper.logic';
import type { Game } from './speedtyper.logic';
import { ageEffects, drawBoard } from './speedtyper.render';
import type { Effect } from './speedtyper.render';

const GAME_ID = 'speedtyper';
const LEADERBOARD_SIZE = 10;
const HUD_INTERVAL_S = 0.25;
const DESKTOP_WIDTH = 1024;
const MIN_BOARD_HEIGHT = 170;
/** Space taken by the sticky page header and the stats row above the board on mobile. */
const MOBILE_CHROME_HEIGHT = 176;

type Status = 'IDLE' | 'PLAYING' | 'PAUSED' | 'GAME_OVER';

const readHud = (game: Game) => ({
  score: game.score,
  lives: game.lives,
  level: getLevel(game.score),
  wpm: getWpm(game),
  accuracy: getAccuracy(game),
  peakWpm: game.peakWpm,
});

const readRecords = () => {
  const stats = storage.getGameStats(GAME_ID);
  return {
    score: stats.highScore,
    wpm: Number(stats.bestWpm) || 0,
    accuracy: Number(stats.bestAccuracy) || 0,
  };
};

export const SpeedTyper: FC = () => {
  const { dark } = useTheme();
  const [status, setStatus] = useState<Status>('IDLE');
  const [hud, setHud] = useState(() => readHud(createGame()));
  const [records, setRecords] = useState(readRecords);
  const [leaderboard, setLeaderboard] = useState(() => storage.getLeaderboard(GAME_ID));
  const [askName, setAskName] = useState(false);
  const [name, setName] = useState('');
  const [muted, setMuted] = useState(() => audio.getMuted());

  // Fast-changing state lives in refs so the board does not re-render React every frame.
  const gameRef = useRef<Game>(createGame());
  const effectsRef = useRef<Effect[]>([]);
  const rawInputRef = useRef('');
  const wrapperRef = useRef<HTMLDivElement>(null);
  const boardRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const syncHud = useCallback(() => setHud(readHud(gameRef.current)), []);

  // Must run inside the tap/click handler, or mobile browsers will not open the keyboard.
  const focusInput = useCallback(() => inputRef.current?.focus({ preventScroll: true }), []);

  const pause = useCallback(() => {
    setStatus('PAUSED');
    inputRef.current?.blur();
  }, []);

  const resume = useCallback(() => {
    setStatus('PLAYING');
    focusInput();
  }, [focusInput]);

  const resetInput = () => {
    rawInputRef.current = '';
    if (inputRef.current) inputRef.current.value = '';
  };

  const startGame = () => {
    gameRef.current = createGame();
    effectsRef.current = [];
    resetInput();
    setAskName(false);
    setName('');
    syncHud();
    storage.incrementPlayCount(GAME_ID);
    setStatus('PLAYING');
    focusInput();
    // Keep the stats and board above the on-screen keyboard.
    if (window.innerWidth < DESKTOP_WIDTH) wrapperRef.current?.scrollIntoView({ block: 'start' });
  };

  const quitGame = () => {
    gameRef.current = createGame();
    effectsRef.current = [];
    syncHud();
    setStatus('IDLE');
  };

  const finishGame = useCallback(() => {
    const game = gameRef.current;
    const best = readRecords();
    storage.updateHighScore(GAME_ID, game.score);
    if (game.score > 0) {
      storage.saveGameStats(GAME_ID, {
        bestWpm: Math.max(best.wpm, game.peakWpm),
        bestAccuracy: Math.max(best.accuracy, getAccuracy(game)),
      });
    }
    setRecords(readRecords());

    const board = storage.getLeaderboard(GAME_ID);
    const lowest = board[LEADERBOARD_SIZE - 1]?.score ?? 0;
    setAskName(game.score > lowest);
    setStatus('GAME_OVER');
    inputRef.current?.blur();
    audio.playGameOver();
  }, []);

  const saveScore = (event: FormEvent) => {
    event.preventDefault();
    const game = gameRef.current;
    storage.addLeaderboardScore(GAME_ID, {
      playerName: name.trim() || 'Anonymous Player',
      score: game.score,
      wpm: game.peakWpm,
      accuracy: getAccuracy(game),
    });
    setLeaderboard(storage.getLeaderboard(GAME_ID));
    setAskName(false);
  };

  const pressKey = (char: string) => {
    const game = gameRef.current;
    const levelBefore = getLevel(game.score);
    const result = typeChar(game, char);
    if (result.type === 'clear') {
      effectsRef.current.push({ word: result.word, kind: 'clear', label: `+${result.points}`, age: 0 });
      if (getLevel(game.score) > levelBefore) audio.playLevelUp();
      else audio.playPoint();
    } else if (result.type === 'miss') {
      audio.playBrickWall();
    }
  };

  // Mobile keyboards do not send usable keydown events, so typing is read by
  // comparing the hidden input's old and new text. This works on desktop too.
  const handleInput = (event: FormEvent<HTMLInputElement>) => {
    const input = event.currentTarget;
    if (status !== 'PLAYING') {
      resetInput();
      return;
    }
    const previous = rawInputRef.current;
    const kept = commonPrefixLength(previous, input.value);
    for (let i = previous.length; i > kept; i--) backspace(gameRef.current);
    for (const char of input.value.slice(kept)) {
      if (/\s/.test(char)) submit(gameRef.current);
      else pressKey(char);
    }
    rawInputRef.current = input.value;
    // Changing the text mid-composition confuses Android keyboards, so wait until it is safe.
    if (!gameRef.current.buffer && !(event.nativeEvent as InputEvent).isComposing) resetInput();
    syncHud();
  };

  const handleInputKeyDown = (event: ReactKeyboardEvent<HTMLInputElement>) => {
    if (event.key !== 'Enter' || status !== 'PLAYING') return;
    event.preventDefault();
    submit(gameRef.current);
    if (!event.nativeEvent.isComposing) resetInput();
  };

  // Tell GamePage when to block page scrolling.
  useEffect(() => {
    const notify = (isPlaying: boolean) => {
      window.dispatchEvent(new CustomEvent('qplay-status', { detail: { isPlaying } }));
    };
    notify(status === 'PLAYING');
    return () => notify(false);
  }, [status]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        if (status === 'PLAYING') pause();
        else if (status === 'PAUSED') resume();
        return;
      }
      // Typing always reaches the game, even after clicking elsewhere on the page.
      const isLetter = /^[a-z]$/i.test(event.key) && !event.ctrlKey && !event.metaKey && !event.altKey;
      if (status === 'PLAYING' && isLetter && document.activeElement !== inputRef.current) focusInput();
    };
    const onHidden = () => {
      if (document.hidden && status === 'PLAYING') pause();
    };
    window.addEventListener('keydown', onKeyDown);
    document.addEventListener('visibilitychange', onHidden);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      document.removeEventListener('visibilitychange', onHidden);
    };
  }, [status, pause, resume, focusInput]);

  // Phone keyboards cover the page instead of resizing it, which would hide the
  // firewall. While playing, shrink the board to fit the part that is still visible.
  useEffect(() => {
    const viewport = window.visualViewport;
    const board = boardRef.current;
    if (status !== 'PLAYING' || !viewport || !board) return;
    const fit = () => {
      board.style.height = '';
      if (window.innerWidth >= DESKTOP_WIDTH) return;
      const available = Math.max(MIN_BOARD_HEIGHT, viewport.height - MOBILE_CHROME_HEIGHT);
      if (available >= board.offsetHeight) return;
      board.style.height = `${available}px`;
      wrapperRef.current?.scrollIntoView({ block: 'start' });
    };
    fit();
    viewport.addEventListener('resize', fit);
    return () => {
      viewport.removeEventListener('resize', fit);
      board.style.height = '';
    };
  }, [status]);

  // Main loop. The board is drawn once when idle, and every frame while playing.
  useEffect(() => {
    const canvas = canvasRef.current;
    const board = boardRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !board || !ctx) return;

    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    let size = { width: 0, height: 0 };
    const draw = () => {
      const focused = status !== 'PLAYING' || document.activeElement === inputRef.current;
      drawBoard(ctx, size.width, size.height, gameRef.current, effectsRef.current, { dark, focused, reducedMotion });
    };
    const resize = () => {
      size = { width: board.clientWidth, height: board.clientHeight };
      const ratio = window.devicePixelRatio || 1;
      canvas.width = Math.round(size.width * ratio);
      canvas.height = Math.round(size.height * ratio);
      ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
      draw();
    };
    resize();
    const observer = new ResizeObserver(resize);
    observer.observe(board);
    if (status !== 'PLAYING') return () => observer.disconnect();

    let frame = 0;
    let last = performance.now();
    let hudTimer = 0;
    const tick = (now: number) => {
      const dt = Math.min(0.1, Math.max(0, (now - last) / 1000));
      last = now;
      const landed = step(gameRef.current, dt);
      effectsRef.current = ageEffects(effectsRef.current, dt);
      for (const word of landed) effectsRef.current.push({ word, kind: 'breach', label: 'BREACH', age: 0 });
      draw();

      hudTimer += dt;
      if (landed.length > 0 || hudTimer >= HUD_INTERVAL_S) {
        hudTimer = 0;
        syncHud();
      }
      if (gameRef.current.lives === 0) {
        finishGame();
        return;
      }
      if (landed.length > 0) audio.playPlayerHit();
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
    };
  }, [status, dark, finishGame, syncHud]);

  const panel = `rounded-[4px] border ${dark ? 'bg-[#1a1a1c] border-slate-800' : 'bg-white border-slate-200'}`;
  const muting = dark ? 'text-slate-400' : 'text-slate-600';
  const strong = dark ? 'text-white' : 'text-slate-900';
  const heading = `text-xs font-bold uppercase tracking-wider mb-4 flex items-center gap-2 ${muting}`;
  const button =
    'flex items-center justify-center gap-2 font-bold px-5 py-2.5 rounded-[4px] border transition-colors uppercase tracking-wider text-xs cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed';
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
  const overlay = `absolute inset-0 z-20 flex flex-col items-center justify-center gap-3 p-4 text-center overflow-y-auto ${
    dark ? 'bg-[#121214]/95' : 'bg-white/95'
  }`;

  const stat = (label: string, value: ReactNode) => (
    <div className="text-center lg:text-left">
      <div className={`text-[11px] font-semibold mb-0.5 ${muting}`}>{label}</div>
      <div className={`h-7 flex items-center justify-center lg:justify-start text-lg lg:text-2xl font-bold font-mono ${strong}`}>
        {value}
      </div>
    </div>
  );

  return (
    <div
      ref={wrapperRef}
      className="w-full max-w-5xl mx-auto grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_20rem] lg:grid-rows-[auto_1fr] gap-3 lg:gap-6 scroll-mt-20"
    >
      {/* Live stats: above the board on mobile, top of the side panel on desktop */}
      <div className={`${panel} grid grid-cols-4 lg:grid-cols-2 gap-2 lg:gap-4 p-3 lg:p-6 lg:col-start-2 lg:row-start-1`}>
        {stat('Score', hud.score)}
        {stat('WPM', hud.wpm)}
        {stat('Accuracy', `${hud.accuracy}%`)}
        {stat(
          'Lives',
          <span role="img" aria-label={`${hud.lives} of ${MAX_LIVES} lives left`} className="flex gap-0.5">
            {Array.from({ length: MAX_LIVES }, (_, i) => (
              <Heart
                key={i}
                className={`w-4 h-4 lg:w-5 lg:h-5 ${i < hud.lives ? 'text-red-500 fill-current' : 'text-slate-500 opacity-50'}`}
              />
            ))}
          </span>
        )}
      </div>

      {/* Board */}
      <div className="lg:col-start-1 lg:row-start-1 lg:row-span-2 min-w-0">
        <div
          ref={boardRef}
          className={`relative w-full h-[300px] sm:h-[420px] lg:h-[540px] rounded-[4px] overflow-hidden border ${
            dark ? 'border-slate-800' : 'border-slate-300'
          }`}
        >
          <canvas ref={canvasRef} className="absolute inset-0 w-full h-full" aria-hidden="true" />
          {/* Invisible, but covers the board: tapping it opens the mobile keyboard natively. */}
          <input
            ref={inputRef}
            type="text"
            aria-label="Type the falling words"
            tabIndex={status === 'PLAYING' ? 0 : -1}
            autoComplete="off"
            autoCorrect="off"
            autoCapitalize="none"
            spellCheck={false}
            enterKeyHint="go"
            onInput={handleInput}
            onKeyDown={handleInputKeyDown}
            onPaste={(event) => event.preventDefault()}
            className="absolute inset-0 z-10 w-full h-full opacity-0 cursor-default"
          />

          {status === 'IDLE' && (
            <div className={overlay}>
              <Keyboard className={`w-10 h-10 ${strong}`} />
              <h3 className={`text-base font-bold uppercase tracking-wider ${strong}`}>Speed Typer</h3>
              <p className={`text-xs max-w-[260px] ${muting}`}>
                Type each falling word before it hits the firewall. Longer words score more.
              </p>
              <button type="button" onClick={startGame} className={`${primary} w-full max-w-xs`}>
                <Play className="w-3.5 h-3.5 fill-current" /> Start Game
              </button>
            </div>
          )}

          {status === 'PAUSED' && (
            <div className={overlay}>
              <h3 className={`text-lg font-bold uppercase tracking-wider ${strong}`}>Game Paused</h3>
              <div className="flex gap-3">
                <button type="button" onClick={resume} className={primary}>
                  <Play className="w-3.5 h-3.5 fill-current" /> Resume
                </button>
                <button type="button" onClick={quitGame} className={secondary}>
                  <RotateCcw className="w-3.5 h-3.5" /> Quit
                </button>
              </div>
            </div>
          )}

          {status === 'GAME_OVER' && (
            <div className={overlay}>
              <h3 className="text-lg font-bold font-mono text-red-500 uppercase tracking-widest">Firewall Breached</h3>
              <dl className={`grid grid-cols-3 gap-4 font-mono ${strong}`}>
                {[
                  ['Score', hud.score],
                  ['Peak WPM', hud.peakWpm],
                  ['Accuracy', `${hud.accuracy}%`],
                ].map(([label, value]) => (
                  <div key={label}>
                    <dt className={`text-[11px] ${muting}`}>{label}</dt>
                    <dd className="text-xl font-bold">{value}</dd>
                  </div>
                ))}
              </dl>
              {askName ? (
                <form onSubmit={saveScore} className="w-full max-w-xs flex flex-col gap-2">
                  <label htmlFor="speedtyper-name" className={`text-xs font-bold ${muting}`}>
                    You made the leaderboard! Enter your name
                  </label>
                  <input
                    id="speedtyper-name"
                    type="text"
                    maxLength={15}
                    autoComplete="off"
                    placeholder="Your name"
                    value={name}
                    onChange={(event) => setName(event.target.value)}
                    className={`w-full rounded-[4px] border px-3 py-2 text-center text-base font-medium focus:outline-none ${
                      dark
                        ? 'bg-[#1a1a1c] border-slate-700 text-white placeholder-slate-500 focus:border-white'
                        : 'bg-white border-slate-300 text-slate-900 placeholder-slate-500 focus:border-slate-900'
                    }`}
                  />
                  <div className="flex gap-2">
                    <button type="submit" className={`${primary} flex-1`}>
                      Save
                    </button>
                    <button type="button" onClick={() => setAskName(false)} className={`${secondary} flex-1`}>
                      Skip
                    </button>
                  </div>
                </form>
              ) : (
                <button type="button" onClick={startGame} className={primary}>
                  <RotateCcw className="w-3.5 h-3.5" /> Play Again
                </button>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Controls, records and leaderboard */}
      <div className="lg:col-start-2 lg:row-start-2 flex flex-col gap-3 lg:gap-6">
        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={status === 'PAUSED' ? resume : pause}
            disabled={status !== 'PLAYING' && status !== 'PAUSED'}
            className={secondary}
          >
            {status === 'PAUSED' ? <Play className="w-4 h-4" /> : <Pause className="w-4 h-4" />}
            {status === 'PAUSED' ? 'Resume' : 'Pause'}
          </button>
          <button
            type="button"
            onClick={() => {
              setMuted(audio.toggleMute());
              if (status === 'PLAYING') focusInput();
            }}
            className={secondary}
          >
            {muted ? <VolumeX className="w-4 h-4 text-red-500" /> : <Volume2 className="w-4 h-4 text-emerald-500" />}
            {muted ? 'Muted' : 'Sound'}
          </button>
        </div>

        <div className={`${panel} p-4 lg:p-6`}>
          <h3 className={heading}>Personal Bests</h3>
          <div className="grid grid-cols-3 gap-2">
            {stat('Score', records.score)}
            {stat('WPM', records.wpm)}
            {stat('Accuracy', `${records.accuracy}%`)}
          </div>
          <p className={`text-xs mt-4 ${muting}`}>Current level: {hud.level}</p>
        </div>

        <div className={`${panel} p-4 lg:p-6`}>
          <h3 className={heading}>
            <Award className="w-4 h-4" /> Top Typists
          </h3>
          {leaderboard.length === 0 ? (
            <p className={`text-xs text-center py-4 ${muting}`}>No scores yet. Be the first!</p>
          ) : (
            <ol className="space-y-2">
              {leaderboard.slice(0, 5).map((entry, index) => (
                <li
                  key={entry.date}
                  className={`flex items-center gap-3 py-2 px-3 rounded-[4px] border ${
                    dark ? 'bg-black/20 border-slate-800' : 'bg-slate-50 border-slate-200'
                  }`}
                >
                  <span className={`text-[11px] font-bold font-mono ${muting}`}>{String(index + 1).padStart(2, '0')}</span>
                  <span className="min-w-0 flex-1">
                    <span className={`block text-xs font-semibold truncate ${strong}`}>{entry.playerName}</span>
                    {entry.wpm !== undefined && entry.accuracy !== undefined && (
                      <span className={`block text-[11px] font-mono ${muting}`}>
                        {entry.wpm} WPM · {entry.accuracy}%
                      </span>
                    )}
                  </span>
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

export default SpeedTyper;
