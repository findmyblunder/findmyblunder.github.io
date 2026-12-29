// Rates every move and builds the report on a game.

import { Chess } from '../lib/chessjs/chess.js';
import { fenAt, playLine, recentMoves } from './pgn.js';
import { chanceFor, eloOf, pawnsFor, scoreOf, SOON, USUAL } from './score.js';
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

// The rest is not published. These limits match the move ratings of the Chess.com reviews
// that players have posted most closely. The first four are winning chances, 0–1.
const CLEAR = 0.1; // how far a great move is ahead of the next best
const ALIVE = 0.3; // below this a position is lost, and above 1 minus this it is won
const SLIP = 0.07; // what the opponent has to give away before there is something to punish
const WON_ANYWAY = 0.85; // with this much without it, a sacrifice is not brilliant
const FAR_AHEAD = 7; // nor is it with this many pawns, whatever the player's rating
const SEES_CAPTURES = 1200; // from this rating on, winning a loose piece is nothing special
const FEW = 4; // so few ways out of check that finding the right one is no feat
const RUINOUS = 0.7; // losing this much is a blunder whatever the material

/* ---------- Move ratings ---------- */

/** What makes a move awkward to meet, given the best `reply`: an offer that should not be taken, a fork or a mate threat. */
function challenge(move, reply) {
  const before = t.readBoard(move.before);
  const after = t.readBoard(move.after);
  const offer = t.sacrifice(before, move, after);
  if (offer && !reply?.startsWith(t.squareName(offer.sq), 2)) return 'sacrifice';
  if (t.fork(after, move)) return 'fork';
  if (t.mateThreat(move.after)) return 'mate';
  return null;
}

/** A move anyone would find: taking back, picking up a loose piece, or one of a few ways out of check. */
function isObvious(move, recent, elo) {
  const board = t.readBoard(move.before);
  if (move.captured && (t.takesBack(move, recent)
    || (elo >= SEES_CAPTURES && t.exchange(board, t.squareIndex(move.to), move.color) >= 2))) return true;
  return t.inCheck(board, move.color) && new Chess(move.before).moves().length <= FEW;
}

const isMate = (score, color) => pawnsFor(score, color) === Infinity;
const outlook = (chance) => (chance < ALIVE ? 0 : chance <= 1 - ALIVE ? 1 : 2); // lost, open or won

/**
 * Rates one move.
 * @param {object} m `move` is a chess.js move or ply and `recent` the ones just before it; `before` and `after` are
 *   evaluations of the positions either side of the move, and `prior` of the one before the opponent's last move;
 *   `elo` is the mover's rating.
 */
export function rateMove({ move, recent = [], before, after, prior = null, inBook = false, elo = USUAL }) {
  const { color } = move;
  const enemy = t.other(color);
  const [top, second] = before.lines;
  const name = (line) => (line ? { san: playLine(move.before, [line.pv[0]])[0]?.san, lan: line.pv[0], score: line } : null);
  const chance = (score) => chanceFor(score, color, elo);
  const isTop = [top, second].some((line) => line?.pv[0] === move.lan && line.cp === top.cp && line.mate === top.mate);
  const result = isTop ? top : scoreOf(after);
  const cost = !second ? NO_CHOICE : isTop ? 0 : costOf(top, scoreOf(after), color);
  const [best, played] = [chance(top), chance(result)];
  // A forced mate that is merely slower or quicker than another changes nothing.
  const settled = [color, enemy].some((side) => isMate(top, side) && isMate(result, side));
  const loss = settled ? 0 : Math.max(0, best - played);
  const boards = [t.readBoard(move.before), move, t.readBoard(move.after)];
  const matingOffer = isMate(result, color) ? t.sacrifice(...boards, true) : null;
  const offer = matingOffer ?? t.sacrifice(...boards);
  const rate = (rating, more) => ({ rating, loss, cost, offer, best: name(top), second: name(second), ...more });

  if (!second) return rate('forced');
  if (inBook && loss < INACCURACY) return rate('book');

  // What the opponent's last move gave away.
  const had = prior ? chance(scoreOf(prior)) : best;
  const gift = Math.max(0, best - had);

  if (loss < EXCELLENT) {
    const other = isTop ? (second.pv[0] === move.lan ? top : second) : top;
    const without = chance(other);
    // A sacrifice that forces mate counts even if something else would win as well.
    if (matingOffer) return rate('brilliant');
    if (offer && played >= 0.5 && without < WON_ANYWAY && pawnsFor(other, color) < FAR_AHEAD) return rate('brilliant');
    if (isTop && played >= ALIVE && !(isMate(top, color) && isMate(other, color)) && !isObvious(move, recent, elo)) {
      if (best - without >= CLEAR) return rate('great', { alone: true });
      if (gift >= SLIP && outlook(played) > outlook(had)) return rate('great');
    }
    return rate(isTop ? 'best' : 'excellent');
  }

  const mated = isMate(result, enemy);
  if (isMate(top, color) && Math.abs(top.mate) <= SOON && loss >= GOOD && !mated) return rate('miss');

  if (loss < INACCURACY) {
    const kind = played >= 0.35 && !isObvious(move, recent, elo) ? challenge(move, after.lines[0]?.pv[0]) : null;
    if (kind) {
      const [ideal] = playLine(move.before, [top.pv[0]]);
      if (challenge(ideal, top.pv[1]) !== kind) return rate('tricky');
    }
    return rate(loss < GOOD ? 'good' : 'inaccuracy');
  }

  // A blunder allows mate, loses more than a pawn or throws most of the game away; anything else that bad is a mistake or a missed chance.
  if (loss >= MISTAKE && (mated || loss >= RUINOUS || losesMaterial(move, after))) return rate('blunder');
  return rate(gift >= SLIP && gift >= loss / 2 ? 'miss' : 'mistake');
}

/** Whether the mover comes out more than a pawn down once the captures that follow are over. */
const losesMaterial = (move, after) => !after.over
  && t.gained(t.settle(move.before, [move.lan, ...after.lines[0].pv]), move.color) < -1;

/* ---------- Accuracy ---------- */

// Accuracy is 100 less the average cost of a move. All of this was fitted to accuracy scores that
// Chess.com published for players rated 100 to 3,100; how close it comes is in README.md.

// What it counts to be ahead, in pawns: little at first, then each pawn in full up to four and a half,
// and hardly anything after that. The same for every player, unlike the winning chances above.
const LEAD = [[0, 0], [0.5, 0.24], [4.5, 4.24], [7, 4.69], [20, 5.09]];
const MATE = [[0, 6.21], [10, 5.31], [60, 5.18]]; // with a forced mate, by half-moves until it
const HALFWAY = 1.26; // the loss that costs half as much as the worst
const SHAPE = 1.15; // above 1, so small losses hardly count
const WORST = 186; // over 100, so one move that throws everything away weighs on several good ones
const NO_CHOICE = 46; // Chess.com takes this off for the only legal move, however good

/** Looks up a value in a table of points, along straight lines between them. */
function readOff(table, x) {
  const i = table.findIndex(([at]) => at >= x);
  if (i < 1) return table.at(i)[1]; // up to the first point or past the last
  const [[x1, y1], [x2, y2]] = [table[i - 1], table[i]];
  return y1 + ((x - x1) / (x2 - x1)) * (y2 - y1);
}

/** What a score counts for `color`. `turn` is to move, and `gone` half-moves of a forced mate have been played since. */
function standing(score, color, turn, gone = 0) {
  const pawns = pawnsFor(score, color);
  if (Number.isFinite(pawns)) return Math.sign(pawns) * readOff(LEAD, Math.abs(pawns));
  const left = score.over ? 0 : 2 * Math.abs(score.mate) - Number(isMate(score, turn)) - gone;
  return Math.sign(pawns) * readOff(MATE, left);
}

/** What a move takes off the accuracy score: `top` is the engine's line before it and `result` the score after it. */
function costOf(top, result, color) {
  const lost = Math.max(0, standing(top, color, color, 1) - standing(result, color, t.other(color)));
  return WORST * (1 - 0.5 ** ((lost / HALFWAY) ** SHAPE));
}

/** Accuracy from 0 to 100, given what each move cost. */
export function accuracy(costs) {
  if (!costs.length) return null;
  return Math.max(0, 100 - costs.reduce((sum, cost) => sum + cost, 0) / costs.length);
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
  const moves = game.plies.map((move, i) => rateMove({
    move, recent: recentMoves(game.plies, i), before: evals[i], after: evals[i + 1], prior: evals[i - 1],
    inBook: i < opening.depth, elo: eloOf(game, move.color),
  }));

  const phases = findPhases(game);
  const losses = moves.map((m) => m.loss);
  const sideReport = (color) => {
    const mine = game.plies.map((p, i) => (p.color === color ? i : -1)).filter((i) => i >= 0);
    const counts = Object.fromEntries(Object.keys(RATINGS).map((k) => [k, 0]));
    mine.forEach((i) => { counts[moves[i].rating]++; });
    const within = (a, b) => accuracy(mine.filter((i) => i >= a && i < b).map((i) => moves[i].cost));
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

// The accuracy of an ordinary game by player rating: the average of 9,411 public Chess.com results
// from rated games. Single games scatter widely around it (about 13 points).
const TYPICAL = [[100, 60], [500, 67], [1000, 72], [1500, 76], [2000, 79.5], [2500, 82.5], [3100, 86.5]];
const BULLET_PENALTY = 4; // bullet games score this much lower at the same rating
const FEWEST = 8; // moves needed before judging anyone

// Fitted to 23 game ratings that players have posted from Chess.com. Worked out from
// Chess.com's own accuracy, they come out about 120 points off on average.
const PER_POINT = 26; // rating for every point of accuracy above what is typical
const BONUS = 50;
const LOWEST = 50; // accuracy below this tells no more

const isBullet = (game) => {
  const [base, increment = 0] = (game.headers.TimeControl ?? '').split('+').map(Number);
  return base > 0 && base + 40 * increment < 180;
};

/**
 * Roughly how strong a player looked in this game, or null when there was too little of it
 * to say. As on Chess.com, it depends on both players' ratings as well as the accuracy.
 * @param {'white'|'black'} side
 */
export function gameRating(game, review, side) {
  const { accuracy, counts } = review[side];
  if (Object.values(counts).reduce((a, b) => a + b, 0) < FEWEST) return null;
  const level = Math.min(3100, Math.max(100, (eloOf(game, 'w') + eloOf(game, 'b')) / 2));
  const above = Math.max(LOWEST, accuracy + (isBullet(game) ? BULLET_PENALTY : 0)) - readOff(TYPICAL, level);
  return Math.round(Math.min(3200, Math.max(100, level + BONUS + PER_POINT * above)) / 50) * 50;
}
