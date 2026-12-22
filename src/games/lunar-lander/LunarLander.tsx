import { useCallback, useEffect, useRef, useState } from 'react';
import type { FC, FormEvent, ReactNode } from 'react';
import { Award, Flame, Pause, Play, RotateCcw, RotateCw, Rocket, Volume2, VolumeX } from 'lucide-react';
import { audio } from '../../core/audio';
import { storage } from '../../core/storage';
import { useTheme } from '../../context/ThemeContext';
import {
  BOARD,
  MAX_FUEL,
  MAX_SAFE_HORIZONTAL,
  MAX_SAFE_TILT,
  MAX_SAFE_VERTICAL,
  createMission,
  getAltitude,
  stepMission,
} from './lunar-lander.logic';
import type { Controls, CrashReason, Mission } from './lunar-lander.logic';
import { addExhaust, addExplosion, drawScene, stepParticles } from './lunar-lander.render';
import type { Particles } from './lunar-lander.render';

const GAME_ID = 'lunar_lander';
const LEADERBOARD_SIZE = 10;
const PHYSICS_STEP_S = 1 / 120;
const HUD_INTERVAL_S = 0.1;
/** How long the explosion or touchdown stays visible before the overlay appears. */
const OUTCOME_DELAY_S = 1;
/** Canvas pixels per board unit, so lines stay sharp on high-density screens. */
const RESOLUTION = 2;

type Status = 'IDLE' | 'PLAYING' | 'PAUSED' | 'LANDED' | 'GAME_OVER';

const KEY_CONTROLS: Record<string, keyof Controls> = {
  ArrowUp: 'thrust',
  KeyW: 'thrust',
  ArrowLeft: 'left',
  KeyA: 'left',
  ArrowRight: 'right',
  KeyD: 'right',
};

const CRASH_MESSAGES: Record<CrashReason, string> = {
  terrain: 'You missed the landing pad.',
  vertical: 'You came down too fast.',
  horizontal: 'You were drifting sideways too fast.',
  tilt: 'The lander was not upright.',
};

const noControls = (): Controls => ({ thrust: false, left: false, right: false });

const readHud = (mission: Mission) => ({
  altitude: Math.round(getAltitude(mission)),
  vertical: Math.abs(mission.lander.vy),
  horizontal: Math.abs(mission.lander.vx),
  tilt: Math.abs(mission.lander.angle),
  fuel: mission.fuel,
});

export const LunarLander: FC = () => {
  const { dark } = useTheme();
  const [firstMission] = useState(() => createMission(1));
  const [status, setStatus] = useState<Status>('IDLE');
  const [hud, setHud] = useState(() => readHud(firstMission));
  const [level, setLevel] = useState(1);
  const [score, setScore] = useState(0);
  const [outcome, setOutcome] = useState({ points: 0, detail: '' });
  const [highScore, setHighScore] = useState(() => storage.getGameStats(GAME_ID).highScore);
  const [leaderboard, setLeaderboard] = useState(() => storage.getLeaderboard(GAME_ID));
  const [askName, setAskName] = useState(false);
  const [name, setName] = useState('');
  const [muted, setMuted] = useState(() => audio.getMuted());

  // Fast-changing state lives in refs so the board does not re-render React every frame.
  const missionRef = useRef<Mission>(firstMission);
  const controlsRef = useRef<Controls>(noControls());
  const particlesRef = useRef<Particles>([]);
  const scoreRef = useRef(0);
  const outcomeTimerRef = useRef(0);
  const wrapperRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);

  const loadMission = useCallback((nextLevel: number) => {
    missionRef.current = createMission(nextLevel);
    controlsRef.current = noControls();
    particlesRef.current = [];
    outcomeTimerRef.current = 0;
    setLevel(nextLevel);
    setHud(readHud(missionRef.current));
  }, []);

  const resetScore = () => {
    scoreRef.current = 0;
    setScore(0);
    setAskName(false);
    setName('');
  };

  const startGame = () => {
    resetScore();
    loadMission(1);
    storage.incrementPlayCount(GAME_ID);
    setStatus('PLAYING');
    // Keep the gauges, board and touch buttons on screen together.
    if (window.innerWidth < 1024) wrapperRef.current?.scrollIntoView({ block: 'start' });
  };

  const nextMission = () => {
    loadMission(level + 1);
    setStatus('PLAYING');
  };

  const quitGame = () => {
    resetScore();
    loadMission(1);
    setStatus('IDLE');
  };

  const pause = useCallback(() => {
    controlsRef.current = noControls();
    setStatus('PAUSED');
  }, []);

  const saveScore = (event: FormEvent) => {
    event.preventDefault();
    storage.addLeaderboardScore(GAME_ID, { playerName: name.trim() || 'Anonymous Player', score });
    setLeaderboard(storage.getLeaderboard(GAME_ID));
    setAskName(false);
  };

  /** Runs once, at the moment the lander touches anything. */
  const handleTouchdown = useCallback((mission: Mission) => {
    controlsRef.current = noControls();
    if (mission.phase === 'landed' && mission.landedPad) {
      scoreRef.current += mission.points;
      setScore(scoreRef.current);
      setOutcome({
        points: mission.points,
        detail: `${Math.round(mission.fuel)} fuel × ${mission.landedPad.multiplier}`,
      });
      // Saved straight away, so leaving mid-run never loses a record.
      storage.updateHighScore(GAME_ID, scoreRef.current);
      setHighScore(storage.getGameStats(GAME_ID).highScore);
      audio.playPowerupCollect();
    } else {
      addExplosion(particlesRef.current, mission);
      setOutcome({ points: 0, detail: CRASH_MESSAGES[mission.crashReason ?? 'terrain'] });
      const lowest = storage.getLeaderboard(GAME_ID)[LEADERBOARD_SIZE - 1]?.score ?? 0;
      setAskName(scoreRef.current > lowest);
      audio.playMeteorExplosion('large');
    }
  }, []);

  // Tell GamePage when to block page scrolling.
  useEffect(() => {
    const notify = (isPlaying: boolean) => {
      window.dispatchEvent(new CustomEvent('qplay-status', { detail: { isPlaying } }));
    };
    notify(status === 'PLAYING');
    return () => notify(false);
  }, [status]);

  useEffect(() => {
    if (status !== 'PLAYING' && status !== 'PAUSED') return;
    const onKey = (event: KeyboardEvent) => {
      const down = event.type === 'keydown';
      if (event.code === 'Space') {
        event.preventDefault();
        if (!down || event.repeat) return;
        // Otherwise Space would also press whichever button was clicked last.
        if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
        if (status === 'PLAYING') pause();
        else setStatus('PLAYING');
        return;
      }
      const control = KEY_CONTROLS[event.code];
      if (!control || status !== 'PLAYING' || event.ctrlKey || event.metaKey || event.altKey) return;
      event.preventDefault();
      controlsRef.current[control] = down;
    };
    // A key released in another window never sends keyup, so let go of everything.
    const onLeave = () => {
      if (status === 'PLAYING') pause();
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('keyup', onKey);
    window.addEventListener('blur', onLeave);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('keyup', onKey);
      window.removeEventListener('blur', onLeave);
    };
  }, [status, pause]);

  // Main loop. The scene is drawn once when idle, and every frame while playing.
  useEffect(() => {
    const ctx = canvasRef.current?.getContext('2d');
    if (!ctx) return;
    const draw = () => {
      ctx.setTransform(RESOLUTION, 0, 0, RESOLUTION, 0, 0);
      drawScene(ctx, missionRef.current, particlesRef.current, dark);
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
      const mission = missionRef.current;

      // Fixed steps keep the physics identical on 60 Hz and 144 Hz screens.
      pending += dt;
      while (pending >= PHYSICS_STEP_S) {
        pending -= PHYSICS_STEP_S;
        if (mission.phase !== 'flying') continue;
        stepMission(mission, controlsRef.current, PHYSICS_STEP_S);
        if (mission.phase !== 'flying') handleTouchdown(mission);
      }

      if (mission.phase === 'flying') {
        addExhaust(particlesRef.current, mission, controlsRef.current);
        if (controlsRef.current.thrust && mission.fuel > 0) audio.playMeteorThrust();
      }
      particlesRef.current = stepParticles(particlesRef.current, mission.gravity, dt);
      draw();

      hudTimer += dt;
      if (hudTimer >= HUD_INTERVAL_S) {
        hudTimer = 0;
        setHud(readHud(mission));
      }
      if (mission.phase !== 'flying') {
        outcomeTimerRef.current += dt;
        if (outcomeTimerRef.current >= OUTCOME_DELAY_S) {
          setHud(readHud(mission));
          setStatus(mission.phase === 'landed' ? 'LANDED' : 'GAME_OVER');
          if (mission.phase === 'crashed') audio.playGameOver();
          return;
        }
      }
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [status, dark, handleTouchdown]);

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

  const gauge = (label: string, value: string, safe?: boolean) => {
    const color =
      safe === undefined ? strong : safe ? (dark ? 'text-green-400' : 'text-green-700') : dark ? 'text-red-400' : 'text-red-600';
    return (
      <div className="text-center">
        <div className={`text-[11px] font-semibold leading-4 ${soft}`}>{label}</div>
        <div className={`text-base leading-6 font-bold font-mono whitespace-nowrap ${color}`}>
          {value}
          {/* The mark means safety is not shown by colour alone. */}
          {safe !== undefined && <span aria-label={safe ? 'safe' : 'dangerous'}>{safe ? ' ✓' : ' !'}</span>}
        </div>
      </div>
    );
  };

  const touchButton = (control: keyof Controls, label: string, icon: ReactNode, className: string) => {
    const release = () => {
      controlsRef.current[control] = false;
    };
    return (
      <button
        type="button"
        aria-label={label}
        disabled={status !== 'PLAYING'}
        onPointerDown={(event) => {
          event.preventDefault();
          event.currentTarget.setPointerCapture(event.pointerId);
          controlsRef.current[control] = true;
        }}
        onPointerUp={release}
        onPointerCancel={release}
        onLostPointerCapture={release}
        onContextMenu={(event) => event.preventDefault()}
        className={`${className} h-14 rounded-[4px] border flex items-center justify-center gap-2 text-xs font-bold uppercase tracking-wider select-none touch-none disabled:opacity-40 ${
          dark
            ? 'bg-[#1a1a1c] border-slate-700 text-slate-200 active:bg-white active:text-black'
            : 'bg-white border-slate-300 text-slate-800 active:bg-slate-900 active:text-white'
        }`}
      >
        {icon}
      </button>
    );
  };

  const fuelPercent = (hud.fuel / MAX_FUEL) * 100;
  const lowFuel = fuelPercent <= 20;

  return (
    <div
      ref={wrapperRef}
      className="w-full max-w-5xl mx-auto flex flex-col lg:flex-row lg:justify-center gap-3 lg:gap-6 scroll-mt-20"
    >
      {/* Gauges, board and touch buttons */}
      <div className="w-full max-w-[560px] mx-auto lg:mx-0 flex flex-col gap-2">
        <div className={`${panel} p-2 sm:p-3`}>
          <div className="grid grid-cols-4 gap-1">
            {gauge('Altitude', String(hud.altitude))}
            {gauge('V-Speed', String(Math.floor(hud.vertical)), hud.vertical < MAX_SAFE_VERTICAL)}
            {gauge('H-Speed', String(Math.floor(hud.horizontal)), hud.horizontal < MAX_SAFE_HORIZONTAL)}
            {gauge('Tilt', `${Math.ceil((hud.tilt * 180) / Math.PI)}°`, hud.tilt <= MAX_SAFE_TILT)}
          </div>
          <div className="flex items-center gap-2 mt-1">
            <span className={`text-[11px] font-semibold ${lowFuel ? 'text-red-500' : soft}`}>
              {lowFuel ? 'Low fuel' : 'Fuel'}
            </span>
            <div
              role="progressbar"
              aria-label="Fuel remaining"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={Math.round(fuelPercent)}
              className={`flex-1 h-2 rounded-sm overflow-hidden ${dark ? 'bg-black/60' : 'bg-slate-200'}`}
            >
              <div
                className={`h-full ${
                  lowFuel ? 'bg-red-500 shadow-[0_0_8px_#ef4444]' : 'bg-cyan-500 shadow-[0_0_8px_#06b6d4]'
                }`}
                style={{ width: `${fuelPercent}%` }}
              />
            </div>
          </div>
        </div>

        <div
          className={`relative w-full aspect-square rounded-[4px] overflow-hidden border ${
            dark ? 'border-slate-800' : 'border-slate-300'
          }`}
        >
          <canvas
            ref={canvasRef}
            width={BOARD * RESOLUTION}
            height={BOARD * RESOLUTION}
            role="img"
            aria-label="Lunar surface with the lander and three landing pads"
            className="block w-full h-full"
          />

          {status === 'IDLE' && (
            <div className={overlay}>
              <Rocket className={`w-10 h-10 ${strong}`} />
              <h3 className={`text-base font-bold uppercase tracking-wider ${strong}`}>Lunar Lander</h3>
              <p className={`text-xs max-w-[280px] ${soft}`}>
                Touch down gently and upright on a pad. Keep every gauge green, and save fuel: it is worth points.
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

          {status === 'LANDED' && (
            <div className={overlay}>
              <h3 className={`text-lg font-bold uppercase tracking-wider ${dark ? 'text-green-400' : 'text-green-700'}`}>
                Safe Landing
              </h3>
              <p className={`font-mono text-2xl font-bold ${strong}`}>+{outcome.points}</p>
              <p className={`text-xs font-mono ${soft}`}>{outcome.detail}</p>
              <button type="button" autoFocus onClick={nextMission} className={primary}>
                <Play className="w-3.5 h-3.5 fill-current" /> Next Mission
              </button>
            </div>
          )}

          {status === 'GAME_OVER' && (
            <div className={overlay}>
              <h3 className="text-lg font-bold text-red-500 uppercase tracking-wider">Lander Lost</h3>
              <p className={`text-xs ${soft}`}>{outcome.detail}</p>
              <p className={`font-medium ${soft}`}>
                Final Score: <span className={`font-mono font-bold ${strong}`}>{score}</span>
              </p>
              {askName ? (
                <form onSubmit={saveScore} className="w-full max-w-xs flex flex-col gap-2">
                  <label htmlFor="lunar-lander-name" className={`text-xs font-bold ${soft}`}>
                    You made the leaderboard! Enter your name
                  </label>
                  <input
                    id="lunar-lander-name"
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

        {/* Hidden only on large screens with a mouse, so tablets keep the buttons. */}
        <div className="flex gap-2 lg:pointer-fine:hidden">
          {touchButton('left', 'Rotate left', <RotateCcw className="w-5 h-5" />, 'w-1/4')}
          {touchButton('right', 'Rotate right', <RotateCw className="w-5 h-5" />, 'w-1/4')}
          {touchButton(
            'thrust',
            'Main thruster',
            <>
              <Flame className="w-5 h-5" /> Thrust
            </>,
            'flex-1'
          )}
        </div>
      </div>

      {/* Score, options and leaderboard */}
      <div className="w-full max-w-[560px] mx-auto lg:mx-0 lg:w-80 flex flex-col gap-3 lg:gap-6">
        <div className={`${panel} grid grid-cols-3 p-4 lg:p-6`}>
          {gauge('Score', String(score))}
          {gauge('Best', String(highScore))}
          {gauge('Mission', String(level))}
        </div>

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
          <h3 className={heading}>Safe Landing Limits</h3>
          <ul className={`text-xs space-y-2 ${soft}`}>
            <li>Vertical speed under {MAX_SAFE_VERTICAL}</li>
            <li>Horizontal speed under {MAX_SAFE_HORIZONTAL}</li>
            <li>Tilt of 10° or less</li>
            <li>Both feet on a pad. Narrow pads pay up to 4×</li>
          </ul>
        </div>

        <div className={`${panel} p-4 lg:p-6`}>
          <h3 className={heading}>
            <Award className="w-4 h-4" /> Top Pilots
          </h3>
          {leaderboard.length === 0 ? (
            <p className={`text-xs text-center py-4 ${soft}`}>No landings logged yet.</p>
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

export default LunarLander;
