// The review screen: runs the analysis, then lets the visitor step through the
// game, try other moves, and retry mistakes.

import { Chess } from '../../lib/chessjs/chess.js';
import { comment, contextAt, headline, inWords, purposes, summary } from '../coach.js';
import { Engine } from '../engine.js';
import { analyseGame, DEPTHS } from '../evaluate.js';
import { count } from '../count.js';
import { annotatedPgn } from '../export.js';
import { fenAt, playLine, recentMoves } from '../pgn.js';
import { findOpening, loadBook, lookUp } from '../openings.js';
import { gameRating, rateMove, RATINGS, reviewGame } from '../report.js';
import { barShare, eloOf, formatScore, scoreOf } from '../score.js';
import { shareHash } from '../share.js';
import { other } from '../tactics.js';
import { relistReview, saveReview } from '../store.js';
import { badge } from './badges.js';
import { el, icon } from './dom.js';
import { EvalGraph } from './graph.js';

const LIVE = { depth: 24, multipv: 3 };
const SETTLED = 14; // depth at which a live score is firm enough to judge a move
const QUICK_CHECK = { nodes: 200_000, multipv: 2 };
const REDRAW = 160; // ms between redraws while the live engine is running
const SOUND = ['best', 'excellent', 'great', 'brilliant'];
const LISTED = ['brilliant', 'great', 'book', 'best', 'excellent', 'good', 'tricky', 'inaccuracy', 'mistake', 'miss', 'blunder', 'forced'];
const MARKED = new Set(['brilliant', 'great', 'tricky', 'inaccuracy', 'mistake', 'miss', 'blunder']);
const ERRORS = new Set(['inaccuracy', 'mistake', 'miss', 'blunder']);
const IMPROVABLE = new Set(['good', 'tricky', ...ERRORS]); // the best move is pointed out beside these
const SIDES = { w: 'White', b: 'Black' };
const TABS = ['report', 'moves', 'engine'];

const button = (text, onclick, props = {}) => el('button', { type: 'button', onclick, ...props }, text);
const numbered = (move) => `${Number(move.before.split(' ')[5])}${move.color === 'w' ? '.' : '…'}${move.san}`;
const chip = (score) => el('span', { class: `chip ${score && barShare(score) < 0.5 ? 'black' : 'white'}`, 'aria-live': 'off' }, score ? formatScore(score) : '…');
const progressText = ({ checking, done, total }) => (!total ? 'Starting the engine…' : checking ? `Double-checking key positions: ${done} of ${total}` : `${done} of ${total} positions`);
const isOver = (fen) => new Chess(fen).isGameOver();

/** The evaluation of a position where the game has ended. */
function finished(fen) {
  const chess = new Chess(fen);
  return chess.isCheckmate() ? { lines: [], over: true, mate: 0, winner: other(chess.turn()) } : { lines: [], over: true, cp: 0 };
}

/** Scrolls a list to keep an item visible without moving the page. */
function scrollWithin(list, item) {
  const box = list.getBoundingClientRect();
  const row = item.getBoundingClientRect();
  if (row.top < box.top) list.scrollTop -= box.top - row.top + 8;
  else if (row.bottom > box.bottom) list.scrollTop += row.bottom - box.bottom + 8;
}

export class Review {
  #sheet;
  #stage;
  #engine = null; // for live lines and retries; started when first needed
  #thinking = null; // the position the live engine is on
  #abort = null;
  #ui = null;

  /**
   * What is on screen, or null when no game is open:
   *   ply    half-moves played in the position shown (0 = start)
   *   line   moves tried away from the game: { base, back, nodes, at, best }. It leaves the game after
   *          half-move `base`; `at` of its nodes are on the board; "Back to the game" goes to `back`.
   *          Each node is { move, after, firm, rated, text, engine }. While "Best move" is on, `best`
   *          holds what to put back when it is switched off: { line }.
   *   retry  a mistake being retried: { index, phase, move, note }, where phase is
   *          'asking', 'checking', 'wrong' or 'right'
   *   live   the live engine's view of the position shown
   */
  #s = null;

  constructor(sheet, stage) {
    this.#sheet = sheet;
    this.#stage = stage;
    addEventListener('keydown', (e) => this.#key(e));
  }

  /**
   * Shows a game, analysing it first unless saved evaluations are given.
   * @param {{id: string, game: object, level: string, orientation?: 'w'|'b', saved?: object, shared?: boolean}} options
   *   `shared` is for a visitor who came through somebody's link and may not know the site.
   */
  async open({ id, game, level, orientation = 'w', saved = null, shared = false }) {
    this.close();
    this.#s = {
      id, game, level, orientation, shared, evals: saved?.evals ?? new Array(game.plies.length + 1).fill(null),
      review: null, ply: 0, tab: 'moves', progress: { checking: false, done: 0, total: 0, fraction: 0 }, line: null, retry: null, live: null, error: null,
    };
    const s = this.#s;
    this.#build();
    this.#render();

    const abort = this.#abort = new AbortController();
    try {
      s.book = await loadBook();
      abort.signal.throwIfAborted();
      const opening = findOpening(s.book, game);
      s.review = saved ? reviewGame(game, saved.evals, opening, saved.accepted) : await analyseGame(game, opening, {
        nodes: DEPTHS[level].nodes, signal: abort.signal,
        onProgress: ({ evals, ...progress }) => {
          s.evals = evals;
          s.progress = progress;
          this.#onProgress();
        },
      });
      abort.signal.throwIfAborted();
      if (saved) relistReview(id, [s.review.white.accuracy, s.review.black.accuracy]);
      else this.#save();
      this.#finish();
    } catch (error) {
      if (abort.signal.aborted || this.#s !== s) return;
      console.error(error);
      s.error = error.message || 'The analysis stopped unexpectedly.';
      this.#render();
    }
  }

  close() {
    this.#abort?.abort();
    this.#abort = null;
    this.#engine?.quit();
    this.#engine = null;
    this.#thinking = null;
    this.#ui?.graph.resize.disconnect();
    this.#ui = null;
    this.#s = null;
  }

  #save() {
    const { id, game, level, orientation, evals, review } = this.#s;
    saveReview(
      { id, white: game.white.name, black: game.black.name, accuracy: [review.white.accuracy, review.black.accuracy] },
      {
        pgn: game.pgn, level, orientation, accepted: review.accepted, players: { white: game.white, black: game.black },
        evals: evals.map((e) => ({ ...e, lines: e.lines.map((l) => ({ ...l, pv: l.pv.slice(0, 14) })) })),
      },
    );
  }

  /* ---------- Building the page ---------- */

  #build() {
    const { game, shared } = this.#s;
    const panel = (key) => el('div', { class: 'panel', id: `panel-${key}`, role: 'tabpanel', 'aria-labelledby': `tab-${key}` });
    const ui = this.#ui = {
      graph: new EvalGraph({ onPick: (ply) => this.#go(ply) }),
      opening: el('p', { class: 'opening' }, game.headers.Event && game.headers.Event !== '?' ? game.headers.Event : 'Your game'),
      coach: el('div', { class: 'coach' }),
      coachKey: null,
      report: panel('report'), moves: panel('moves'), engine: panel('engine'),
      engineKey: null,
      pressed: false, // a press on an engine line is under way
      best: button([badge('best'), el('span', {}, 'Best', el('span', { class: 'extra' }, ' move'))], () => this.#toggleBest(), {
        class: 'best-move', 'aria-label': 'Best move', 'aria-pressed': 'false', 'aria-keyshortcuts': 'b', title: 'What was best here? (B)', disabled: true,
      }),
      moment: button('Next key moment', () => this.#nextMoment(), { class: 'primary moment', disabled: true }),
      tabs: el('div', { class: 'tabs', role: 'tablist', 'aria-label': 'Review' }, TABS.map((key) => button(key[0].toUpperCase() + key.slice(1), () => this.#show(key), {
        role: 'tab', id: `tab-${key}`, 'aria-controls': `panel-${key}`, onkeydown: (e) => this.#tabKey(e, key),
      }))),
    };
    ui.moves.append(this.#moveList());
    ui.engine.addEventListener('pointerdown', () => { ui.pressed = true; });
    for (const type of ['pointerup', 'pointercancel', 'pointerleave']) ui.engine.addEventListener(type, () => { ui.pressed = false; });
    const heading = el('h1', { class: 'visually-hidden', tabindex: '-1' }, `${game.white.name} – ${game.black.name}`);
    const control = (name, label, key, go, props) => button(icon(name), go, { 'aria-label': label, title: `${label} (${key})`, ...props });
    this.#sheet.replaceChildren(el('div', { class: 'review' },
      heading,
      el('header', {}, el('a', { class: 'button quiet back', href: '#' }, icon('back'), shared ? 'Review my game' : 'New game'), ui.opening,
        button('Share', (e) => this.#share(e.currentTarget), { class: 'quiet share', title: 'Get a link that opens this review' })),
      ui.coach, ui.graph.node, ui.tabs,
      el('div', { class: 'panels' }, ui.report, ui.moves, ui.engine),
      el('div', { class: 'controls' },
        control('first', 'Start of the game', '↑', () => this.#go(0), { class: 'far' }),
        control('prev', 'Previous move', '←', () => this.#step(-1)),
        control('next', 'Next move', '→', () => this.#step(1)),
        control('last', 'End of the game', '↓', () => this.#go(game.plies.length), { class: 'far' }),
        ui.best, ui.moment)));
    heading.focus({ preventScroll: true }); // the button that led here is gone
    ui.graph.update({ total: game.plies.length, describe: (ply) => this.#describe(ply) });
  }

  /** Hands over a link to this review: through the phone's own share menu, or by copying it. */
  async #share(control) {
    count('share');
    const { game } = this.#s;
    const url = location.origin + location.pathname + shareHash(this.#s);
    if (navigator.share && matchMedia('(pointer: coarse)').matches) {
      try {
        return await navigator.share({ title: `${game.white.name} – ${game.black.name}, reviewed`, url });
      } catch (error) {
        if (error.name === 'AbortError') return; // the visitor closed the menu
      }
    }
    try {
      await navigator.clipboard.writeText(url);
      control.textContent = 'Link copied';
      setTimeout(() => { control.textContent = 'Share'; }, 2000);
    } catch {
      prompt('Copy this link:', url);
    }
  }

  #describe(ply) {
    const { game, evals, review } = this.#s;
    const score = scoreOf(evals[ply]);
    return {
      title: ply ? numbered(game.plies[ply - 1]) : 'Start',
      score: score && formatScore(score),
      rating: ply ? review?.moves[ply - 1].rating : null,
    };
  }

  #moveList() {
    const { game } = this.#s;
    const rows = [];
    game.plies.forEach((ply, i) => {
      if (ply.color === 'w' || !i) rows.push(el('li', {}, el('span', { class: 'number' }, `${ply.number}.`)));
      if (ply.color === 'b' && !i) rows.at(-1).append(el('span', { class: 'skip' }, '…'));
      rows.at(-1).append(button(el('span', {}, ply.san), () => this.#go(i + 1), { 'data-ply': i + 1 }));
    });
    return el('ol', { class: 'moves' }, rows);
  }

  #onProgress() {
    const { evals, progress } = this.#s;
    this.#ui.graph.update({ shares: evals.map((e) => (e ? barShare(scoreOf(e)) : null)) });
    const bar = this.#ui.coach.querySelector('progress');
    bar.value = progress.fraction;
    this.#ui.coach.querySelector('.tally').textContent = progressText(progress);
  }

  #finish() {
    const s = this.#s;
    const { review, game } = s;
    const { name, eco } = review.opening;
    const ui = this.#ui;
    ui.opening.replaceChildren(name ?? (game.headers.FEN ? 'Custom position' : 'Unusual opening'), eco ? el('span', {}, ` ${eco}`) : '');
    ui.graph.update({ shares: s.evals.map((e) => barShare(scoreOf(e))), ratings: review.moves.map((m) => m.rating), moments: review.keyMoments });
    review.moves.forEach((m, i) => {
      if (MARKED.has(m.rating)) ui.moves.querySelector(`[data-ply="${i + 1}"]`).append(badge(m.rating, { label: true }));
    });
    ui.report.replaceChildren(...this.#report());
    s.tab = 'report';
    this.#render();
  }

  #report() {
    const { game, review, level, id } = this.#s;
    const { white, black } = review;
    const pct = (value) => (value === null ? '–' : value.toFixed(1));
    // Four columns, so that each name can reach the middle of the table.
    const row = (label, a, b, props) => el('tr', props, el('td', {}, a), el('th', { scope: 'row', colspan: '2' }, label), el('td', {}, b));
    const count = (color, rating) => {
      const n = (color === 'w' ? white : black).counts[rating];
      return n ? button(String(n), () => this.#jumpTo(color, rating), { class: 'count', 'aria-label': `${n} ${RATINGS[rating].label} by ${SIDES[color]}: go to the next` }) : '0';
    };
    const phase = (key, label) => (white.phases[key] === null && black.phases[key] === null ? null
      : row(label, pct(white.phases[key]), pct(black.phases[key])));
    const strength = (side) => gameRating(game, review, side) ?? '–';
    const copy = button('Copy annotated PGN', async () => {
      try {
        await navigator.clipboard.writeText(annotatedPgn(game, review));
        copy.textContent = 'Copied';
      } catch {
        copy.textContent = 'Copying was blocked';
      }
      setTimeout(() => { copy.textContent = 'Copy annotated PGN'; }, 2000);
    }, { class: 'quiet' });

    return [
      el('table', { class: 'report' },
        el('colgroup', {}, el('col', { class: 'value' }), el('col'), el('col'), el('col', { class: 'value' })),
        el('thead', {}, el('tr', {},
          [['w', game.white], ['b', game.black]].map(([color, player]) => el('th', { scope: 'colgroup', colspan: '2' },
            el('div', {}, el('span', { class: `side ${color}` }), el('span', { class: 'name' }, player.name)))))),
        el('tbody', {},
          row('Accuracy', el('b', {}, pct(white.accuracy)), el('b', {}, pct(black.accuracy)), { class: 'headline' }),
          row('Game rating', strength('white'), strength('black'), { class: 'game-rating' })),
        el('tbody', { class: 'counts' }, LISTED.filter((r) => r !== 'forced' || white.counts.forced || black.counts.forced)
          .map((r) => row(el('div', {}, badge(r), RATINGS[r].label), count('w', r), count('b', r)))),
        el('tbody', { class: 'phases' }, phase('opening', 'Opening'), phase('middlegame', 'Middlegame'), phase('endgame', 'Endgame'))),
      el('p', { class: 'note' }, 'Accuracy is fitted to Chess.com’s published scores and usually lands within 3 points. Move ratings allow for each player’s rating, as theirs do. Game rating is an estimate of how strong the play looked.'),
      el('p', { class: 'note keys' }, 'On a keyboard, ← and → step through the game, ↑ and ↓ go to either end, B shows the best move and F flips the board.'),
      el('div', { class: 'actions' }, copy,
        level !== 'deep' && button('Analyse deeper', () => this.open({ id, game, level: level === 'quick' ? 'standard' : 'deep', orientation: this.#s.orientation }), { class: 'quiet' })),
    ];
  }

  /* ---------- Moving around ---------- */

  /** Half-moves played in the game before any tried moves. */
  #base() {
    const { line, retry, ply } = this.#s;
    return line ? line.base : retry ? retry.index : ply;
  }

  /** The half-move being looked at, even while trying alternatives to it. */
  #anchor() {
    const { line, retry, ply } = this.#s;
    return line ? line.back : retry ? retry.index + 1 : ply;
  }

  /** Redraws after the position on the board has changed. */
  #changed() {
    this.#stage.reveal();
    this.#render();
  }

  #go(ply) {
    const s = this.#s;
    if (!s) return;
    s.line = null;
    s.retry = null;
    s.ply = Math.min(s.game.plies.length, Math.max(0, ply));
    this.#changed();
  }

  #step(delta) {
    const { line, retry, ply } = this.#s;
    if (!line) this.#go((retry ? retry.index : ply) + delta);
    else if (line.at + delta < 1) this.#go(line.base);
    else this.#stepLine(Math.min(line.nodes.length, line.at + delta));
  }

  #stepLine(at) {
    this.#s.line.at = at;
    this.#changed();
  }

  #nextMoment() {
    const next = this.#s.review.keyMoments.find((i) => i + 1 > this.#anchor());
    if (next !== undefined) this.#go(next + 1);
  }

  #jumpTo(color, rating) {
    const { game, review } = this.#s;
    const all = review.moves.map((m, i) => (m.rating === rating && game.plies[i].color === color ? i + 1 : 0)).filter(Boolean);
    this.#go(all.find((p) => p > this.#anchor()) ?? all[0]);
  }

  flip() {
    if (!this.#s) return;
    this.#s.orientation = other(this.#s.orientation);
    this.#render();
  }

  #show(tab) {
    this.#s.tab = tab;
    this.#render();
  }

  #tabKey(event, key) {
    const step = { ArrowRight: 1, ArrowLeft: -1 }[event.key];
    if (!step || !this.#s.review) return;
    event.stopPropagation();
    const next = TABS[(TABS.indexOf(key) + step + TABS.length) % TABS.length];
    this.#show(next);
    this.#ui.tabs.querySelector(`#tab-${next}`).focus();
  }

  #key(event) {
    if (!this.#s || event.ctrlKey || event.metaKey || event.altKey || event.target.closest?.('input, textarea, select')) return;
    const actions = {
      ArrowLeft: () => this.#step(-1), ArrowRight: () => this.#step(1),
      ArrowUp: () => this.#go(0), ArrowDown: () => this.#go(this.#s.game.plies.length),
      b: () => this.#toggleBest(), f: () => this.flip(),
    };
    if (!Object.hasOwn(actions, event.key)) return;
    event.preventDefault();
    actions[event.key]();
  }

  /* ---------- Trying other moves ---------- */

  /** Called when the visitor makes a move on the board. */
  play(move) {
    const s = this.#s;
    if (!s?.review) return;
    if (s.retry) {
      this.#tryAnswer(move);
      return;
    }
    if (!s.line) {
      if (s.game.plies[s.ply]?.lan === move.lan) {
        this.#go(s.ply + 1);
        return;
      }
      s.line = { base: s.ply, back: s.ply, nodes: [], at: 0 };
    }
    const { line } = s;
    if (line.nodes[line.at]?.move.lan !== move.lan) {
      line.nodes.splice(line.at, Infinity, { move, after: null });
      line.best = null;
    }
    this.#stepLine(line.at + 1);
  }

  /** Plays out an engine line from the position shown, stopping after `count` of its moves. */
  #follow(moves, count) {
    const s = this.#s;
    s.line ??= { base: s.ply, back: s.ply, nodes: [], at: 0 };
    s.line.best = null;
    s.line.nodes.splice(s.line.at, Infinity, ...moves.map((move) => ({ move, after: null, engine: true })));
    this.#stepLine(s.line.at + count);
  }

  /**
   * The decision "Best move" is about: the one that led to the position shown or, at the start of the
   * game, the first. `before` is the evaluation it was made from, or null while that is not known;
   * `kept` are the tried moves leading up to it.
   */
  #decision() {
    const { line, retry, ply, evals, review } = this.#s;
    if (!review) return { before: null };
    if (!line) {
      const base = retry ? retry.index : Math.max(0, ply - 1);
      return { base, kept: [], before: evals[base] };
    }
    const kept = line.nodes.slice(0, line.at - 1);
    const from = kept.at(-1);
    return { base: line.base, kept, before: from ? (from.firm ? from.after : null) : evals[line.base] };
  }

  /** Shows the engine's choice in place of the move just made, with its follow-up ready to step through, or puts that move back. */
  #toggleBest() {
    const s = this.#s;
    if (s.line?.best) {
      s.line = s.line.best.line;
      this.#changed();
      return;
    }
    const { base, kept, before } = this.#decision();
    if (!before) return;
    const [top] = before.lines;
    const [node, ...rest] = playLine(kept.at(-1)?.move.after ?? fenAt(s.game, base), top.pv.slice(0, 10)).map((move) => ({ move, after: null, engine: true }));
    if (!node) return;
    const played = !s.line && s.game.plies[base].lan === node.move.lan;
    s.retry = null;
    s.line = { base, back: s.line ? s.line.back : s.ply, nodes: [...kept, node, ...rest], at: kept.length + 1, best: { line: s.line } };
    node.after = isOver(node.move.after) ? finished(node.move.after) : { lines: [{ ...top, pv: top.pv.slice(1) }], depth: before.depth };
    this.#explain(node, kept.length);
    if (played) node.text = `This is what was played. ${node.text}`;
    this.#changed();
  }

  /** Rates and describes node `k` of the line from the evaluations either side of it. */
  #explain(node, k) {
    const { line, game, evals, book } = this.#s;
    const { move, after } = node;
    const evaluation = (i) => (i < 0 ? evals[line.base + i + 1] : line.nodes[i].after);
    const [recent, before, prior] = [this.#recent(k), evaluation(k - 1), evaluation(k - 2)];
    const known = !line.best && lookUp(book, move.after);
    node.rated = rateMove({ move, recent, before, after, prior, inBook: Boolean(known), elo: eloOf(game, move.color) });
    node.text = comment({ move, recent, rated: node.rated, before, after, openingName: known?.name });
  }

  /** The moves just before node `k` of the line. */
  #recent(k) {
    const { line, game } = this.#s;
    return recentMoves([...game.plies.slice(0, line.base), ...line.nodes.map((n) => n.move)], line.base + k);
  }

  #retry(i) {
    const s = this.#s;
    s.line = null;
    s.retry = { index: i, phase: 'asking', move: null, note: null };
    this.#changed();
  }

  async #tryAnswer(move) {
    const s = this.#s;
    const { retry } = s;
    if (retry.phase !== 'asking') return;
    const i = retry.index;
    const before = s.evals[i];
    const become = (phase, more = {}) => {
      Object.assign(retry, { phase, ...more });
      this.#render();
    };
    if (move.lan === before.lines[0].pv[0] || move.san.endsWith('#')) {
      become('right', { move });
      return;
    }
    become('checking', { move });
    let after;
    try {
      after = isOver(move.after) ? finished(move.after)
        : await this.#live().search({ startFen: move.after, moves: [], turn: move.after.split(' ')[1] }, QUICK_CHECK);
    } catch (error) {
      if (this.#s === s && s.retry === retry) become('asking', { move: null, note: error.message });
      return;
    }
    if (this.#s !== s || s.retry !== retry) return;
    const { rating } = rateMove({ move, recent: recentMoves(s.game.plies, i), before, after, elo: eloOf(s.game, move.color) });
    if (SOUND.includes(rating)) {
      become('right');
      return;
    }
    become('wrong', {
      note: move.lan === s.game.plies[i].lan ? `${move.san} is the move from the game. Look for something else.`
        : rating === 'good' ? `${move.san} is playable, but there is something better.`
        : `${headline(move.san, rating)} too. Have another go.`,
    });
    setTimeout(() => {
      if (this.#s === s && s.retry === retry && retry.phase === 'wrong') become('asking', { move: null });
    }, 1100);
  }

  /* ---------- The live engine ---------- */

  #live() {
    this.#engine ??= new Engine({ hash: 32 });
    return this.#engine;
  }

  /** Points the live engine at the position on the board, or rests it. */
  async #think() {
    const s = this.#s;
    if (!s.review || s.retry || !(s.line || s.tab === 'engine')) {
      this.#thinking = null;
      s.live = null;
      this.#engine?.stop();
      return;
    }
    const { fen, node } = this.#now();
    const { startFen, plies } = s.game;
    const moves = [...plies.slice(0, this.#base()), ...(s.line?.nodes.slice(0, s.line.at).map((n) => n.move) ?? [])].map((m) => m.lan);
    const key = moves.join(' ');
    if (this.#thinking === key) return;
    this.#thinking = key;
    s.live = null;
    const current = () => this.#s === s && this.#thinking === key;

    try {
      // A move is judged against the position it was played from, so that has to be known first.
      const from = s.line?.nodes[s.line.at - 2];
      if (from && !from.firm && !node.engine) {
        const after = await this.#live().search({ startFen, moves: moves.slice(0, -1), turn: node.move.color }, QUICK_CHECK);
        if (!current()) return;
        Object.assign(from, { after, firm: true });
      }
      if (isOver(fen)) {
        this.#engine?.stop();
        if (node) this.#judge(node, finished(fen), true);
        this.#drawEngine();
        return;
      }
      let drawn = 0;
      const update = (result, final) => {
        const now = performance.now();
        if (!current() || (!final && now - drawn < REDRAW)) return;
        drawn = now;
        s.live = result;
        if (node) this.#judge(node, result, final);
        this.#drawEngine();
      };
      update(await this.#live().search({ startFen, moves, turn: fen.split(' ')[1] }, { ...LIVE, onUpdate: (r) => update(r, false) }), true);
    } catch (error) {
      console.error(error);
      if (!current()) return;
      this.#engine?.quit(); // start afresh next time
      this.#engine = this.#thinking = null;
      if (node) node.text ??= error.message;
      this.#drawBoard();
    }
  }

  /** Takes in the engine's view of the position after a tried move, and rates the move once that is firm. */
  #judge(node, after, final) {
    const firm = final || after.depth >= SETTLED;
    if (node.after && !firm) return; // what is there already is better than a first glance
    Object.assign(node, { after, firm });
    if (firm && !node.engine) {
      const { rated, text } = node;
      this.#explain(node, this.#s.line.nodes.indexOf(node));
      // Reword only when the verdict changes, not with every flicker of the score.
      if (!final && rated?.rating === node.rated.rating) node.text = text;
    }
    this.#drawBoard();
  }

  /* ---------- Drawing ---------- */

  /** What is on the board right now. */
  #now() {
    const { game, ply, line, retry, evals, review } = this.#s;
    if (retry) {
      const { index, move, phase } = retry;
      return move
        ? { fen: move.after, lastMove: move, rating: phase === 'right' ? 'best' : null, evaluation: evals[index] }
        : { fen: fenAt(game, index), lastMove: game.plies[index - 1], evaluation: evals[index] };
    }
    if (line) {
      const node = line.nodes[line.at - 1];
      return { fen: node.move.after, lastMove: node.move, rating: node.rated?.rating, evaluation: node.after, node };
    }
    return { fen: fenAt(game, ply), lastMove: game.plies[ply - 1], rating: review?.moves[ply - 1]?.rating, evaluation: evals[ply] };
  }

  #render() {
    this.#drawBoard();
    this.#drawPlace();
    this.#drawTabs();
    this.#think(); // first, because it clears lines that belong to another position
    this.#drawEngine();
  }

  #drawBoard() {
    const { game, orientation, review, retry } = this.#s;
    const { fen, lastMove, rating, evaluation } = this.#now();
    const clock = (color) => game.plies.slice(0, this.#base()).findLast((p) => p.color === color)?.clock ?? null;
    this.#stage.show({
      fen, lastMove, rating, orientation,
      score: scoreOf(evaluation),
      movable: Boolean(review) && (!retry || retry.phase === 'asking'),
      players: { w: { ...game.white, clock: clock('w') }, b: { ...game.black, clock: clock('b') } },
    });
    const { best } = this.#ui;
    const on = Boolean(this.#s.line?.best);
    best.disabled = !on && !this.#decision().before;
    best.setAttribute('aria-pressed', String(on));
    this.#drawCoach();
  }

  /** Marks the current move on the graph and in the move list. */
  #drawPlace() {
    const { review, tab } = this.#s;
    const { graph, moment, moves } = this.#ui;
    const at = this.#anchor();
    graph.moveTo(at);
    moment.disabled = !review?.keyMoments.some((i) => i + 1 > at);
    moves.querySelector('[aria-current]')?.removeAttribute('aria-current');
    const current = moves.querySelector(`[data-ply="${at}"]`);
    current?.setAttribute('aria-current', 'step');
    if (current && tab === 'moves') scrollWithin(moves, current);
  }

  #drawTabs() {
    const { tab, review } = this.#s;
    for (const key of TABS) {
      const control = this.#ui.tabs.querySelector(`#tab-${key}`);
      const on = key === tab;
      control.setAttribute('aria-selected', String(on));
      control.tabIndex = on ? 0 : -1;
      control.disabled = !review && key !== 'moves';
      this.#ui[key].hidden = !on;
    }
    const current = this.#ui.moves.querySelector('[aria-current]');
    if (tab === 'moves' && current) scrollWithin(this.#ui.moves, current);
  }

  #drawCoach() {
    const s = this.#s;
    const { coach, coachKey } = this.#ui;
    const { title, rating, score, text, extra, actions = [] } = this.#coach();
    const key = JSON.stringify([s.ply, s.line?.at, s.line?.nodes.map((n) => n.move.lan), s.retry?.index, s.retry?.phase, title, rating, text]);
    if (key === coachKey) {
      // Only the score can have changed. Leaving the rest alone keeps a press that is under way on its button.
      if (score !== undefined) coach.querySelector('.chip').replaceWith(chip(score));
      return;
    }
    this.#ui.coachKey = key;
    const focused = [...coach.querySelectorAll('button')].indexOf(document.activeElement);
    coach.setAttribute('aria-live', s.review ? 'polite' : 'off');
    coach.replaceChildren(...[
      el('div', { class: 'coach-head' }, rating && badge(rating), el('strong', {}, title), score !== undefined && chip(score)),
      text && el('p', {}, text),
      extra,
      actions.some(Boolean) && el('div', { class: 'actions' }, actions),
    ].flat().filter(Boolean));
    const shown = coach.querySelector('.line [aria-current]');
    if (shown) shown.parentElement.scrollLeft = shown.offsetLeft - 60;
    const buttons = coach.querySelectorAll('button');
    if (focused >= 0) (buttons[focused] ?? buttons[0])?.focus({ preventScroll: true });
  }

  /** What the coach's card says: { title, rating, score, text, extra, actions }. */
  #coach() {
    const s = this.#s;
    const { game, review, line, retry, ply, progress, error } = s;
    if (error) return { title: 'The analysis stopped', text: error, actions: [button('Try again', () => this.open(s), { class: 'primary' })] };
    if (!review) {
      return {
        title: 'Analysing the game',
        extra: [el('progress', { value: progress.fraction, 'aria-label': 'Analysis progress' }), el('p', { class: 'tally' }, progressText(progress))],
      };
    }
    if (retry) return this.#retryCard();
    if (line) return this.#lineCard();
    if (!ply) return { title: 'The game in brief', text: summary(game, review), actions: [button('Step through', () => this.#go(1), { class: 'quiet' })] };

    const i = ply - 1;
    const { rating } = review.moves[i];
    return {
      title: headline(game.plies[i].san, rating), rating, score: scoreOf(s.evals[ply]), text: comment(contextAt(game, review, i)),
      actions: [ERRORS.has(rating) && button('Retry', () => this.#retry(i), { class: 'quiet' })],
    };
  }

  #retryCard() {
    const { game, evals, retry: { index, phase, move, note } } = this.#s;
    const leave = button('Back to the game', () => this.#go(index + 1), { class: 'quiet' });
    if (phase === 'right') {
      const does = purposes(move, { recent: recentMoves(game.plies, index) }).slice(0, 2);
      const praise = evals[index].lines[0].pv[0] === move.lan ? 'That is the engine’s choice.' : 'That works just as well.';
      return { title: `${move.san} is right`, rating: 'best', text: does.length ? `${praise} It ${inWords(does)}.` : praise, actions: [leave] };
    }
    return {
      title: phase === 'checking' ? `Checking ${move.san}…` : `Find a better move for ${SIDES[game.plies[index].color]}`,
      text: note ?? `The game went ${numbered(game.plies[index])}. Make your move on the board.`,
      actions: [button('Show the answer', () => this.#toggleBest(), { class: 'quiet' }), leave],
    };
  }

  #lineCard() {
    const { line } = this.#s;
    const k = line.at - 1;
    const { move, rated, after, text, engine } = line.nodes[k];
    const expected = () => {
      const does = purposes(move, { recent: this.#recent(k) }).slice(0, 2);
      return does.length ? `The engine expects this next: it ${inWords(does)}.` : 'The engine expects this next.';
    };
    return {
      title: rated ? headline(move.san, rated.rating) : numbered(move),
      rating: rated?.rating,
      score: scoreOf(after) ?? null,
      text: text ?? (engine ? expected() : 'Checking this move…'),
      extra: el('div', { class: 'line' }, line.nodes.map((n, i) => button(
        n.move.color === 'w' || !i ? numbered(n.move) : n.move.san, () => this.#stepLine(i + 1), { 'aria-current': i === k ? 'step' : null },
      ))),
      actions: [button('Back to the game', () => this.#go(line.back), { class: 'quiet' })],
    };
  }

  /** The move that was better than the one just shown, where the coach names one. */
  #better() {
    const { line, retry, review, ply } = this.#s;
    const rated = retry ? null : line ? line.nodes[line.at - 1].rated : review?.moves[ply - 1];
    return IMPROVABLE.has(rated?.rating) ? [rated.best.lan] : [];
  }

  /** Draws the engine's lines, and the arrow on the board: the engine's next move while they are open, otherwise what was better. */
  #drawEngine() {
    const { tab, review, retry, live } = this.#s;
    const { engine: panel, pressed } = this.#ui;
    const { fen, evaluation } = this.#now();
    const open = tab === 'engine' && review;
    const known = evaluation?.lines.length ? evaluation.depth : 0;
    const shown = live && live.depth >= known ? live : evaluation;
    const lines = open && !retry ? shown?.lines.filter((l) => l.pv.length) ?? [] : []; // a retry must not give the answer away
    const arrows = open ? lines.slice(0, 1).map((l) => l.pv[0]) : this.#better();
    this.#stage.point(arrows.map((lan) => ({ from: lan.slice(0, 2), to: lan.slice(2, 4) })));
    if (!open || pressed) return;

    const status = retry ? 'The engine’s lines are hidden while you look for the move.'
      : evaluation?.over ? 'The game is over here.'
      : lines.length ? `Stockfish 19, depth ${shown.depth}. Play any move on the board to test it.` : 'Thinking…';
    const key = JSON.stringify([fen, lines]);
    if (key === this.#ui.engineKey) {
      panel.querySelector('.status').textContent = status;
      return;
    }
    this.#ui.engineKey = key;
    panel.replaceChildren(
      el('p', { class: 'status' }, status),
      el('ol', { class: 'lines' }, lines.map((l) => {
        const moves = playLine(fen, l.pv.slice(0, 10));
        return el('li', {}, chip(l), el('div', { class: 'line' }, moves.map((m, i) => button(
          m.color === 'w' || !i ? numbered(m) : m.san, () => this.#follow(moves, i + 1)))));
      })));
  }
}
