import { afterAll, beforeAll } from 'vitest';
import { specs } from '../src/spec';

/**
 * 행군 메커니즘(경로·초소 가속·실시간 진행) 테스트는 v6 고정 속도(보병 62 · 기병 74 · 병기 46칸/시간, 거점 가속 구역 없음)로 검증한다.
 * 실제 설계값(territory.json march)은 tests/march-balance.test.ts 에서 따로 검증한다.
 */
export function useLegacyMarchSpeeds(): void {
  const march = specs.territory.march;
  const saved = { table: march.tilesPerHourByClass, near: march.nearCapital };
  beforeAll(() => {
    march.tilesPerHourByClass = { spear: 62, shield: 62, bow: 62, cavalry: 74, siege: 46 };
    march.nearCapital = undefined;
  });
  afterAll(() => {
    march.tilesPerHourByClass = saved.table;
    march.nearCapital = saved.near;
  });
}
