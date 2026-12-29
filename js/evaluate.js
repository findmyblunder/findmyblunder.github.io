// Runs the engine over a whole game and turns the result into a review.

import { EnginePool } from './engine.js';
import { turnAt } from './pgn.js';
import { reviewGame } from './report.js';
import { chanceFor, eloOf, scoreOf } from './score.js';
import { other, squareName } from './tactics.js';

/** Search effort per position. Fixed node counts make results repeatable and timing predictable. */
export const DEPTHS = {
  quick: { label: 'Quick', nodes: 80_000 },
  standard: { label: 'Standard', nodes: 300_000 },
  deep: { label: 'Deep', nodes: 1_200_000 },
};

const LONGER = 4; // a second look gets this many times the usual effort
const DOUBT = 0.05; // winning chances by which two searches may disagree
const ERROR = 0.1; // winning chances lost by a move the coach will correct
const CLEAR_ERROR = 0.2;

/**
 * Reviews a game: see reviewGame for the result.
 *
 * Every position is searched once. Those that matter most, or that do not add
 * up, are then searched again for longer.
 *
 * `onProgress` gets { evals, checking, done, total, fraction }; `checking` marks the second look.
 */
export async function analyseGame(game, opening, { nodes = DEPTHS.standard.nodes, signal, onProgress } = {}) {
  const positions = Array.from({ length: game.plies.length + 1 }, (_, ply) => enginePosition(game, ply));
  const evals = new Array(positions.length).fill(null);
  if (game.ending) evals[evals.length - 1] = finalEval(game);

  const pool = new EnginePool(signal);
  const evaluate = async (plies, effort, checking) => {
    const wanted = positions.map((p, ply) => (plies.includes(ply) ? p : null));
    const total = wanted.filter(Boolean).length;
    let done = 0;
    await pool.searchAll(wanted, {
      nodes: effort,
      onResult: (ply, result) => {
        evals[ply] = result;
        done++;
        const fraction = checking ? 0.75 + 0.25 * (done / total) : 0.75 * (done / total);
        onProgress?.({ evals, checking, done, total, fraction });
      },
    });
  };
  try {
    await evaluate([...positions.keys()], nodes, false);
    await evaluate(worthAnotherLook(game, evals), nodes * LONGER, true);
    const review = reviewGame(game, evals, opening);
    return { ...review, accepted: await acceptedOffers(game, review, pool, nodes) };
  } finally {
    pool.quit();
  }
}

/** The position after `ply` half-moves for the engine to search, or null if the game is already over there. */
function enginePosition(game, ply) {
  if (ply === game.plies.length && game.ending) return null;
  return {
    startFen: game.startFen,
    moves: game.plies.slice(0, ply).map((p) => p.lan),
    turn: turnAt(game, ply),
  };
}

/** Score of a finished position: a win for whoever gave mate, otherwise a draw. */
function finalEval(game) {
  const loser = turnAt(game, game.plies.length);
  return game.ending === 'checkmate'
    ? { lines: [], over: true, mate: 0, winner: other(loser) }
    : { lines: [], over: true, cp: 0 };
}

/** Half-moves whose positions deserve a longer search. */
function worthAnotherLook(game, evals) {
  const again = new Set();
  game.plies.forEach((move, i) => {
    const [before, after] = [evals[i], evals[i + 1]];
    const chance = (evaluation) => chanceFor(scoreOf(evaluation), move.color, eloOf(game, move.color));
    const change = chance(after) - chance(before);
    const asExpected = before.lines[0].pv[0] === move.lan;
    if (change > DOUBT || (asExpected && change < -DOUBT)) {
      // The engine's own choice was played, or something better than it, yet the score moved: one search missed something.
      again.add(i).add(i + 1);
    } else if (change <= -ERROR) {
      // Someone went wrong here, so the coach will name a better move, and had better be right.
      again.add(i);
      if (change > -CLEAR_ERROR) again.add(i + 1);
    }
  });
  return [...again];
}

/**
 * For every brilliant move, what happens if the offered piece is taken:
 * { [half-move]: { capture, cp | mate, pv } }.
 */
async function acceptedOffers(game, review, pool, nodes) {
  const accepted = {};
  const unknown = [];
  review.moves.forEach(({ rating, offer }, i) => {
    if (rating !== 'brilliant') return;
    const capture = squareName(offer.by) + squareName(offer.sq);
    const [main] = review.evals[i + 1].lines;
    if (main?.pv[0] === capture && main.pv.length > 1) accepted[i] = { ...main, capture, pv: main.pv.slice(1) };
    else unknown.push({ i, capture });
  });
  const positions = unknown.map(({ i, capture }) => ({
    startFen: game.startFen,
    moves: [...game.plies.slice(0, i + 1).map((p) => p.lan), capture],
    turn: game.plies[i].color,
  }));
  const results = await pool.searchAll(positions, { nodes, multipv: 1 });
  results.forEach((result, k) => {
    const [line] = result?.lines ?? [];
    if (line) accepted[unknown[k].i] = { ...line, capture: unknown[k].capture };
  });
  return accepted;
}
