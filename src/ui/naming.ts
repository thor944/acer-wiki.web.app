import { specs } from '../spec';
import { classLabel, equipmentName, heroName, monsterName, policyName, soldierName, type Skin } from '../skins';

/**
 * 스펙 원문 문장(재능·영웅 스킬·장비·정책 효과, 코어 로그)에 남은 원작 명칭을 스킨 명칭으로 바꾼다.
 *
 * 규칙
 * 1. `병사(X)`·`기병(X)` 꼴은 X 를 병종으로 풀어 스킨 병종명 하나로 바꾼다.
 *    X 의 `&` 는 `과/와`(칼&방패 = 칼과 방패), 띄어쓰기 차이(긴창 = 긴 창)를 같은 이름으로 본다.
 *    `기병(검)` 은 `기병 검`, `기병(중기병)` 은 `중기병` 이다.
 * 2. 나머지는 원작 이름 → 스킨 이름 사전을 **한 번에**(긴 이름 우선) 바꾼다.
 *    원작 이름이 다른 항목의 스킨 이름과 같으면(몹 `들소` = 코끼리의 스킨 이름) 그 이름은 바꾸지 않는다.
 *    이미 스킨 이름인 부분(예: `신라 철기 기병`)은 같은 패턴 안에 그대로 두는 항목으로 넣어 다시 바뀌지 않게 한다.
 * 3. 병종과 장비 이름이 같으면(강화 쇠뇌, 장궁 등) 병종을 우선한다. 단, 영웅 스킬의 `긴 창`은 던지는 무기다.
 * 4. 두 글자 이름은 앞에 한글이 붙어 있으면 바꾸지 않는다(`손도끼`의 도끼, `최전위`의 전위 등 일반 낱말 보호).
 * 5. 한 글자 이름(삭·곰·쥐)은 일반 낱말과 겹쳐 바꾸지 않는다.
 *    영웅 `장비` 는 무기·방어구를 뜻하는 `장비` 와 같아 전체 이름(`장비_(익덕)`)만 바꾼다.
 * 6. 바로 뒤의 조사(을/를·이/가·은/는·과/와)는 바뀐 이름의 받침에 맞춘다(`등패병과`, `계백이`).
 *
 * 스킨이 이름을 덮어쓰지 않으면(기본 스킨) 문장을 그대로 돌려준다.
 */

interface Compiled {
  pattern: RegExp | null;
  table: Map<string, string>;
  soldierByKey: Map<string, string>;
}

const cache = new WeakMap<Skin, Compiled>();

/** `&`·과·와·띄어쓰기를 무시한 비교 키 */
function soldierKey(text: string): string {
  return text.replace(/\s+/g, '').replace(/[과와]/g, '&');
}

function escapeRe(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** 짧은 영웅 이름이 게임에서 늘 쓰는 낱말과 같은 것(`장비` = 무기·방어구). 괄호까지 적은 전체 이름만 바꾼다. */
const COMMON_WORDS: ReadonlySet<string> = new Set(['장비']);

/** 영웅 원작 이름 `관우_(운장)` 은 문장 속에서 `관우` 로도 불린다. */
function heroAliases(name: string): string[] {
  const short = name.replace(/_\(.*\)$/, '');
  return short === name || COMMON_WORDS.has(short) ? [name] : [name, short];
}

function compile(skin: Skin): Compiled {
  const table = new Map<string, string>();
  const put = (from: string, to: string, override = false): void => {
    if (from.length < 2 || from === to) return;
    if (!override && table.has(from)) return;
    table.set(from, to);
  };
  // 우선순위 순서로 넣는다(먼저 넣은 쪽이 이긴다): 병종 > 영웅 > 장비 > 정책 > 병과 > 몹
  for (const soldier of specs.soldiers.soldiers) put(soldier.name, soldierName(skin, soldier));
  for (const hero of specs.heroes.heroes) for (const alias of heroAliases(hero.name)) put(alias, heroName(skin, hero));
  for (const item of specs.equipment.equipment) put(item.name, equipmentName(skin, item));
  for (const policy of specs.policies.policies) put(policy.name, policyName(skin, policy));
  for (const cls of specs.soldiers.classes) put(cls.name, classLabel(skin, cls.id, cls.name));
  for (const monster of specs.monsters.monsters) put(monster.name, monsterName(skin, monster.name));
  // 영웅 스킬의 `긴 창`(던졌다 회수하는 창)은 병종이 아니라 무기다.
  const javelin = specs.equipment.equipment.find((e) => e.name === '긴창');
  if (javelin && table.has('긴 창')) put('긴 창', equipmentName(skin, javelin), true);

  const soldierByKey = new Map<string, string>();
  for (const soldier of specs.soldiers.soldiers) {
    const skinned = soldierName(skin, soldier);
    // 스킨이 병종 이름을 바꾸지 않으면 `병사(X)` 도 그대로 둔다.
    if (skinned !== soldier.name) soldierByKey.set(soldierKey(soldier.name), skinned);
  }

  // 원작 이름이 다른 항목의 스킨 이름과 같으면(몹: 코끼리→들소, 들소→노루) 그 원작 이름은 바꾸지 않는다.
  // 화면에 이미 스킨 이름으로 그려진 `들소`(=코끼리)를 다시 `노루`로 틀리게 바꾸지 않기 위해서다.
  const skinValues = new Set(table.values());
  for (const key of [...table.keys()]) if (skinValues.has(key)) table.delete(key);

  if (table.size === 0 && soldierByKey.size === 0) return { pattern: null, table, soldierByKey };

  // 이미 스킨 이름인 문자열은 그대로 두도록 같은 패턴에 넣는다(원작 이름이 스킨 이름 안에 들어 있는 경우 보호).
  const keep = new Set<string>();
  for (const value of table.values()) if (value.length >= 2 && !table.has(value)) keep.add(value);
  const words = [...new Set([...table.keys(), ...keep])].sort((a, b) => b.length - a.length || a.localeCompare(b));
  const alternatives = words.map((word) => (word.length <= 2 ? `(?<![가-힣])${escapeRe(word)}` : escapeRe(word)));
  // 이름 뒤에 바로 붙은 조사 하나를 함께 잡는다(이/가는 낱말이 끝날 때만: `이동` 의 이는 조사가 아니다).
  // `을(를)` 처럼 양쪽을 다 적은 조사는 건드리지 않는다.
  const particle = '(?:(을|를|과|와|은|는|(?:이|가)(?![가-힣]))(?!\\())?';
  const pattern = new RegExp(`((?:병사|기병)\\([^()]{1,12}\\)|${alternatives.join('|')})${particle}`, 'gu');
  return { pattern, table, soldierByKey };
}

function compiled(skin: Skin): Compiled {
  let entry = cache.get(skin);
  if (!entry) {
    entry = compile(skin);
    cache.set(skin, entry);
  }
  return entry;
}

function soldierFromParen(c: Compiled, match: string): string | null {
  const open = match.indexOf('(');
  const head = match.slice(0, open);
  const inner = match.slice(open + 1, -1);
  const candidates = head === '기병' ? [`기병 ${inner}`, inner] : [inner];
  for (const candidate of candidates) {
    const found = c.soldierByKey.get(soldierKey(candidate));
    if (found) return found;
  }
  return null;
}

const PARTICLE_PAIRS: Record<string, [string, string]> = {
  을: ['을', '를'],
  를: ['을', '를'],
  과: ['과', '와'],
  와: ['과', '와'],
  은: ['은', '는'],
  는: ['은', '는'],
  이: ['이', '가'],
  가: ['이', '가'],
};

/** 끝 글자(괄호 속 한자 풀이는 빼고)의 받침 유무 */
function hasFinalConsonant(word: string): boolean {
  const base = word.replace(/\s*\([^()]*\)\s*$/, '');
  const last = base.charCodeAt(base.length - 1);
  if (last < 0xac00 || last > 0xd7a3) return false;
  return (last - 0xac00) % 28 !== 0;
}

/** '을(를)'·'이(가)'·'은(는)'·'과(와)' 같은 겸용 조사를 단어 받침에 맞춰 하나로 고른다. 겸용 표기가 아니면 그대로. */
export function particleFor(word: string, particle: string): string {
  const m = /^(.)\((.)\)$/.exec(particle);
  if (!m) return particle;
  return hasFinalConsonant(word) ? m[1] : m[2];
}

function withParticle(word: string, original: string, particle: string | undefined): string {
  if (!particle) return word;
  const pair = PARTICLE_PAIRS[particle];
  // 이름이 안 바뀌었으면 원문 조사를 그대로 둔다.
  if (!pair || word === original) return `${word}${particle}`;
  return `${word}${hasFinalConsonant(word) ? pair[0] : pair[1]}`;
}

export function skinText(skin: Skin, text: string): string {
  if (!text) return text;
  const c = compiled(skin);
  if (!c.pattern) return text;
  return text.replace(c.pattern, (_all, match: string, particle: string | undefined) => {
    if (match.endsWith(')') && (match.startsWith('병사(') || match.startsWith('기병('))) {
      const soldier = soldierFromParen(c, match);
      if (soldier) return withParticle(soldier, match, particle);
      // 병종이 아니면 괄호 앞부분만 사전으로 바꾼다(예: 기병(전체) → 기마(전체)).
      const open = match.indexOf('(');
      const head = match.slice(0, open);
      return `${c.table.get(head) ?? head}${skinText(skin, match.slice(open))}${particle ?? ''}`;
    }
    return withParticle(c.table.get(match) ?? match, match, particle);
  });
}

/** 스캔 테스트·체크리스트용: 이 스킨에서 바뀌어야 하는 원작 이름 목록(두 글자 이상). */
export function skinnedOriginalNames(skin: Skin): Map<string, string> {
  return new Map(compiled(skin).table);
}

const SKINNED_ATTRS = ['title', 'aria-label'] as const;

/**
 * 그려진 DOM 의 글자(텍스트 노드·title·aria-label)에 `skinText` 를 적용한다.
 * 패널·팝업·로그·토스트·전장 보고처럼 스펙 원문이나 코어 로그 문장을 그대로 보여 주는 곳을
 * 한 통로로 덮기 위해 쓴다. 바꾼 뿌리에는 `data-skinned` 를 달아 같은 노드를 두 번 바꾸지 않는다.
 */
export function skinDom<T extends Node>(skin: Skin, root: T): T {
  if (!compiled(skin).pattern) return root;
  const doc = root.ownerDocument ?? (root as unknown as Document);
  // 이미 바꾼 하위 트리(data-skinned)는 건너뛴다. 몹 이름처럼 서로 엇갈려 바뀌는 이름
  // (코끼리→들소, 들소→노루)은 두 번 바꾸면 틀어지기 때문이다.
  const walker = doc.createTreeWalker(root, 0x1 | 0x4 /* SHOW_ELEMENT | SHOW_TEXT */, {
    acceptNode: (node) =>
      node !== root && node.nodeType === 1 && (node as Element).hasAttribute('data-skinned') ? 2 /* FILTER_REJECT */ : 1 /* FILTER_ACCEPT */,
  });
  const elements: Element[] = [];
  if (root.nodeType === 1 && (root as unknown as Element).hasAttribute('data-skinned')) return root;
  if (root.nodeType === 1) elements.push(root as unknown as Element);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (node.nodeType === 1) {
      elements.push(node as Element);
      continue;
    }
    const text = node.nodeValue ?? '';
    const next = skinText(skin, text);
    if (next !== text) node.nodeValue = next;
  }
  if (root.nodeType === 1) (root as unknown as Element).setAttribute('data-skinned', '');
  for (const element of elements) {
    for (const attr of SKINNED_ATTRS) {
      const value = element.getAttribute(attr);
      if (value) {
        const next = skinText(skin, value);
        if (next !== value) element.setAttribute(attr, next);
      }
    }
  }
  return root;
}
