// The chessboard: draws a position, slides pieces between positions, and lets
// the visitor move by dragging or by clicking.

import { Chess } from '../../lib/chessjs/chess.js';
import { colorOf, kind, readBoard, squareIndex, squareName } from '../tactics.js';
import { badge } from './badges.js';
import { el } from './dom.js';

const PIECES = new URL('../../pieces/', import.meta.url);
const pieceUrl = (p) => new URL(`${colorOf(p)}${p.toUpperCase()}.svg`, PIECES).href;
const NAMES = { p: 'pawn', n: 'knight', b: 'bishop', r: 'rook', q: 'queen', k: 'king' };

export class Board {
  #root;
  #layer;
  #onMove;
  #pieces = []; // { char, sq, node }
  #view = { fen: null, orientation: 'w', arrows: [] };
  #chess = null; // rules for the position shown, made when first needed
  #selected = null;
  #drag = null;
  #drawn = []; // arrows the visitor drew: [from, to]
  #promotion = null;

  constructor(root, { onMove } = {}) {
    this.#root = root;
    this.#onMove = onMove;
    root.classList.add('board');
    this.#layer = Object.fromEntries(['marks', 'coords', 'pieces', 'arrows', 'badges'].map((name) => [
      name, name === 'arrows' ? el('svg:svg', { class: name, viewBox: '0 0 800 800', 'aria-hidden': 'true' }) : el('div', { class: name }),
    ]));
    root.append(...Object.values(this.#layer));
    root.addEventListener('pointerdown', (e) => this.#down(e));
    root.addEventListener('pointermove', (e) => this.#moveDrag(e));
    root.addEventListener('pointerup', (e) => this.#up(e));
    root.addEventListener('pointercancel', () => this.#cancelDrag());
    root.addEventListener('contextmenu', (e) => e.preventDefault());
  }

  /**
   * @param {object} view
   * @param {string} view.fen
   * @param {'w'|'b'} [view.orientation] The side at the bottom.
   * @param {{from: string, to: string}} [view.lastMove]
   * @param {string} [view.rating] Colours the last move and puts its badge on the board.
   * @param {Array<{from: string, to: string, kind?: string}>} [view.arrows]
   * @param {boolean} [view.movable] Whether the visitor may move the side to play.
   */
  show(view) {
    const old = this.#view;
    const next = { orientation: 'w', arrows: [], movable: false, lastMove: null, rating: null, ...view };
    const turned = next.orientation !== old.orientation;
    const newPosition = next.fen !== old.fen;
    this.#view = next;
    // A new rating or arrow for the same position must not disturb a move the visitor is halfway through.
    if (newPosition || turned || next.movable !== old.movable) {
      if (newPosition) {
        this.#chess = null;
        this.#drawn = [];
      }
      this.#cancelDrag();
      this.#selected = null;
      this.#closePromotion();
      this.#placePieces(turned);
      if (turned || !this.#layer.coords.childElementCount) this.#drawCoords();
      this.#root.setAttribute('role', 'img');
      this.#root.setAttribute('aria-label', this.#describe());
    }
    this.#drawMarks();
    this.#drawArrows();
  }

  /** Changes the arrows and nothing else. */
  point(arrows) {
    if (!arrows.length && !this.#view.arrows.length) return;
    this.#view.arrows = arrows;
    this.#drawArrows();
  }

  #describe() {
    const board = readBoard(this.#view.fen);
    const side = (color) => board
      .map((p, i) => (p && colorOf(p) === color ? `${NAMES[kind(p)]} ${squareName(i)}` : null))
      .filter(Boolean).join(', ');
    return `Chessboard. White: ${side('w')}. Black: ${side('b')}.`;
  }

  /* ---------- Geometry ---------- */

  /** Column and row on screen for a square index. */
  #spot(sq) {
    const [x, y] = [sq & 7, sq >> 3];
    return this.#view.orientation === 'w' ? [x, y] : [7 - x, 7 - y];
  }

  #squareAt(event) {
    const box = this.#root.getBoundingClientRect();
    const x = Math.floor(((event.clientX - box.left) / box.width) * 8);
    const y = Math.floor(((event.clientY - box.top) / box.height) * 8);
    if (x < 0 || x > 7 || y < 0 || y > 7) return null;
    return this.#view.orientation === 'w' ? y * 8 + x : 63 - (y * 8 + x);
  }

  #position(node, sq) {
    const [x, y] = this.#spot(sq);
    node.style.transform = `translate(${x * 100}%, ${y * 100}%)`;
  }

  /* ---------- Drawing ---------- */

  #placePieces(turned) {
    const wanted = readBoard(this.#view.fen).map((char, sq) => ({ char, sq })).filter((p) => p.char);
    const kept = [];
    const free = [];
    for (const piece of this.#pieces) {
      const i = wanted.findIndex((w) => w.sq === piece.sq && w.char === piece.char);
      if (i >= 0) {
        wanted.splice(i, 1);
        kept.push(piece);
      } else free.push(piece);
    }
    // More than a castling move's worth of change means a jump, not a step: don't animate it.
    const jump = turned || wanted.length > 2;
    this.#root.classList.toggle('instant', jump);
    for (const { char, sq } of wanted) {
      const distance = (p) => Math.hypot((p.sq & 7) - (sq & 7), (p.sq >> 3) - (sq >> 3));
      const source = free.filter((p) => p.char === char).sort((a, b) => distance(a) - distance(b))[0];
      if (source) {
        free.splice(free.indexOf(source), 1);
        source.sq = sq;
        kept.push(source);
      } else {
        const node = el('div', { class: 'piece' }, el('img', { src: pieceUrl(char), alt: '', draggable: 'false' }));
        this.#layer.pieces.append(node);
        kept.push({ char, sq, node });
      }
    }
    free.forEach((p) => p.node.remove());
    this.#pieces = kept;
    const turn = this.#view.fen.split(' ')[1];
    for (const p of kept) {
      this.#position(p.node, p.sq);
      p.node.classList.toggle('own', this.#view.movable && colorOf(p.char) === turn);
    }
  }

  #square(sq, className) {
    const node = el('div', { class: `mark ${className}` });
    this.#position(node, sq);
    return node;
  }

  #drawMarks() {
    const { lastMove, rating } = this.#view;
    const marks = [];
    if (lastMove) {
      marks.push(this.#square(squareIndex(lastMove.from), `moved ${rating ?? ''}`), this.#square(squareIndex(lastMove.to), `moved ${rating ?? ''}`));
    }
    if (this.#selected !== null) {
      marks.push(this.#square(this.#selected, 'selected'));
      for (const m of this.#legalFrom(this.#selected)) marks.push(this.#square(squareIndex(m.to), m.captured ? 'target capture' : 'target'));
    }
    this.#layer.marks.replaceChildren(...marks);

    const badges = [];
    if (lastMove && rating) {
      const [x, y] = this.#spot(squareIndex(lastMove.to));
      // Sits on the square's top-right corner, pulled in where that would leave the board.
      const holder = el('div', { class: `corner${x === 7 ? ' edge-right' : ''}${y === 0 ? ' edge-top' : ''}`, style: { left: `${(x + 1) * 12.5}%`, top: `${y * 12.5}%` } }, badge(rating));
      badges.push(holder);
    }
    this.#layer.badges.replaceChildren(...badges);
  }

  #drawCoords() {
    const white = this.#view.orientation === 'w';
    const files = [...(white ? 'abcdefgh' : 'hgfedcba')];
    const ranks = [...(white ? '87654321' : '12345678')];
    this.#layer.coords.replaceChildren(
      ...ranks.map((r, i) => el('span', { class: `rank ${i % 2 ? 'on-dark' : 'on-light'}`, style: { top: `${i * 12.5}%` } }, r)),
      ...files.map((f, i) => el('span', { class: `file ${i % 2 ? 'on-light' : 'on-dark'}`, style: { left: `${i * 12.5}%` } }, f)),
    );
  }

  #drawArrows() {
    const drawn = this.#drawn.map(([from, to]) => ({ from: squareName(from), to: squareName(to), kind: 'drawn' }));
    this.#layer.arrows.replaceChildren(...[...this.#view.arrows, ...drawn].map((a) => this.#arrow(a)));
  }

  #arrow({ from, to, kind: style = 'best' }) {
    const center = (name) => this.#spot(squareIndex(name)).map((v) => v * 100 + 50);
    const [x1, y1] = center(from);
    const [x2, y2] = center(to);
    if (from === to) return el('svg:circle', { class: `ring ${style}`, cx: x1, cy: y1, r: 44 });
    const [dx, dy] = [Math.abs(x2 - x1), Math.abs(y2 - y1)];
    // Knight moves get a bend so they read as a knight's path.
    const knight = Math.min(dx, dy) === 100 && Math.max(dx, dy) === 200;
    const [bx, by] = knight ? (dx > dy ? [x2, y1] : [x1, y2]) : [x1, y1];
    const angle = Math.atan2(y2 - by, x2 - bx);
    const at = (x, y, forward, side) => [x + Math.cos(angle) * forward - Math.sin(angle) * side, y + Math.sin(angle) * forward + Math.cos(angle) * side];
    const neck = at(x2, y2, -34, 0);
    const start = knight ? `M${x1} ${y1}L${bx} ${by}` : `M${at(x1, y1, 26, 0).join(' ')}`;
    return el('svg:g', { class: `arrow ${style}` },
      el('svg:path', { d: `${start}L${neck.join(' ')}` }),
      el('svg:polygon', { points: [at(x2, y2, -38, -24), at(x2, y2, 4, 0), at(x2, y2, -38, 24)].map((p) => p.join(',')).join(' ') }));
  }

  /* ---------- Moving pieces ---------- */

  #legalFrom(sq) {
    this.#chess ??= new Chess(this.#view.fen);
    return this.#chess.moves({ square: squareName(sq), verbose: true });
  }

  #canPick(sq) {
    const piece = sq === null ? null : this.#pieces.find((p) => p.sq === sq);
    return this.#view.movable && piece && colorOf(piece.char) === this.#view.fen.split(' ')[1] ? piece : null;
  }

  #down(event) {
    if (event.target.closest('.promotion')) return;
    if (this.#promotion) {
      this.#closePromotion(); // pressing anywhere else calls it off
      return;
    }
    const sq = this.#squareAt(event);
    if (sq === null) return;
    if (event.button === 2) {
      this.#drag = { drawing: sq };
      return;
    }
    if (event.button !== 0) return;
    if (this.#drawn.length) {
      this.#drawn = [];
      this.#drawArrows();
    }
    const piece = this.#canPick(sq);
    if (!piece) {
      if (this.#selected !== null) this.#tryMove(this.#selected, sq);
      return;
    }
    this.#drag = { piece, wasSelected: this.#selected === sq, x: event.clientX, y: event.clientY, moving: false };
    this.#selected = sq;
    this.#drawMarks();
    this.#root.setPointerCapture(event.pointerId);
  }

  #moveDrag(event) {
    const drag = this.#drag;
    if (!drag?.piece) return;
    if (!drag.moving && Math.hypot(event.clientX - drag.x, event.clientY - drag.y) < 5) return;
    drag.moving = true;
    const box = this.#root.getBoundingClientRect();
    const size = box.width / 8;
    drag.piece.node.classList.add('dragging');
    drag.piece.node.style.transform = `translate(${event.clientX - box.left - size / 2}px, ${event.clientY - box.top - size / 2}px)`;
  }

  #up(event) {
    const drag = this.#drag;
    this.#drag = null;
    if (!drag) return;
    const sq = this.#squareAt(event);
    if (drag.drawing !== undefined) {
      if (sq === null) return;
      const same = this.#drawn.findIndex(([a, b]) => a === drag.drawing && b === sq);
      if (same >= 0) this.#drawn.splice(same, 1);
      else this.#drawn.push([drag.drawing, sq]);
      this.#drawArrows();
      return;
    }
    const { piece } = drag;
    piece.node.classList.remove('dragging');
    if (drag.moving) {
      const from = piece.sq;
      this.#root.classList.add('instant');
      this.#position(piece.node, from);
      if (sq !== null && sq !== from) this.#tryMove(from, sq);
    } else if (drag.wasSelected) {
      this.#selected = null;
      this.#drawMarks();
    }
  }

  #cancelDrag() {
    if (this.#drag?.piece) {
      this.#drag.piece.node.classList.remove('dragging');
      this.#position(this.#drag.piece.node, this.#drag.piece.sq);
    }
    this.#drag = null;
  }

  async #tryMove(from, to) {
    const options = this.#legalFrom(from).filter((m) => m.to === squareName(to));
    this.#selected = null;
    this.#drawMarks();
    if (!options.length) return;
    const move = options.length > 1 ? await this.#askPromotion(options) : options[0];
    if (move) this.#onMove?.(move);
  }

  #askPromotion(options) {
    const { color, to } = options[0];
    const [x, y] = this.#spot(squareIndex(to));
    return new Promise((resolve) => {
      const choose = (move) => {
        resolve(move); // first, because closing the picker resolves it as cancelled
        this.#closePromotion();
      };
      const order = ['q', 'n', 'r', 'b'].map((p) => options.find((m) => m.promotion === p));
      const picker = el('div', { class: `promotion${y === 0 ? '' : ' from-bottom'}`, style: { left: `${x * 12.5}%` } },
        order.map((m) => el('button', { type: 'button', 'aria-label': `Promote to ${NAMES[m.promotion]}`, onclick: () => choose(m) },
          el('img', { src: pieceUrl(color === 'w' ? m.promotion.toUpperCase() : m.promotion), alt: '' }))));
      const onKey = (e) => { if (e.key === 'Escape') this.#closePromotion(); };
      document.addEventListener('keydown', onKey);
      this.#root.append(picker);
      this.#promotion = {
        picker,
        cancel: () => {
          document.removeEventListener('keydown', onKey);
          resolve(null);
        },
      };
      setTimeout(() => picker.querySelector('button').focus()); // later, because the press that led here still has to move the focus
    });
  }

  #closePromotion() {
    if (!this.#promotion) return;
    const { picker, cancel } = this.#promotion;
    this.#promotion = null;
    picker.remove();
    cancel();
  }
}
