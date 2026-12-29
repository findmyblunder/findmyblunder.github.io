// Explains moves in plain English. Every claim is checked against the board or
// the engine's line first; when nothing specific can be verified, the coach
// falls back to what the evaluation says.

import { playLine, recentMoves } from './pgn.js';
import * as t from './tactics.js';
import { chanceFor, formatScore, scoreOf } from './score.js';

const NAMES = { p: 'pawn', n: 'knight', b: 'bishop', r: 'rook', q: 'queen', k: 'king' };
const SIDES = { w: 'White', b: 'Black' };
const NUMBERS = ['no', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight'];
const VERBS = {
  win: ['wins', 'winning'], take: ['takes', 'taking'], trade: ['trades', 'trading'], fork: ['forks', 'forking'],
  pin: ['pins', 'pinning'], skewer: ['skewers', 'skewering'], uncover: ['uncovers', 'uncovering'],
  threaten: ['threatens', 'threatening'], attack: ['attacks', 'attacking'], trap: ['traps', 'trapping'],
  move: ['moves', 'moving'], protect: ['protects', 'protecting'], castle: ['castles', 'castling'],
  develop: ['develops', 'developing'], claim: ['claims', 'claiming'], push: ['pushes', 'pushing'],
  put: ['puts', 'putting'], bring: ['brings', 'bringing'], promote: ['promotes', 'promoting'],
  give: ['gives', 'giving'], get: ['gets', 'getting'],
};

const nameAt = (board, sq) => NAMES[t.kind(board[sq])];
const theAt = (board, sq) => `the ${nameAt(board, sq)} on ${t.squareName(sq)}`;
const list = (items) => (items.length < 2 ? items[0] ?? '' : `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`);
const capital = (s) => s.charAt(0).toUpperCase() + s.slice(1);

/** Plays a line until the captures die down and tallies what each side lost. */
function settle(fen, lans, limit = 8) {
  const moves = playLine(fen, lans.slice(0, limit + 4));
  // Never stop halfway through an exchange.
  let end = moves.length;
  while (end > 1) {
    const last = moves[end - 1];
    const open = last.captured && t.exchange(t.readBoard(last.after), t.squareIndex(last.to), t.other(last.color)) > 0;
    if (end <= limit && !open) break;
    end--;
  }
  const taken = { w: [], b: [] }; // pieces taken *by* each side
  for (const m of moves.slice(0, end)) {
    if (m.captured) taken[m.color].push(m.captured);
    if (m.promotion) taken[m.color].push('promotion');
  }
  return taken;
}

const pieceValue = (k) => (k === 'promotion' ? 8 : t.VALUE[k]);
const total = (pieces) => pieces.reduce((sum, k) => sum + pieceValue(k), 0);

/** Names a material swing, such as "a knight" or "the exchange", or null when it is too muddled to name. */
function nameSwing(won, given) {
  const minor = (k) => k === 'n' || k === 'b';
  const left = [...won];
  const right = [];
  for (const g of given) {
    const i = left.includes(g) ? left.indexOf(g) : left.findIndex((w) => minor(w) && minor(g));
    if (i >= 0) left.splice(i, 1);
    else right.push(g);
  }
  const pawns = right.filter((k) => k === 'p').length;
  const pieces = right.filter((k) => k !== 'p');
  const pawnText = pawns === 1 ? 'a pawn' : `${NUMBERS[pawns]} pawns`;
  if (left.every((k) => k === 'p') && left.length && !right.length) return left.length === 1 ? 'a pawn' : `${NUMBERS[left.length]} pawns`;
  if (left.length !== 1 || left[0] === 'promotion') return null;
  const [main] = left;
  const mainText = main === 'q' ? 'the queen' : `a ${NAMES[main]}`;
  if (!right.length) return mainText;
  if (main === 'r' && pieces.length === 1 && 'nb'.includes(pieces[0]) && pawns <= 1) return 'the exchange';
  if (!pieces.length && pawns < pieceValue(main)) return `${mainText} for ${pawnText}`;
  if (pieces.length === 1 && !pawns && pieceValue(pieces[0]) < pieceValue(main)) return `${mainText} for a ${NAMES[pieces[0]]}`;
  return null;
}

const fact = (verb, rest) => ({ verb, rest });
const says = ({ verb, rest }) => `${VERBS[verb][0]}${rest ? ` ${rest}` : ''}`;
const doing = ({ verb, rest }) => `${VERBS[verb][1]}${rest ? ` ${rest}` : ''}`;

/**
 * What a move does, most important first, as verb phrases.
 * @param {object} move A chess.js move (needs before/after positions).
 * @param {{ recent?: object[], line?: string[] }} context The moves just before it, and the engine's continuation.
 */
export function purposes(move, { recent = [], line = [] } = {}) {
  const before = t.readBoard(move.before);
  const after = t.readBoard(move.after);
  const me = move.color;
  const enemy = t.other(me);
  const from = t.squareIndex(move.from);
  const to = t.squareIndex(move.to);
  const number = Number(move.before.split(' ')[5]);
  const out = [];

  if (move.promotion) out.push(fact('promote', `to a ${NAMES[move.promotion]}`));

  if (move.captured) {
    const risk = t.exchange(after, to, enemy);
    const net = t.VALUE[move.captured] - risk;
    const taken = settle(move.before, [move.lan, ...line]);
    const profit = total(taken[me]) - total(taken[enemy]);
    const target = `the ${NAMES[move.captured]} on ${move.to}`;
    if (t.takesBack(move, recent)) out.push(fact('take', `back on ${move.to}`));
    else if (net >= 2 && profit >= 2) {
      if (move.captured === 'r' && risk === 3) out.push(fact('win', 'the exchange'));
      else out.push(fact('win', `${target}${before[to] && !t.isDefended(before, to) ? ', which nothing was defending' : ''}`));
    } else if (risk && move.captured === move.piece && move.piece !== 'p') out.push(fact('trade', `${NAMES[move.piece]}s`));
    else if (risk && net === 0 && move.piece !== 'p') out.push(fact('trade', `a ${NAMES[move.piece]} for a ${NAMES[move.captured]}`));
    else out.push(fact('take', target));
  }

  const forked = t.fork(after, move);
  if (forked) out.push(fact('fork', `the ${list(forked.map((sq) => nameAt(after, sq)))}`));
  const pin = !forked && t.newPin(before, after, move);
  if (pin) out.push(fact('pin', `${theAt(after, pin.front)} to the ${nameAt(after, pin.back)}`));
  const skewer = !forked && !pin && t.newSkewer(before, after, move);
  if (skewer) out.push(fact('skewer', `the ${nameAt(after, skewer.front)} and ${nameAt(after, skewer.back)}`));
  const reveal = !forked && !pin && !skewer && t.discovered(before, after, move);
  if (reveal) {
    out.push(t.kind(after[reveal.target]) === 'k'
      ? fact('give', `discovered check from the ${nameAt(after, reveal.by)}`)
      : fact('uncover', `an attack on ${theAt(after, reveal.target)}`));
  }

  if (!forked) {
    const [threat] = t.newThreats(before, after, move);
    const mate = !threat && t.mateThreat(move.after);
    if (threat && threat.sq !== reveal?.target) {
      out.push(t.isCornered(after, threat.sq)
        ? fact('attack', `${theAt(after, threat.sq)}, which has no safe square`)
        : fact(t.kind(threat.piece) === 'q' ? 'attack' : 'threaten', theAt(after, threat.sq)));
    } else if (mate) out.push(fact('threaten', mate));
  }

  // Taking the attacker, or taking back, needs no further explanation.
  const [saved] = t.rescued(before, after, move).filter((h) => h.by !== to && !(move.captured && h.sq === from));
  if (saved) {
    out.push(saved.sq === from
      ? fact('move', `the ${NAMES[move.piece]} out of danger`)
      : fact('protect', theAt(before, saved.sq)));
  }

  if (move.san.startsWith('O-O')) out.push(fact('castle', 'to get the king safe and the rook into play'));
  const homeRank = me === 'w' ? '1' : '8';
  if (number <= 15 && move.from[1] === homeRank && 'nb'.includes(move.piece) && ('bg'.includes(move.from[0]) || 'cf'.includes(move.from[0])) && !move.captured) {
    out.push(fact('develop', 'a piece'));
  }
  if (number <= 10 && move.piece === 'p' && ['c4', 'd4', 'e4', 'c5', 'd5', 'e5'].includes(move.to) && !move.captured) {
    out.push(fact('claim', 'space in the centre'));
  }
  const file = Array.from({ length: 8 }, (_, r) => after[r * 8 + (to & 7)]);
  if (move.piece === 'r' && !move.captured && (from & 7) !== (to & 7) && !file.some((p) => p && t.kind(p) === 'p')) {
    out.push(fact('put', `the rook on the open ${move.to[0]}-file`));
  }
  if (move.piece === 'p' && isPassed(after, to) && (me === 'w' ? to < 32 : to > 31)) out.push(fact('push', 'the passed pawn'));
  if (move.piece === 'k' && t.pieceCount(after) <= 4 && !t.inCheck(before, me) && centrality(to) > centrality(from)) {
    out.push(fact('bring', 'the king into the game'));
  }
  if (!out.length && move.san.endsWith('+')) out.push(fact('give', 'check'));
  return out;
}

const centrality = (sq) => -Math.max(Math.abs((sq & 7) - 3.5), Math.abs((sq >> 3) - 3.5));

function isPassed(board, sq) {
  const me = t.colorOf(board[sq]);
  const ahead = me === 'w' ? -1 : 1;
  for (let r = (sq >> 3) + ahead; r >= 0 && r < 8; r += ahead) {
    for (const f of [(sq & 7) - 1, sq & 7, (sq & 7) + 1]) {
      const p = f >= 0 && f < 8 ? board[r * 8 + f] : null;
      if (p && t.kind(p) === 'p' && t.colorOf(p) !== me) return false;
    }
  }
  return true;
}

/** "White is clearly better", and so on. */
function standing(score) {
  if (score.over) return score.winner ? `${SIDES[score.winner]} has won` : 'the game is drawn';
  if (score.mate !== undefined) return `${SIDES[score.mate > 0 ? 'w' : 'b']} has a forced mate`;
  const side = SIDES[score.cp > 0 ? 'w' : 'b'];
  const size = Math.abs(score.cp);
  if (size < 50) return 'the game is level';
  if (size < 150) return `${side} is slightly better`;
  if (size < 350) return `${side} is clearly better`;
  return `${side} is winning`;
}

const HEADLINES = {
  brilliant: 'is brilliant', great: 'is a great move', best: 'is the best move', excellent: 'is excellent', good: 'is a good move',
  book: 'is a book move', forced: 'is forced', tricky: 'is tricky', inaccuracy: 'is an inaccuracy', mistake: 'is a mistake',
  miss: 'is a miss', blunder: 'is a blunder',
};
export const headline = (san, rating) => `${san} ${HEADLINES[rating]}`;

/** Gathers what the coach needs to know about half-move `i` of a reviewed game. */
export function contextAt(game, review, i) {
  return {
    move: game.plies[i],
    recent: recentMoves(game.plies, i),
    previousRating: review.moves[i - 1]?.rating,
    rated: review.moves[i],
    before: review.evals[i],
    after: review.evals[i + 1],
    openingName: review.opening.names[i],
    accepted: review.accepted[i],
  };
}

/** Joins purposes into a phrase, such as "forks the king and rook and gives check". */
export const inWords = (facts) => {
  const [first, ...rest] = facts.map(says);
  return first?.includes(',') && rest.length ? `${first}, and ${list(rest)}` : list([first, ...rest].filter(Boolean));
};

const isError = (rating) => ['inaccuracy', 'mistake', 'blunder', 'miss'].includes(rating);
const sentence = (facts) => (facts.length ? `${capital(inWords(facts))}.` : '');
const mateFor = (score, color) => (score.mate && (score.mate > 0) === (color === 'w') ? Math.abs(score.mate) : 0);

/** The coach's comment on one move. See contextAt for the fields it takes. */
export function comment(ctx) {
  const { move, recent, rated: { rating, best }, after } = ctx;
  const join = (...parts) => parts.filter(Boolean).join(' ');

  if (move.san.endsWith('#')) return 'Checkmate.';
  if (rating === 'book') return ctx.openingName ? `${ctx.openingName}.` : 'A well-known opening move.';
  if (rating === 'forced') return 'The only legal move.';
  if (isError(rating)) return join(whatWentWrong(ctx), whatWasBetter(ctx));
  if (rating === 'brilliant') return aboutSacrifice(ctx);

  const told = sentence(purposes(move, { recent, line: after.lines[0]?.pv }).slice(0, 2));
  if (rating === 'great') return join(told, aboutOnlyMove(ctx));
  if (rating === 'tricky') {
    const { offer } = ctx.rated;
    const lead = offer ? `Offers ${theAt(t.readBoard(move.after), offer.sq)}.` : told;
    return join(lead, `Not the engine’s choice, but it sets ${SIDES[t.other(move.color)]} a real problem.`);
  }
  const score = scoreOf(after);
  const mate = mateFor(score, move.color);
  if (mate) return join(told, `Forces mate in ${mate}.`);
  if (rating === 'good') return join(told, `${best.san} was a little stronger.`);
  if (told) return told;
  const chance = chanceFor(score, move.color);
  if (chance >= 0.9) return 'Stays in full control.';
  if (chance >= 0.6) return 'Keeps the advantage.';
  if (chance >= 0.4) return 'Keeps the game level.';
  return rating === 'best' ? 'The toughest defence in a difficult position.' : 'Keeps fighting in a difficult position.';
}

function aboutOnlyMove({ move, rated: { second }, after }) {
  const chance = chanceFor(scoreOf(after), move.color);
  if (chanceFor(second.score, move.color) >= 0.6) {
    return `By far the strongest move: ${second.san}, the next best, would leave ${formatScore(second.score)} instead of ${formatScore(scoreOf(after))}.`;
  }
  const what = chance >= 0.9 ? 'keeps the win'
    : chance >= 0.65 ? 'keeps a clear advantage'
    : chance >= 0.55 ? 'keeps an edge'
    : 'holds the balance';
  return `The only move that ${what}: after ${second.san}, the next best, ${standing(second.score)}.`;
}

function aboutSacrifice({ move, rated: { offer }, after, accepted }) {
  const what = `Offers ${theAt(t.readBoard(move.after), offer.sq)}.`;
  const [capture, reply] = accepted ? playLine(move.after, [accepted.capture, accepted.pv[0]]) : [];
  if (!reply) return `${what} ${capital(standing(scoreOf(after)))}, whether or not it is taken.`;
  const me = SIDES[move.color];
  if (reply.san.endsWith('#')) return `${what} If ${capture.san}, ${reply.san} ends the game.`;
  const how = standing(accepted);
  return `${what} If ${capture.san}, ${me} plays ${reply.san}${how.startsWith(me) ? ` and${how.slice(me.length)}` : `, and ${how}`}.`;
}

function whatWentWrong(ctx) {
  const { move, recent, previousRating, rated: { rating, best } } = ctx;
  const me = move.color;
  const enemy = t.other(me);
  const before = t.readBoard(move.before);
  const after = t.readBoard(move.after);
  const was = scoreOf(ctx.before);
  const now = scoreOf(ctx.after);

  if (now.over) return 'This ends the game in a draw.';
  const line = ctx.after.lines[0].pv;
  const [reply] = playLine(move.after, line);

  if (mateFor(now, enemy)) {
    const n = mateFor(now, enemy);
    return n === 1 ? `This allows ${reply.san}.` : `This allows mate in ${n}, starting with ${reply.san}.`;
  }
  if (mateFor(was, me)) {
    const n = mateFor(was, me);
    return n === 1 ? `${best.san} was checkmate.` : `There was a forced mate in ${n}, starting with ${best.san}.`;
  }

  const played = settle(move.before, [move.lan, ...line]);
  const ideal = settle(move.before, ctx.before.lines[0].pv);
  const net = (taken) => total(taken[me]) - total(taken[enemy]);
  const cost = nameSwing(played[enemy], played[me]);

  if (rating === 'miss' && net(played) >= -1) {
    return isError(previousRating) ? `This lets ${SIDES[enemy]} off the hook.` : 'This lets a big chance go.';
  }

  if (net(played) <= -1 && net(ideal) - net(played) >= 1) {
    // Is something simply left where it can be taken?
    const sq = t.squareIndex(reply.to);
    const gain = reply.captured && after[sq] ? t.exchange(after, sq, enemy) : 0;
    const paid = reply.to === move.to && move.captured ? t.VALUE[move.captured] : 0;
    if (gain - paid >= 1 && gain >= -net(played) - 1) {
      const loose = !t.isDefended(after, sq);
      const name = nameAt(after, sq);
      const prize = [`a ${name}`, `the ${name}`].includes(cost) ? 'it' : cost ?? 'material';
      if (reply.to === move.to) return `The ${name} is ${loose ? 'undefended' : 'not safe'} on ${reply.to}: ${reply.san} wins ${prize}.`;
      if (t.exchange(before, sq, enemy) > 0) return `${capital(theAt(after, sq))} was already under attack, and this leaves it to ${reply.san}.`;
      const guarded = t.attackers(before, sq, me).includes(t.squareIndex(move.from));
      if (guarded) return `This stops protecting ${theAt(after, sq)}, and ${reply.san} wins ${prize}.`;
      return `This leaves ${theAt(after, sq)} ${loose ? 'undefended' : 'open to attack'}: ${reply.san} wins ${prize}.`;
    }
    const idea = purposes(reply, { recent: [...recent, move], line: line.slice(1) })
      .find((f) => ['fork', 'pin', 'skewer', 'uncover', 'attack', 'threaten'].includes(f.verb));
    if (idea) return `This allows ${reply.san}, ${doing(idea)}.${cost ? ` ${SIDES[enemy]} ends up winning ${cost}.` : ''}`;
    return cost ? `After ${reply.san}, ${SIDES[enemy]} wins ${cost}.` : `After ${reply.san}, ${SIDES[enemy]} comes out ahead in material.`;
  }

  // Nothing concrete was lost, so say what happened to the position.
  const change = `${formatScore(was)} to ${formatScore(now)}`;
  const [had, has] = [chanceFor(was, me), chanceFor(now, me)];
  if (has >= 0.55) {
    const share = had - 0.5 > 2 * (has - 0.5) ? 'most' : 'part';
    return `${capital(standing(now)).replace(' is ', ' is still ')}, but gives back ${share} of the advantage: ${change}.`;
  }
  if (has >= 0.45) return had >= 0.6 ? `This lets the advantage slip: ${change}.` : `This gives up some ground: ${change}.`;
  if (had >= 0.45) return `${SIDES[enemy]} ${has >= 0.4 ? 'gets the edge' : 'takes over'} after ${reply.san}: ${change}.`;
  if (had >= 0.3) return `This adds to ${SIDES[enemy]}’s advantage: ${change}.`;
  return `This makes a difficult position harder: ${change}.`;
}

function whatWasBetter({ move, recent, previousRating, rated: { best, rating }, before }) {
  // The missed mate has already been named.
  if (mateFor(scoreOf(before), move.color)) return '';
  const line = before.lines[0].pv;
  const [ideal] = playLine(move.before, line);
  const does = purposes(ideal, { recent, line: line.slice(1) }).slice(0, 2);
  const lead = `${best.san} was ${rating === 'miss' && isError(previousRating) ? `the way to punish ${recent.at(-1).san}` : 'better'}`;
  return does.length ? `${lead}: it ${inWords(does)}.` : `${lead}.`;
}

/** " by resignation", " on time" and so on, when the PGN says. */
function howItEnded(game) {
  if (game.ending) return ` by ${game.ending}`;
  const text = game.headers.Termination ?? '';
  if (/^time forfeit$/i.test(text)) return ' on time';
  return text.match(/\b(?:won|drawn)( (?:by|on) [\w ]+)$/)?.[1] ?? '';
}

/** One or two sentences on the game as a whole. */
export function summary(game, review) {
  const winner = game.result === '1-0' ? 'w' : game.result === '0-1' ? 'b' : null;
  const count = Math.ceil(game.plies.length / 2);
  const moves = `${count} move${count === 1 ? '' : 's'}`;
  const outcome = winner ? `${SIDES[winner]} won${howItEnded(game)} in ${moves}.`
    : game.result === '1/2-1/2' ? `Drawn${howItEnded(game)} after ${moves}.`
    : `${capital(moves)} played, with no result recorded.`;
  if (review.turningPoint === null) {
    const winning = (i) => winner && chanceFor(scoreOf(review.evals.at(i)), winner) > 0.75;
    const story = !winning(-1) ? 'Neither side made a serious mistake.'
      : winning(0) ? `${SIDES[winner]} was winning from the start.` // possible in a game from a set position
      : 'No single move decided it: the advantage grew step by step.';
    return `${outcome} ${story}`;
  }
  const ply = game.plies[review.turningPoint];
  const label = `${ply.number}${ply.color === 'w' ? '.' : '…'}${ply.san}`;
  const left = standing(scoreOf(review.evals[review.turningPoint + 1])).replace(' is ', ' ').replace(' has ', ' with ');
  return `${outcome} The biggest swing was ${label}, which left ${left}.`;
}
