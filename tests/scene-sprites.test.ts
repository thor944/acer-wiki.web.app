import { describe, expect, it } from 'vitest';
import { SCENE_SOURCE_ROWS, SCENE_SPRITES, SOLDIER_CLASSES, soldierArt } from '../src/skins/default/scene-sprites';
import { FIGURE_SLOTS, toFigures } from '../src/ui/territory-scene';
import { specs } from '../src/spec';

describe('영토 장면 스프라이트', () => {
  it('문자열 격자는 줄 길이가 모두 같다', () => {
    for (const [id, rows] of Object.entries(SCENE_SOURCE_ROWS)) {
      expect(new Set(rows.map((r) => r.length)).size, id).toBe(1);
    }
  });

  it('모든 스프라이트에 그릴 픽셀이 있고, 모든 병과에 그림이 있다', () => {
    for (const [id, art] of Object.entries(SCENE_SPRITES)) expect(art.runs.length, id).toBeGreaterThan(10);
    const classes = new Set(specs.soldiers.soldiers.map((s) => s.classId));
    for (const c of classes) expect(SOLDIER_CLASSES).toContain(c);
  });

  it('아군·적군은 같은 모습에 팀 색만 다르다', () => {
    const ally = soldierArt('bow', 'ally');
    const enemy = soldierArt('bow', 'enemy');
    expect(ally.runs.length).toBe(enemy.runs.length);
    expect(ally.runs.map((r) => r.color)).not.toEqual(enemy.runs.map((r) => r.color));
  });
});

describe('병력 → 병사 그림 나누기', () => {
  it('병사 수 합계를 지키며 최대 개수 안으로 나눈다', () => {
    const figs = toFigures([
      { soldierId: 'long_spear', level: 2, count: 13 },
      { soldierId: 'longbow', level: 1, count: 4 },
    ]);
    expect(figs.length).toBeLessThanOrEqual(8);
    expect(figs.reduce((s, f) => s + f.count, 0)).toBe(17);
    expect(figs.find((f) => f.soldierId === 'longbow')?.classId).toBe('bow');
  });

  it('병사 자리는 외부 영토 배치 칸과 겹치지 않는다', () => {
    const slots = new Set<string>();
    for (let c = 0; c < 9; c += 1) slots.add(`${2 + 3 * (c % 3)},${2 + 3 * Math.floor(c / 3)}`);
    for (const [x, y] of FIGURE_SLOTS) expect(slots.has(`${x},${y}`)).toBe(false);
  });
});
