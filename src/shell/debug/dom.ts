// Tiny DOM builders shared by the debug views.
export function h<K extends keyof HTMLElementTagNameMap>(tag: K, props: Partial<HTMLElementTagNameMap[K]> = {}, ...kids: (Node | string)[]): HTMLElementTagNameMap[K] {
  const n = Object.assign(document.createElement(tag), props);
  n.append(...kids);
  return n;
}

export function button(label: string, onClick: () => void, className = ''): HTMLButtonElement {
  const b = h('button', { type: 'button', textContent: label, className });
  b.addEventListener('click', onClick);
  return b;
}

export function hexInput(placeholder: string, value = ''): HTMLInputElement {
  const i = h('input', { type: 'text', placeholder, value, className: 'hex' });
  i.setAttribute('inputmode', 'text');
  i.setAttribute('autocomplete', 'off');
  i.setAttribute('autocapitalize', 'characters');
  i.spellcheck = false;
  return i;
}
