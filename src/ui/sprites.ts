import { el } from './dom';
import { monsterSpriteKey, monsterSpriteUrl, soldierSpriteKey, soldierSpriteUrl, spriteScale, type Skin } from '../skins';
import { parsePixelArt, pixelArtSvg } from '../skins/assets/pixel';
import { monsterPattern } from '../ui-v2/monster-art';

/**
 * DOM 화면(영토 장면·패널·전장)에서 PNG 스프라이트를 쓰는 작은 도우미.
 *
 * - 그림이 매니페스트에 없으면 호출부가 이 함수를 부르지 않는다(기존 픽셀아트가 그대로 보인다).
 * - 등록된 그림이 404·손상으로 실패하면 `<img>` 가 스스로 사라지고, 넘겨받은 폴백(픽셀아트)이
 *   드러난다. 그래서 그림을 넣거나 빼도 화면이 비지 않는다.
 */
export function spriteImage(url: string, className: string, fallback?: HTMLElement, scale = 1): HTMLImageElement {
  const img = el('img', { className, src: url, alt: '' });
  // 매니페스트 scale(한 칸 = 1.0). 상자 크기는 그대로 두고 그림만 바닥 기준으로 줄이거나 키운다(style.css).
  if (scale !== 1) img.style.setProperty('--sprite-scale', String(scale));
  img.decoding = 'async';
  img.loading = 'lazy';
  if (fallback) {
    fallback.style.display = 'none';
    img.addEventListener('error', () => {
      img.remove();
      fallback.style.display = '';
    });
  } else {
    img.addEventListener('error', () => img.remove());
  }
  return img;
}

/** 패널 한 줄에 붙는 작은 병종·영웅 그림. 그림이 없으면 null(아무것도 넣지 않는다). */
export function unitThumb(url: string | null | undefined, className = 'unit-thumb', scale = 1): HTMLImageElement | null {
  if (!url) return null;
  return spriteImage(url, className, undefined, scale);
}

const pixelUrls = new Map<string, string>();

/** PNG 가 없는 짐승·산적: 지도에서 쓰는 자체 도트 그림을 SVG 주소로. 몹 PNG 처럼 왼쪽을 보게 뒤집는다. */
export function monsterPixelUrl(name: string): string {
  let url = pixelUrls.get(name);
  if (!url) {
    const p = monsterPattern(name);
    const rows = p.rows.map((row) => [...row].reverse().join(''));
    url = `data:image/svg+xml,${encodeURIComponent(pixelArtSvg(parsePixelArt(rows, p.colors)))}`;
    pixelUrls.set(name, url);
  }
  return url;
}

/**
 * 유닛 id → 그림 URL. 요약·전장 로그의 id 는 출처에 따라 접두사가 붙는다
 * (`long_spear`, `garrison:long_spear`, `beast:멧돼지`).
 */
export function unitSpriteUrlFor(skin: Skin | undefined, unitId: string): string | null {
  if (!unitId) return null;
  if (unitId.startsWith('beast:')) {
    const name = unitId.slice(6).split(/[#:]/)[0];
    return monsterSpriteUrl(skin, name) ?? monsterPixelUrl(name);
  }
  return soldierSpriteUrl(skin, unitId.split('#')[0].replace(/^garrison:/, ''));
}

/** unitSpriteUrlFor 와 같은 id 규칙으로 매니페스트 배율을 얻는다(그림이 없으면 1). */
export function unitSpriteScaleFor(skin: Skin | undefined, unitId: string): number {
  if (!unitId) return 1;
  if (unitId.startsWith('beast:')) return spriteScale(skin, monsterSpriteKey(unitId.slice(6).split(/[#:]/)[0]));
  return spriteScale(skin, soldierSpriteKey(unitId.split('#')[0].replace(/^garrison:/, '')));
}
