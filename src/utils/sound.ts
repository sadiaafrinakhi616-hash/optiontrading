import type { TradeDirection } from '../shared/trading';

export type TradeSoundOutcome = 'WIN' | 'LOSS' | 'DRAW';

export interface ToneSpec {
  frequency: number;
  startOffsetSec: number;
  durationSec: number;
  peakGain: number;
  type: OscillatorType;
}

export function getTradeSoundPattern(direction: TradeDirection): readonly ToneSpec[] {
  if (direction === 'UP') {
    // Silky, crisp ascending bell-pluck confirmation (F5 -> C6 + subtle glass shimmer)
    return [
      { frequency: 698.46, startOffsetSec: 0, durationSec: 0.14, peakGain: 0.28, type: 'sine' },
      { frequency: 1046.5, startOffsetSec: 0.055, durationSec: 0.22, peakGain: 0.3, type: 'sine' },
      { frequency: 2093.0, startOffsetSec: 0.055, durationSec: 0.11, peakGain: 0.045, type: 'sine' },
    ];
  }
  // Silky, crisp descending bell-pluck confirmation (A5 -> D5 + warm subtle body)
  return [
    { frequency: 880.0, startOffsetSec: 0, durationSec: 0.14, peakGain: 0.28, type: 'sine' },
    { frequency: 587.33, startOffsetSec: 0.055, durationSec: 0.22, peakGain: 0.3, type: 'sine' },
    { frequency: 293.66, startOffsetSec: 0.055, durationSec: 0.15, peakGain: 0.08, type: 'sine' },
  ];
}

export function getTradeOutcomeSoundPattern(outcome: TradeSoundOutcome): readonly ToneSpec[] {
  if (outcome === 'WIN') {
    // Warm, sparkling kalimba/bell major arpeggio (C5 -> E5 -> G5 -> B5 -> C6)
    return [
      { frequency: 523.25, startOffsetSec: 0, durationSec: 0.2, peakGain: 0.24, type: 'sine' },
      { frequency: 659.25, startOffsetSec: 0.06, durationSec: 0.24, peakGain: 0.26, type: 'sine' },
      { frequency: 783.99, startOffsetSec: 0.12, durationSec: 0.28, peakGain: 0.28, type: 'sine' },
      { frequency: 987.77, startOffsetSec: 0.18, durationSec: 0.32, peakGain: 0.2, type: 'sine' },
      { frequency: 1046.5, startOffsetSec: 0.24, durationSec: 0.48, peakGain: 0.32, type: 'sine' },
      { frequency: 1318.51, startOffsetSec: 0.25, durationSec: 0.36, peakGain: 0.09, type: 'sine' },
    ];
  }
  if (outcome === 'LOSS') {
    // Gentle, mellow muted minor drop (E4 -> C4 + soft low cushion) — clear but easy on the ears
    return [
      { frequency: 329.63, startOffsetSec: 0, durationSec: 0.22, peakGain: 0.25, type: 'sine' },
      { frequency: 261.63, startOffsetSec: 0.125, durationSec: 0.36, peakGain: 0.28, type: 'sine' },
      { frequency: 220.0, startOffsetSec: 0.135, durationSec: 0.38, peakGain: 0.12, type: 'sine' },
    ];
  }
  // Light neutral soft double bell tap for DRAW / TIE
  return [
    { frequency: 392.0, startOffsetSec: 0, durationSec: 0.13, peakGain: 0.22, type: 'sine' },
    { frequency: 392.0, startOffsetSec: 0.12, durationSec: 0.18, peakGain: 0.2, type: 'sine' },
  ];
}

export function resolveBatchTradeOutcomeSound(
  items: readonly { profitLoss: number; outcome: 'WON' | 'LOST' | 'TIE' | 'WIN' | 'LOSS' | 'DRAW' }[]
): TradeSoundOutcome | null {
  if (items.length === 0) return null;
  if (items.length === 1) {
    const o = items[0].outcome;
    if (o === 'WON' || o === 'WIN') return 'WIN';
    if (o === 'LOST' || o === 'LOSS') return 'LOSS';
    return 'DRAW';
  }
  const netPnl = items.reduce(
    (sum, item) => sum + (Number.isFinite(item.profitLoss) ? item.profitLoss : 0),
    0
  );
  if (netPnl > 0) return 'WIN';
  if (netPnl < 0) return 'LOSS';
  return 'DRAW';
}

let sharedAudioCtx: AudioContext | null = null;
let sharedMasterNode: AudioNode | null = null;

function getAudioChain(): { ctx: AudioContext; destination: AudioNode } | null {
  if (typeof window === 'undefined') return null;
  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtx) return null;
  if (!sharedAudioCtx) {
    sharedAudioCtx = new AudioCtx();
    // Transparent gentle limiter keeps volume crisp & full without harsh clipping
    if (typeof sharedAudioCtx.createDynamicsCompressor === 'function') {
      const compressor = sharedAudioCtx.createDynamicsCompressor();
      compressor.threshold.setValueAtTime(-4, sharedAudioCtx.currentTime);
      compressor.knee.setValueAtTime(18, sharedAudioCtx.currentTime);
      compressor.ratio.setValueAtTime(3.5, sharedAudioCtx.currentTime);
      compressor.attack.setValueAtTime(0.005, sharedAudioCtx.currentTime);
      compressor.release.setValueAtTime(0.18, sharedAudioCtx.currentTime);
      compressor.connect(sharedAudioCtx.destination);
      sharedMasterNode = compressor;
    } else {
      sharedMasterNode = sharedAudioCtx.destination;
    }
  }
  return {
    ctx: sharedAudioCtx,
    destination: sharedMasterNode ?? sharedAudioCtx.destination,
  };
}

function playTonePattern(notes: readonly ToneSpec[]): boolean {
  try {
    const chain = getAudioChain();
    if (!chain) return false;
    const { ctx, destination } = chain;
    if (ctx.state === 'suspended') {
      void ctx.resume();
    }

    const now = ctx.currentTime;
    for (const note of notes) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      const startTime = now + note.startOffsetSec;
      const attackEnd = startTime + 0.01;
      const endTime = startTime + note.durationSec;

      osc.type = note.type;
      osc.frequency.setValueAtTime(note.frequency, startTime);

      // Soft bell-like envelope: smooth attack, silky exponential tail
      gain.gain.setValueAtTime(0.0001, startTime);
      gain.gain.linearRampToValueAtTime(note.peakGain, attackEnd);
      gain.gain.exponentialRampToValueAtTime(0.0001, endTime);

      osc.connect(gain);
      gain.connect(destination);

      osc.start(startTime);
      osc.stop(endTime + 0.02);
    }

    return true;
  } catch {
    return false;
  }
}

export function primeTradeAudio(): void {
  try {
    const chain = getAudioChain();
    if (chain && chain.ctx.state === 'suspended') {
      void chain.ctx.resume();
    }
  } catch {
    // Ignore audio context restrictions
  }
}

export function playTradeSound(direction: TradeDirection): boolean {
  return playTonePattern(getTradeSoundPattern(direction));
}

export function playTradeOutcomeSound(outcome: TradeSoundOutcome): boolean {
  return playTonePattern(getTradeOutcomeSoundPattern(outcome));
}
