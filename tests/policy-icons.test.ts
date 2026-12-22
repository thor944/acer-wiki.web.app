// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { chooseStart, createGame } from '../src/core/game';
import { governanceOf } from '../src/core/governance';
import { buildingOf } from '../src/core/management';
import { getSkin, policySpriteKey, policySpriteUrl, skins, type AssetManifest } from '../src/skins';
import { specs } from '../src/spec';
import { buildGovernanceWindow, governanceWindowModel, resetGovernanceUi } from '../src/ui-v2/governance-window';
import { policyIcon } from '../src/ui-v2/policy-art';

/**
 * 정책 아이콘 54종(위키 51 + 외교 설계 3)(128×128 RGBA PNG) 배선 테스트.
 *  - `data/specs/policies.json` 의 정책 id 와 korea 매니페스트 `policy.<id>` 가 1:1 이고, 파일이 실제로 있다.
 *  - PNG 가 없는 스킨(default·steppe)은 자체 도트 아이콘을 그대로 쓴다.
 *  - 로드에 실패하면 자체 도트로 되돌아간다.
 */

const root = process.cwd();
const korea = getSkin('korea');
const manifest = korea.assets as AssetManifest;
const ids = specs.policies.policies.map((p) => p.id);

/** PNG 헤더(IHDR)에서 너비·높이·색 형식을 읽는다. */
function pngHeader(path: string): { width: number; height: number; colorType: number } {
  const buf = readFileSync(path);
  expect(buf.subarray(1, 4).toString('ascii')).toBe('PNG');
  return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20), colorType: buf[25] };
}

describe('정책 아이콘 매니페스트', () => {
  it('스펙 정책 54종이 모두 korea 매니페스트에 1:1 로 있다', () => {
    expect(ids).toHaveLength(54);
    ids.forEach((id, i) => expect(id).toBe(`policy_${String(i + 1).padStart(3, '0')}`));
    const keys = Object.keys(manifest.sprites).filter((k) => k.startsWith('policy.'));
    expect(keys.sort()).toEqual(ids.map(policySpriteKey).sort());
    for (const id of ids) {
      expect(policySpriteUrl(korea, id)).toBe(`sprites/korea/policies/${id}.png`);
    }
  });

  it('54개 파일이 public/sprites/korea/policies 에 128×128 RGBA 로 있다', () => {
    const missing: string[] = [];
    for (const id of ids) {
      const path = join(root, 'public', 'sprites', 'korea', 'policies', `${id}.png`);
      if (!existsSync(path)) {
        missing.push(id);
        continue;
      }
      expect(pngHeader(path), id).toEqual({ width: 128, height: 128, colorType: 6 });
    }
    expect(missing).toEqual([]);
  });

  it('PNG 가 없는 스킨·없는 정책은 null', () => {
    expect(policySpriteUrl(skins.default, 'policy_001')).toBeNull();
    expect(policySpriteUrl(skins.steppe, 'policy_001')).toBeNull();
    expect(policySpriteUrl(undefined, 'policy_001')).toBeNull();
    expect(policySpriteUrl(korea, 'policy_999')).toBeNull();
  });
});

describe('정책 아이콘 표시', () => {
  it('korea: PNG 를 pixelated·contain 클래스로 그리고, 자체 도트는 숨김 표시', () => {
    const icon = policyIcon('policy_007', 'gv-picon', korea);
    const img = icon.querySelector<HTMLImageElement>('img.gv-picon-img');
    expect(img).toBeTruthy();
    expect(img!.getAttribute('src')).toBe('sprites/korea/policies/policy_007.png');
    expect(icon.classList.contains('has-img')).toBe(true);
    // 폴백용 자체 도트는 그대로 남아 있다
    expect(icon.querySelector('svg.gv-picon-art')).toBeTruthy();
  });

  it('로드 실패 시 PNG 를 빼고 자체 도트로 되돌아간다', () => {
    const icon = policyIcon('policy_007', 'gv-picon', korea);
    icon.querySelector('img')!.dispatchEvent(new Event('error'));
    expect(icon.querySelector('img')).toBeNull();
    expect(icon.classList.contains('has-img')).toBe(false);
    expect(icon.querySelector('svg.gv-picon-art')).toBeTruthy();
  });

  it('default·steppe·스킨 없음: 기존 자체 도트만', () => {
    for (const s of [skins.default, skins.steppe, undefined]) {
      const icon = policyIcon('policy_001', 'gv-picon', s);
      expect(icon.querySelector('img')).toBeNull();
      expect(icon.classList.contains('has-img')).toBe(false);
      expect(icon.querySelector('svg.gv-picon-badge')).toBeTruthy();
    }
  });

  it('내정 창: 선택 3칸·반포 칸·효과 목록이 모두 정책 PNG 를 쓴다', () => {
    resetGovernanceUi();
    const state = createGame('easy', 4242);
    chooseStart(state, state.startCandidates[0]);
    buildingOf(state, 'capital').level = 3;
    governanceOf(state).slots[0] = 'policy_001';
    const handlers = { act: () => undefined, tab: () => undefined, close: () => undefined };
    const win = buildGovernanceWindow(korea, governanceWindowModel(korea, state), [], handlers);
    const filled = win.querySelector('.gv-slot.is-filled img.gv-picon-img');
    expect(filled?.getAttribute('src')).toBe('sprites/korea/policies/policy_001.png');
    const effect = win.querySelector('.gv-effect[data-policy="policy_001"] img.gv-picon-img');
    expect(effect).toBeTruthy();
    for (const btn of win.querySelectorAll<HTMLElement>('.gv-choice')) {
      expect(btn.querySelector('img.gv-picon-img')?.getAttribute('src')).toBe(`sprites/korea/policies/${btn.dataset.policy}.png`);
    }
  });
});
