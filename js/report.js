// Rates every move and builds the report on a game.

import { fenAt, playLine, recentMoves } from './pgn.js';
import { chanceFor, scoreOf } from './score.js';
import * as t from './tactics.js';

/** Move ratings, best first. `glyph` is the traditional annotation mark where one exists. */
export const RATINGS = {
  brilliant: { label: 'Brilliant', glyph: '!!' },
  great: { label: 'Great', glyph: '!' },
  book: { label: 'Book' },
  best: { label: 'Best' },
  excellent: { label: 'Excellent' },
  good: { label: 'Good' },
  tricky: { label: 'Tricky', glyph: '!?' },
  inaccuracy: { label: 'Inaccuracy', glyph: '?!' },
  mistake: { label: 'Mistake', glyph: '?' },
  miss: { label: 'Miss' },
  blunder: { label: 'Blunder', glyph: '??' },
  forced: { label: 'Forced' },
};

/** Moves worth stopping at when stepping through a game. */
const KEY_RATINGS = new Set(['brilliant', 'great', 'tricky', 'mistake', 'miss', 'blunder']);

// Chess.com's published limits: winning chances lost, 0–1.
const EXCELLENT = 0.02;
const GOOD = 0.05;
const INACCURACY = 0.1;
const MISTAKE = 0.2;

/* ---------- Move ratings ---------- */

/** What makes a move awkward to meet: an offer, a fork or a mate threat. */
function challenge(move) {
  const before = t.readBoard(move.before);
  const after = t.readBoard(move.after);
  if (t.sacrifice(before, move, after)) return 'sacrifice';
  if (t.fork(after, move)) return 'fork';
  if (t.mateThreat(move.after)) return 'mate';
  return null;
}

/** A capture anyone would make: taking back, or picking up a loose piece. */
function isObvious(move, recent) {
  if (!move.captured) return false;
  return t.takesBack(move, recent) || t.exchange(t.readBoard(move.before), t.squareIndex(move.to), move.color) >= 2;
}

/**
 * Rates one move.
 * @param {object} m `move` is a chess.js move or ply and `recent` the ones just before it; `before` and `after` are
 *   evaluations of the positions either side of the move; `prior` is the mover's winning chance before the
 *   opponent's last move.
 */
export function rateMove({ move, recent = [], before, after, prior = null, inBook = false, priorRating = null }) {
  const { color } = move;
  const [top, second] = before.lines;
  const name = (line) => (line ? { san: playLine(move.before, [line.pv[0]])[0]?.san, lan: line.pv[0], score: line } : null);
  const best = chanceFor(top, color);
  const isTop = top.pv[0] === move.lan;
  const level = second?.pv[0] === move.lan && second.cp === top.cp && second.mate === top.mate;
  const played = isTop ? best : chanceFor(scoreOf(after), color);
  const loss = Math.max(0, best - played);
  const offer = t.sacrifice(t.readBoard(move.before), move, t.readBoard(move.after));
  const rate = (rating) => ({ rating, loss, offer, best: name(top), second: name(second) });

  if (move.san.endsWith('#')) return rate('best');
  if (!second) return rate('forced');
  if (inBook && loss < INACCURACY) return rate('book');

  if (loss < EXCELLENT) {
    const other = isTop || level ? second : top;
    const alternative = chanceFor(isTop ? second : other, color);
    if (offer && played >= 0.5 && alternative < 0.97) return rate('brilliant');
    if (isTop && played >= 0.4 && best - alternative >= 0.1 && !isObvious(move, recent)) return rate('great');
    return rate(isTop || level ? 'best' : 'excellent');
  }

  const mate = top.mate && (top.mate > 0) === (color === 'w') ? Math.abs(top.mate) : 0;
  const slipped = priorRating && ['inaccuracy', 'mistake', 'blunder', 'miss'].includes(priorRating);
  if (mate && mate <= 3 && played >= 0.5) return rate('miss');
  // The opponent slipped, and the reply gives the chance straight back without making things worse.
  if (loss >= INACCURACY && slipped && prior !== null && played >= prior - GOOD && best >= 0.6) return rate('miss');

  if (loss < INACCURACY) {
    const kind = !isObvious(move, recent) && played >= 0.35 ? challenge(move) : null;
    if (kind) {
      const [ideal] = playLine(move.before, [top.pv[0]]);
      if (challenge(ideal) !== kind) return rate('tricky');
    }
    return rate(loss < GOOD ? 'good' : 'inaccuracy');
  }
  return rate(loss < MISTAKE ? 'mistake' : 'blunder');
}

/* ---------- Accuracy ---------- */

// Fitted to the accuracy Chess.com published for 318 performances by players rated
// 100 to 3,300. On games kept out of the fit it was 4.1 points off on average.
const FALLOFF = 9.17;
const SOFTEN = 0.8; // below 1, so one disaster does not define the whole game

/** Accuracy from 0 to 100, given the winning chances lost on each move. */
export function accuracy(losses) {
  if (!losses.length) return null;
  const average = (losses.reduce((sum, loss) => sum + loss ** SOFTEN, 0) / losses.length) ** (1 / SOFTEN);
  return 100 * Math.exp(-FALLOFF * average);
}

/* ---------- The whole game ---------- */

/** Splits a game into opening, middlegame and endgame by the pieces left and how far they have moved out. */
function findPhases(game) {
  const boards = Array.from({ length: game.plies.length + 1 }, (_, i) => t.readBoard(fenAt(game, i)));
  const homePieces = (board, color) => board.slice(...(color === 'w' ? [56, 64] : [0, 8])).filter((p) => p && t.colorOf(p) === color).length;
  const middle = boards.findIndex((b) => t.pieceCount(b) <= 10 || homePieces(b, 'w') < 4 || homePieces(b, 'b') < 4);
  const end = boards.findIndex((b) => t.pieceCount(b) <= 6);
  const last = game.plies.length;
  return { middlegame: middle < 0 ? last : middle, endgame: end < 0 ? last : end };
}

/**
 * Builds the full review from raw engine output. Pure: the same evaluations
 * always give the same review, so saved games can be reopened without the engine.
 */
export function reviewGame(game, evals, opening, accepted = {}) {
  const moves = [];
  game.plies.forEach((move, i) => {
    const before = evals[i];
    const prior = i > 0 ? chanceFor(scoreOf(evals[i - 1]), move.color) : null;
    moves.push(rateMove({
      move, before, prior, after: evals[i + 1], recent: recentMoves(game.plies, i),
      inBook: i < opening.depth, priorRating: moves[i - 1]?.rating,
    }));
  });

  const phases = findPhases(game);
  const losses = moves.map((m) => m.loss);
  const sideReport = (color) => {
    const mine = game.plies.map((p, i) => (p.color === color ? i : -1)).filter((i) => i >= 0);
    const counts = Object.fromEntries(Object.keys(RATINGS).map((k) => [k, 0]));
    mine.forEach((i) => { counts[moves[i].rating]++; });
    const within = (a, b) => accuracy(mine.filter((i) => i >= a && i < b).map((i) => losses[i]));
    return {
      accuracy: within(0, Infinity),
      counts,
      phases: {
        opening: within(0, phases.middlegame),
        middlegame: within(phases.middlegame, phases.endgame),
        endgame: within(phases.endgame, game.plies.length),
      },
    };
  };

  const worst = losses.reduce((w, loss, i) => (loss > (losses[w] ?? 0) ? i : w), -1);
  return {
    evals, moves, opening, phases, accepted,
    white: sideReport('w'),
    black: sideReport('b'),
    keyMoments: moves.map((m, i) => (KEY_RATINGS.has(m.rating) ? i : -1)).filter((i) => i >= 0),
    turningPoint: worst >= 0 && losses[worst] >= INACCURACY ? worst : null,
  };
}

/* ---------- Game rating ---------- */

// Average Chess.com accuracy by player rating, measured over 9,411 public results
// from rated games. Single games scatter widely around it (about 13 points).
const TYPICAL = [[100, 60], [500, 67], [1000, 72], [1500, 76], [2000, 79.5], [2500, 82.5], [3100, 86.5]];
const BULLET_PENALTY = 4; // bullet games score this much lower at the same rating
const UNKNOWN = 1500; // a middling player, assumed when there is no rating to go by
const FEWEST = 8; // moves needed before judging anyone

/** The rating at which `accuracy` would be an ordinary game. */
function ratingFor(accuracy) {
  let i = TYPICAL.findIndex(([, a]) => a >= accuracy);
  i = i < 0 ? TYPICAL.length - 1 : Math.max(1, i);
  const [[r1, a1], [r2, a2]] = [TYPICAL[i - 1], TYPICAL[i]];
  return Math.min(3200, Math.max(100, r1 + ((accuracy - a1) / (a2 - a1)) * (r2 - r1)));
}

const isBullet = (game) => {
  const [base, increment = 0] = (game.headers.TimeControl ?? '').split('+').map(Number);
  return base > 0 && base + 40 * increment < 180;
};

/**
 * Roughly how strong a player looked in this game, or null when there was too
 * little of it to say. One game says little on its own, so the result is pulled
 * towards the player's real rating when it is known, and more gently towards the
 * middle when it is not.
 * @param {'white'|'black'} side
 */
export function gameRating(game, review, side) {
  const { accuracy, counts } = review[side];
  const { rating } = game[side];
  if (Object.values(counts).reduce((a, b) => a + b, 0) < FEWEST) return null;
  const played = ratingFor(accuracy + (isBullet(game) ? BULLET_PENALTY : 0));
  return Math.round((rating ? 0.6 * rating + 0.4 * played : 0.35 * UNKNOWN + 0.65 * played) / 50) * 50;
}
