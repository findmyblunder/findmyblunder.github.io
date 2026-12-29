// Reading engine scores. A score is seen from White's side: { cp: 35 }, { mate: -3 },
// or, once a game has ended, { over: true, winner } with winner absent for a draw.

/** The headline score of a position. */
export const scoreOf = (evaluation) => (evaluation?.over ? evaluation : evaluation?.lines[0]);

/** How far ahead `color` is, in pawns: ±Infinity when either side has won or has a forced mate. */
export function pawnsFor(score, color) {
  const sign = color === 'w' ? 1 : -1;
  if (score.over) return score.winner ? (score.winner === color ? Infinity : -Infinity) : 0;
  if (score.mate !== undefined) return Math.sign(score.mate) * sign * Infinity;
  return (sign * score.cp) / 100;
}

/** A middling rating, for players who come without one. */
export const USUAL = 1500;

/** A player's rating or, when it is missing, their opponent's or a middling one. */
export function eloOf({ white, black }, color) {
  const [own, other] = color === 'w' ? [white, black] : [black, white];
  return own.rating || other.rating || USUAL;
}

export const SOON = 5; // a forced mate this short is as good as won at any level
const DECIDED = 10; // pawns beyond which more makes no difference

/**
 * White's chance of winning, 0–1, for players rated about `elo`. A pawn means far less to
 * beginners, who go on to give away much more than that, than it does to strong players.
 * Fitted to move ratings that players have posted from Chess.com, and to how 600 games ended.
 */
export function winChance(score, elo = USUAL) {
  const pawns = pawnsFor(score, 'w');
  if (pawns && (score.over || Math.abs(score.mate) <= SOON)) return Number(pawns > 0);
  const perPawn = 0.18 + 0.42 / (1 + Math.exp((1080 - elo) / 230));
  return 1 / (1 + Math.exp(-perPawn * Math.max(-DECIDED, Math.min(DECIDED, pawns))));
}

export const chanceFor = (score, color, elo) => (color === 'w' ? winChance(score, elo) : 1 - winChance(score, elo));

/**
 * White's share of the evaluation bar and graph, 0–1, on Chess.com's scale: even steps up to
 * four pawns, then a sliver left for the losing side until there is a forced mate.
 */
export function barShare(score) {
  if (score.over) return score.winner ? Number(score.winner === 'w') : 0.5;
  if (score.mate !== undefined) return Number(score.mate > 0);
  return 0.5 + 0.1125 * Math.max(-4, Math.min(4, score.cp / 100));
}

/** "+1.4", "−0.3", "M4", "−M2", "1–0". */
export function formatScore(score) {
  if (score.over) return score.winner ? (score.winner === 'w' ? '1–0' : '0–1') : '½–½';
  if (score.mate !== undefined) return `${score.mate < 0 ? '−' : ''}M${Math.abs(score.mate)}`;
  const pawns = Math.abs(score.cp) / 100;
  const text = pawns.toFixed(pawns >= 10 ? 0 : 1);
  return Number(text) === 0 ? '0.0' : `${score.cp > 0 ? '+' : '−'}${text}`;
}
