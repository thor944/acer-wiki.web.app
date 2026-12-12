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
