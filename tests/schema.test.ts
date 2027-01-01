import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { formatErrors, validateSchema } from '../src/spec/schema';
import { specs } from '../src/spec';

const ROOT = join(__dirname, '..');
const load = (path: string) => JSON.parse(readFileSync(join(ROOT, path), 'utf8')) as Record<string, unknown>;

const PAIRS = [
  ['data/schema/soldiers.schema.json', 'data/specs/soldiers.json'],
  ['data/schema/heroes.schema.json', 'data/specs/heroes.json'],
  ['data/schema/equipment.schema.json', 'data/specs/equipment.json'],
  ['data/schema/policies.schema.json', 'data/specs/policies.json'],
  ['data/schema/game.schema.json', 'data/specs/map.json', 'map'],
  ['data/schema/game.schema.json', 'data/specs/battle.json', 'battle'],
  ['data/schema/game.schema.json', 'data/specs/difficulty.json', 'difficulty'],
  ['data/schema/game.schema.json', 'data/specs/monsters.json', 'monsters'],
  ['data/schema/management.schema.json', 'data/specs/management.json'],
  ['data/schema/policy-effects.schema.json', 'data/specs/policy-effects.json'],
  ['data/schema/hero-effects.schema.json', 'data/specs/hero-effects.json'],
  ['data/schema/invasion.schema.json', 'data/specs/invasion.json'],
  ['data/schema/victory.schema.json', 'data/specs/victory.json'],
  ['data/schema/territory.schema.json', 'data/specs/territory.json'],
  ['data/schema/treasure.schema.json', 'data/specs/treasure.json'],
  ['data/schema/wheel.schema.json', 'data/specs/wheel.json'],
  ['data/schema/diplomacy.schema.json', 'data/specs/diplomacy.json'],
  ['data/schema/politics.schema.json', 'data/specs/politics.json'],
  ['data/schema/talent-effects.schema.json', 'data/specs/talent-effects.json'],
  ['data/schema/equipment-effects.schema.json', 'data/specs/equipment-effects.json'],
] as const;

/** game.schema.json 은 루트 정의(definitions.map 등)로 세 파일을 함께 검증한다. */
function gameDefinition(name: string): Record<string, unknown> {
  const schema = load('data/schema/game.schema.json');
  const definitions = schema.definitions as Record<string, Record<string, unknown>>;
  const def = definitions[name];
  if (!def) throw new Error(`game.schema.json 에 ${name} 정의가 없습니다`);
  return { ...def, definitions };
}

describe('스펙 JSON Schema 검증 (data/schema)', () => {
  for (const [schemaPath, specPath, definition] of PAIRS) {
    it(`${specPath} 가 ${schemaPath.split('/').pop()}${definition ? `#${definition}` : ''} 와 맞는다`, () => {
      const schema = definition ? gameDefinition(definition) : load(schemaPath);
      const data = load(specPath);
      const errors = validateSchema(schema as Record<string, unknown>, data);
      expect(errors, formatErrors(errors)).toEqual([]);
    });
  }

  it('검증기가 잘못된 값을 잡아낸다(자기 검증)', () => {
    const schema = load('data/schema/invasion.schema.json') as Record<string, unknown>;
    const broken = { ...load('data/specs/invasion.json') } as Record<string, unknown>;
    const invasion = { ...(broken.invasion as Record<string, unknown>), commitFraction: 1.7 };
    const errors = validateSchema(schema, { ...broken, invasion });
    expect(errors.length).toBeGreaterThan(0);
    expect(errors.some((e) => e.path.includes('commitFraction'))).toBe(true);
  });

  it('management.json 의 buildings 가 map.json 건물 13종(병원·관청 포함, 마방·화기청 없음)을 모두 설명한다', () => {
    const keys = Object.keys(specs.management.buildings);
    for (const building of specs.map.buildings) {
      expect(keys, `누락: ${building.id}`).toContain(building.id);
    }
    expect(specs.map.buildings.length).toBe(13);
  });

  it('hero-effects.json 이 영웅 59명을 빠짐없이 해석한다', () => {
    expect(specs.heroEffects.heroes.length).toBe(specs.heroes.heroes.length);
    const heroIds = new Set(specs.heroes.heroes.map((h) => h.id));
    for (const entry of specs.heroEffects.heroes) {
      expect(heroIds.has(entry.id), `알 수 없는 영웅: ${entry.id}`).toBe(true);
      expect(entry.skillName, `${entry.id} 스킬 이름`).toBe(
        specs.heroes.heroes.find((h) => h.id === entry.id)?.skill?.name ?? null,
      );
      expect(entry.effects.length, `${entry.id} 수치 효과 없음`).toBeGreaterThan(0);
    }
  });

  it('invasion.json 의 난이도 배율이 difficulty.json 과 일치한다', () => {
    const ids = specs.difficulty.difficulties.map((d) => d.id).sort();
    expect(Object.keys(specs.invasion.difficulty).sort()).toEqual(ids);
  });

  it('policy-effects.json 의 효과 종류가 모두 정책 54종에 연결된다', () => {
    const policyIds = new Set(specs.policies.policies.map((p) => p.id));
    for (const id of Object.keys(specs.policyEffects.effects)) {
      expect(policyIds.has(id), `알 수 없는 정책: ${id}`).toBe(true);
    }
    expect(specs.policies.policies.length).toBe(54);
  });
});
