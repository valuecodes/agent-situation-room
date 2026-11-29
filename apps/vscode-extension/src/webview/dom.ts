/** Creates an element; text always goes through `textContent`. */
const el = <K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  text?: string
): HTMLElementTagNameMap[K] => {
  const node = document.createElement(tag);
  if (className !== undefined) {
    node.className = className;
  }
  if (text !== undefined) {
    node.textContent = text;
  }
  return node;
};

const option = (value: string, label: string) => {
  const node = el("option", undefined, label);
  node.value = value;
  return node;
};

export { el, option };
