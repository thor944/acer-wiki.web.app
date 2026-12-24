import { ownedTiles } from '../core/game';
import type { GameState } from '../core/types';
import { constructingCount } from './model';

/**
 * 효과음(M6 ④). 원작 음원은 쓰지 않는다 — 음원 파일 없이 Web Audio 오실레이터로 짧은 소리를 합성한다(에셋·저작권 없음).
 * - 무엇을 울릴지는 순수 함수가 정한다: 저장 직전 상태 요약(`soundSnapshot`)을 이전 요약과 비교해(`soundCues`) 소리 목록을 낸다.
 * - 버튼 누름은 앱이 `tap` 을 직접 울린다.
 * - AudioContext 는 처음 울릴 때 만든다(브라우저 자동 재생 정책상 사용자 동작 뒤에야 소리가 난다). 없는 환경(jsdom·구형)은 조용히 넘어간다.
 */

export type SoundId = 'tap' | 'capture' | 'build' | 'built' | 'recruit' | 'march' | 'win' | 'lose' | 'alarm' | 'victory' | 'defeat';

interface Note {
  /** 시작(초, 소리 안에서) */
  at: number;
  dur: number;
  freq: number;
  /** 끝 주파수(미끄러짐). 없으면 고정 */
  to?: number;
  wave: OscillatorType;
  gain: number;
}

const n = (at: number, dur: number, freq: number, wave: OscillatorType = 'triangle', gain = 0.5, to?: number): Note => ({ at, dur, freq, wave, gain, to });

/** 소리 조합표. 5음계(궁·상·각·치·우 = C D E G A) 위주로 짧게. */
export const SOUND_RECIPES: Readonly<Record<SoundId, readonly Note[]>> = {
  tap: [n(0, 0.05, 880, 'sine', 0.18)],
  capture: [n(0, 0.12, 523), n(0.1, 0.12, 659), n(0.2, 0.22, 784)],
  build: [n(0, 0.06, 196, 'square', 0.25), n(0.12, 0.06, 196, 'square', 0.25)],
  built: [n(0, 0.1, 659), n(0.09, 0.18, 880)],
  recruit: [n(0, 0.09, 392, 'sawtooth', 0.22), n(0.08, 0.14, 523, 'sawtooth', 0.22)],
  march: [n(0, 0.08, 147, 'square', 0.3), n(0.16, 0.08, 147, 'square', 0.3), n(0.32, 0.12, 196, 'square', 0.3)],
  win: [n(0, 0.12, 523), n(0.12, 0.12, 659), n(0.24, 0.12, 784), n(0.36, 0.3, 1047)],
  lose: [n(0, 0.2, 392, 'triangle', 0.45, 330), n(0.2, 0.35, 294, 'triangle', 0.45, 247)],
  alarm: [n(0, 0.18, 740, 'square', 0.3, 988), n(0.22, 0.18, 740, 'square', 0.3, 988), n(0.44, 0.18, 740, 'square', 0.3, 988)],
  victory: [n(0, 0.16, 392), n(0.16, 0.16, 523), n(0.32, 0.16, 659), n(0.48, 0.16, 784), n(0.64, 0.5, 1047)],
  defeat: [n(0, 0.3, 330, 'triangle', 0.45, 294), n(0.3, 0.3, 262, 'triangle', 0.45, 220), n(0.6, 0.6, 196, 'triangle', 0.45, 147)],
};

/** 소리 길이(초) */
export function soundLength(id: SoundId): number {
  return Math.max(...SOUND_RECIPES[id].map((x) => x.at + x.dur));
}

// ── 무엇을 울릴지(순수 함수)

export interface SoundSnapshot {
  tiles: number;
  constructing: number;
  buildLevels: number;
  orders: number;
  marches: number;
  battleSeq: number;
  records: number;
  threats: number;
  result: 'victory' | 'defeat' | null;
}

export function soundSnapshot(state: GameState): SoundSnapshot {
  return {
    tiles: ownedTiles(state).length,
    constructing: constructingCount(state),
    buildLevels:
      state.buildings.reduce((a, b) => a + b.level, 0) + (state.holdings ?? []).reduce((a, h) => a + h.buildings.reduce((m, b) => m + b.level, 0), 0),
    orders: state.recruits.length + (state.trainings?.length ?? 0),
    marches: state.marches.length,
    battleSeq: state.battleLog?.length ? Math.max(...state.battleLog.map((e) => e.id)) : 0,
    records: state.invasion?.records.length ?? 0,
    threats: state.invasion?.threats.length ?? 0,
    result: state.victory?.result?.outcome ?? null,
  };
}

/**
 * 두 요약 사이에 일어난 일 → 울릴 소리(중요한 것부터, 최대 2개).
 * 대전 결과 > 침공 경보 > 전투 승패 > 점령 > 건설 완료 > 출정 > 모집 > 건설 시작.
 */
export function soundCues(prev: SoundSnapshot | null, next: SoundSnapshot, state?: GameState): SoundId[] {
  if (!prev) return [];
  const out: SoundId[] = [];
  if (next.result && next.result !== prev.result) out.push(next.result);
  if (next.threats > prev.threats) out.push('alarm');
  const battle = battleOutcome(prev, next, state);
  if (battle) out.push(battle);
  if (next.tiles > prev.tiles && battle !== 'win') out.push('capture');
  if (next.buildLevels > prev.buildLevels) out.push('built');
  if (next.marches > prev.marches) out.push('march');
  if (next.orders > prev.orders) out.push('recruit');
  if (next.constructing > prev.constructing) out.push('build');
  return out.slice(0, 2);
}

/** 새 방어 기록 → 방어 승패, 새 공격 전투(battleLog) → 공격 승패 */
function battleOutcome(prev: SoundSnapshot, next: SoundSnapshot, state?: GameState): 'win' | 'lose' | null {
  if (next.records > prev.records) return state?.invasion.records[0]?.won === false ? 'lose' : 'win';
  if (next.battleSeq > prev.battleSeq) {
    const entry = state?.battleLog?.find((e) => e.id === next.battleSeq);
    if (entry?.report.defense) return null;
    return entry && !entry.report.won ? 'lose' : 'win';
  }
  return null;
}

// ── 재생

/** 테스트·구형 환경을 위한 AudioContext 최소 모양 */
export interface AudioContextLike {
  readonly currentTime: number;
  readonly destination: AudioNode;
  state?: string;
  resume?: () => Promise<void>;
  createOscillator(): OscillatorNode;
  createGain(): GainNode;
}

export type AudioFactory = () => AudioContextLike | null;

const defaultFactory: AudioFactory = () => {
  const g = globalThis as { AudioContext?: new () => AudioContextLike; webkitAudioContext?: new () => AudioContextLike };
  const Ctor = g.AudioContext ?? g.webkitAudioContext;
  try {
    return Ctor ? new Ctor() : null;
  } catch {
    return null;
  }
};

export class SoundEngine {
  enabled = true;
  /** 0 ~ 1 */
  volume = 0.6;
  private ctx: AudioContextLike | null | undefined;
  private lastAt = new Map<SoundId, number>();

  constructor(private readonly factory: AudioFactory = defaultFactory) {}

  /** 울렸으면 true(꺼짐·소리 장치 없음·너무 잦음이면 false) */
  play(id: SoundId): boolean {
    if (!this.enabled || this.volume <= 0) return false;
    if (this.ctx === undefined) this.ctx = this.factory();
    const ctx = this.ctx;
    if (!ctx) return false;
    if (ctx.state === 'suspended') void ctx.resume?.().catch(() => undefined);
    const now = ctx.currentTime;
    // 같은 소리가 겹쳐 울리면 시끄럽다: 같은 소리는 0.08초 안에 다시 울리지 않는다.
    const last = this.lastAt.get(id);
    if (last !== undefined && now - last < 0.08) return false;
    this.lastAt.set(id, now);
    try {
      for (const note of SOUND_RECIPES[id]) this.note(ctx, now, note);
      return true;
    } catch {
      return false;
    }
  }

  private note(ctx: AudioContextLike, now: number, x: Note): void {
    const osc = ctx.createOscillator();
    const amp = ctx.createGain();
    const t0 = now + x.at;
    const t1 = t0 + x.dur;
    osc.type = x.wave;
    osc.frequency.setValueAtTime(x.freq, t0);
    if (x.to) osc.frequency.linearRampToValueAtTime(x.to, t1);
    // 딸깍 소리를 막는 짧은 오름·내림 포락선
    const peak = Math.max(0.0001, x.gain * this.volume * 0.4);
    amp.gain.setValueAtTime(0.0001, t0);
    amp.gain.linearRampToValueAtTime(peak, t0 + Math.min(0.01, x.dur / 4));
    amp.gain.exponentialRampToValueAtTime(0.0001, t1);
    osc.connect(amp);
    amp.connect(ctx.destination);
    osc.start(t0);
    osc.stop(t1 + 0.02);
  }
}
