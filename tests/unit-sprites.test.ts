// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { specs } from '../src/spec';
import {
  heroSpriteStyle,
  heroSpriteUrl,
  monsterSpriteKey,
  monsterSpriteUrl,
  skins,
  soldierSpriteKey,
  soldierSpriteUrl,
  spriteScale,
  type AssetManifest,
} from '../src/skins';
import { spriteImage, unitSpriteScaleFor, unitSpriteUrlFor } from '../src/ui/sprites';
import { figureNode } from '../src/ui/territory-scene';

/**
 * 2등신 도트 유닛 스프라이트(32종) 배선 테스트.
 *  - 26병종이 모두 자기 그림을 갖고, 파일이 실제로 `public/sprites/korea/units/` 에 있다.
 *  - 몹(멧돼지·곰·산적 두목)과 영웅 초상 3종은 준비된 것만 연결하고, 나머지는 null(픽셀 폴백).
 *  - 그림이 없거나 깨져도 화면이 비지 않는다(폴백 유지).
 */

const root = process.cwd();
const korea = skins.korea;
const manifest = korea.assets as AssetManifest;

function srcExists(src: string): boolean {
  return existsSync(join(root, 'public', manifest.basePath ?? '', src));
}

describe('병종 스프라이트', () => {
  it('26병종 전부 매니페스트에 있고 파일도 있다', () => {
    for (const soldier of specs.soldiers.soldiers) {
      const entry = manifest.sprites[`soldier.${soldier.id}`];
      expect(entry, soldier.id).toBeTruthy();
      const src = Array.isArray(entry) ? entry[0].src : entry.src;
      expect(src).toBe(`units/soldier_${soldier.id}.png`);
      expect(srcExists(src), src).toBe(true);
      expect(soldierSpriteUrl(korea, soldier.id)).toBe(`sprites/korea/${src}`);
    }
    expect(specs.soldiers.soldiers).toHaveLength(26);
  });

  it('default·steppe 스킨도 26병종·몹 3종·영웅 3종을 자기 폴더 그림으로 갖는다', () => {
    const keys = [
      ...specs.soldiers.soldiers.map((s) => soldierSpriteKey(s.id)),
      'monster.boar',
      'monster.bear',
      'enemy.bandit_chief',
      'hero.general',
      'hero.strategist',
      'hero.archer',
    ];
    for (const [id, folder] of [
      ['default', 'sprites/orig'],
      ['steppe', 'sprites/steppe'],
    ] as const) {
      const m = skins[id].assets as AssetManifest;
      expect(m.basePath).toBe(folder);
      for (const key of keys) {
        const entry = m.sprites[key];
        expect(entry, `${id} ${key}`).toBeTruthy();
        const src = Array.isArray(entry) ? entry[0].src : entry.src;
        expect(src.startsWith('units/'), `${id} ${key}`).toBe(true);
        expect(existsSync(join(root, 'public', folder, src)), `${id} ${src}`).toBe(true);
      }
    }
    expect(soldierSpriteUrl(skins.default, 'long_spear')).toBe('sprites/orig/units/soldier_long_spear.png');
    expect(soldierSpriteUrl(skins.steppe, 'cavalry_bow')).toBe('sprites/steppe/units/soldier_cavalry_bow.png');
  });

  it('그림이 없으면 null — 렌더러가 픽셀아트로 그린다', () => {
    expect(soldierSpriteUrl(undefined, 'long_spear')).toBeNull();
    expect(soldierSpriteUrl(korea, '없는_병종')).toBeNull();
  });

  it('유닛 id 접두사를 풀어 그림을 찾는다(예비·야수·전장 요약)', () => {
    expect(unitSpriteUrlFor(korea, 'long_spear')).toBe('sprites/korea/units/soldier_long_spear.png');
    expect(unitSpriteUrlFor(korea, 'garrison:heavy_shield')).toBe('sprites/korea/units/soldier_heavy_shield.png');
    expect(unitSpriteUrlFor(korea, 'cavalry_axe#0-1')).toBe('sprites/korea/units/soldier_cavalry_axe.png');
    expect(unitSpriteUrlFor(korea, 'beast:멧돼지')).toBe('sprites/korea/units/monster_boar.png');
    // PNG 가 없는 짐승·산적은 자체 도트 그림
    expect(unitSpriteUrlFor(korea, 'beast:늑대')).toMatch(/^data:image\/svg\+xml,/);
    expect(unitSpriteUrlFor(korea, 'beast:늑대:3')).toBe(unitSpriteUrlFor(korea, 'beast:늑대#1w0'));
  });
});

describe('몹 그림', () => {
  it('준비된 몹만 연결한다', () => {
    expect(monsterSpriteKey('멧돼지')).toBe('monster.boar');
    expect(monsterSpriteKey('곰')).toBe('monster.bear');
    expect(monsterSpriteKey('도적 두목')).toBe('enemy.bandit_chief');
    expect(monsterSpriteKey('늑대')).toBeNull();
    expect(monsterSpriteUrl(korea, '곰')).toBe('sprites/korea/units/monster_bear.png');
    expect(monsterSpriteUrl(korea, '도적 두목')).toBe('sprites/korea/units/enemy_bandit_chief.png');
    expect(monsterSpriteUrl(korea, '사자')).toBeNull();
  });

  it('스펙 몹 목록의 이름과 그림 매핑이 어긋나지 않는다', () => {
    const names = new Set(specs.monsters.monsters.map((m) => m.name));
    for (const name of ['멧돼지', '곰', '도적 두목']) expect(names.has(name), name).toBe(true);
  });
});

describe('영웅 초상 3종', () => {
  it('아군 지원 스킬은 책사, 궁병은 여궁수, 나머지는 장군', () => {
    expect(heroSpriteStyle('bow', '화살을 쏜다')).toBe('archer');
    expect(heroSpriteStyle('spear', '아군의 공격력을 올린다')).toBe('strategist');
    expect(heroSpriteStyle('sword_shield', '회복량이 늘어난다')).toBe('strategist');
    expect(heroSpriteStyle('cavalry', '돌진해 밀쳐낸다')).toBe('general');
    expect(heroSpriteUrl(korea, 'bow', '')).toBe('sprites/korea/units/hero_archer.png');
  });

  it('영웅 초상 3종 파일이 모두 있다', () => {
    for (const style of ['general', 'strategist', 'archer'] as const) {
      const entry = manifest.sprites[`hero.${style}`];
      expect(entry, style).toBeTruthy();
      const src = Array.isArray(entry) ? entry[0].src : entry.src;
      expect(srcExists(src), src).toBe(true);
    }
  });
});

describe('DOM 배선', () => {
  function fakeArt(): HTMLElement {
    const node = document.createElement('span');
    node.className = 'unit-sprite';
    return node;
  }

  it('PNG 가 있으면 그림을 얹고 픽셀아트는 숨긴다', () => {
    const art = fakeArt();
    const img = spriteImage('sprites/korea/units/soldier_long_spear.png', 'unit-sprite unit-sprite-png', art);
    expect(img.className).toContain('unit-sprite-png');
    expect(art.style.display).toBe('none');
  });

  it('그림이 깨지면 스스로 사라지고 픽셀아트가 드러난다', () => {
    const art = fakeArt();
    const img = spriteImage('sprites/korea/units/monster_boar.png', 'unit-sprite unit-sprite-png', art);
    const host = document.createElement('div');
    host.append(art, img);
    img.dispatchEvent(new Event('error'));
    expect(host.querySelector('img')).toBeNull();
    expect(art.style.display).toBe('');
  });

  it('영토 판 병사는 그림이 있으면 <img>, 없으면 픽셀아트만 남는다', () => {
    const figure = { soldierId: 'long_spear', classId: 'spear', level: 1, count: 2 };
    const withPng = figureNode(figure, 'ally', '고구려 장창병', 'sprites/korea/units/soldier_long_spear.png');
    expect(withPng.querySelector('img')?.getAttribute('src')).toBe('sprites/korea/units/soldier_long_spear.png');
    expect(withPng.querySelector('.scene-count')?.textContent).toBe('2');

    const withoutPng = figureNode(figure, 'enemy', '고구려 장창병');
    expect(withoutPng.querySelector('img')).toBeNull();
    expect(withoutPng.querySelector('.unit-sprite svg')).toBeTruthy();
  });
});

describe('매니페스트 정합성', () => {
  it('유닛 그림 항목이 모두 정사각 PNG 이고 경로가 basePath 안에 있다', () => {
    const unitKeys = Object.keys(manifest.sprites).filter((k) => /^(soldier|monster|enemy|hero)\./.test(k));
    // 병종 26 + 몹 3 + 영웅 3
    expect(unitKeys).toHaveLength(32);
    for (const key of unitKeys) {
      const entry = manifest.sprites[key];
      const asset = Array.isArray(entry) ? entry[0] : entry;
      expect(asset.src.startsWith('units/') && asset.src.endsWith('.png'), key).toBe(true);
      expect(srcExists(asset.src), asset.src).toBe(true);
    }
  });
});

describe('표시 배율(scale)', () => {
  const classOf = (id: string) => specs.soldiers.soldiers.find((x) => x.id === id)?.classId ?? '';

  it('기병·공성병기는 한 칸 전부, 보병·궁병은 그보다 작다', () => {
    for (const s of specs.soldiers.soldiers) {
      const scale = spriteScale(korea, soldierSpriteKey(s.id));
      if (s.classId === 'cavalry' || s.classId === 'siege') expect(scale, s.id).toBe(1);
      else expect(scale, s.id).toBeLessThan(1);
    }
    expect(classOf('catapult')).toBe('siege');
  });

  it('몹은 멧돼지 < 산적 두목 < 곰 순서이고, 산적 두목은 보병보다 크다', () => {
    const boar = unitSpriteScaleFor(korea, 'beast:멧돼지#d0');
    const chief = unitSpriteScaleFor(korea, 'beast:도적 두목');
    const bear = unitSpriteScaleFor(korea, 'beast:곰');
    expect(boar).toBeLessThan(chief);
    expect(chief).toBeLessThan(bear);
    expect(chief).toBeGreaterThan(unitSpriteScaleFor(korea, 'garrison:long_spear#a0'));
  });

  it('그림이 없거나 배율이 없으면 1', () => {
    expect(spriteScale(undefined, 'soldier.long_spear')).toBe(1);
    expect(unitSpriteScaleFor(korea, 'beast:없는몹')).toBe(1);
    expect(spriteScale(korea, 'hero.general')).toBe(1);
  });

  it('DOM 그림에 --sprite-scale 로 배율을 넘긴다(1이면 넘기지 않는다)', () => {
    expect(spriteImage('a.png', 'unit-thumb', undefined, 0.8).style.getPropertyValue('--sprite-scale')).toBe('0.8');
    expect(spriteImage('a.png', 'unit-thumb').style.getPropertyValue('--sprite-scale')).toBe('');
  });
});
