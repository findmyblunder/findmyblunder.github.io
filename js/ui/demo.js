// The board on the import screen: it plays the end of a famous game, with
// ratings, to show what a review looks like.

const FROM = 17; // 9…b5
const RATINGS = ['inaccuracy', 'brilliant', 'inaccuracy', 'best', 'best', 'great', 'excellent', 'best', 'excellent', 'great', 'excellent', 'best', 'excellent', 'brilliant', 'forced', 'great'];
const SCORES = [390, 400, 630, 680, 710, 720, 670, 720, 770, 740, 1200, 1200].map((cp) => ({ cp }))
  .concat([{ mate: 2 }, { mate: 1 }, { mate: 1 }, { over: true, winner: 'w', mate: 0 }]);
const STEP = 1500;
const HOLD = 5000;
const TIMES = 3; // then it rests on the final position

/** Starts playing and returns a function that stops it. */
export function startDemo(stage, caption, game) {
  const players = { w: { name: 'Paul Morphy' }, b: { name: 'Duke Karl and Count Isouard' } };
  const still = matchMedia('(prefers-reduced-motion: reduce)');
  let timer = null;
  let played = 0;
  let at = still.matches ? 13 : 0; // the queen sacrifice, for anyone who prefers no movement

  const show = () => {
    const move = game.plies[FROM + at];
    stage.show({ fen: move.after, lastMove: move, rating: RATINGS[at], score: SCORES[at], players });
    if (still.matches) return;
    const last = at === RATINGS.length - 1;
    if (last && ++played === TIMES) return;
    at = last ? 0 : at + 1;
    timer = setTimeout(show, last ? HOLD : STEP);
  };
  caption.textContent = 'Morphy’s Opera Game, Paris 1858';
  show();
  return () => {
    clearTimeout(timer);
    caption.textContent = '';
  };
}
