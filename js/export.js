// Writes a review back out as PGN, with evaluations and annotation marks that
// other chess programs understand.

import { scoreOf } from './score.js';

const NAGS = { brilliant: 3, great: 1, tricky: 5, inaccuracy: 6, mistake: 2, miss: 2, blunder: 4 };

const evalTag = (score) => (score.over ? '' : ` { [%eval ${score.mate !== undefined ? `#${score.mate}` : (score.cp / 100).toFixed(2)}] }`);

export function annotatedPgn(game, review) {
  const headers = { Event: '?', Site: '?', Date: '????.??.??', Round: '?', White: game.white.name, Black: game.black.name, ...game.headers, Result: game.result, Annotator: 'Find My Blunder' };
  const tags = Object.entries(headers).map(([k, v]) => `[${k} "${String(v).replace(/(["\\])/g, '\\$1')}"]`);
  const moves = game.plies.map((ply, i) => {
    const nag = NAGS[review.moves[i].rating];
    return `${ply.number}${ply.color === 'w' ? '.' : '...'} ${ply.san}${nag ? ` $${nag}` : ''}${evalTag(scoreOf(review.evals[i + 1]))}`;
  });
  return `${tags.join('\n')}\n\n${moves.join(' ')} ${game.result}\n`;
}
