import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { specs } from '../src/spec';
import {
  DEFAULT_SKIN_ID,
  buildingName,
  classLabel,
  displayName,
  equipmentName,
  getSkin,
  heroName,
  monsterName,
  plotName,
  policyName,
  resourceName,
  skins,
  soldierName,
  structureName,
  terrainName,
} from '../src/skins';

/**
 * 확정 한국사 명칭(총괄 전달본 262키에서 공훈을 빼고 보물상자 아이템 3종을 더한 264키, 병원 추가 후 265키, 마방·화기청·관청을 빼고 262키, 외교 정책 3종 추가 후 265키, 관청을 되살려 266키)이 `korea` 스킨에 빠짐없이 반영됐는지 검증한다.
 * - names.json 은 전달 원본을 그대로 보관한 파일이다.
 * - 병종·영웅·장비·정책·몹·지형·자원·자원지·건물·구조물·병과의 모든 스펙 id 가 키를 가져야 한다.
 */

const names = JSON.parse(readFileSync(join(process.cwd(), 'src/skins/korea/names.json'), 'utf8')) as Record<string, string>;
const korea = getSkin('korea');

const expectedKeys = (): string[] => {
  const keys: string[] = [];
  for (const s of specs.soldiers.soldiers) keys.push(s.id);
  for (const h of specs.heroes.heroes) keys.push(h.id);
  for (const e of specs.equipment.equipment) keys.push(e.id);
  for (const p of specs.policies.policies) keys.push(p.id);
  for (const m of specs.monsters.monsters) keys.push(`monster:${m.name}`);
  for (const t of specs.map.terrain) keys.push(`terrain:${t.id}`);
  for (const r of specs.map.resources) keys.push(`res:${r.id}`);
  for (const p of specs.map.plots) keys.push(`plot:${p.id}`);
  for (const b of specs.map.buildings) keys.push(`bld:${b.id}`);
  for (const s of specs.map.structures) keys.push(`str:${s.id}`);
  for (const c of specs.soldiers.classes) keys.push(`class:${c.id}`);
  return keys;
};

describe('한국사 명칭 266키', () => {
  it('전달본은 266키이고, 스펙의 모든 명칭 대상과 정확히 일치한다', () => {
    expect(Object.keys(names)).toHaveLength(266);
    const expected = expectedKeys();
    expect(expected).toHaveLength(266);
    expect(new Set(expected).size).toBe(266);
    for (const key of expected) expect(names[key], `누락: ${key}`).toBeTruthy();
    expect(Object.keys(names).sort()).toEqual(expected.sort());
  });

  it('korea 스킨은 names.json 을 그대로 병합해 쓴다(단일 원천)', () => {
    expect(korea.names).toEqual(names);
    expect(Object.keys(korea.names)).toHaveLength(266);
  });

  it('스펙 id → 확정 명칭 대표 표본이 정확하다', () => {
    expect(names.long_spear).toBe('고구려 장창병');
    expect(names.heavy_cavalry).toBe('고구려 개마무사');
    expect(names.ballista_cart).toBe('조선 화차');
    expect(names.hero_045).toBe('이순신');
    expect(names.hero_028).toBe('광개토태왕');
    expect(names.hero_020).toBe('대조영');
    expect(names.eq_001).toBe('삼지창(三枝槍)');
    expect(names.ex_003).toBe('강노(強弩)');
    expect(names.policy_016).toBe('대동법 시행');
    expect(names.policy_048).toBe('장창술 연마');
    expect(names['monster:고릴라']).toBe('불가사리');
    expect(names['terrain:forest']).toBe('송림');
    expect(names['res:coin']).toBe('엽전(상평통보)');
    expect(names['plot:crop']).toBe('논밭');
    expect(names['bld:capital']).toBe('읍성(치소)');
    expect(names['str:ruin']).toBe('고도(古都) 터');
    expect(names['class:siege']).toBe('병기(火器)');
  });

  it('모든 명칭 해석 통로가 korea 명칭을 돌려준다(원작 이름 누출 없음)', () => {
    for (const soldier of specs.soldiers.soldiers) {
      expect(soldierName(korea, soldier)).toBe(names[soldier.id]);
    }
    for (const hero of specs.heroes.heroes) {
      expect(heroName(korea, hero)).toBe(names[hero.id]);
    }
    for (const item of specs.equipment.equipment) {
      expect(equipmentName(korea, item)).toBe(names[item.id]);
    }
    for (const policy of specs.policies.policies) {
      expect(policyName(korea, policy)).toBe(names[policy.id]);
    }
    for (const monster of specs.monsters.monsters) {
      expect(monsterName(korea, monster.name)).toBe(names[`monster:${monster.name}`]);
    }
    for (const terrain of specs.map.terrain) {
      expect(terrainName(korea, terrain)).toBe(names[`terrain:${terrain.id}`]);
    }
    for (const plot of specs.map.plots) {
      expect(plotName(korea, plot)).toBe(names[`plot:${plot.id}`]);
    }
    for (const building of specs.map.buildings) {
      expect(buildingName(korea, building)).toBe(names[`bld:${building.id}`]);
    }
    for (const structure of specs.map.structures) {
      expect(structureName(korea, structure.id, structure.name)).toBe(names[`str:${structure.id}`]);
    }
    for (const cls of specs.soldiers.classes) {
      expect(classLabel(korea, cls.id, cls.name)).toBe(names[`class:${cls.id}`]);
    }
    for (const res of specs.map.resources) {
      expect(resourceName(korea, res.id, res.name)).toBe(names[`res:${res.id}`]);
    }
  });

  it('원본 스펙 이름·수치는 그대로 남아 있다(스킨은 표시 이름만 바꾼다)', () => {
    const spear = specs.soldiers.soldiers.find((s) => s.id === 'long_spear')!;
    expect(spear.name).toBe('장창');
    expect(spear.levels[0]).toEqual({ level: 1, hp: 135, atk: 10 });
    expect(specs.heroes.heroes.find((h) => h.id === 'hero_045')!.name).toBe('주태_(유평)');
    expect(soldierName(getSkin('default'), spear)).toBe('장창');
    expect(displayName(getSkin('default'), 'long_spear', '장창')).toBe('장창');
  });

  it('korea 가 기본 스킨이고 타이틀은 《아사달 연대기》다', () => {
    expect(DEFAULT_SKIN_ID).toBe('korea');
    expect(Object.keys(skins)).toContain('korea');
    expect(korea.strings.title).toBe('아사달 연대기');
    expect(korea.name).toContain('아사달 연대기');
    expect(korea.version).not.toBe('');
  });

  it('몹 이름은 겹치지 않는 것만 바꾸고, 같은 이름은 그대로 둔다', () => {
    // 전달본에서 원문과 같은 이름(늑대·호랑이·고슴도치·쥐)은 유지된다.
    expect(names['monster:늑대']).toBe('늑대');
    expect(names['monster:호랑이']).toBe('호랑이');
    expect(names['monster:고슴도치']).toBe('고슴도치');
    expect(names['monster:쥐']).toBe('쥐');
    // 나머지는 한국사 몹으로 바뀐다.
    expect(names['monster:사자']).toBe('표범');
    expect(names['monster:코끼리']).toBe('들소');
    expect(names['monster:염소']).toBe('이무기');
  });
});
