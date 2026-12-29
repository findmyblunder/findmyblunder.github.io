// The evaluation graph: the evaluation bar after every move, side by side.
// Hover for details, click or drag to jump to a position.

import { badge } from './badges.js';
import { el } from './dom.js';

export class EvalGraph {
  #onPick;
  #data = { shares: [], total: 1, ratings: [], moments: [], describe: () => ({}) };
  #ply = 0;
  #hover = null;

  constructor({ onPick }) {
    this.#onPick = onPick;
    this.svg = el('svg:svg', { 'aria-hidden': 'true' });
    this.tip = el('div', { class: 'graph-tip', hidden: true });
    this.node = el('div', { class: 'graph', role: 'slider', tabindex: '0', 'aria-label': 'Position in the game', 'aria-valuemin': '0' }, this.svg, this.tip);

    const plyAt = (e) => {
      const box = this.node.getBoundingClientRect();
      return Math.round(Math.min(1, Math.max(0, (e.clientX - box.left) / box.width)) * this.#data.total);
    };
    this.node.addEventListener('pointerdown', (e) => {
      this.node.setPointerCapture(e.pointerId);
      this.#onPick(plyAt(e));
    });
    this.node.addEventListener('pointermove', (e) => {
      this.#showTip(plyAt(e));
      if (e.buttons & 1) this.#onPick(plyAt(e));
    });
    this.node.addEventListener('pointerleave', () => this.#showTip(null));
    this.resize = new ResizeObserver(() => this.#draw());
    this.resize.observe(this.node);
  }

  /**
   * @param {object} data
   * @param {Array<number|null>} data.shares White's share of the evaluation bar per position; null while unknown.
   * @param {number} data.total Half-moves in the game.
   * @param {string[]} data.ratings Rating per half-move.
   * @param {number[]} data.moments Half-moves to mark with a dot.
   * @param {(ply: number) => {title: string, score?: string, rating?: string}} data.describe
   */
  update(data) {
    this.#data = { ...this.#data, ...data };
    this.#draw();
  }

  moveTo(ply) {
    this.#ply = ply;
    const { title, score } = this.#data.describe(ply);
    this.node.setAttribute('aria-valuemax', this.#data.total);
    this.node.setAttribute('aria-valuenow', ply);
    this.node.setAttribute('aria-valuetext', [title, score].filter(Boolean).join(', '));
    this.#draw();
  }

  #draw() {
    const { clientWidth: width, clientHeight: height } = this.node;
    if (!width) return;
    const { shares, total, moments, ratings } = this.#data;
    const x = (ply) => (ply / total) * width;
    const y = (share) => 2 + (1 - share) * (height - 4);
    for (const [key, value] of Object.entries({ width, height, viewBox: `0 0 ${width} ${height}` })) this.svg.setAttribute(key, value);

    // While the engine is still working, join up whatever is known so far.
    const points = shares.map((s, i) => (s === null || s === undefined ? null : [x(i), y(s)])).filter(Boolean);
    const line = points.map(([px, py]) => `${px.toFixed(1)} ${py.toFixed(1)}`).join('L');
    const shapes = [el('svg:rect', { class: 'black-share', width, height })];
    if (points.length > 1) {
      shapes.push(
        el('svg:path', { class: 'white-share', d: `M${points[0][0]} ${height}L${line}L${points.at(-1)[0]} ${height}Z` }),
        el('svg:path', { class: 'edge', d: `M${line}` }),
      );
    }
    shapes.push(el('svg:line', { class: 'even', x1: 0, x2: width, y1: height / 2, y2: height / 2 }));
    for (const i of moments) {
      if (shares[i + 1] != null) shapes.push(el('svg:circle', { class: `dot ${ratings[i]}`, cx: x(i + 1), cy: Math.min(height - 6, Math.max(6, y(shares[i + 1]))), r: 4.5 }));
    }
    const cursor = (ply, className) => el('svg:line', { class: className, x1: x(ply), x2: x(ply), y1: 0, y2: height });
    if (this.#hover !== null) shapes.push(cursor(this.#hover, 'crosshair'));
    shapes.push(cursor(this.#ply, 'cursor'));
    this.svg.replaceChildren(...shapes);
  }

  #showTip(ply) {
    if (ply === this.#hover) return;
    this.#hover = ply;
    this.tip.hidden = ply === null;
    if (ply !== null) {
      const { title, score, rating } = this.#data.describe(ply);
      this.tip.replaceChildren(...[rating && badge(rating), el('strong', {}, score ?? '…'), el('span', {}, title)].filter(Boolean));
      const width = this.node.clientWidth;
      const half = this.tip.offsetWidth / 2;
      this.tip.style.left = `${Math.min(width - half, Math.max(half, (ply / this.#data.total) * width))}px`;
    }
    this.#draw();
  }
}
