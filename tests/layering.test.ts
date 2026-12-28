import { describe, expect, it } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';

/**
 * 4레이어 단방향 의존 검사.
 * core 는 skins 를 모르고, skins 는 수치를 바꾸지 않는다.
 * (파일을 직접 읽어 import 문을 검사한다 — 코드리뷰가 아니라 테스트가 지키게 한다)
 */

const SRC = join(process.cwd(), 'src');
/** src 기준 상대 경로(구분자는 OS 와 무관하게 '/') — Windows 에서도 같은 결과 */
const rel = (f: string) => relative(SRC, f).split(sep).join('/');

function walk(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) out.push(...walk(path));
    else if (name.endsWith('.ts')) out.push(path);
  }
  return out;
}

function importsOf(file: string): string[] {
  const text = readFileSync(file, 'utf8');
  const out: string[] = [];
  const re = /(?:^|\n)\s*(?:import|export)[^;]*?from\s+['"]([^'"]+)['"]/g;
  let m = re.exec(text);
  while (m) {
    out.push(m[1]);
    m = re.exec(text);
  }
  // 들여쓴 여러 줄 import 도 잡는다
  const loose = /from\s+['"]([^'"]+)['"]/g;
  let l = loose.exec(text);
  while (l) {
    if (!out.includes(l[1])) out.push(l[1]);
    l = loose.exec(text);
  }
  return out;
}

describe('레이어 의존 규칙', () => {
  const files = walk(SRC);

  it('core 는 skins 를 import 하지 않는다', () => {
    const offenders = files
      .filter((f) => f.includes(`${'core'}`))
      .filter((f) => rel(f).startsWith('core'))
      .filter((f) => importsOf(f).some((spec) => spec.includes('skins')));
    expect(offenders).toEqual([]);
  });

  it('spec 은 skins·ui·core 를 모른다 (데이터에서 위로 가지 않는다)', () => {
    const offenders = files
      .filter((f) => rel(f).startsWith('spec'))
      .filter((f) => importsOf(f).some((spec) => /skins|ui\/|core\//.test(spec)));
    expect(offenders).toEqual([]);
  });

  it('skins 는 core 의 타입·계산 헬퍼만 쓴다(규칙 파일을 직접 고치지 않는다)', () => {
    const skins = files.filter((f) => rel(f).startsWith('skins'));
    expect(skins.length).toBeGreaterThan(8);
    const allowed = ['../core/types', '../../core/types', '../core/view', '../../core/view', '../../core/rng', '../../../core/rng', '../core/rng', '../../../core/types', '../../../core/view'];
    const offenders = skins
      .flatMap((f) => importsOf(f).filter((spec) => spec.includes('core')).map((spec) => `${rel(f)} -> ${spec}`))
      .filter((line) => {
        const spec = line.split(' -> ')[1];
        return !allowed.includes(spec);
      });
    expect(offenders).toEqual([]);
  });

  it('ui 는 core·skins 를 알 수 있다(방향은 ui → skins → core → specs)', () => {
    const app = files.find((f) => rel(f) === 'ui/app.ts');
    expect(app).toBeTruthy();
    if (!app) return;
    const specs = importsOf(app);
    expect(specs.some((s) => s.includes('core/game'))).toBe(true);
    expect(specs.some((s) => s.includes('skins'))).toBe(true);
  });
});
