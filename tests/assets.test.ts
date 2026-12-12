import { describe, expect, it } from 'vitest';
import {
  ManifestSprites,
  SpriteLoader,
  TILE_VARIANT_COUNT,
  assetSrc,
  buildingKey,
  heroKey,
  manifestKeys,
  plotKey,
  resolveAsset,
  resolveAssetWithFallback,
  skins,
  soldierKey,
  structureKey,
  tileKey,
  tileVariant,
  uiKey,
  validateManifest,
  variantFromKey,
  type AssetManifest,
  type SpriteImageLike,
} from '../src/skins';

/**
 * 에셋 매핑 레지스트리·로더 테스트.
 * 핵심: 이미지가 없거나 깨져도 게임은 그대로 돌아야 하고(폴백), 키 해석 순서가 계절→기본 지형으로 흘러야 한다.
 */

function manifestFixture(): AssetManifest {
  return {
    id: 'test',
    basePath: 'sprites/test',
    sprites: {
      'tile.plain.spring': [{ src: 'a.svg' }, { src: 'b.svg' }, { src: 'c.svg' }],
      'tile.plain': { src: 'plain.svg', scale: 1 },
      'tile.forest.winter': { src: 'forest-winter.svg', frame: { x: 0, y: 0, w: 16, h: 16 } },
      'building.capital': { src: 'capital.svg', scale: 0.9, anchor: 'bottom' },
      'tile.stone.spring': { src: 'broken.svg', fallbackKey: 'tile.plain' },
    },
  };
}

class FakeImage implements SpriteImageLike {
  src = '';
  complete = false;
  naturalWidth = 32;
  decoding = '';
  private listeners: Record<string, () => void> = {};
  addEventListener(type: string, listener: () => void): void {
    this.listeners[type] = listener;
  }
  fire(type: 'load' | 'error'): void {
    this.complete = type === 'load';
    this.naturalWidth = type === 'load' ? 32 : 0;
    this.listeners[type]?.();
  }
}

function fakeFactory(): { created: FakeImage[]; factory: () => FakeImage } {
  const created: FakeImage[] = [];
  return {
    created,
    factory: () => {
      const img = new FakeImage();
      created.push(img);
      return img;
    },
  };
}

describe('에셋 키와 해석 순서', () => {
  it('키는 종류.이름.계절.변형 순서로 만든다', () => {
    expect(tileKey('plain', 'spring', 2)).toBe('tile.plain.spring.2');
    expect(plotKey('crop', 'autumn', 3)).toBe('plot.crop.autumn.3');
    expect(buildingKey('capital')).toBe('building.capital');
    expect(structureKey('ruin')).toBe('structure.ruin');
    expect(soldierKey('long_spear')).toBe('soldier.long_spear');
    expect(heroKey('hero_001')).toBe('hero.hero_001');
    expect(uiKey('frame')).toBe('ui.frame');
    expect(variantFromKey('tile.plain.spring.3')).toBe(3);
    expect(variantFromKey('tile.plain')).toBe(1);
  });

  it('정확한 키 → 계절 키 → 기본 지형 키 순으로 폴백한다', () => {
    const m = manifestFixture();
    expect(resolveAsset(m, 'tile.plain.spring.2')?.src).toBe('b.svg');
    expect(resolveAsset(m, 'tile.plain.spring.3')?.src).toBe('c.svg');
    // 여름 변형은 없으므로 tile.plain 으로 폴백
    expect(resolveAsset(m, 'tile.plain.summer.1')?.src).toBe('plain.svg');
    // 숲 겨울은 정확히 있고, 숲 봄은 없음
    expect(resolveAsset(m, 'tile.forest.winter.1')?.src).toBe('forest-winter.svg');
    expect(resolveAsset(m, 'tile.forest.spring.1')).toBeNull();
    expect(resolveAsset(undefined, 'tile.plain.spring.1')).toBeNull();
  });

  it('매니페스트에 없는 타일은 null → 렌더러가 벡터로 그린다', () => {
    expect(resolveAsset(manifestFixture(), 'tile.water.winter.1')).toBeNull();
    expect(resolveAsset(manifestFixture(), 'soldier.long_spear')).toBeNull();
  });

  it('fallbackKey 사슬과 순환에도 안전하다', () => {
    const m = manifestFixture();
    expect(resolveAssetWithFallback(m, 'tile.stone.spring.1')?.src).toBe('plain.svg');
    const cyclic: AssetManifest = {
      id: 'cyc',
      sprites: {
        'tile.a': { src: 'a.svg', fallbackKey: 'tile.b' },
        'tile.b': { src: 'b.svg', fallbackKey: 'tile.a' },
      },
    };
    expect(resolveAssetWithFallback(cyclic, 'tile.a')).not.toBeNull();
  });

  it('basePath 를 붙이고 절대 URL·data URI 는 건드리지 않는다', () => {
    const m = manifestFixture();
    expect(assetSrc(m, { src: 'a.svg' })).toBe('sprites/test/a.svg');
    expect(assetSrc(m, { src: './a.svg' })).toBe('sprites/test/a.svg');
    expect(assetSrc({ id: 'x', basePath: 'sprites/x/', sprites: {} }, { src: 'a.svg' })).toBe('sprites/x/a.svg');
    expect(assetSrc(m, { src: 'https://cdn.test/a.svg' })).toBe('https://cdn.test/a.svg');
    expect(assetSrc(m, { src: 'data:image/svg+xml,<svg/>' })).toBe('data:image/svg+xml,<svg/>');
  });

  it('타일 변형은 시드·좌표·계절에 대해 결정론적이고 1..3 범위다', () => {
    const a = tileVariant(1234, 5, 7, 'spring');
    expect(a).toBe(tileVariant(1234, 5, 7, 'spring'));
    expect(a).toBeGreaterThanOrEqual(1);
    expect(a).toBeLessThanOrEqual(TILE_VARIANT_COUNT);
    const seen = new Set<number>();
    for (let x = 0; x < 24; x += 1) seen.add(tileVariant(99, x, 3, 'autumn'));
    expect(seen.size).toBeGreaterThan(1);
  });
});

describe('매니페스트 점검', () => {
  it('빈 경로·잘못된 배율을 잡는다', () => {
    const bad: AssetManifest = {
      id: 'bad',
      sprites: {
        'tile.plain': { src: '' },
        'tile.forest': { src: 'f.svg', scale: 0 },
        'tile.hill': [],
        badkey: { src: 'h.svg' },
      },
    };
    const check = validateManifest(bad);
    expect(check.ok).toBe(false);
    expect(check.errors.length).toBeGreaterThanOrEqual(4);
  });

  it('저장소에 들어 있는 모든 스킨 매니페스트가 유효하다', () => {
    for (const skin of Object.values(skins)) {
      if (!skin.assets) continue;
      const check = validateManifest(skin.assets);
      expect(check.errors, `${skin.id}: ${check.errors.join(', ')}`).toEqual([]);
      expect(manifestKeys(skin.assets).length).toBeGreaterThan(0);
    }
  });

  it('한국사 프리셋은 계절 타일 변형 3종과 건물 스프라이트 자리를 갖는다', () => {
    const korea = skins.korea;
    expect(korea).toBeTruthy();
    const keys = manifestKeys(korea.assets as AssetManifest);
    expect(keys).toContain('tile.plain.spring');
    expect(keys).toContain('building.capital');
    const spring = (korea.assets as AssetManifest).sprites['tile.plain.spring'];
    expect(Array.isArray(spring) && spring.length).toBe(TILE_VARIANT_COUNT);
  });
});

describe('스프라이트 로더', () => {
  it('로드 전에는 null, 로드 후에는 이미지를 준다', () => {
    const { created, factory } = fakeFactory();
    const ready: string[] = [];
    const loader = new SpriteLoader({ createImage: factory, onReady: (src) => ready.push(src) });
    expect(loader.request('sprites/a.svg')).toBeNull();
    expect(created.length).toBe(1);
    expect(loader.isPending('sprites/a.svg')).toBe(true);
    created[0].fire('load');
    expect(loader.isLoaded('sprites/a.svg')).toBe(true);
    expect(loader.get('sprites/a.svg')).toBe(created[0]);
    expect(ready).toEqual(['sprites/a.svg']);
    // 두 번째 요청은 새 이미지를 만들지 않는다
    loader.request('sprites/a.svg');
    expect(created.length).toBe(1);
  });

  it('실패한 경로는 다시 요청하지 않는다', () => {
    const { created, factory } = fakeFactory();
    const loader = new SpriteLoader({ createImage: factory });
    loader.request('sprites/missing.svg');
    created[0].fire('error');
    expect(loader.hasFailed('sprites/missing.svg')).toBe(true);
    expect(loader.request('sprites/missing.svg')).toBeNull();
    expect(created.length).toBe(1);
    expect(loader.stats().failed).toBe(1);
  });

  it('DOM 이 없는 환경에서는 예외 없이 null 만 돌려준다', () => {
    const loader = new SpriteLoader();
    expect(loader.request('sprites/a.svg')).toBeNull();
    expect(loader.get('sprites/a.svg')).toBeNull();
  });

  it('매니페스트 소스는 등록된 키만 이미지로 바꾼다', () => {
    const { created, factory } = fakeFactory();
    const loader = new SpriteLoader({ createImage: factory });
    const sprites = new ManifestSprites(manifestFixture(), loader, 'spring');
    expect(sprites.image('tile.plain.spring.1')).toBeNull();
    expect(sprites.image('tile.plain.spring.2')).toBeNull();
    created.forEach((img) => img.fire('load'));
    expect(sprites.image('tile.plain.spring.1')).not.toBeNull();
    expect(sprites.image('tile.plain.spring.2')).not.toBeNull();
    expect(sprites.asset('tile.plain.spring.2')?.src).toBe('b.svg');
    expect(sprites.asset('tile.plain.summer.1')?.src).toBe('plain.svg');
    expect(sprites.image('tile.water.winter.1')).toBeNull();
    expect(sprites.asset('tile.plain.spring.3')?.src).toBe('c.svg');
    sprites.image('tile.plain.spring.3');
    created.forEach((img) => img.fire('load'));
    expect(sprites.tile('plain', 3)).not.toBeNull();
  });
});
