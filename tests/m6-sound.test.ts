// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AppV2 } from '../src/ui-v2';
import { chooseStart, createGame } from '../src/core/game';
import { BrowserStorage, saveGame } from '../src/core/save';
import { DEFAULT_UI_SETTINGS, SOUND_VOLUME_OPTIONS, normalizeSettings } from '../src/ui/model';
import { panelFor, type PanelContext } from '../src/ui/panels';
import { getSkin } from '../src/skins';
import {
  SOUND_RECIPES,
  SoundEngine,
  soundCues,
  soundLength,
  soundSnapshot,
  type AudioContextLike,
  type SoundId,
  type SoundSnapshot,
} from '../src/ui/sound';
import type { GameState } from '../src/core/types';

/**
 * M6 ④ 사운드: 음원 파일 없이 Web Audio 로 합성한 효과음, 상태 변화 → 소리 고르기, 설정(켜기·음량).
 */

function playing(seed = 4242): GameState {
  const state = createGame('normal', seed);
  chooseStart(state, state.startCandidates[0]);
  return state;
}

/** 오실레이터·게인 호출을 기록하는 가짜 AudioContext */
function fakeAudio() {
  const log = { osc: [] as { type: string; freq: number[]; ramp: number[]; start: number; stop: number }[], peaks: [] as number[], resumed: 0 };
  let time = 0;
  const param = (onSet: (v: number) => void, onRamp: (v: number) => void = () => {}) => ({
    setValueAtTime: (v: number) => onSet(v),
    linearRampToValueAtTime: (v: number) => onRamp(v),
    exponentialRampToValueAtTime: () => {},
  });
  const ctx = {
    get currentTime() {
      return time;
    },
    destination: {} as AudioNode,
    state: 'suspended',
    resume: async () => {
      log.resumed += 1;
    },
    createOscillator() {
      const rec = { type: '', freq: [] as number[], ramp: [] as number[], start: 0, stop: 0 };
      log.osc.push(rec);
      return {
        set type(v: string) {
          rec.type = v;
        },
        frequency: param((v) => rec.freq.push(v), (v) => rec.ramp.push(v)),
        connect: () => {},
        start: (t: number) => (rec.start = t),
        stop: (t: number) => (rec.stop = t),
      } as unknown as OscillatorNode;
    },
    createGain() {
      return { gain: param(() => {}, (v) => log.peaks.push(v)), connect: () => {} } as unknown as GainNode;
    },
  } satisfies AudioContextLike;
  return { ctx, log, tick: (s: number) => (time += s) };
}

const snap = (over: Partial<SoundSnapshot> = {}): SoundSnapshot => ({
  tiles: 4,
  constructing: 0,
  buildLevels: 3,
  orders: 0,
  marches: 0,
  battleSeq: 0,
  records: 0,
  threats: 0,
  result: null,
  ...over,
});

describe('효과음 조합표', () => {
  it('소리 11종이 모두 있고, 짧고(1.5초 이하) 들리는 음역이다', () => {
    const ids: SoundId[] = ['tap', 'capture', 'build', 'built', 'recruit', 'march', 'win', 'lose', 'alarm', 'victory', 'defeat'];
    expect(Object.keys(SOUND_RECIPES).sort()).toEqual([...ids].sort());
    for (const id of ids) {
      expect(SOUND_RECIPES[id].length, id).toBeGreaterThan(0);
      expect(soundLength(id), id).toBeLessThanOrEqual(1.5);
      for (const note of SOUND_RECIPES[id]) {
        expect(note.freq).toBeGreaterThanOrEqual(100);
        expect(note.freq).toBeLessThanOrEqual(2000);
        expect(note.gain).toBeLessThanOrEqual(1);
      }
    }
    expect(soundLength('tap')).toBeLessThan(0.1);
  });
});

describe('재생 엔진', () => {
  it('음표마다 오실레이터 1개, 음량은 설정 배율을 곱하고, 멈춘 소리 장치는 깨운다', () => {
    const { ctx, log } = fakeAudio();
    const engine = new SoundEngine(() => ctx);
    engine.volume = 1;
    expect(engine.play('capture')).toBe(true);
    expect(log.osc).toHaveLength(SOUND_RECIPES.capture.length);
    expect(log.osc.map((o) => o.freq[0])).toEqual(SOUND_RECIPES.capture.map((x) => x.freq));
    expect(log.osc.every((o) => o.stop > o.start)).toBe(true);
    expect(log.resumed).toBe(1);
    const loud = Math.max(...log.peaks);
    engine.volume = 0.3;
    log.peaks.length = 0;
    engine.play('win');
    expect(Math.max(...log.peaks)).toBeCloseTo(loud * 0.3 * (SOUND_RECIPES.win[0].gain / SOUND_RECIPES.capture[0].gain), 6);
  });

  it('미끄러지는 음(경보·패배)은 끝 주파수로 이어진다', () => {
    const { ctx, log } = fakeAudio();
    new SoundEngine(() => ctx).play('alarm');
    expect(log.osc[0].ramp).toEqual([988]);
  });

  it('꺼짐·음량 0·소리 장치 없음이면 울리지 않는다. 장치는 처음 울릴 때 한 번만 만든다', () => {
    const { ctx, log } = fakeAudio();
    const factory = vi.fn(() => ctx);
    const engine = new SoundEngine(factory);
    engine.enabled = false;
    expect(engine.play('tap')).toBe(false);
    expect(factory).not.toHaveBeenCalled();
    engine.enabled = true;
    engine.volume = 0;
    expect(engine.play('tap')).toBe(false);
    engine.volume = 0.6;
    engine.play('tap');
    engine.play('built');
    expect(factory).toHaveBeenCalledTimes(1);
    expect(log.osc.length).toBeGreaterThan(0);
    expect(new SoundEngine(() => null).play('tap')).toBe(false);
  });

  it('같은 소리는 0.08초 안에 겹쳐 울리지 않는다(다른 소리는 괜찮다)', () => {
    const { ctx, tick } = fakeAudio();
    const engine = new SoundEngine(() => ctx);
    expect(engine.play('tap')).toBe(true);
    expect(engine.play('tap')).toBe(false);
    expect(engine.play('build')).toBe(true);
    tick(0.1);
    expect(engine.play('tap')).toBe(true);
  });

  it('jsdom(AudioContext 없음)에서는 조용히 넘어간다', () => {
    expect(new SoundEngine().play('victory')).toBe(false);
  });
});

describe('상태 변화 → 소리 고르기', () => {
  it('처음(기준 없음)은 울리지 않는다', () => {
    expect(soundCues(null, snap({ tiles: 9 }))).toEqual([]);
  });

  it('하나씩: 점령·건설 시작·건설 완료·모집·출정·경보', () => {
    expect(soundCues(snap(), snap({ tiles: 5 }))).toEqual(['capture']);
    expect(soundCues(snap(), snap({ constructing: 1 }))).toEqual(['build']);
    expect(soundCues(snap({ constructing: 1 }), snap({ buildLevels: 4 }))).toEqual(['built']);
    expect(soundCues(snap(), snap({ orders: 1 }))).toEqual(['recruit']);
    expect(soundCues(snap(), snap({ marches: 2 }))).toEqual(['march']);
    expect(soundCues(snap(), snap({ threats: 1 }))).toEqual(['alarm']);
    expect(soundCues(snap(), snap())).toEqual([]);
  });

  it('대전 결과가 가장 먼저이고, 한 번에 최대 2개만 울린다', () => {
    const cues = soundCues(snap(), snap({ result: 'defeat', threats: 1, tiles: 9, marches: 1 }));
    expect(cues).toEqual(['defeat', 'alarm']);
    expect(soundCues(snap({ result: 'victory' }), snap({ result: 'victory' }))).toEqual([]);
  });

  it('공격 전투는 전투 보고의 승패, 방어는 방어 기록의 승패를 따른다. 이겨서 땅을 얻으면 승리 소리만', () => {
    const state = playing();
    const report = (won: boolean, defense = false) => ({ won, defense }) as unknown as GameState['lastReport'];
    state.battleLog = [{ id: 3, at: 0, index: 0, report: report(false)! }];
    expect(soundCues(snap({ battleSeq: 2 }), snap({ battleSeq: 3 }), state)).toEqual(['lose']);
    state.battleLog = [{ id: 3, at: 0, index: 0, report: report(true)! }];
    expect(soundCues(snap({ battleSeq: 2 }), snap({ battleSeq: 3, tiles: 5 }), state)).toEqual(['win']);
    state.battleLog = [{ id: 3, at: 0, index: 0, report: report(true, true)! }];
    expect(soundCues(snap({ battleSeq: 2 }), snap({ battleSeq: 3 }), state)).toEqual([]);
    state.invasion.records = [{ won: false } as GameState['invasion']['records'][number]];
    expect(soundCues(snap(), snap({ records: 1 }), state)).toEqual(['lose']);
    state.invasion.records = [{ won: true } as GameState['invasion']['records'][number]];
    expect(soundCues(snap(), snap({ records: 1 }), state)).toEqual(['win']);
  });

  it('요약은 실제 상태에서 잰다', () => {
    const state = playing();
    const s = soundSnapshot(state);
    expect(s.tiles).toBeGreaterThan(0);
    expect(s).toMatchObject({ marches: 0, orders: 0, records: 0, threats: 0, result: null });
  });
});

describe('설정', () => {
  it('기본은 켜짐·보통(0.6), 알 수 없는 값은 기본으로', () => {
    expect(DEFAULT_UI_SETTINGS).toMatchObject({ sound: true, soundVolume: 0.6 });
    expect(normalizeSettings({ sound: false, soundVolume: 1 })).toMatchObject({ sound: false, soundVolume: 1 });
    expect(normalizeSettings({ sound: 'no', soundVolume: 5 })).toMatchObject({ sound: true, soundVolume: 0.6 });
    expect(SOUND_VOLUME_OPTIONS).toEqual([0.3, 0.6, 1]);
  });

  it('설정 창: 효과음 스위치와 음량 칩(꺼져 있으면 음량 칩은 잠김)', () => {
    const ctx: PanelContext = {
      skin: getSkin('default'),
      state: playing(),
      settings: { ...DEFAULT_UI_SETTINGS, sound: false },
      skinId: 'default',
      updateSettings: vi.fn(),
      selectSkin: vi.fn(),
      focusTile: vi.fn(),
      act: vi.fn(),
    };
    const body = panelFor('menu', ctx, 'settings').body;
    const toggle = body.querySelector('[data-setting="sound"] [data-action="toggle-sound"]') as HTMLButtonElement;
    expect(toggle.getAttribute('aria-pressed')).toBe('false');
    const chips = [...body.querySelectorAll<HTMLButtonElement>('[data-setting="soundVolume"] button')];
    expect(chips.map((b) => b.textContent)).toEqual(['작게', '보통', '크게']);
    expect(chips.every((b) => b.disabled)).toBe(true);
    toggle.click();
    expect(ctx.updateSettings).toHaveBeenCalledWith({ sound: true });
  });
});

describe('앱 연결', () => {
  beforeEach(() => {
    localStorage.clear();
    document.body.innerHTML = '<div id="app"></div>';
    vi.restoreAllMocks();
  });

  async function open(state: GameState) {
    await saveGame(state, new BrowserStorage());
    const root = document.getElementById('app') as HTMLElement;
    const app = new AppV2(root);
    await app.start();
    ([...root.querySelectorAll('button')].find((b) => (b.textContent ?? '').includes('불러오기')) as HTMLButtonElement).click();
    await vi.waitFor(() => expect(root.querySelector('.stage')).toBeTruthy());
    return { app, root, internals: app as unknown as { sound: SoundEngine; state: GameState; persist(s: GameState): Promise<boolean>; updateSettings(p: object): void } };
  }

  it('버튼을 누르면 딸깍(tap), 저장 때 일어난 일에 맞는 소리를 울린다', async () => {
    const played: SoundId[] = [];
    vi.spyOn(SoundEngine.prototype, 'play').mockImplementation((id: SoundId) => {
      played.push(id);
      return true;
    });
    const { root, internals } = await open(playing());
    played.length = 0;
    (root.querySelector('button') as HTMLButtonElement).click();
    expect(played).toContain('tap');

    played.length = 0;
    await internals.persist(internals.state);
    const state = internals.state;
    state.tiles[state.tiles.findIndex((t) => t.owner === null && t.terrain !== 'water')].owner = state.playerId;
    await internals.persist(state);
    expect(played).toEqual(['capture']);
  });

  it('설정이 엔진에 걸린다(끄기·음량)', async () => {
    localStorage.setItem('acres-game.ui', JSON.stringify({ sound: false, soundVolume: 0.3 }));
    const { internals } = await open(playing());
    expect(internals.sound.enabled).toBe(false);
    expect(internals.sound.volume).toBe(0.3);
    internals.updateSettings({ sound: true, soundVolume: 1 });
    expect(internals.sound.enabled).toBe(true);
    expect(internals.sound.volume).toBe(1);
  });
});
