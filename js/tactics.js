// Tactical facts about a position, worked out on a plain 64-square array
// (a8 = 0 … h1 = 63). Everything the coach says rests on these checks, so they
// respect pins and checks rather than guessing from attack patterns alone.

import { Chess } from '../lib/chessjs/chess.js';
import { playLine } from './pgn.js';

export const VALUE = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };

export const kind = (piece) => piece.toLowerCase();
export const colorOf = (piece) => (piece === piece.toUpperCase() ? 'w' : 'b');
export const other = (color) => (color === 'w' ? 'b' : 'w');
export const squareName = (i) => 'abcdefgh'[i & 7] + (8 - (i >> 3));
export const squareIndex = (name) => name.charCodeAt(0) - 97 + (8 - Number(name[1])) * 8;

export function readBoard(fen) {
  const board = [];
  for (const ch of fen.split(' ')[0]) {
    if (ch === '/') continue;
    if (ch >= '1' && ch <= '8') for (let i = 0; i < Number(ch); i++) board.push(null);
    else board.push(ch);
  }
  return board;
}

const KNIGHT = [[1, 2], [2, 1], [2, -1], [1, -2], [-1, -2], [-2, -1], [-2, 1], [-1, 2]];
const DIAGONAL = [[1, 1], [1, -1], [-1, 1], [-1, -1]];
const STRAIGHT = [[1, 0], [-1, 0], [0, 1], [0, -1]];
const RAYS = { b: DIAGONAL, r: STRAIGHT, q: [...DIAGONAL, ...STRAIGHT] };

const step = (sq, [df, dr], n = 1) => {
  const f = (sq & 7) + df * n;
  const r = (sq >> 3) + dr * n;
  return f >= 0 && f < 8 && r >= 0 && r < 8 ? r * 8 + f : -1;
};

/** Squares the piece on `sq` attacks (including those its own side occupies). */
export function attacks(board, sq) {
  const piece = board[sq];
  if (!piece) return [];
  const k = kind(piece);
  if (k === 'p') {
    const forward = colorOf(piece) === 'w' ? -1 : 1;
    return [step(sq, [-1, forward]), step(sq, [1, forward])].filter((s) => s >= 0);
  }
  if (k === 'n') return KNIGHT.map((d) => step(sq, d)).filter((s) => s >= 0);
  if (k === 'k') return RAYS.q.map((d) => step(sq, d)).filter((s) => s >= 0);
  const out = [];
  for (const d of RAYS[k]) {
    for (let n = 1, s = step(sq, d); s >= 0; s = step(sq, d, ++n)) {
      out.push(s);
      if (board[s]) break;
    }
  }
  return out;
}

export function attackers(board, sq, color) {
  const out = [];
  for (let i = 0; i < 64; i++) {
    if (board[i] && colorOf(board[i]) === color && attacks(board, i).includes(sq)) out.push(i);
  }
  return out;
}

export function moved(board, from, to, promotion) {
  const next = board.slice();
  const piece = next[from];
  const white = colorOf(piece) === 'w';
  next[from] = null;
  next[to] = piece;
  if (kind(piece) === 'p' && (to < 8 || to > 55)) {
    const p = promotion ?? 'q';
    next[to] = white ? p.toUpperCase() : p;
  }
  return next;
}

const kingSquare = (board, color) => board.indexOf(color === 'w' ? 'K' : 'k');

export function inCheck(board, color) {
  const king = kingSquare(board, color);
  return king >= 0 && attackers(board, king, other(color)).length > 0;
}

/** Pieces of `color` that can legally capture on `sq`, cheapest first. */
function capturers(board, sq, color) {
  return attackers(board, sq, color)
    .filter((from) => !inCheck(moved(board, from, sq), color))
    .sort((a, b) => (VALUE[kind(board[a])] || 100) - (VALUE[kind(board[b])] || 100));
}

/**
 * Material `by` wins by starting the captures on `sq`, if both sides then take
 * back for as long as it pays. 0 means the piece there is safe.
 */
export function exchange(board, sq, by) {
  if (!board[sq]) return 0;
  const [from] = capturers(board, sq, by);
  if (from === undefined) return 0;
  const next = moved(board, from, sq);
  const promoted = VALUE[kind(next[sq])] - VALUE[kind(board[from])];
  return Math.max(0, VALUE[kind(board[sq])] + promoted - exchange(next, sq, other(by)));
}

/** Pieces of `color` the other side could win if it were to move, dearest first. */
function hanging(board, color) {
  const out = [];
  for (let sq = 0; sq < 64; sq++) {
    const piece = board[sq];
    if (!piece || colorOf(piece) !== color || kind(piece) === 'k') continue;
    const gain = exchange(board, sq, other(color));
    if (gain > 0) out.push({ sq, piece, gain, by: capturers(board, sq, other(color))[0] });
  }
  return out.sort((a, b) => b.gain - a.gain);
}

export const isDefended = (board, sq) => attackers(board, sq, colorOf(board[sq])).length > 0;

/** True when the piece on `sq` can be won and has nowhere safe to go. */
export const isCornered = (board, sq) => !hasSafeSquare(board, sq);

/** True when the piece on `sq` has somewhere to go without being lost. */
function hasSafeSquare(board, sq) {
  const me = colorOf(board[sq]);
  const targets = kind(board[sq]) === 'p' ? [] : attacks(board, sq);
  return targets.some((to) => {
    if (board[to] && colorOf(board[to]) === me) return false;
    const next = moved(board, sq, to);
    if (inCheck(next, me)) return false;
    return exchange(next, to, other(me)) <= (board[to] ? VALUE[kind(board[to])] : 0);
  });
}

/** Whether a move takes back what was just captured, at once or after one move in between. `recent` ends with the move before it. */
export const takesBack = (move, recent) => [recent.at(-1), recent.at(-3)].some((m) => move.captured && m?.captured && m.to === move.to);

/**
 * The piece a move offers up, beyond what the move itself captured, or null.
 * Ignores trades, pieces that were lost anyway, and "offers" that simply win
 * the material straight back. When the move is `mating`, only the piece that
 * moved counts, but giving up a little is enough: a rook for a knight, say.
 */
export function sacrifice(before, move, after, mating = false) {
  const me = move.color;
  const won = (move.captured ? VALUE[move.captured] : 0) + (move.promotion ? VALUE[move.promotion] - 1 : 0);
  const from = squareIndex(move.from);
  const to = squareIndex(move.to);
  for (const offer of hanging(after, me)) {
    if (VALUE[kind(offer.piece)] < 3 || (mating && offer.sq !== to)) continue;
    const home = offer.sq === to ? from : offer.sq;
    const wasLost = exchange(before, home, other(me)) > 0 && !hasSafeSquare(before, home);
    if (wasLost) continue;
    // Once it is taken there is time for one capture: taking back, which `gain` allows for, or something elsewhere.
    const taken = moved(after, offer.by, offer.sq);
    const elsewhere = Math.max(0, ...hanging(taken, other(me)).filter((h) => h.sq !== offer.sq).map((h) => h.gain));
    const net = Math.min(offer.gain, VALUE[kind(offer.piece)] - elsewhere) - won;
    const forPawns = !elsewhere && (!move.captured || move.captured === 'p');
    if (net >= (forPawns || mating ? 1 : 2)) return { ...offer, net };
  }
  return null;
}

/** Enemy pieces the piece on `sq` attacks that are worth attacking. */
function targetsOf(board, sq) {
  const piece = board[sq];
  const enemy = other(colorOf(piece));
  return attacks(board, sq).filter((t) => {
    const target = board[t];
    if (!target || colorOf(target) !== enemy) return false;
    if (kind(target) === 'k') return true;
    if (kind(target) === 'p') return false;
    return worth(target) > worth(piece) || !isDefended(board, t);
  });
}

/** Two or more worthwhile targets hit at once by a piece that is itself safe. */
export function fork(after, move) {
  const sq = squareIndex(move.to);
  if (exchange(after, sq, other(move.color)) > 0) return null;
  const targets = targetsOf(after, sq).sort((a, b) => worth(after[b]) - worth(after[a]));
  return targets.length >= 2 ? targets : null;
}
const worth = (piece) => (kind(piece) === 'k' ? 100 : VALUE[kind(piece)]);

/** Lines through two enemy pieces: { front, back, by }. */
function alignments(board, color) {
  const out = [];
  for (let sq = 0; sq < 64; sq++) {
    const piece = board[sq];
    if (!piece || colorOf(piece) !== color || !RAYS[kind(piece)]) continue;
    for (const d of RAYS[kind(piece)]) {
      let front = -1;
      for (let n = 1, s = step(sq, d); s >= 0; s = step(sq, d, ++n)) {
        if (!board[s]) continue;
        if (colorOf(board[s]) === color) break;
        if (front < 0) front = s;
        else {
          out.push({ by: sq, front, back: s });
          break;
        }
      }
    }
  }
  return out;
}

const sameLine = (a) => (b) => a.by === b.by && a.front === b.front && a.back === b.back;

/** A pin this move creates: the front piece shields something dearer. */
export function newPin(before, after, move) {
  const old = alignments(before, move.color);
  return alignments(after, move.color).find((line) => {
    const [by, front, back] = [after[line.by], after[line.front], after[line.back]];
    return kind(front) !== 'p' && kind(front) !== 'k' && worth(back) > worth(front)
      && (kind(back) === 'k' || worth(back) > worth(by))
      && exchange(after, line.by, other(move.color)) === 0
      && !old.some(sameLine(line));
  }) ?? null;
}

/** A skewer this move creates: the dearer piece is in front and must step aside. */
export function newSkewer(before, after, move) {
  const old = alignments(before, move.color);
  return alignments(after, move.color).find((line) => {
    const [by, front, back] = [after[line.by], after[line.front], after[line.back]];
    if (kind(back) === 'p' || worth(front) <= worth(back) || worth(front) <= worth(by)) return false;
    if (exchange(after, line.by, other(move.color)) > 0) return false;
    const cleared = after.slice();
    cleared[line.front] = null;
    return exchange(cleared, line.back, move.color) > 0 && !old.some(sameLine(line));
  }) ?? null;
}

/** An attack uncovered by moving a piece out of the way: { by, target }. */
export function discovered(before, after, move) {
  const to = squareIndex(move.to);
  const enemy = other(move.color);
  for (let sq = 0; sq < 64; sq++) {
    const piece = after[sq];
    if (!piece || sq === to || colorOf(piece) !== move.color || !RAYS[kind(piece)] || before[sq] !== piece) continue;
    const already = new Set(attacks(before, sq));
    for (const t of attacks(after, sq)) {
      const target = after[t];
      if (already.has(t) || !target || colorOf(target) !== enemy || kind(target) === 'p') continue;
      if (kind(target) === 'k' || exchange(after, t, move.color) > 0) return { by: sq, target: t };
    }
  }
  return null;
}

/** Pieces the move newly threatens to win if left alone. */
export function newThreats(before, after, move) {
  const enemy = other(move.color);
  if (inCheck(after, enemy)) return [];
  const old = new Map(hanging(before, enemy).map((h) => [h.sq, h.gain]));
  return hanging(after, enemy).filter((h) => kind(h.piece) !== 'p' && h.gain - (old.get(h.sq) ?? 0) >= 2);
}

/** Pieces that were about to be lost and no longer are. */
export function rescued(before, after, move) {
  const from = squareIndex(move.from);
  const to = squareIndex(move.to);
  return hanging(before, move.color)
    .filter((h) => kind(h.piece) !== 'p' && h.gain >= 2)
    .map((h) => ({ ...h, now: h.sq === from ? to : h.sq }))
    .filter((h) => after[h.now] === h.piece && exchange(after, h.now, other(move.color)) === 0);
}

/** The mate the mover threatens next, in SAN, if the opponent does nothing. */
export function mateThreat(fenAfter) {
  const parts = fenAfter.split(' ');
  if (inCheck(readBoard(fenAfter), parts[1])) return null; // a check has to be answered first
  parts[1] = other(parts[1]);
  parts[3] = '-';
  try {
    const chess = new Chess(parts.join(' '));
    return chess.moves().find((san) => san.endsWith('#')) ?? null;
  } catch {
    return null;
  }
}

/** Plays a line until the captures die down. Returns the pieces taken *by* each side, with 'promotion' for a new piece. */
export function settle(fen, lans, limit = 8) {
  const moves = playLine(fen, lans.slice(0, limit + 4));
  // Never stop halfway through an exchange.
  let end = moves.length;
  while (end > 1) {
    const last = moves[end - 1];
    const open = last.captured && exchange(readBoard(last.after), squareIndex(last.to), other(last.color)) > 0;
    if (end <= limit && !open) break;
    end--;
  }
  const taken = { w: [], b: [] };
  for (const m of moves.slice(0, end)) {
    if (m.captured) taken[m.color].push(m.captured);
    if (m.promotion) taken[m.color].push('promotion');
  }
  return taken;
}

const total = (pieces) => pieces.reduce((sum, k) => sum + (k === 'promotion' ? 8 : VALUE[k]), 0);

/** What `color` came out ahead by, in pawns, given the result of settle. */
export const gained = (taken, color) => total(taken[color]) - total(taken[other(color)]);

/** Material balance from White's side, in pawns. */
export const material = (board) => board.reduce((sum, p) => sum + (p ? (colorOf(p) === 'w' ? 1 : -1) * VALUE[kind(p)] : 0), 0);

export const pieceCount = (board) => board.filter((p) => p && kind(p) !== 'p' && kind(p) !== 'k').length;
