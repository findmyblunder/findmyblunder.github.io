// The board and everything around it: players, captured pieces, clocks and the
// evaluation bar.

import { colorOf, kind, other, readBoard, VALUE } from '../tactics.js';
import { barShare, formatScore } from '../score.js';
import { Board } from './board.js';
import { el, icon } from './dom.js';
import { lookPicker, pieceImage } from './look.js';

const FULL_SET = { p: 8, n: 2, b: 2, r: 2, q: 1 };

/** Pieces missing from each side's set, and who is ahead on points. */
function captures(fen) {
  const board = readBoard(fen).filter(Boolean);
  const count = (color, k) => board.filter((p) => colorOf(p) === color && kind(p) === k).length;
  const points = (color) => board.reduce((sum, p) => sum + (colorOf(p) === color ? VALUE[kind(p)] : 0), 0);
  const lost = (color) => Object.keys(FULL_SET).flatMap((k) => Array(Math.max(0, FULL_SET[k] - count(color, k))).fill(k));
  return { w: { taken: lost('b'), lead: points('w') - points('b') }, b: { taken: lost('w'), lead: points('b') - points('w') } };
}

const clockText = (seconds) => {
  if (seconds === null || seconds === undefined) return '';
  const [h, m, s] = [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, Math.floor(seconds % 60)];
  return h ? `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}` : `${m}:${String(s).padStart(2, '0')}`;
};

export class Stage {
  constructor(root, { onMove, onFlip } = {}) {
    this.root = root;
    this.strips = { top: el('div', { class: 'player' }), bottom: el('div', { class: 'player' }) };
    this.fill = el('div', { class: 'fill' });
    this.value = el('span', {});
    this.bar = el('div', { class: 'evalbar', role: 'img' }, this.fill, this.value);
    const surface = el('div', {});
    this.board = new Board(surface, { onMove });
    root.append(this.strips.top, el('div', { class: 'board-row' }, this.bar, surface), this.strips.bottom,
      el('button', { type: 'button', class: 'flip', 'aria-label': 'Flip the board', title: 'Flip the board (F)', onclick: onFlip }, icon('flip')), ...lookPicker());
  }

  /** On small screens the board scrolls away with the page. This brings it back. */
  reveal() {
    if (this.root.getBoundingClientRect().top >= 0) return;
    this.root.scrollIntoView({ block: 'start', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
  }

  /** Changes the arrows on the board and nothing else. */
  point(arrows) {
    this.board.point(arrows);
  }

  /** `players` is { w, b } of { name, rating, clock }; the rest is passed on to the board. */
  show({ players, score, ...view }) {
    const { orientation = 'w', fen } = view;
    this.board.show(view);

    const haul = captures(fen);
    const turn = fen.split(' ')[1];
    for (const [place, color] of [['top', other(orientation)], ['bottom', orientation]]) {
      const { name, rating, clock } = players[color];
      const { taken, lead } = haul[color];
      this.strips[place].classList.toggle('to-move', turn === color);
      this.strips[place].replaceChildren(
        el('span', { class: `side ${color}`, 'aria-hidden': 'true' }),
        el('div', { class: 'who' },
          el('div', {}, el('span', { class: 'name' }, name), rating ? el('span', { class: 'rating' }, String(rating)) : ''),
          el('span', { class: 'taken', 'aria-hidden': 'true' },
            taken.map((k, i) => el('i', { class: i && taken[i - 1] !== k ? 'gap' : null }, pieceImage(`${other(color)}${k.toUpperCase()}`, { class: other(color) }))),
            lead > 0 && el('b', {}, `+${lead}`))),
        clock != null ? el('span', { class: 'clock' }, clockText(clock)) : '');
    }

    const share = score ? barShare(score) : 0.5;
    this.bar.classList.toggle('flipped', orientation === 'b');
    this.bar.classList.toggle('black-ahead', share < 0.5);
    this.bar.style.setProperty('--white', `${(share * 100).toFixed(1)}%`);
    const text = score ? formatScore(score) : '';
    this.value.textContent = text.replace(/^[+−]/, '');
    this.bar.setAttribute('aria-label', text ? `Evaluation ${text}` : 'Evaluation not ready yet');
  }
}
