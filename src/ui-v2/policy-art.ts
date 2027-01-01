/**
 * v2 내정 정책 아이콘(자체 도트).
 *
 * 정책마다 효과 종류(policy-effects.json `kind`)에 맞는 바탕 그림 + 오른쪽 위 초록 배지(`+` 또는 `↑`).
 * 캡처의 보물상자·밥그릇·하트·초록 십자·멧돼지 얼굴은 이 파일에서 새로 그렸고, 나머지 바탕은 공용 아이콘(icons.ts)을 쓴다.
 */
import { policyEffect } from '../spec';
import { parsePixelArt, pixelArtSvg, type PixelArt } from '../skins/assets/pixel';
import { hasIcon, iconArt } from '../ui/icons';
import { el } from '../ui/dom';
import { policySpriteUrl, type Skin } from '../skins';

export const POLICY_ART_SIZE = 14;

/** 14×14 자체 도트(k 외곽선, 팔레트는 pixel.ts 공용 + 아래 색). */
export const POLICY_ART_ROWS: Record<string, string[]> = {
  chest: [
    '..............',
    '..............',
    '..kkkkkkkkkk..',
    '.knnnnnnnnnnk.',
    '.kNnnnnnnnnNk.',
    'kNNNNNNNNNNNNk',
    'kyYkkkyykkkYyk',
    'knnnnkyykNnnnk',
    'knnnnkYYknnnnk',
    'knnnnnkknnnnnk',
    'kNnnnnnnnnnnNk',
    'kNNNNNNNNNNNNk',
    '.kkkkkkkkkkkk.',
    '..............',
  ],
  bowl: [
    '..............',
    '..............',
    '.....kkkk.....',
    '...kkwwwwkk...',
    '..kwwwwwwwwk..',
    '.kwwwswwwwswk.',
    'kkkkkkkkkkkkkk',
    'koooooooooooYk',
    '.koyyoooyyoYk.',
    '.kooooooooooYk',
    '..kooooooooYk.',
    '...kkYYYYYkk..',
    '....kkkkkkk...',
    '..............',
  ],
  heart: [
    '..............',
    '..............',
    '..kkk....kkk..',
    '.krrrk..krrrk.',
    'krwrrrkkrrrrRk',
    'krwrrrrrrrrrRk',
    'krrrrrrrrrrrRk',
    '.krrrrrrrrrRk.',
    '..krrrrrrrRk..',
    '...krrrrrRk...',
    '....krrrRk....',
    '.....krRk.....',
    '......kk......',
    '..............',
  ],
  cross: [
    '..............',
    '....kkkkkk....',
    '....khhggk....',
    '....kgggGk....',
    '....kgggGk....',
    'kkkkkgggGkkkkk',
    'khhgggggggggGk',
    'kgggggggggggGk',
    'kGGGGgggGGGGGk',
    'kkkkkgggGkkkkk',
    '....kgggGk....',
    '....kgggGk....',
    '....kGGGGk....',
    '....kkkkkk....',
  ],
  boar: [
    '..............',
    '.kk........kk.',
    'knnk......knnk',
    'knNnkkkkkknNnk',
    '.knnnnnnnnnnk.',
    '.knnwknnkwnnk.',
    '.knnkknnkknnk.',
    'kwnnnnnnnnnnwk',
    'kwkNppppppNkwk',
    '.knNpkppkpNnk.',
    '..knNppppNnk..',
    '...knNNNNnk...',
    '....kkkkkk....',
    '..............',
  ],
};

/** 배지 6×6: `+` 와 `↑`. */
const BADGE_ROWS: Record<'plus' | 'up', string[]> = {
  plus: ['.kkkk.', 'kkggkk', 'kggggk', 'kggggk', 'kkggkk', '.kkkk.'],
  up: ['..kk..', '.kggk.', 'kggggk', 'kkggkk', '.kggk.', '.kkkk.'],
};

/** 효과 종류 → 바탕 그림(자체 도트 키 또는 공용 아이콘 id). */
const KIND_ART: Record<string, string> = {
  productionFlat: 'bowl',
  productionPct: 'coin',
  productionPctIfAbove: 'coin',
  byproductPct: 'food',
  storageFlat: 'archive',
  buildTimePct: 'hammer',
  recruitTimePct: 'hourglass',
  recruitQueue: 'helmet',
  recruitLevelChance: 'levelUp',
  armyCap: 'army',
  captureRewardPct: 'chest',
  captureLootPct: 'flag',
  recraftFreeChance: 'ingot',
  hospitalQueue: 'cross',
  healTimePct: 'cross',
  freeHealTokens: 'cross',
  regenPerTurn: 'cross',
  defenderHpPct: 'shield',
  attackerAtkPct: 'attack',
  hpFlatAll: 'heart',
  atkFlatAll: 'attack',
  level1StatPct: 'helmet',
  monsterDamagePct: 'boar',
  maxLevelDamagePct: 'attack',
  levelGapDamagePct: 'attack',
  classLifestealPct: 'lifesteal',
  classDamageTakenPct: 'shield',
  classDamagePct: 'attack',
  classStatPct: 'march',
  freeCraftTokens: 'ingot',
  freeRecruitTokens: 'helmet',
  freeTrainTokens: 'levelUp',
  // 원작 동일화 정책 ③-1
  marchTimePct: 'march',
  outpostLinkMul: 'march',
  lumberScrollChance: 'levelUp',
  outpostLimitFlat: 'hammer',
  marketFeeDiscountPct: 'coin',
  merchantTripPct: 'coin',
  capitalFallReward: 'flag',
  garrisonChestFlat: 'chest',
  seasonScroll: 'levelUp',
  seasonFixer: 'ingot',
  outpostLevelFlat: 'shield',
  buildingDamageChance: 'attack',
  siegeUnlock: 'hammer',
  structureRampPct: 'shield',
  // 외교 정책(052~054): PNG 가 없는 스킨(default·steppe)의 자체 도트 바탕
  diplomacy: 'flag',
};

const cache = new Map<string, PixelArt>();

function own(key: string): PixelArt | null {
  const rows = POLICY_ART_ROWS[key];
  if (!rows) return null;
  let art = cache.get(key);
  if (!art) {
    art = parsePixelArt(rows);
    cache.set(key, art);
  }
  return art;
}

/** 정책 id → 바탕 그림 키. */
export function policyArtKey(policyId: string): string {
  const kind = policyEffect(policyId)?.kind ?? 'inert';
  return KIND_ART[kind] ?? 'scroll';
}

/** 정책 id → 배지(정해진 수치가 늘면 `+`, 비율이 오르면 `↑`). */
export function policyBadge(policyId: string): 'plus' | 'up' {
  const kind = policyEffect(policyId)?.kind ?? 'inert';
  return /Pct$/.test(kind) ? 'up' : 'plus';
}

export function policyArt(policyId: string): PixelArt {
  const key = policyArtKey(policyId);
  return own(key) ?? (hasIcon(key) ? iconArt(key) : iconArt('scroll'));
}

/**
 * 정책 아이콘.
 * 스킨에 정책 PNG(`policy.<id>`)가 있으면 그 그림을 쓰고, 없거나 로드에 실패하면 자체 도트(바탕 + 배지)로 그린다.
 */
export function policyIcon(policyId: string, className = 'gv-picon', skin?: Skin): HTMLElement {
  const box = el('span', { className });
  box.setAttribute('aria-hidden', 'true');
  box.dataset.art = policyArtKey(policyId);
  box.innerHTML = pixelArtSvg(policyArt(policyId), 'v2-px gv-picon-art') + pixelArtSvg(parsePixelArt(BADGE_ROWS[policyBadge(policyId)]), 'v2-px gv-picon-badge');
  const url = policySpriteUrl(skin, policyId);
  if (url) {
    const img = el('img', { className: 'gv-picon-img', alt: '' }) as HTMLImageElement;
    img.decoding = 'async';
    img.draggable = false;
    img.src = url;
    img.addEventListener('error', () => {
      img.remove();
      box.classList.remove('has-img');
      delete box.dataset.sprite;
    });
    box.classList.add('has-img');
    box.dataset.sprite = url;
    box.prepend(img);
  }
  return box;
}

export function badgeRows(kind: 'plus' | 'up'): string[] {
  return BADGE_ROWS[kind];
}
