import { commonPrefixLength } from './speedtyper.logic';
import type { FallingWord, Game } from './speedtyper.logic';

/** Height of the typed-text prompt under the firewall. */
const PROMPT_HEIGHT = 36;
const PADDING = 10;
const EFFECT_LIFE_S = 0.5;

export interface Effect {
  word: FallingWord;
  kind: 'clear' | 'breach';
  label: string;
  age: number;
}

const PALETTES = {
  dark: {
    background: '#050807',
    grid: 'rgba(74, 222, 128, 0.07)',
    word: '#4ade80',
    typed: '#22d3ee',
    shadow: 'rgba(74, 222, 128, 0.45)',
    shadowBlur: 6,
    shadowOffset: 0,
    prompt: '#0b1210',
    hint: '#64748b',
    error: '#f87171',
    firewall: '239, 68, 68',
  },
  light: {
    background: '#f8fafc',
    grid: 'rgba(15, 23, 42, 0.06)',
    word: '#1f2937',
    typed: '#0e7490',
    shadow: 'rgba(15, 23, 42, 0.25)',
    shadowBlur: 2,
    shadowOffset: 1,
    prompt: '#e2e8f0',
    hint: '#475569',
    error: '#b91c1c',
    firewall: '220, 38, 38',
  },
};

export function ageEffects(effects: Effect[], dt: number): Effect[] {
  for (const effect of effects) effect.age += dt;
  return effects.filter((effect) => effect.age < EFFECT_LIFE_S);
}

export function drawBoard(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  game: Game,
  effects: Effect[],
  options: { dark: boolean; focused: boolean; reducedMotion: boolean }
): void {
  const colors = options.dark ? PALETTES.dark : PALETTES.light;
  const fontSize = width < 400 ? 16 : 20;
  const firewallY = height - PROMPT_HEIGHT;
  const font = `bold ${fontSize}px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace`;

  ctx.fillStyle = colors.background;
  ctx.fillRect(0, 0, width, height);

  ctx.strokeStyle = colors.grid;
  ctx.lineWidth = 1;
  ctx.beginPath();
  for (let x = 24.5; x < width; x += 24) {
    ctx.moveTo(x, 0);
    ctx.lineTo(x, firewallY);
  }
  for (let y = 24.5; y < firewallY; y += 24) {
    ctx.moveTo(0, y);
    ctx.lineTo(width, y);
  }
  ctx.stroke();

  ctx.font = font;
  ctx.textBaseline = 'alphabetic';
  ctx.textAlign = 'left';
  const place = (word: FallingWord) => {
    const textWidth = ctx.measureText(word.text).width;
    return {
      textWidth,
      x: PADDING + word.x * Math.max(0, width - PADDING * 2 - textWidth),
      y: fontSize + Math.min(1, word.y) * (firewallY - fontSize - 6),
    };
  };

  // Firewall: glows brighter as the lowest word gets closer.
  const danger = Math.max(0, ...game.words.map((w) => w.y));
  const glow = ctx.createLinearGradient(0, firewallY - 48, 0, firewallY);
  glow.addColorStop(0, `rgba(${colors.firewall}, 0)`);
  glow.addColorStop(1, `rgba(${colors.firewall}, ${0.08 + danger * 0.32})`);
  ctx.fillStyle = glow;
  ctx.fillRect(0, firewallY - 48, width, 48);
  ctx.fillStyle = `rgb(${colors.firewall})`;
  ctx.fillRect(0, firewallY - 2, width, 3);

  const matching = game.buffer !== '' && game.words.some((w) => w.text.startsWith(game.buffer));
  for (const word of game.words) {
    const { x, y } = place(word);
    const active = matching ? word.text.startsWith(game.buffer) : word.id === game.targetId;
    const typedLength = active ? commonPrefixLength(word.text, game.buffer) : 0;
    const typed = word.text.slice(0, typedLength);
    const typedWidth = ctx.measureText(typed).width;

    ctx.shadowColor = colors.shadow;
    ctx.shadowBlur = colors.shadowBlur;
    ctx.shadowOffsetY = colors.shadowOffset;
    ctx.fillStyle = colors.typed;
    ctx.fillText(typed, x, y);
    ctx.fillStyle = colors.word;
    ctx.fillText(word.text.slice(typedLength), x + typedWidth, y);
    ctx.shadowColor = 'transparent';
    // The underline means progress is not shown by colour alone.
    if (typedLength > 0) {
      ctx.fillStyle = matching ? colors.typed : colors.error;
      ctx.fillRect(x, y + 4, typedWidth, 2);
    }
  }

  for (const effect of effects) {
    const progress = effect.age / EFFECT_LIFE_S;
    const { x, y, textWidth } = place(effect.word);
    ctx.save();
    ctx.globalAlpha = 1 - progress;
    ctx.textAlign = 'center';
    ctx.fillStyle = effect.kind === 'clear' ? colors.typed : colors.error;
    if (effect.kind === 'clear' && !options.reducedMotion) {
      // Letters scatter outwards while the points float up.
      const letterWidth = textWidth / effect.word.text.length;
      [...effect.word.text].forEach((letter, i) => {
        const offset = i - (effect.word.text.length - 1) / 2;
        const letterX = x + letterWidth * (i + 0.5) + offset * progress * 10;
        ctx.fillText(letter, letterX, y + (i % 2 ? 1 : -1) * progress * 22);
      });
    }
    const lift = options.reducedMotion ? 24 : 24 + progress * 16;
    ctx.fillText(effect.label, x + textWidth / 2, Math.max(fontSize, y - lift));
    ctx.restore();
  }

  ctx.fillStyle = colors.prompt;
  ctx.fillRect(0, firewallY + 1, width, PROMPT_HEIGHT);
  ctx.textBaseline = 'middle';
  const promptY = firewallY + PROMPT_HEIGHT / 2 + 1;
  if (!options.focused) {
    ctx.fillStyle = colors.hint;
    ctx.fillText('Tap here to type', PADDING, promptY);
  } else {
    ctx.fillStyle = game.buffer && !matching ? colors.error : colors.typed;
    ctx.fillText(`> ${game.buffer}_`, PADDING, promptY);
  }
}
