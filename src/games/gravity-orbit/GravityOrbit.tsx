import { useCallback, useEffect, useRef, useState } from 'react';
import type { FC, FormEvent } from 'react';
import { Award, Orbit, Pause, Play, RotateCcw, Volume2, VolumeX } from 'lucide-react';
import { audio } from '../../core/audio';
import { storage } from '../../core/storage';
import { useTheme } from '../../context/ThemeContext';
import { VIEW, createGame, getMultiplier, holdForPause, press, release, step } from './gravity-orbit.logic';
import type { EndReason, Game, GameEvent } from './gravity-orbit.logic';
import { applyEvent, createEffects, drawScene, stepEffects } from './gravity-orbit.render';
import type { Effects } from './gravity-orbit.render';

const GAME_ID = 'gravity_orbit';
const LEADERBOARD_SIZE = 10;
const PHYSICS_STEP_S = 1 / 120;
const HUD_INTERVAL_S = 0.1;
/** How long the explosion stays visible before the game-over screen. */
const END_DELAY_S = 0.8;
/** Canvas pixels per game unit, so lines stay sharp on high-density screens. */
const RESOLUTION = 2;

type Status = 'IDLE' | 'PLAYING' | 'PAUSED' | 'GAME_OVER';

const END_MESSAGES: Record<EndReason, string> = {
  blackhole: 'You fell into a black hole.',
  asteroid: 'You hit an asteroid.',
  drift: 'You drifted off into deep space.',
};

const readHud = (game: Game) => ({
  score: game.score,
  distance: game.distance,
  multiplier: getMultiplier(game.streak),
  planets: game.planetsOrbited,
  waiting: game.latched,
});

const readRecords = () => {
  const stats = storage.getGameStats(GAME_ID);
  return { score: stats.highScore, distance: Number(stats.bestDistance) || 0 };
};

export const GravityOrbit: FC = () => {
  const { dark } = useTheme();
  const [firstGame] = useState(() => createGame());
  const [status, setStatus] = useState<Status>('IDLE');
  const [hud, setHud] = useState(() => readHud(firstGame));
  const [endReason, setEndReason] = useState<EndReason>('drift');
  const [records, setRecords] = useState(readRecords);
  const [leaderboard, setLeaderboard] = useState(() => storage.getLeaderboard(GAME_ID));
  const [askName, setAskName] = useState(false);
  const [name, setName] = useState('');
  const [muted, setMuted] = useState(() => audio.getMuted());

  // Fast-changing state lives in refs so the board does not re-render React every frame.
  const gameRef = useRef<Game>(firstGame);
  const effectsRef = useRef<Effects>(createEffects());
  const endTimerRef = useRef(0);
  const wrapperRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);

  const resetGame = () => {
    gameRef.current = createGame();
    effectsRef.current = createEffects();
    endTimerRef.current = 0;
    setHud(readHud(gameRef.current));
    setAskName(false);
    setName('');
  };

  const startGame = () => {
    resetGame();
    storage.incrementPlayCount(GAME_ID);
    setStatus('PLAYING');
    // Keep the score and the whole board on screen together.
    if (window.innerWidth < 1024) wrapperRef.current?.scrollIntoView({ block: 'start' });
  };

  const quitGame = () => {
    resetGame();
    setStatus('IDLE');
  };

  const pause = useCallback(() => {
    holdForPause(gameRef.current);
    setStatus('PAUSED');
  }, []);

  const saveScore = (event: FormEvent) => {
    event.preventDefault();
    storage.addLeaderboardScore(GAME_ID, {
      playerName: name.trim() || 'Anonymous Player',
      score: gameRef.current.score,
    });
    setLeaderboard(storage.getLeaderboard(GAME_ID));
    setAskName(false);
  };

  const handleEvent = useCallback((event: GameEvent) => {
    const game = gameRef.current;
    applyEvent(effectsRef.current, event, game.probe);
    if (event.type === 'planet') audio.playDotEat();
    if (event.type === 'orb') audio.playPoint();
    if (event.type !== 'end') return;

    audio.playMeteorExplosion('large');
    const best = readRecords();
    storage.updateHighScore(GAME_ID, game.score);
    storage.saveGameStats(GAME_ID, { bestDistance: Math.max(best.distance, game.distance) });
    setRecords(readRecords());
    setEndReason(event.reason);
    const lowest = storage.getLeaderboard(GAME_ID)[LEADERBOARD_SIZE - 1]?.score ?? 0;
    setAskName(game.score > lowest);
  }, []);

  // Tell GamePage when to block page scrolling.
  useEffect(() => {
    const notify = (isPlaying: boolean) => {
      window.dispatchEvent(new CustomEvent('qplay-status', { detail: { isPlaying } }));
    };
    notify(status === 'PLAYING');
    return () => notify(false);
  }, [status]);

  // One-button controls: Space, or press anywhere on the page.
  useEffect(() => {
    if (status !== 'PLAYING' && status !== 'PAUSED') return;
    const playing = status === 'PLAYING';

    const hold = () => {
      const game = gameRef.current;
      const wasFree = !game.tether;
      press(game);
      if (wasFree && game.tether) audio.playFlap();
    };
    const letGo = () => {
      const game = gameRef.current;
      const wasTethered = game.holding && game.tether;
      release(game);
      if (wasTethered) audio.playLaser();
    };

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      if (event.code === 'KeyP' && !event.repeat) {
        if (playing) pause();
        else setStatus('PLAYING');
      }
      if (event.code !== 'Space' || !playing) return;
      event.preventDefault();
      if (event.repeat) return;
      // Otherwise Space would also press whichever button was clicked last.
      if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
      hold();
    };
    const onKeyUp = (event: KeyboardEvent) => {
      if (event.code === 'Space' && playing) letGo();
    };
    const onPointerDown = (event: PointerEvent) => {
      const onControl = event.target instanceof Element && event.target.closest('button, a, input');
      if (playing && event.isPrimary && event.button === 0 && !onControl) hold();
    };
    const onPointerUp = (event: PointerEvent) => {
      if (playing && event.isPrimary) letGo();
    };
    // Long presses are part of the controls, so they must not open a menu.
    const onContextMenu = (event: Event) => {
      if (playing) event.preventDefault();
    };
    const onLeave = () => {
      if (playing) pause();
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('pointerup', onPointerUp);
    window.addEventListener('pointercancel', onPointerUp);
    window.addEventListener('contextmenu', onContextMenu);
    window.addEventListener('blur', onLeave);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('pointerup', onPointerUp);
      window.removeEventListener('pointercancel', onPointerUp);
      window.removeEventListener('contextmenu', onContextMenu);
      window.removeEventListener('blur', onLeave);
    };
  }, [status, pause]);

  // Main loop. The scene is drawn once when idle, and every frame while playing.
  useEffect(() => {
    const ctx = canvasRef.current?.getContext('2d');
    if (!ctx) return;
    const draw = () => {
      ctx.setTransform(RESOLUTION, 0, 0, RESOLUTION, 0, 0);
      drawScene(ctx, gameRef.current, effectsRef.current, dark);
    };
    draw();
    if (status !== 'PLAYING') return;

    let frame = 0;
    let last = performance.now();
    let pending = 0;
    let hudTimer = 0;
    const tick = (now: number) => {
      const dt = Math.min(0.1, Math.max(0, (now - last) / 1000));
      last = now;
      const game = gameRef.current;

      // Fixed steps keep the orbits identical on 60 Hz and 144 Hz screens.
      pending += dt;
      while (pending >= PHYSICS_STEP_S) {
        pending -= PHYSICS_STEP_S;
        for (const event of step(game, PHYSICS_STEP_S)) handleEvent(event);
      }
      stepEffects(effectsRef.current, game, dt);
      draw();

      hudTimer += dt;
      if (hudTimer >= HUD_INTERVAL_S) {
        hudTimer = 0;
        setHud(readHud(game));
      }
      if (game.end) {
        endTimerRef.current += dt;
        if (endTimerRef.current >= END_DELAY_S) {
          setHud(readHud(game));
          setStatus('GAME_OVER');
          audio.playGameOver();
          return;
        }
      }
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [status, dark, handleEvent]);

  const panel = `rounded-[4px] border ${dark ? 'bg-[#1a1a1c] border-slate-800' : 'bg-white border-slate-200'}`;
  const soft = dark ? 'text-slate-400' : 'text-slate-600';
  const strong = dark ? 'text-white' : 'text-slate-900';
  const heading = `text-xs font-bold uppercase tracking-wider mb-4 flex items-center gap-2 ${soft}`;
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
  const overlay = `absolute inset-0 z-20 flex flex-col items-center justify-center gap-3 p-4 text-center ${
    dark ? 'bg-[#121214]/90' : 'bg-white/90'
  }`;

  const stat = (label: string, value: string | number) => (
    <div className="text-center">
      <div className={`text-[11px] font-semibold leading-4 ${soft}`}>{label}</div>
      <div className={`text-base leading-6 font-bold font-mono whitespace-nowrap ${strong}`}>{value}</div>
    </div>
  );

  return (
    <div
      ref={wrapperRef}
      className="w-full max-w-5xl mx-auto flex flex-col lg:flex-row lg:justify-center gap-3 lg:gap-6 scroll-mt-20 select-none"
      style={{ WebkitTouchCallout: 'none' }}
    >
      {/* Live stats and board */}
      <div className="w-full max-w-[560px] mx-auto lg:mx-0 flex flex-col gap-2">
        <div className={`${panel} p-2 sm:p-3 grid grid-cols-4 gap-1`}>
          {stat('Score', hud.score)}
          {stat('Distance', `${hud.distance} ly`)}
          {stat('Planets', hud.planets)}
          {stat('Orb Bonus', `×${hud.multiplier}`)}
        </div>

        <div
          className={`relative w-full aspect-square rounded-[4px] overflow-hidden border touch-none ${
            dark ? 'border-slate-800' : 'border-slate-300'
          }`}
        >
          <canvas
            ref={canvasRef}
            width={VIEW * RESOLUTION}
            height={VIEW * RESOLUTION}
            role="img"
            aria-label="Space map with the probe, planets, orbs and hazards"
            className="block w-full h-full"
          />

          {status === 'PLAYING' && hud.waiting && (
            <p
              className={`absolute bottom-3 inset-x-0 text-center text-xs font-bold uppercase tracking-wider pointer-events-none ${strong}`}
            >
              Press, then release to launch
            </p>
          )}

          {status === 'IDLE' && (
            <div className={overlay}>
              <Orbit className={`w-10 h-10 ${strong}`} />
              <h3 className={`text-base font-bold uppercase tracking-wider ${strong}`}>Gravity Orbit</h3>
              <p className={`text-xs max-w-[280px] ${soft}`}>
                Hold Space or the screen to orbit a planet. Release to slingshot to the next one. Grab gold orbs and avoid
                black holes and asteroids.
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
                <button type="button" onClick={() => setStatus('PLAYING')} className={primary}>
                  <Play className="w-3.5 h-3.5 fill-current" /> Resume
                </button>
                <button type="button" onClick={quitGame} className={secondary}>
                  <RotateCcw className="w-3.5 h-3.5" /> Restart
                </button>
              </div>
            </div>
          )}

          {status === 'GAME_OVER' && (
            <div className={overlay}>
              <h3 className="text-lg font-bold text-red-500 uppercase tracking-wider">Signal Lost</h3>
              <p className={`text-xs ${soft}`}>{END_MESSAGES[endReason]}</p>
              <div className="flex gap-6">
                {stat('Final Score', hud.score)}
                {stat('Distance', `${hud.distance} ly`)}
              </div>
              {askName ? (
                <form onSubmit={saveScore} className="w-full max-w-xs flex flex-col gap-2">
                  <label htmlFor="gravity-orbit-name" className={`text-xs font-bold ${soft}`}>
                    You made the leaderboard! Enter your name
                  </label>
                  <input
                    id="gravity-orbit-name"
                    type="text"
                    maxLength={15}
                    autoComplete="off"
                    placeholder="Your name"
                    value={name}
                    onChange={(event) => setName(event.target.value)}
                    className={`w-full rounded-[4px] border px-3 py-2 text-center text-base font-medium select-text focus:outline-none ${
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

      {/* Options, records and leaderboard */}
      <div className="w-full max-w-[560px] mx-auto lg:mx-0 lg:w-80 flex flex-col gap-3 lg:gap-6">
        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={() => (status === 'PAUSED' ? setStatus('PLAYING') : pause())}
            disabled={status !== 'PLAYING' && status !== 'PAUSED'}
            className={secondary}
          >
            {status === 'PAUSED' ? <Play className="w-4 h-4" /> : <Pause className="w-4 h-4" />}
            {status === 'PAUSED' ? 'Resume' : 'Pause'}
          </button>
          <button type="button" onClick={() => setMuted(audio.toggleMute())} className={secondary}>
            {muted ? <VolumeX className="w-4 h-4 text-red-500" /> : <Volume2 className="w-4 h-4 text-emerald-500" />}
            {muted ? 'Muted' : 'Sound'}
          </button>
        </div>

        <div className={`${panel} p-4 lg:p-6`}>
          <h3 className={heading}>Personal Bests</h3>
          <div className="grid grid-cols-2 gap-2">
            {stat('Score', records.score)}
            {stat('Distance', `${records.distance} ly`)}
          </div>
        </div>

        <div className={`${panel} p-4 lg:p-6`}>
          <h3 className={heading}>Scoring</h3>
          <ul className={`text-xs space-y-2 ${soft}`}>
            <li>New planet, after a quarter orbit: 10</li>
            <li>Gold orb: 5 × your orb bonus</li>
            <li>Collect an orb between every planet to raise the bonus, up to ×5</li>
          </ul>
        </div>

        <div className={`${panel} p-4 lg:p-6`}>
          <h3 className={heading}>
            <Award className="w-4 h-4" /> Top Navigators
          </h3>
          {leaderboard.length === 0 ? (
            <p className={`text-xs text-center py-4 ${soft}`}>No flights logged yet.</p>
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

export default GravityOrbit;
