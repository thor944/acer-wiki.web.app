import { heroKey, resolveAssetUrl, resolveAssetWithFallback, soldierKey } from './registry';
import type { Skin } from '../types';

/**
 * 유닛·몹·영웅 그림(2등신 도트 PNG)과 게임 엔티티 사이의 유일한 연결 지점.
 *
 * - 병종: `soldier.<soldierId>` — 26병종 전부 1:1.
 * - 몹: `monster.boar`·`monster.bear`·`enemy.bandit_chief` — 스펙 이름으로 고른다.
 *   표에 없는 몹은 null 을 주고, 렌더러가 기존 픽셀 그림을 그대로 쓴다(그림이 없는 몹이 더 많다).
 * - 영웅: 그림이 3종(장군·책사·여궁수)뿐이라 영웅 id 가 아니라 **모습**으로 고른다(`hero.general` 등).
 *   병종·스킬과 무관한 표시용 분류일 뿐, 수치·판정에는 아무 영향이 없다.
 *
 * 그림이 없거나(매니페스트 미등록) 로드에 실패하면 호출부가 기존 픽셀아트로 폴백한다.
 */

/** 몹 스펙 이름 → 스프라이트 키. 그림이 준비된 몹만 적는다. */
const MONSTER_SPRITE_KEYS: Record<string, string> = {
  멧돼지: 'monster.boar',
  곰: 'monster.bear',
  '도적 두목': 'enemy.bandit_chief',
};

export type HeroSpriteStyle = 'general' | 'strategist' | 'archer';

/** 스킨 매니페스트에서 키 하나의 URL 을 얻는다(없으면 null). */
export function spriteUrl(skin: Skin | undefined, key: string | null): string | null {
  if (!key) return null;
  return resolveAssetUrl(skin?.assets, key);
}

/**
 * 키 하나의 표시 배율(한 칸 = 1.0). 매니페스트의 `scale` 을 그대로 주고, 없으면 1.
 * 캔버스 렌더러와 DOM 화면(전장·부대·영웅·영토 장면)이 같은 값을 써서 병종 사이 비율이 맞는다.
 */
export function spriteScale(skin: Skin | undefined, key: string | null): number {
  if (!key || !skin?.assets) return 1;
  return resolveAssetWithFallback(skin.assets, key)?.scale ?? 1;
}

export function soldierSpriteKey(soldierId: string): string {
  return soldierKey(soldierId);
}

export function soldierSpriteUrl(skin: Skin | undefined, soldierId: string): string | null {
  return spriteUrl(skin, soldierSpriteKey(soldierId));
}

/** 몹 이름으로 그림 키를 고른다. 준비된 그림이 없으면 null. */
export function monsterSpriteKey(name: string): string | null {
  return MONSTER_SPRITE_KEYS[name] ?? null;
}

export function monsterSpriteUrl(skin: Skin | undefined, name: string): string | null {
  return spriteUrl(skin, monsterSpriteKey(name));
}

/**
 * 영웅 그림 3종 중 하나를 고른다(표시용).
 * 아군을 돕는 스킬(버프·회복·보호막)이면 책사, 궁병 계열이면 여궁수, 나머지는 장군이다.
 */
export function heroSpriteStyle(boundSoldierClassId: string, skillText = ''): HeroSpriteStyle {
  if (/아군|회복|보호막/.test(skillText)) return 'strategist';
  if (boundSoldierClassId === 'bow') return 'archer';
  return 'general';
}

export function heroSpriteKey(boundSoldierClassId: string, skillText = ''): string {
  return heroKey(heroSpriteStyle(boundSoldierClassId, skillText));
}

export function heroSpriteUrl(
  skin: Skin | undefined,
  boundSoldierClassId: string,
  skillText = '',
): string | null {
  return spriteUrl(skin, heroSpriteKey(boundSoldierClassId, skillText));
}

/**
 * 정책 아이콘(128×128 도트 PNG) 키. 정책 id 와 1:1 이다(`policy.policy_001` …).
 * 매니페스트에 없는 스킨은 null 을 주고, 화면이 자체 도트 아이콘(policy-art.ts)으로 그린다.
 */
export function policySpriteKey(policyId: string): string {
  return `policy.${policyId}`;
}

export function policySpriteUrl(skin: Skin | undefined, policyId: string): string | null {
  return spriteUrl(skin, policySpriteKey(policyId));
}
