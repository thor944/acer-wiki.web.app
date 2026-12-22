import { describe, expect, it } from 'vitest';
import {
  FIELD_CENTER,
  FIELD_COLS,
  FIELD_ROWS,
  advanceTarget,
  advancedCell,
  battleStats,
  cellPercent,
  fieldModeOf,
  formatBattleClock,
  layoutField,
  scoreLine,
  soldierIcons,
  soldiersPerIcon,
} from '../src/core/battle-field';
import type { ReplayGroup, ReplayTimeline } from '../src/core/battle-replay';

function group(key: string, side: 'attacker' | 'defender', lane: 'front' | 'back', extra: Partial<ReplayGroup> = {}): ReplayGroup {
  return {
    key,
    side,
    left: side === 'attacker',
    unitId: `${key}#0`,
    soldierId: key,
    beast: false,
    lane,
    count: 6,
    hpMax: 600,
    ranged: lane === 'back',
    projectile: null,
    x: 0,
    y: 0,
    scale: 1,
    ...extra,
  };
}

const inField = (c: { col: number; row: number }) => c.col >= 0 && c.col < FIELD_COLS && c.row >= 0 && c.row < FIELD_ROWS;
const keyOf = (c: { col: number; row: number }) => `${c.col},${c.row}`;

describe('전장 종류', () => {
  it('수비 편에 야수가 있으면 보스전, 공방전(방어·거점 함락)이면 성벽, 그 밖은 칸 점령전', () => {
    const beast = group('beast:멧돼지', 'defender', 'front', { beast: true });
    expect(fieldModeOf({}, [group('a', 'attacker', 'front'), beast])).toBe('boss');
    expect(fieldModeOf({ defense: true }, [group('a', 'attacker', 'front')])).toBe('siege');
    expect(fieldModeOf({ capitalCaptured: true }, [group('a', 'attacker', 'front')])).toBe('siege');
    expect(fieldModeOf({}, [group('a', 'attacker', 'front'), group('d', 'defender', 'front')])).toBe('field');
  });
});

describe('격자 좌표', () => {
  const groups = [
    group('a1', 'attacker', 'front'),
    group('a2', 'attacker', 'front'),
    group('a3', 'attacker', 'back'),
    group('d1', 'defender', 'front'),
    group('d2', 'defender', 'front'),
    group('d3', 'defender', 'back'),
    group('d4', 'defender', 'back'),
  ];

  it('플레이어가 공격하면 아래 입구 두 줄(앞열 7행·뒷열 8행)에서 가운데 열부터 들어온다', () => {
    const layout = layoutField({ groups, leftSide: 'attacker' }, 'field');
    expect(layout.attackFrom).toBe('bottom');
    expect(layout.cells.a1).toEqual({ col: 4, row: 7, scale: 1 });
    expect(layout.cells.a2).toEqual({ col: 2, row: 7, scale: 1 });
    expect(layout.cells.a3).toEqual({ col: 4, row: 8, scale: 1 });
  });

  it('수비 근접은 5×5 사각 둘레, 원거리는 깃발을 둘러싼 가운데 밀집. 가운데 칸에는 깃발만 있다', () => {
    const layout = layoutField({ groups, leftSide: 'attacker' }, 'field');
    for (const key of ['d1', 'd2']) {
      const c = layout.cells[key];
      const onRing = (c.col === 2 || c.col === 6 || c.row === 2 || c.row === 6) && c.col >= 2 && c.col <= 6 && c.row >= 2 && c.row <= 6;
      expect(onRing).toBe(true);
    }
    // 앞열은 공격이 들어오는 아래 변부터
    expect(layout.cells.d1).toEqual({ col: 4, row: 6, scale: 1 });
    for (const key of ['d3', 'd4']) {
      const c = layout.cells[key];
      expect(Math.max(Math.abs(c.col - 4), Math.abs(c.row - 4))).toBe(1);
    }
    expect(layout.flag).toEqual({ col: 4, row: 4, scale: 1 });
    expect(Object.values(layout.cells).some((c) => c.col === 4 && c.row === 4)).toBe(false);
  });

  it('모든 부대가 서로 다른 칸, 전장 안에 놓인다(부대가 많아도)', () => {
    const many = [
      ...Array.from({ length: 12 }, (_, i) => group(`a${i}`, 'attacker', i % 2 ? 'back' : 'front')),
      ...Array.from({ length: 20 }, (_, i) => group(`d${i}`, 'defender', i % 3 ? 'front' : 'back')),
    ];
    const layout = layoutField({ groups: many, leftSide: 'attacker' }, 'field');
    const cells = Object.values(layout.cells);
    expect(cells).toHaveLength(many.length);
    expect(cells.every(inField)).toBe(true);
    expect(new Set(cells.map(keyOf)).size).toBe(cells.length);
  });

  it('플레이어가 방어하면 적이 위 입구로 들어오고, 수비 진형은 위쪽을 향한다', () => {
    const layout = layoutField({ groups, leftSide: 'defender' }, 'siege');
    expect(layout.attackFrom).toBe('top');
    expect(layout.fence).toBe(true);
    expect(layout.cells.a1.row).toBe(1);
    expect(layout.cells.a3.row).toBe(0);
    expect(layout.cells.d1).toEqual({ col: 4, row: 2, scale: 1 });
  });

  it('보스전: 첫 야수가 가운데 3×3, 공격 편은 반지름 3칸 원으로 둘러싼다(깃발 없음)', () => {
    const boss = [group('beast:곰', 'defender', 'front', { beast: true }), ...Array.from({ length: 4 }, (_, i) => group(`a${i}`, 'attacker', 'front'))];
    const layout = layoutField({ groups: boss, leftSide: 'attacker' }, 'boss');
    expect(layout.cells['beast:곰']).toEqual({ col: FIELD_CENTER.col, row: FIELD_CENTER.row, scale: 3 });
    expect(layout.flag).toBeNull();
    // 첫 부대는 아래(입구 쪽) 정중앙
    expect(layout.cells.a0).toEqual({ col: 4, row: 7, scale: 1 });
    for (let i = 0; i < 4; i += 1) {
      const c = layout.cells[`a${i}`];
      expect(Math.hypot(c.col - 4, c.row - 4)).toBeCloseTo(3, 2);
      expect(inField(c)).toBe(true);
    }
    expect(new Set([0, 1, 2, 3].map((i) => keyOf(layout.cells[`a${i}`]))).size).toBe(4);
  });

  it('칸 → % 좌표는 칸 가운데', () => {
    expect(cellPercent({ col: 0, row: 0 })).toEqual({ x: 5.556, y: 5.556 });
    expect(cellPercent({ col: 4, row: 4 })).toEqual({ x: 50, y: 50 });
    expect(cellPercent({ col: 8, row: 8 })).toEqual({ x: 94.444, y: 94.444 });
  });

  it('전진: 걸음만큼 목표 쪽으로, 목표와 gap 칸은 남긴다. 보스전은 가운데로 조여든다', () => {
    const from = { col: 4, row: 8, scale: 1 };
    expect(advancedCell(from, { col: 4, row: 2 }, 0)).toEqual(from);
    expect(advancedCell(from, { col: 4, row: 2 }, 2)).toEqual({ col: 4, row: 6.8, scale: 1 });
    expect(advancedCell(from, { col: 4, row: 2 }, 50)).toEqual({ col: 4, row: 3, scale: 1 });
    expect(advancedCell({ col: 4, row: 7, scale: 1 }, FIELD_CENTER, 50, 0.6, 2)).toEqual({ col: 4, row: 6, scale: 1 });
    const field = layoutField({ groups: [group('a', 'attacker', 'front'), group('d', 'defender', 'front')], leftSide: 'attacker' }, 'field');
    expect(advanceTarget(field, { col: 2, row: 7, scale: 1 }, { col: 4, row: 6 })).toEqual({ col: 2, row: 6 });
    const boss = layoutField({ groups: [group('a', 'attacker', 'front')], leftSide: 'attacker' }, 'boss');
    expect(advanceTarget(boss, { col: 2, row: 7, scale: 1 }, { col: 4, row: 6 })).toEqual({ col: 4, row: 4 });
  });
});

describe('9칸 병사 아이콘', () => {
  it('9명 이하는 1명 = 1칸: 앞은 생존, 뒤는 전사(회색)', () => {
    expect(soldierIcons(6, 4)).toEqual(['alive', 'alive', 'alive', 'alive', 'dead', 'dead']);
    expect(soldierIcons(3, 0)).toEqual(['dead', 'dead', 'dead']);
    expect(soldierIcons(9, 9)).toHaveLength(9);
    expect(soldiersPerIcon(9)).toBe(1);
  });

  it('9명을 넘으면 9칸에 비율로 나누되, 생존·전사가 한 명이라도 있으면 1칸 이상 보인다', () => {
    expect(soldierIcons(18, 9).filter((s) => s === 'alive')).toHaveLength(5); // 4.5 → 5
    expect(soldierIcons(100, 1)).toEqual(['alive', ...Array(8).fill('dead')]);
    expect(soldierIcons(100, 99)).toEqual([...Array(8).fill('alive'), 'dead']);
    expect(soldierIcons(100, 100).every((s) => s === 'alive')).toBe(true);
    expect(soldierIcons(100, 0).every((s) => s === 'dead')).toBe(true);
    expect(soldiersPerIcon(100)).toBe(12);
  });

  it('빈 부대와 이상한 값도 안전하다', () => {
    expect(soldierIcons(0, 0)).toEqual([]);
    expect(soldierIcons(5, 99)).toEqual(Array(5).fill('alive'));
    expect(soldierIcons(5, -3)).toEqual(Array(5).fill('dead'));
  });
});

describe('하단 컨트롤 바·통계', () => {
  it('남은 시간은 h:mm:ss, 줄은 `왼쪽 | 시간 (배속) | 오른쪽`', () => {
    expect(formatBattleClock(140_000)).toBe('0:02:20');
    expect(formatBattleClock(3_725_000)).toBe('1:02:05');
    expect(formatBattleClock(-5)).toBe('0:00:00');
    expect(scoreLine(4, 140_000, 1, 2)).toBe('4 | 0:02:20 (1x) | 2');
    expect(scoreLine(0, 0, 4, 7)).toBe('0 | 0:00:00 (4x) | 7');
  });

  it('통계: 부대별 가한/받은 피해·회복·처치와 양편 총합, 생존은 마지막 상태와 같다', () => {
    const a = group('a', 'attacker', 'front', { count: 3 });
    const d = group('d', 'defender', 'front', { count: 12, left: false });
    const timeline = {
      groups: [a, d],
      final: { a: { hp: 100, alive: 2, advance: 0 }, d: { hp: 0, alive: 0, advance: 0 } },
      duration: 140_000,
      lastRound: 5,
      events: [
        { at: 0, duration: 100, round: 1, kind: 'melee', actor: 'a', target: 'd', amount: 50, kills: 2, skill: null, projectile: null, text: null, after: {} },
        { at: 100, duration: 100, round: 1, kind: 'ranged', actor: 'd', target: 'a', amount: 30, kills: 1, skill: null, projectile: 'arrow', text: null, after: {} },
        { at: 200, duration: 100, round: 2, kind: 'heal', actor: 'd', target: 'd', amount: 10, kills: 0, skill: null, projectile: null, text: null, after: {} },
        { at: 300, duration: 100, round: 2, kind: 'evade', actor: 'a', target: 'd', amount: 0, kills: 0, skill: null, projectile: null, text: null, after: {} },
      ],
    } as unknown as Pick<ReplayTimeline, 'groups' | 'events' | 'final' | 'duration' | 'lastRound'>;
    const stats = battleStats(timeline);
    const ga = stats.groups.find((g) => g.key === 'a')!;
    const gd = stats.groups.find((g) => g.key === 'd')!;
    expect(ga).toMatchObject({ dealt: 50, taken: 30, kills: 2, alive: 2, healed: 0 });
    expect(ga.icons).toEqual(['alive', 'alive', 'dead']);
    expect(gd).toMatchObject({ dealt: 30, taken: 50, healed: 10, alive: 0 });
    expect(gd.icons).toEqual(Array(9).fill('dead'));
    expect(stats.left).toEqual({ units: 3, alive: 2, losses: 1, dealt: 50, healed: 0, kills: 2 });
    expect(stats.right).toEqual({ units: 12, alive: 0, losses: 12, dealt: 30, healed: 10, kills: 1 });
    expect(stats.durationMs).toBe(140_000);
    expect(stats.rounds).toBe(5);
  });
});
