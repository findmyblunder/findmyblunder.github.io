import { count } from './count.js';
import { SAMPLES } from './samples.js';
import { parsePgn } from './pgn.js';
import { DEPTHS } from './evaluate.js';
import { readShareHash } from './share.js';
import { gameId, loadReview } from './store.js';
import { startDemo } from './ui/demo.js';
import { Home } from './ui/home.js';
import { Review } from './ui/review.js';
import { Stage } from './ui/stage.js';

const sheet = document.getElementById('sheet');
const caption = document.getElementById('caption');
const TITLE = document.title;

let review;
let stopDemo = null;
const stage = new Stage(document.getElementById('stage'), { onMove: (move) => review.play(move), onFlip: () => review.flip() });
review = new Review(sheet, stage);

let left = { sheet: 0, page: 0, focus: null }; // where the visitor was on the import screen when a review opened
history.scrollRestoration = 'manual';

// A review started from the import screen, waiting for its address to open it.
let pending = null;

const home = new Home(sheet, {
  onReview: (pick) => {
    pending = pick;
    count('review');
    const target = `#review-${gameId(pick.game)}`;
    if (location.hash === target) route();
    else location.hash = target;
  },
  onOpen: (id) => { location.hash = `#review-${id}`; },
});

/** Shows the import screen, with a `problem` to report if the address led nowhere. */
function showHome(problem) {
  review.close();
  const back = document.body.dataset.view === 'review';
  document.body.dataset.view = 'home';
  document.title = TITLE;
  home.show();
  if (back) { // to the same place in the list of games
    left.focus?.focus({ preventScroll: true });
    sheet.scrollTop = left.sheet;
    scrollTo(0, left.page);
  }
  if (problem) home.fail(problem);
  stopDemo ??= startDemo(stage, caption, parsePgn(SAMPLES[0].pgn));
}

function showReview(options) {
  if (document.body.dataset.view === 'home') left = { sheet: sheet.scrollTop, page: scrollY, focus: document.activeElement };
  stopDemo?.();
  stopDemo = null;
  document.body.dataset.view = 'review';
  document.title = `${options.game.white.name} – ${options.game.black.name} · Find My Blunder`;
  scrollTo(0, 0);
  review.open(options);
}

const revive = ({ pgn, players }) => Object.assign(parsePgn(pgn), players);

/** Options for reopening a saved review, or null if there is none that can be used. */
function reopen(id, pick) {
  const saved = loadReview(id);
  if (!saved) return null;
  const depth = (level) => Object.keys(DEPTHS).indexOf(level);
  if (pick && depth(saved.level) < depth(pick.level)) return null; // a deeper look was asked for
  try {
    return { id, game: revive(saved), level: saved.level, orientation: pick?.orientation ?? saved.orientation, saved };
  } catch {
    return null;
  }
}

/** What this entry in the browser's history was opened with, in case the review was not finished. */
function unfinished() {
  try {
    const { level, orientation } = history.state;
    return { game: revive(history.state), level, orientation };
  } catch {
    return null;
  }
}

/** The address decides what is on screen, so Back and reload behave as expected. */
function route() {
  try {
    const shared = readShareHash(location.hash);
    if (shared) {
      pending = { ...shared, shared: true };
      count('open-share-link');
      history.replaceState(null, '', `#review-${gameId(shared.game)}`);
    }
  } catch (error) {
    history.replaceState(null, '', location.pathname + location.search);
    return showHome(error.message);
  }
  const id = location.hash.match(/^#review-(\w+)$/)?.[1];
  const pick = pending;
  pending = null;
  const options = id && (reopen(id, pick) ?? pick ?? unfinished());
  if (options) {
    const { game: { pgn, white, black }, level, orientation } = options;
    history.replaceState({ pgn, players: { white, black }, level, orientation }, '');
    return showReview({ id, ...options });
  }
  if (!id) return showHome();
  history.replaceState(null, '', location.pathname + location.search);
  return showHome('That review is not saved in this browser. To send someone a review, use its Share button.');
}

count('/');
addEventListener('hashchange', route);
route();
