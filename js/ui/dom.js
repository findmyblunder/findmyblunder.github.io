const SVG = 'http://www.w3.org/2000/svg';

/**
 * Builds an element. Children that are strings become text nodes, so player
 * names and PGN tags can never inject markup.
 */
export function el(tag, props = {}, ...children) {
  const node = tag.startsWith('svg:') ? document.createElementNS(SVG, tag.slice(4)) : document.createElement(tag);
  for (const [key, value] of Object.entries(props ?? {})) {
    if (value === undefined || value === null || value === false) continue;
    if (key.startsWith('on')) node.addEventListener(key.slice(2), value);
    else if (key === 'style') Object.entries(value).forEach(([k, v]) => node.style.setProperty(k, v));
    else node.setAttribute(key, value === true ? '' : value);
  }
  node.append(...children.flat(3).filter((c) => c !== null && c !== undefined && c !== false));
  return node;
}

const ICONS = {
  back: 'M15 5l-7 7 7 7',
  first: 'M17 6l-6 6 6 6M7 6v12',
  prev: 'M14.5 6l-6 6 6 6',
  next: 'M9.5 6l6 6-6 6',
  last: 'M7 6l6 6-6 6M17 6v12',
  look: 'M12 3a9 9 0 0 0 0 18c1.6 0 2.2-1.1 1.8-2.3-.6-1.7.4-3.2 2.2-3.2H18a3 3 0 0 0 3-3C21 7 17 3 12 3zM7.5 11.5v.01M10.5 7.5v.01M15.5 8v.01',
  flip: 'M8 4v15M8 19l-3.5-3.5M8 19l3.5-3.5M16 20V5M16 5l-3.5 3.5M16 5l3.5 3.5',
};
export const icon = (name) => el('svg:svg', { viewBox: '0 0 24 24', class: 'icon', 'aria-hidden': 'true' }, el('svg:path', { d: ICONS[name] }));

/** localStorage that never throws: it can be missing, blocked or full. */
export const storage = {
  get(key, fallback = null) {
    try {
      return JSON.parse(localStorage.getItem(key)) ?? fallback;
    } catch {
      return fallback;
    }
  },
  set(key, value) {
    try {
      localStorage.setItem(key, JSON.stringify(value));
      return true;
    } catch {
      return false;
    }
  },
};
