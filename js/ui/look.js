// How the board looks: the colour of its squares and the set of pieces. The
// visitor picks both, and the choice is kept in this browser.

import { el, icon, storage } from './dom.js';

const KEY = 'postmortem.look';
const PIECES = new URL('../../pieces/', import.meta.url);

export const BOARDS = {
  teal: { label: 'Teal', light: '#dfe9e2', dark: '#6b9b93' },
  cream: { label: 'Cream', light: '#f7f2db', dark: '#e1dbb5' },
  walnut: { label: 'Walnut', light: '#ecd8b6', dark: '#ad7c55' },
  green: { label: 'Green', light: '#ecefdc', dark: '#6a9160' },
  blue: { label: 'Blue', light: '#e3ebf2', dark: '#7197b9' },
  purple: { label: 'Purple', light: '#ece7f2', dark: '#8f7db3' },
  grey: { label: 'Grey', light: '#e7e7e5', dark: '#969b9e' },
};
/** Each set is a folder in pieces/. */
export const SETS = { classic: 'Classic', wood: 'Wood', rounded: 'Rounded', modern: 'Modern' };

const saved = storage.get(KEY, {});
const look = {
  board: Object.hasOwn(BOARDS, saved.board) ? saved.board : 'teal',
  pieces: Object.hasOwn(SETS, saved.pieces) ? saved.pieces : 'classic',
};

const pieceUrl = (name, set = look.pieces) => new URL(`${set}/${name}.svg`, PIECES).href;

/** A picture of a piece, such as 'wK', that follows the chosen set. */
export const pieceImage = (name, props = {}) => el('img', { src: pieceUrl(name), alt: '', 'data-piece': name, ...props });

function paint() {
  const { light, dark } = BOARDS[look.board];
  document.documentElement.style.setProperty('--square-light', light);
  document.documentElement.style.setProperty('--square-dark', dark);
}
paint();

/** Changes the board, the pieces or both, everywhere on the page. */
export function setLook(change) {
  Object.assign(look, change);
  storage.set(KEY, look);
  paint();
  for (const image of document.querySelectorAll('img[data-piece]')) image.src = pieceUrl(image.dataset.piece);
}

function choices(title, name, options, sample) {
  return el('fieldset', {},
    el('legend', {}, title),
    Object.entries(options).map(([key, option]) => el('label', {},
      el('input', { type: 'radio', name: `look-${name}`, value: key, checked: key === look[name], onchange: () => setLook({ [name]: key }) }),
      sample(key), el('span', {}, option.label ?? option))));
}

/** The button that opens the choices, and the panel they are in. */
export function lookPicker() {
  const panel = el('div', { class: 'look', id: 'look', role: 'group', 'aria-label': 'Board and pieces', hidden: true });
  const button = el('button', { type: 'button', class: 'look-button', 'aria-label': 'Board and pieces', title: 'Board and pieces', 'aria-expanded': 'false', 'aria-controls': 'look' }, icon('look'));

  const outside = (e) => { if (!panel.contains(e.target) && !button.contains(e.target)) toggle(false); };
  const toggle = (open) => {
    panel.hidden = !open;
    button.setAttribute('aria-expanded', String(open));
    if (!open) return document.removeEventListener('pointerdown', outside);
    panel.replaceChildren(
      choices('Board', 'board', BOARDS, (key) => el('i', { class: 'swatch', style: { '--square-light': BOARDS[key].light, '--square-dark': BOARDS[key].dark } })),
      choices('Pieces', 'pieces', SETS, (key) => el('i', { class: 'sample' }, ['wN', 'bK'].map((p) => el('img', { src: pieceUrl(p, key), alt: '' })))));
    document.addEventListener('pointerdown', outside);
    panel.querySelector('input:checked').focus({ preventScroll: true });
  };
  button.addEventListener('click', () => toggle(panel.hidden));
  // The arrow keys change the choice here, so they must not step through the game as well.
  panel.addEventListener('keydown', (e) => {
    e.stopPropagation();
    if (e.key !== 'Escape') return;
    toggle(false);
    button.focus();
  });
  return [button, panel];
}
