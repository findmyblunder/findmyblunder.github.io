// Reading engine scores. A score is seen from White's side: { cp: 35 }, { mate: -3 },
// or, once a game has ended, { over: true, winner } with winner absent for a draw.

/** The headline score of a position. */
export const scoreOf = (evaluation) => (evaluation?.over ? evaluation : evaluation?.lines[0]);

/** White's chance of winning, 0–1. The curve was fitted by Lichess to real games. */
export function winChance(score) {
  if (score.over && score.winner) return score.winner === 'w' ? 1 : 0;
  if (score.mate !== undefined) return score.mate > 0 ? 1 : 0;
  return 1 / (1 + Math.exp(-0.00368208 * score.cp));
}

export const chanceFor = (score, color) => (color === 'w' ? winChance(score) : 1 - winChance(score));

/** "+1.4", "−0.3", "M4", "−M2", "1–0". */
export function formatScore(score) {
  if (score.over) return score.winner ? (score.winner === 'w' ? '1–0' : '0–1') : '½–½';
  if (score.mate !== undefined) return `${score.mate < 0 ? '−' : ''}M${Math.abs(score.mate)}`;
  const pawns = Math.abs(score.cp) / 100;
  const text = pawns.toFixed(pawns >= 10 ? 0 : 1);
  return Number(text) === 0 ? '0.0' : `${score.cp > 0 ? '+' : '−'}${text}`;
}
