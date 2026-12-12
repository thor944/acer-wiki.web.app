/**
 * `data/schema/*.schema.json` (JSON Schema draft-07 부분집합) 검증기.
 *
 * 외부 의존성 없이 스펙 JSON 이 스키마와 맞는지 테스트에서 확인하기 위한 최소 구현이다.
 * 지원: type, enum, const, required, properties, additionalProperties, items,
 *       minItems/maxItems, minimum/maximum, minLength, pattern, $ref(로컬 definitions),
 *       oneOf/anyOf/allOf.
 * 스키마에 쓰지 않은 키워드는 무시한다.
 */

export interface SchemaError {
  path: string;
  message: string;
}

type Schema = Record<string, unknown>;

function typeOf(value: unknown): string {
  if (value === null) return 'null';
  if (Array.isArray(value)) return 'array';
  if (typeof value === 'number') return Number.isInteger(value) ? 'integer' : 'number';
  return typeof value;
}

function matchesType(value: unknown, type: string): boolean {
  const actual = typeOf(value);
  if (type === 'number') return actual === 'number' || actual === 'integer';
  return actual === type;
}

const ROOT_MARKER = '#';

export function validateSchema(schema: Schema, data: unknown): SchemaError[] {
  const errors: SchemaError[] = [];
  const root = schema;
  walk(schema, data, ROOT_MARKER, root, errors);
  return errors;
}

function resolveRef(ref: string, root: Schema): Schema | null {
  if (!ref.startsWith('#/')) return null;
  let node: unknown = root;
  for (const raw of ref.slice(2).split('/')) {
    const key = raw.replace(/~1/g, '/').replace(/~0/g, '~');
    if (node && typeof node === 'object' && key in (node as Record<string, unknown>)) {
      node = (node as Record<string, unknown>)[key];
    } else {
      return null;
    }
  }
  return (node ?? null) as Schema | null;
}

function check(schema: Schema, data: unknown, root: Schema): SchemaError[] {
  const errors: SchemaError[] = [];
  walk(schema, data, ROOT_MARKER, root, errors);
  return errors;
}

function walk(schema: Schema, data: unknown, path: string, root: Schema, errors: SchemaError[]): void {
  if (schema.$ref) {
    const resolved = resolveRef(String(schema.$ref), root);
    if (resolved) {
      walk(resolved, data, path, root, errors);
      return;
    }
    errors.push({ path, message: `해석할 수 없는 $ref: ${String(schema.$ref)}` });
    return;
  }

  if (Array.isArray(schema.allOf)) {
    for (const sub of schema.allOf as Schema[]) walk(sub, data, path, root, errors);
  }
  if (Array.isArray(schema.anyOf)) {
    const anyOk = (schema.anyOf as Schema[]).some((sub) => check(sub, data, root).length === 0);
    if (!anyOk) errors.push({ path, message: 'anyOf 조건을 만족하지 않습니다' });
  }
  if (Array.isArray(schema.oneOf)) {
    const okCount = (schema.oneOf as Schema[]).filter((sub) => check(sub, data, root).length === 0).length;
    if (okCount !== 1) errors.push({ path, message: `oneOf 조건 ${okCount}개 만족(1개 필요)` });
  }

  if (typeof schema.type === 'string') {
    if (!matchesType(data, schema.type)) {
      errors.push({ path, message: `${schema.type} 이어야 하는데 ${typeOf(data)} 입니다` });
      return;
    }
  } else if (Array.isArray(schema.type)) {
    const ok = (schema.type as string[]).some((t) => matchesType(data, t));
    if (!ok) {
      errors.push({ path, message: `${(schema.type as string[]).join('|')} 이어야 하는데 ${typeOf(data)} 입니다` });
      return;
    }
  }

  if (Array.isArray(schema.enum) && !schema.enum.some((v) => JSON.stringify(v) === JSON.stringify(data))) {
    errors.push({ path, message: `허용 값이 아닙니다: ${JSON.stringify(data)}` });
  }
  if ('const' in schema && JSON.stringify(schema.const) !== JSON.stringify(data)) {
    errors.push({ path, message: `고정 값 ${JSON.stringify(schema.const)} 과 다릅니다` });
  }

  if (typeof data === 'number') {
    if (typeof schema.minimum === 'number' && data < schema.minimum) {
      errors.push({ path, message: `최소 ${schema.minimum} 이상이어야 합니다(현재 ${data})` });
    }
    if (typeof schema.maximum === 'number' && data > schema.maximum) {
      errors.push({ path, message: `최대 ${schema.maximum} 이하여야 합니다(현재 ${data})` });
    }
  }
  if (typeof data === 'string') {
    if (typeof schema.minLength === 'number' && data.length < schema.minLength) {
      errors.push({ path, message: `길이가 ${schema.minLength} 이상이어야 합니다` });
    }
    if (typeof schema.pattern === 'string' && !new RegExp(schema.pattern).test(data)) {
      errors.push({ path, message: `패턴 ${schema.pattern} 과 맞지 않습니다: ${data}` });
    }
  }

  if (Array.isArray(data)) {
    if (typeof schema.minItems === 'number' && data.length < schema.minItems) {
      errors.push({ path, message: `항목이 ${schema.minItems}개 이상이어야 합니다` });
    }
    if (typeof schema.maxItems === 'number' && data.length > schema.maxItems) {
      errors.push({ path, message: `항목이 ${schema.maxItems}개 이하여야 합니다` });
    }
    if (schema.items && typeof schema.items === 'object' && !Array.isArray(schema.items)) {
      data.forEach((item, i) => walk(schema.items as Schema, item, `${path}/${i}`, root, errors));
    }
  }

  if (data && typeof data === 'object' && !Array.isArray(data)) {
    const obj = data as Record<string, unknown>;
    const props = (schema.properties ?? {}) as Record<string, Schema>;
    if (Array.isArray(schema.required)) {
      for (const key of schema.required as string[]) {
        if (!(key in obj)) errors.push({ path, message: `필수 항목 누락: ${key}` });
      }
    }
    for (const [key, value] of Object.entries(obj)) {
      if (props[key]) {
        walk(props[key], value, `${path}.${key}`, root, errors);
      } else if (schema.additionalProperties === false) {
        errors.push({ path, message: `허용되지 않은 항목: ${key}` });
      } else if (schema.additionalProperties && typeof schema.additionalProperties === 'object') {
        walk(schema.additionalProperties as Schema, value, `${path}.${key}`, root, errors);
      }
    }
  }
}

/** 보기 좋은 오류 문장(테스트 실패 메시지). */
export function formatErrors(errors: SchemaError[], limit = 12): string {
  return errors
    .slice(0, limit)
    .map((e) => `${e.path}: ${e.message}`)
    .join('\n');
}
