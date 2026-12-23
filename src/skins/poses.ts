import defaultPoses from './default/poses.json';
import steppePoses from './steppe/poses.json';
import type { Skin } from './types';

/**
 * 전장 리플레이 동작(포즈) 그림 — 스킨마다 `src/skins/<id>/poses.json`(tools/build_poses.py 가 만든다).
 *
 * 병종마다 서기·걷기·공격(준비→타격, 원거리는 당기기→겨누기→놓기)·스킬·버프 그림을 갖는다.
 * 그림 캔버스는 384×288 = 기본 병사 그림 상자(192×192)를 가운데 아래에 둔 크기라, 같은 배율로 겹쳐 그리면
 * 무기를 내질러도 잘리지 않는다. 포즈가 없는 스킨(korea)·병종(짐승·영웅)은 null — 지금 모션(코드 몸짓)만 쓴다.
 */
export interface PoseManifest {
  basePath: string;
  units: Record<string, string>;
  sets: Record<string, { idle: string; walk: string; attack: string[]; skill: string[]; buff: string }>;
}

export interface UnitPoses {
  idle: string;
  walk: string;
  attack: string[];
  skill: string[];
  buff: string;
}

const MANIFESTS: Record<string, PoseManifest> = {
  default: defaultPoses as PoseManifest,
  steppe: steppePoses as PoseManifest,
};

export function poseManifest(skin: Skin | undefined): PoseManifest | null {
  return (skin && MANIFESTS[skin.id]) ?? null;
}

/** 유닛 id(`long_spear`, `garrison:long_spear#0` 등) → 포즈 그림 URL 묶음. 없으면 null. */
export function unitPoses(skin: Skin | undefined, unitId: string): UnitPoses | null {
  const manifest = poseManifest(skin);
  if (!manifest || !unitId || unitId.startsWith('beast:')) return null;
  const soldierId = unitId.split('#')[0].replace(/^garrison:/, '');
  const set = manifest.sets[manifest.units[soldierId] ?? ''];
  if (!set) return null;
  const url = (file: string) => `${manifest.basePath.replace(/\/+$/, '')}/${file}`;
  return {
    idle: url(set.idle),
    walk: url(set.walk),
    attack: set.attack.map(url),
    skill: set.skill.map(url),
    buff: url(set.buff),
  };
}
