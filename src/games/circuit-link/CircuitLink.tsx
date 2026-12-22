import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { storage } from "../../core/storage";
import type { Difficulty, Level, Tile } from "./circuitLogic";
import {
  E,
  N,
  S,
  W,
  computePowered,
  countConnected,
  formatTime,
  generateLevel,
  targetIndexes,
} from "./circuitLogic";
type Status = "IDLE" | "PLAYING" | "PAUSED" | "COMPLETED";

const DIFFICULTIES: { id: Difficulty; label: string }[] = [
  { id: "easy", label: "Easy 4×4" },
  { id: "medium", label: "Medium 5×5" },
  { id: "hard", label: "Hard 6×6" },
];

const COLORS = {
  trace: "#4a5f7a",
  powered: "#ffb703",
  glow: "rgba(255, 183, 3, 0.55)",
};

const ARMS: { bit: number; x2: number; y2: number }[] = [
  { bit: N, x2: 50, y2: 0 },
  { bit: E, x2: 100, y2: 50 },
  { bit: S, x2: 50, y2: 100 },
  { bit: W, x2: 0, y2: 50 },
];

function TileView({
  tile,
  powered,
  onRotate,
}: {
  tile: Tile;
  powered: boolean;
  onRotate: () => void;
}) {
  const color = powered ? COLORS.powered : COLORS.trace;
  const fixed = tile.kind === "source";
  return (
    <button
      type="button"
      tabIndex={-1}
      onClick={onRotate}
      aria-label={`${tile.kind} tile${powered ? ", powered" : ""}`}
      className="relative aspect-square w-full select-none rounded-md bg-[#13233a] touch-manipulation active:brightness-125"
      style={{ cursor: fixed ? "default" : "pointer" }}
    >
      <svg
        viewBox="0 0 100 100"
        className="absolute inset-0 h-full w-full transition-transform duration-200 ease-out motion-reduce:transition-none"
        style={{
          transform: `rotate(${tile.rot * 90}deg)`,
          filter: powered ? `drop-shadow(0 0 4px ${COLORS.glow})` : undefined,
        }}
      >
        {ARMS.filter((a) => tile.base & a.bit).map((a) => (
          <line
            key={a.bit}
            x1={50}
            y1={50}
            x2={a.x2}
            y2={a.y2}
            stroke={color}
            strokeWidth={14}
            strokeLinecap="butt"
          />
        ))}
        <circle cx={50} cy={50} r={tile.kind === "source" ? 24 : 10} fill={color} />
      </svg>
      {(tile.kind === "source" || tile.kind === "target") && (
        <span
          className="pointer-events-none absolute inset-0 flex items-center justify-center text-[clamp(14px,5vw,26px)] transition-all duration-200"
          style={{
            opacity: tile.kind === "target" && !powered ? 0.4 : 1,
            transform: tile.kind === "target" && powered ? "scale(1.2)" : "scale(1)",
          }}
        >
          {tile.kind === "source" ? "⚡" : "💡"}
        </span>
      )}
    </button>
  );
}

export default function CircuitLink() {
  const [difficulty, setDifficulty] = useState<Difficulty>("easy");
  const [level, setLevel] = useState<Level>(() => generateLevel("easy"));
  const [initialTiles, setInitialTiles] = useState<Tile[]>(level.tiles);
  const [status, setStatus] = useState<Status>("IDLE");
  const [moves, setMoves] = useState(0);
  const [elapsed, setElapsed] = useState(0);
  const [result, setResult] = useState<{ newBestTime: boolean; newBestMoves: boolean } | null>(null);
  const elapsedRef = useRef(0);

  const { size, source, tiles } = level;
  const powered = useMemo(() => computePowered(tiles, size, source), [tiles, size, source]);
  const totalTargets = useMemo(() => targetIndexes(tiles).length, [tiles]);
  const connected = countConnected(tiles, powered);
    const stats = storage.getGameStats("circuit_link");
  const bestTime = stats.bestTimes?.[difficulty];
  const bestMoves = stats.bestMoves?.[difficulty];

  const newLevel = useCallback((d: Difficulty) => {
    const next = generateLevel(d);
    setLevel(next);
    setInitialTiles(next.tiles);
    setMoves(0);
    setElapsed(0);
    elapsedRef.current = 0;
    setResult(null);
    setStatus("IDLE");
  }, []);

  const changeDifficulty = (d: Difficulty) => {
    setDifficulty(d);
    newLevel(d);
  };

  // R: replay the same puzzle from its scrambled start.
  const restart = useCallback(() => {
    setLevel((l) => ({ ...l, tiles: initialTiles.map((t) => ({ ...t })) }));
    setMoves(0);
    setElapsed(0);
    elapsedRef.current = 0;
    setResult(null);
    setStatus("PLAYING");
  }, [initialTiles]);

  const rotateTile = (i: number) => {
    if (status !== "PLAYING" || tiles[i].kind === "source") return;
    setLevel((l) => ({
      ...l,
      tiles: l.tiles.map((t, idx) => (idx === i ? { ...t, rot: t.rot + 1 } : t)),
    }));
    setMoves((m) => m + 1);
  };

  // Timer: only runs while PLAYING and resumes from where a pause left off.
  useEffect(() => {
    if (status !== "PLAYING") return;
    const startedAt = Date.now() - elapsedRef.current;
    const id = window.setInterval(() => {
      elapsedRef.current = Date.now() - startedAt;
      setElapsed(elapsedRef.current);
    }, 200);
    return () => window.clearInterval(id);
  }, [status]);

  // Victory check.
  useEffect(() => {
    if (status !== "PLAYING" || totalTargets === 0 || connected < totalTargets) return;
    const time = elapsedRef.current;
    const { isNewBestTime, isNewBestMoves } = storage.updateBestTimeAndMoves(
      "circuit_link",
      difficulty,
      Math.floor(time / 1000),
      moves
    );
    setResult({ newBestTime: isNewBestTime, newBestMoves: isNewBestMoves });
    setElapsed(time);
    setStatus("COMPLETED");
  }, [connected, totalTargets, status, difficulty, moves]);

  // Keyboard: R restarts, Space pauses/resumes.
  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      if (e.key === "r" || e.key === "R") {
        if (status !== "IDLE") restart();
      } else if (e.code === "Space") {
        e.preventDefault();
        if (status === "PLAYING") setStatus("PAUSED");
        else if (status === "PAUSED") setStatus("PLAYING");
      }
    };
    const up = (e: KeyboardEvent) => {
      if (e.code === "Space") e.preventDefault();
    };
    window.addEventListener("keydown", down);
    window.addEventListener("keyup", up);
    return () => {
      window.removeEventListener("keydown", down);
      window.removeEventListener("keyup", up);
    };
  }, [status, restart]);

  const boardSize = "min(92vw, 62vh, 460px)";

  return (
    <div className="mx-auto flex w-full max-w-xl flex-col items-center gap-4 p-3 text-white">
      <div role="tablist" aria-label="Difficulty" className="flex w-full gap-2">
        {DIFFICULTIES.map((d) => (
          <button
            key={d.id}
            role="tab"
            aria-selected={difficulty === d.id}
            onClick={() => changeDifficulty(d.id)}
            className={`flex-1 rounded-lg px-2 py-2 text-sm font-semibold transition-colors ${
              difficulty === d.id ? "bg-amber-400 text-slate-900" : "bg-slate-700/70 text-slate-200 hover:bg-slate-600"
            }`}
          >
            {d.label}
          </button>
        ))}
      </div>

      <div className="grid w-full grid-cols-3 gap-2 text-center">
        <div className="rounded-lg bg-slate-800/80 py-2">
          <div className="text-xs text-slate-400">Moves</div>
          <div className="text-lg font-bold tabular-nums">{moves}</div>
        </div>
        <div className="rounded-lg bg-slate-800/80 py-2">
          <div className="text-xs text-slate-400">Time</div>
          <div className="text-lg font-bold tabular-nums">{formatTime(elapsed)}</div>
        </div>
        <div className="rounded-lg bg-slate-800/80 py-2">
          <div className="text-xs text-slate-400">Connected</div>
          <div className="text-lg font-bold tabular-nums">
            {connected} / {totalTargets}
          </div>
        </div>
      </div>

      <div className="relative rounded-xl bg-[#0d1a2c] p-2 shadow-lg ring-1 ring-slate-700" style={{ width: boardSize }}>
        <div className="grid gap-1" style={{ gridTemplateColumns: `repeat(${size}, minmax(0, 1fr))` }}>
          {tiles.map((t, i) => (
            <TileView key={i} tile={t} powered={powered.has(i)} onRotate={() => rotateTile(i)} />
          ))}
        </div>

        {status === "IDLE" && (
          <Overlay>
            <p className="text-lg font-bold">Light every bulb</p>
            <p className="max-w-[16rem] text-sm text-slate-300">
              Tap tiles to rotate them until power from ⚡ reaches all {totalTargets} 💡.
            </p>
                        {bestTime !== undefined && bestMoves !== undefined && (
              <p className="text-xs text-slate-400">
                Best: {formatTime(bestTime * 1000)} · {bestMoves} moves
              </p>
            )}
            <PrimaryButton onClick={() => setStatus("PLAYING")}>Start</PrimaryButton>
          </Overlay>
        )}

        {status === "PAUSED" && (
          <Overlay>
            <p className="text-lg font-bold">Paused</p>
            <PrimaryButton onClick={() => setStatus("PLAYING")}>Resume</PrimaryButton>
          </Overlay>
        )}

        {status === "COMPLETED" && (
          <Overlay>
            <p className="text-xl font-bold text-amber-300">Circuit complete!</p>
            <p className="text-sm text-slate-200">
              {formatTime(elapsed)} · {moves} moves
            </p>
            {result?.newBestTime && <p className="text-xs text-emerald-300">New best time</p>}
            {result?.newBestMoves && <p className="text-xs text-emerald-300">New fewest moves</p>}
            <div className="flex gap-2">
              <PrimaryButton onClick={() => newLevel(difficulty)}>New puzzle</PrimaryButton>
              <button
                onClick={restart}
                className="rounded-lg bg-slate-700 px-4 py-2 text-sm font-semibold hover:bg-slate-600"
              >
                Replay
              </button>
            </div>
          </Overlay>
        )}
      </div>

      <div className="flex gap-2">
        <button
          onClick={() => setStatus(status === "PAUSED" ? "PLAYING" : "PAUSED")}
          disabled={status !== "PLAYING" && status !== "PAUSED"}
          className="rounded-lg bg-slate-700 px-4 py-2 text-sm font-semibold hover:bg-slate-600 disabled:opacity-40"
        >
          {status === "PAUSED" ? "Resume" : "Pause"}
        </button>
        <button
          onClick={restart}
          disabled={status === "IDLE"}
          className="rounded-lg bg-slate-700 px-4 py-2 text-sm font-semibold hover:bg-slate-600 disabled:opacity-40"
        >
          Restart
        </button>
      </div>
      <p className="text-xs text-slate-400">Tap a tile to rotate · R restarts · Space pauses</p>
    </div>
  );
}

function Overlay({ children }: { children: React.ReactNode }) {
  return (
    <div className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-3 rounded-xl bg-[#0d1a2c]/90 p-4 text-center backdrop-blur-sm">
      {children}
    </div>
  );
}

function PrimaryButton({ onClick, children }: { onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      onClick={onClick}
      className="rounded-lg bg-amber-400 px-5 py-2 text-sm font-bold text-slate-900 hover:bg-amber-300"
    >
      {children}
    </button>
  );
}