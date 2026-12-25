import { describe, expect, it } from 'vitest';
import { specs } from '../src/spec';

/**
 * 원작 동일화 1단계(대표 지시 2026-12-26, Muse #126·#130): 원작 v4.6.2 pawnAttr 표와 다른 병종 수치 3건.
 * 장검(3105) HP · 도끼와 방패(3206) 공격력 · 사냥꾼(3304) 분노.
 */
function soldier(id: string) {
  const s = specs.soldiers.soldiers.find((x) => x.id === id);
  if (!s) throw new Error(id);
  return s;
}

describe('원작 병종 수치(pawnAttr)', () => {
  it('장검 HP Lv.1~6 = 208·258·320·397·492·610', () => {
    expect(soldier('long_sword').levels.map((l) => l.hp)).toEqual([208, 258, 320, 397, 492, 610]);
  });

  it('도끼와 방패 공격력 Lv.1~6 = 10·14·18·22·26·30', () => {
    expect(soldier('axe_shield').levels.map((l) => l.atk)).toEqual([10, 14, 18, 22, 26, 30]);
  });

  it('사냥꾼 분노 시작 10 · 최대 10', () => {
    expect(soldier('hunter').stats.rageStart).toBe(10);
    expect(soldier('hunter').stats.rageMax).toBe(10);
  });
});
