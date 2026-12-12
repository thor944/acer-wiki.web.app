import { describe, expect, it } from 'vitest';
import { specs, soldierById, equipmentById, policyByCode } from '../src/spec';
import { getSkin, displayName, soldierName, equipmentName, policyName, t } from '../src/skins';
import { clampCamera, screenToTile, tileToScreen, visibleTileRange } from '../src/core/view';

describe('스킨 레이어 (로직 수정 없이 스킨·명칭 교체)', () => {
  it('기본 스킨은 스펙의 원본 이름을 그대로 보여준다', () => {
    const skin = getSkin('default');
    expect(soldierName(skin, soldierById('long_spear'))).toBe('장창');
    expect(equipmentName(skin, equipmentById('eq_001'))).toBe(specs.equipment.equipment[0].name);
    expect(displayName(skin, 'unknown-id', '원본')).toBe('원본');
  });

  it('다른 스킨은 명칭만 덮어쓰고 수치는 스펙 그대로다', () => {
    const steppe = getSkin('steppe');
    const soldier = soldierById('long_spear');
    expect(soldierName(steppe, soldier)).toBe('초원 창병');
    expect(soldier.levels[0].hp).toBe(135); // 스펙 값은 변하지 않는다
    expect(soldierName(getSkin('default'), soldier)).toBe('장창');
  });

  it('명칭 오버라이드가 없는 항목은 스펙 이름으로 폴백한다', () => {
    const steppe = getSkin('steppe');
    expect(soldierName(steppe, soldierById('heavy_shield'))).toBe('무거운 방패');
  });

  it('스킨마다 테마·문자열이 다르고, 없는 키는 기본값으로 폴백한다', () => {
    const d = getSkin('default');
    const s = getSkin('steppe');
    expect(d.theme.background).not.toBe(s.theme.background);
    expect(t(s, 'food')).toBe('곡물');
    expect(t(s, '없는키', '폴백')).toBe('폴백');
    expect(getSkin('없는스킨').id).toBe('default');
  });

  it('스킨이 바뀌어도 게임 로직 입력(스펙)은 동일하다', () => {
    const before = JSON.stringify(specs.soldiers);
    getSkin('steppe');
    expect(JSON.stringify(specs.soldiers)).toBe(before);
    expect(policyName(getSkin('steppe'), policyByCode('001'))).toBe('풍요로운 목초지');
  });
});

describe('카메라·좌표 변환', () => {
  const view = { width: 800, height: 600 };
  const camera = { x: 24, y: 24, zoom: 1 };

  it('타일 → 화면 → 타일 왕복이 맞는다', () => {
    const p = tileToScreen(10, 12, camera, view, 48);
    const back = screenToTile(p.x, p.y, camera, view, 48);
    expect(back).toEqual({ x: 10, y: 12 });
  });

  it('줌이 커지면 같은 타일이 더 크게 벌어진다', () => {
    const a = tileToScreen(25, 24, camera, view, 48).x;
    const b = tileToScreen(25, 24, { ...camera, zoom: 2 }, view, 48).x;
    expect(b - 400).toBeGreaterThan(a - 400);
  });

  it('카메라는 맵 밖으로 나가지 않는다', () => {
    const c = clampCamera({ x: -100, y: -100, zoom: 1 }, view, 48, 48, 48);
    expect(c.x).toBeGreaterThan(0);
    expect(c.y).toBeGreaterThan(0);
    const c2 = clampCamera({ x: 999, y: 999, zoom: 1 }, view, 48, 48, 48);
    expect(c2.x).toBeLessThan(48);
    expect(c2.y).toBeLessThan(48);
  });

  it('보이는 타일 범위는 맵 안으로 잘린다', () => {
    const r = visibleTileRange(camera, view, 48, 48, 48);
    expect(r.x0).toBeGreaterThanOrEqual(0);
    expect(r.y0).toBeGreaterThanOrEqual(0);
    expect(r.x1).toBeLessThanOrEqual(47);
    expect(r.y1).toBeLessThanOrEqual(47);
  });
});
