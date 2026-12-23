import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { getSkin } from '../src/skins';
import { poseManifest, unitPoses } from '../src/skins/poses';
import { specs } from '../src/spec';

const ROOT = join(__dirname, '..');

describe('전장 동작 그림(포즈)', () => {
  for (const skinId of ['default', 'steppe']) {
    it(`${skinId}: 병사 26종 모두 서기·걷기·공격·스킬·버프 그림이 있고 파일이 있다`, () => {
      const skin = getSkin(skinId);
      for (const s of specs.soldiers.soldiers) {
        const p = unitPoses(skin, s.id);
        expect(p, s.id).not.toBeNull();
        if (!p) continue;
        // 근접 = 준비→타격 2장, 원거리 = 당기기→겨누기→놓기 3장
        expect([2, 3], s.id).toContain(p.attack.length);
        expect([2, 3], s.id).toContain(p.skill.length);
        for (const url of [p.idle, p.walk, p.buff, ...p.attack, ...p.skill]) {
          expect(existsSync(join(ROOT, 'public', url)), url).toBe(true);
        }
      }
    });
  }

  it('수비대·부대 접미사가 붙은 id 도 병종으로 찾고, 짐승·포즈 없는 스킨(korea)은 null', () => {
    const skin = getSkin('default');
    expect(unitPoses(skin, 'garrison:long_spear#g0')?.idle).toBe(unitPoses(skin, 'long_spear')?.idle);
    expect(unitPoses(skin, 'beast:곰')).toBeNull();
    expect(unitPoses(getSkin('korea'), 'long_spear')).toBeNull();
    expect(poseManifest(getSkin('korea'))).toBeNull();
  });

  it('원거리 병종은 3장(당기기→겨누기→놓기), 근접은 2장', () => {
    const skin = getSkin('steppe');
    expect(unitPoses(skin, 'crossbow')?.attack.length).toBe(3);
    expect(unitPoses(skin, 'cavalry_bow')?.attack.length).toBe(3);
    expect(unitPoses(skin, 'mo_dao')?.attack.length).toBe(2);
  });
});
