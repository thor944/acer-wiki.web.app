import {
  assetSrc,
  resolveAssetWithFallback,
  tileKey,
  variantFromKey,
  type AssetManifest,
  type SpriteAsset,
  type SpriteImage,
  type SpriteSource,
} from './registry';
import type { PlotId, TerrainId } from '../../core/types';
import type { SeasonId } from '../types';

/**
 * 안전한 스프라이트 로더.
 *
 * - 이미지가 없거나, 깨졌거나, 아직 로드 중이면 `null` 을 돌려준다. 렌더러는 그동안 기존 벡터 드로잉을 쓴다.
 * - 한 번 실패한 경로는 다시 요청하지 않는다(매 프레임 404 요청 방지).
 * - DOM(Image)이 없는 환경(vitest node)에서도 예외 없이 null 만 돌려준다.
 */
export interface SpriteLoaderOptions {
  /** 테스트·비브라우저 환경용 이미지 팩토리 */
  createImage?: () => SpriteImageLike;
  /** 이미지가 준비될 때마다 호출(다음 프레임에 다시 그리라는 신호) */
  onReady?: (src: string) => void;
}

export interface SpriteImageLike extends SpriteImage {
  src?: string;
  complete?: boolean;
  decode?: () => Promise<void>;
  addEventListener?: (type: string, listener: () => void) => void;
  removeEventListener?: (type: string, listener: () => void) => void;
  setAttribute?: (name: string, value: string) => void;
  decoding?: string;
  naturalWidth?: number;
  width?: number;
  height?: number;
}

export class SpriteLoader {
  private readonly cache = new Map<string, SpriteImageLike>();
  private readonly pending = new Set<string>();
  private readonly failed = new Set<string>();
  private readonly options: SpriteLoaderOptions;

  constructor(options: SpriteLoaderOptions = {}) {
    this.options = options;
  }

  /** 이미 로드된 이미지만 돌려준다. 로드 중·실패·미등록은 null. */
  get(src: string): SpriteImageLike | null {
    const img = this.cache.get(src);
    if (!img) return null;
    if (img.complete === false) return null;
    if (img.naturalWidth !== undefined && img.naturalWidth <= 0) return null;
    return img;
  }

  /** 아직 시도하지 않은 경로면 로드를 시작하고, 지금 그릴 수 있으면 이미지를 돌려준다. */
  request(src: string): SpriteImageLike | null {
    if (this.failed.has(src)) return null;
    const loaded = this.get(src);
    if (loaded) return loaded;
    if (this.pending.has(src)) return null;
    const created = this.create();
    if (!created) return null;
    this.pending.add(src);
    created.addEventListener?.('load', () => {
      this.pending.delete(src);
      this.cache.set(src, created);
      this.options.onReady?.(src);
    });
    created.addEventListener?.('error', () => {
      this.pending.delete(src);
      this.failed.add(src);
      this.options.onReady?.(src);
    });
    created.src = src;
    return this.get(src);
  }

  isLoaded(src: string): boolean {
    return this.get(src) !== null;
  }

  hasFailed(src: string): boolean {
    return this.failed.has(src);
  }

  isPending(src: string): boolean {
    return this.pending.has(src);
  }

  stats(): { loaded: number; pending: number; failed: number } {
    return { loaded: this.cache.size, pending: this.pending.size, failed: this.failed.size };
  }

  clear(): void {
    this.cache.clear();
    this.pending.clear();
    this.failed.clear();
  }

  private create(): SpriteImageLike | null {
    if (this.options.createImage) return this.options.createImage();
    if (typeof Image === 'undefined') return null;
    const img = new Image();
    img.decoding = 'async';
    return img;
  }
}

/** 매니페스트 + 로더를 렌더러가 쓰는 SpriteSource 로 묶는다. */
export class ManifestSprites implements SpriteSource {
  constructor(
    readonly manifest: AssetManifest | undefined,
    private readonly loader: SpriteLoader = new SpriteLoader(),
    private readonly season: SeasonId = 'spring',
  ) {}

  /** 텍스처를 그릴 수 있으면 이미지를 요청하고, 아니면 null(벡터 폴백). */
  image(key: string, variant = variantFromKey(key)): SpriteImageLike | null {
    const asset = this.asset(key, variant);
    if (!asset || !this.manifest) return null;
    return this.loader.request(assetSrc(this.manifest, asset));
  }

  asset(key: string, variant = variantFromKey(key)): SpriteAsset | null {
    return resolveAssetWithFallback(this.manifest, key, variant);
  }

  tile(terrain: TerrainId, variant: number): SpriteImageLike | null {
    return this.image(tileKey(terrain, this.season, variant), variant);
  }

  plot(plot: PlotId, variant: number): SpriteImageLike | null {
    return this.image(`plot.${plot}.${this.season}.${variant}`, variant);
  }

  get loaded(): SpriteLoader {
    return this.loader;
  }
}
