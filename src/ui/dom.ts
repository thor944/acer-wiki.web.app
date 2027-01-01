/** UI 레이어의 작은 DOM 헬퍼. (jsdom 테스트에서도 그대로 동작한다) */

export function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: Partial<HTMLElementTagNameMap[K]> & { class?: string } = {},
  children: (Node | string)[] = [],
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  const { class: className, ...rest } = props as Record<string, unknown> & { class?: string };
  if (className) node.className = className;
  Object.assign(node, rest);
  for (const child of children) node.append(child);
  return node;
}

export interface ButtonOptions {
  class?: string;
  title?: string;
  dataset?: Record<string, string>;
  aria?: Record<string, string>;
  disabled?: boolean;
}

export function button(label: string, onClick: () => void, options: ButtonOptions = {}): HTMLButtonElement {
  const btn = el('button', {
    textContent: label,
    ...(options.class ? { className: options.class } : {}),
    ...(options.title ? { title: options.title } : {}),
    ...(options.disabled ? { disabled: true } : {}),
  } as Partial<HTMLButtonElement>);
  for (const [k, v] of Object.entries(options.dataset ?? {})) btn.dataset[k] = v;
  for (const [k, v] of Object.entries(options.aria ?? {})) btn.setAttribute(k, v);
  if (!options.disabled) btn.addEventListener('click', onClick);
  return btn;
}

export function span(text: string, className?: string): HTMLSpanElement {
  return el('span', className ? { className, textContent: text } : { textContent: text });
}

export function clear(node: HTMLElement): void {
  node.replaceChildren();
}

/**
 * 같은 창을 새로 만든 노드와 나란히 훑어 달라진 글자만 옮긴다(1초마다 남은 시간 갱신용).
 * 노드를 바꾸지 않으므로 스크롤·입력 중인 칸·누르고 있는 버튼이 그대로다. 모양이 달라진 가지는 건드리지 않는다.
 */
export function patchText(live: Node, fresh: Node): void {
  const a = live.childNodes;
  const b = fresh.childNodes;
  if (a.length !== b.length) return;
  for (let i = 0; i < a.length; i += 1) {
    if (a[i].nodeType !== b[i].nodeType || a[i].nodeName !== b[i].nodeName) return;
  }
  for (let i = 0; i < a.length; i += 1) {
    if (a[i].nodeType === 3) {
      if (a[i].nodeValue !== b[i].nodeValue) a[i].nodeValue = b[i].nodeValue;
    } else patchText(a[i], b[i]);
  }
}
