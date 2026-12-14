import { describe, expect, it } from 'vitest';
import {
  DEFAULT_SEASON_CLOCK,
  DEFAULT_WEATHER_CONFIG,
  WEATHER_PRESETS,
  createParticles,
  drawWeatherLayer,
  fmtUntilChange,
  nextSeason,
  particleCountFor,
  presetFor,
  seasonAt,
  seasonGauge,
  seasonName,
  seasonTheme,
  skins,
  stepParticles,
  weatherAt,
  weatherCandidates,
  weatherGlyph,
  weatherName,
  weatherParticles,
  SEASON_ORDER,
  type Particle,
} from '../src/skins';
import { mulberry32 } from '../src/core/rng';

/**
 * 계절·날씨·파티클 테스트.
 * 계절은 1440분×2일(=대전 달력 2880분), 날씨 슬롯은 30분. 같은 세이브(시드)면 같은 날씨가 나와야 한다.
 */

const DAY = DEFAULT_SEASON_CLOCK.minutesPerDay;
const SEASON = DEFAULT_SEASON_CLOCK.daysPerSeason * DAY;
const viewport = { width: 390, height: 693 };

describe('계절 시계', () => {
  it('하루·계절 경계에서 정확히 넘어간다', () => {
    expect(seasonAt(0).id).toBe('spring');
    expect(seasonAt(0).year).toBe(1);
    expect(seasonAt(DAY).dayInSeason).toBe(2);
    expect(seasonAt(SEASON - 1).id).toBe('spring');
    expect(seasonAt(SEASON).id).toBe('summer');
    expect(seasonAt(SEASON * 3).id).toBe('winter');
    // 1년(40일)이 지나면 봄 · 2년차
    expect(seasonAt(SEASON * 4).id).toBe('spring');
    expect(seasonAt(SEASON * 4).year).toBe(2);
  });

  it('진행도 0~1 과 4칸 게이지를 만든다', () => {
    const half = seasonAt(Math.floor(SEASON * 1.5));
    expect(half.id).toBe('summer');
    expect(half.progress).toBeCloseTo(0.5, 2);
    expect(seasonGauge(half)).toEqual([1, expect.closeTo(0.5, 2), 0, 0]);
    expect(seasonGauge(seasonAt(0))[0]).toBe(0);
  });

  it('계절 순환과 이름·색이 스킨별로 다르다', () => {
    expect(nextSeason('winter')).toBe('spring');
    expect(seasonName(skins.default, 'autumn')).toBe('가을');
    const springDefault = seasonTheme(skins.default, 'spring');
    const springKorea = seasonTheme(skins.korea, 'spring');
    expect(springDefault.tile.plain).not.toBe(springKorea.tile.plain);
    // 계절 테마가 일부만 정의돼도 나머지는 기본값으로 채워진다
    expect(springKorea.tile.water).toBeTruthy();
  });
});

describe('날씨 결정', () => {
  it('시드·슬롯이 같으면 같은 날씨다', () => {
    const a = weatherAt(777, 1234, skins.default);
    const b = weatherAt(777, 1234, skins.default);
    expect(a.id).toBe(b.id);
    expect(a.slot).toBe(b.slot);
  });

  it('슬롯마다 바뀌고 남은 시간이 맞는다', () => {
    const slotMinutes = DEFAULT_WEATHER_CONFIG.slotMinutes;
    const w = weatherAt(5, slotMinutes * 3 + 20, skins.default);
    expect(w.slot).toBe(3);
    expect(w.minutesUntilChange).toBe(slotMinutes - 20);
    expect(fmtUntilChange(w.minutesUntilChange)).toContain('분 후');
    expect(fmtUntilChange(90)).toBe('1시간 30분 후');
  });

  it('그 계절에 나올 수 있는 날씨만 고른다', () => {
    const allowed = (season: (typeof SEASON_ORDER)[number]) => new Set(weatherCandidates(skins.default, season));
    for (let slot = 0; slot < 200; slot += 1) {
      const clock = slot * DEFAULT_WEATHER_CONFIG.slotMinutes;
      const w = weatherAt(31, clock, skins.default);
      const season = seasonAt(clock, DEFAULT_WEATHER_CONFIG).id;
      expect(allowed(season).has(w.id)).toBe(true);
    }
  });

  it('봄에는 벚꽃, 겨울에는 눈이 나온다', () => {
    const spring = new Set<string>();
    const winter = new Set<string>();
    for (let slot = 0; slot < 120; slot += 1) {
      // 시드를 바꿔 가며 계절 안의 슬롯(30분 × 4)을 고른다.
      spring.add(weatherAt(slot * 7, (slot % 4) * 30, skins.default).id);
      winter.add(weatherAt(slot * 7, SEASON * 3 + (slot % 4) * 30, skins.default).id);
    }
    expect(spring.has('blossom')).toBe(true);
    expect(winter.has('snow')).toBe(true);
  });

  it('날씨 이름·아이콘은 스킨 문자열로 덮어쓸 수 있다', () => {
    expect(weatherName(skins.default, 'snow')).toBe('눈');
    expect(weatherGlyph(skins.default, 'snow')).toBe('❄');
    expect(weatherName(skins.korea, 'snow')).toBe('눈');
  });
});

describe('날씨 파티클', () => {
  it('맑음은 파티클이 없고, 폭우가 비보다 많다', () => {
    expect(presetFor('clear')).toBeNull();
    expect(WEATHER_PRESETS.rain?.count).toBeLessThan(WEATHER_PRESETS.storm?.count ?? 0);
    expect(weatherParticles('clear', viewport).particles.length).toBe(0);
    const snow = weatherParticles('snow', viewport);
    expect(snow.preset?.kind).toBe('snow');
    expect(snow.particles.length).toBeGreaterThan(0);
  });

  it('화면 크기에 비례해 개수를 정하고 시드는 결정론적이다', () => {
    const rain = presetFor('rain');
    expect(rain).not.toBeNull();
    if (!rain) return;
    const small = particleCountFor(rain, { width: 200, height: 400 });
    const big = particleCountFor(rain, { width: 780, height: 1386 });
    expect(big).toBeGreaterThan(small);
    const a = createParticles(rain, viewport, mulberry32(42));
    const b = createParticles(rain, viewport, mulberry32(42));
    expect(a.length).toBe(b.length);
    expect(a[0]).toEqual(b[0]);
    expect(a.every((p) => p.x >= 0 && p.x <= viewport.width)).toBe(true);
  });

  it('비는 아래로 빠르게, 눈은 느리게 내리고 낙엽은 회전한다', () => {
    const rain = presetFor('rain');
    const snow = presetFor('snow');
    const leaves = presetFor('leaves');
    if (!rain || !snow || !leaves) throw new Error('presets missing');
    const drop = createParticles(rain, viewport, mulberry32(1))[0];
    const flake = createParticles(snow, viewport, mulberry32(1))[0];
    const leaf = createParticles(leaves, viewport, mulberry32(1))[0];
    const dropStart = drop.y;
    const flakeStart = flake.y;
    const leafRot = leaf.rot;
    stepParticles([drop], rain, viewport, 0.05, mulberry32(2));
    stepParticles([flake], snow, viewport, 0.05, mulberry32(2));
    stepParticles([leaf], leaves, viewport, 0.05, mulberry32(2));
    expect(drop.y - dropStart).toBeGreaterThan(flake.y - flakeStart);
    expect(leaf.rot).not.toBe(leafRot);
  });

  it('화면 아래로 나간 파티클은 위에서 다시 살아난다', () => {
    const snow = presetFor('snow');
    if (!snow) throw new Error('preset missing');
    const particles: Particle[] = createParticles(snow, viewport, mulberry32(3));
    const rng = mulberry32(4);
    for (let i = 0; i < 200; i += 1) stepParticles(particles, snow, viewport, 0.1, rng);
    expect(particles.every((p) => p.y <= viewport.height + p.size + 1)).toBe(true);
    expect(particles.some((p) => p.y < 0)).toBe(true);
  });
});

describe('날씨 오버레이 드로잉', () => {
  type Call = { op: string; args: unknown[] };
  function recordingContext(): { ctx: CanvasRenderingContext2D; calls: Call[] } {
    const calls: Call[] = [];
    const record = (op: string) => (...args: unknown[]) => {
      calls.push({ op, args });
    };
    const ctx = {
      save: record('save'),
      restore: record('restore'),
      beginPath: record('beginPath'),
      moveTo: record('moveTo'),
      lineTo: record('lineTo'),
      stroke: record('stroke'),
      fill: record('fill'),
      arc: record('arc'),
      ellipse: record('ellipse'),
      fillRect: record('fillRect'),
      translate: record('translate'),
      rotate: record('rotate'),
      strokeStyle: '',
      fillStyle: '',
      lineWidth: 1,
      lineCap: 'butt',
      globalAlpha: 1,
    } as unknown as CanvasRenderingContext2D;
    return { ctx, calls };
  }

  it('파티클 수만큼 그리고, 강도 0이면 아무것도 그리지 않는다', () => {
    const snow = presetFor('snow');
    const rain = presetFor('rain');
    if (!snow || !rain) throw new Error('presets missing');
    const flakes = createParticles(snow, viewport, mulberry32(9));
    const drops = createParticles(rain, viewport, mulberry32(9));
    const a = recordingContext();
    expect(drawWeatherLayer(a.ctx, flakes, snow, { width: viewport.width, height: viewport.height })).toBe(flakes.length);
    expect(a.calls.some((c) => c.op === 'arc')).toBe(true);
    const b = recordingContext();
    expect(drawWeatherLayer(b.ctx, drops, rain, { width: viewport.width, height: viewport.height })).toBe(drops.length);
    expect(b.calls.filter((c) => c.op === 'stroke').length).toBe(drops.length);
    const c = recordingContext();
    expect(drawWeatherLayer(c.ctx, flakes, snow, { width: 1, height: 1, intensity: 0 })).toBe(0);
    expect(c.calls.length).toBe(0);
    expect(drawWeatherLayer(c.ctx, [], snow, { width: 1, height: 1 })).toBe(0);
    expect(drawWeatherLayer(c.ctx, flakes, null, { width: 1, height: 1 })).toBe(0);
  });
});
