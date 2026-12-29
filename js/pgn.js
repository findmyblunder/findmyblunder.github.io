// Reads PGN text into the game object the rest of the site works with.

import { Chess, DEFAULT_POSITION } from '../lib/chessjs/chess.js';

const RESULTS = { '1-0': '1-0', '0-1': '0-1', '1/2-1/2': '1/2-1/2', '½-½': '1/2-1/2', '*': '*' };
const MOVE = /^(?:[KQRBN]?[a-h]?[1-8]?[x-]?[a-h][1-8](?:=?[QRBN])?|O-O(?:-O)?)[+#]*$/i;
const FIGURINES = { '♔': 'K', '♕': 'Q', '♖': 'R', '♗': 'B', '♘': 'N', '♚': 'K', '♛': 'Q', '♜': 'R', '♝': 'B', '♞': 'N', '♙': '', '♟': '' };

/** Splits a file that may hold several games into one string per game. */
export function splitPgn(text) {
  const clean = text.replace(/\r\n?/g, '\n').replace(/^\uFEFF/, '').trim();
  if (!clean) return [];
  // A header line that follows move text starts a new game.
  const games = [[]];
  let sawMoves = false;
  for (const line of clean.split('\n')) {
    const isHeader = /^\s*\[\w+\s+"/.test(line);
    if (isHeader && sawMoves) {
      games.push([]);
      sawMoves = false;
    }
    if (!isHeader && line.trim()) sawMoves = true;
    games.at(-1).push(line);
  }
  return games.map((lines) => lines.join('\n').trim()).filter(Boolean);
}

export function readHeaders(pgn) {
  const headers = {};
  for (const [, key, value] of pgn.matchAll(/^[^\S\n]*\[(\w+)\s+"((?:[^"\\]|\\.)*)"\]/gm)) {
    headers[key] = value.replace(/\\(.)/g, '$1');
  }
  return headers;
}

/** Yields the main line's words and comments, skipping side lines and annotations. */
function* mainLine(body) {
  let depth = 0;
  for (const [token, comment] of body.matchAll(/\{([^}]*)(?:\}|$)|;[^\n]*|\$\d+|[()]|[^\s(){};]+/g)) {
    if (token === '(') depth++;
    else if (token === ')') depth = Math.max(0, depth - 1);
    else if (depth || token[0] === ';' || token[0] === '$') continue;
    else if (token[0] === '{') yield { comment };
    else yield { word: token };
  }
}

const readClock = (comment) => {
  const m = comment.match(/\[%clk\s+(?:(\d+):)?(\d+):(\d+(?:\.\d+)?)\]/);
  return m ? Number(m[1] ?? 0) * 3600 + Number(m[2]) * 60 + Number(m[3]) : null;
};

/**
 * Parses one game. Throws an Error with a message fit to show the visitor.
 */
export function parsePgn(pgn) {
  const headers = readHeaders(pgn);
  const variant = headers.Variant?.toLowerCase();
  if (variant && !['standard', 'from position', 'chess'].includes(variant)) {
    throw new Error(`Only standard chess can be reviewed, and this game’s variant is ${headers.Variant}.`);
  }

  let chess;
  try {
    chess = new Chess(headers.FEN || DEFAULT_POSITION);
  } catch {
    throw new Error('The starting position in this PGN is not valid.');
  }
  const startFen = chess.fen();
  const plies = [];
  let result = Object.hasOwn(RESULTS, headers.Result) ? RESULTS[headers.Result] : '*';

  const body = pgn.replace(/^[^\S\n]*\[\w+\s+"(?:[^"\\]|\\.)*"\][^\S\n]*$/gm, '');
  for (const { word, comment } of mainLine(body)) {
    if (comment !== undefined) {
      const clock = readClock(comment);
      if (clock !== null && plies.length) plies.at(-1).clock = clock;
      continue;
    }
    if (Object.hasOwn(RESULTS, word)) {
      if (word !== '*') result = RESULTS[word];
      break;
    }
    const san = word
      .replace(/^\d+\.*(?=\D|$)/, '') // "12.", "12...", "12.e4"; but leaves "0-0" to the next step
      .replace(/^\.+/, '')
      .replace(/[♔-♟]/g, (c) => FIGURINES[c])
      .replace(/[!?]+$/, '');
    const text = /^[0O]-[0O](-[0O])?[+#]?$/.test(word) ? word.replace(/0/g, 'O') : san;
    if (!/[a-hO]/.test(text) || text === 'e.p.') continue;
    if (!plies.length && !MOVE.test(text)) continue; // words before the first move

    let move;
    try {
      move = chess.move(text, { strict: false });
    } catch {
      const side = chess.turn() === 'w' ? '.' : '…';
      throw new Error(`Move ${chess.moveNumber()}${side} “${text.slice(0, 12)}” is not a legal move here. Check the PGN and try again.`);
    }
    plies.push({
      color: move.color,
      number: Number(move.before.split(' ')[5]),
      san: move.san,
      lan: move.lan, // engine notation, such as e2e4
      from: move.from,
      to: move.to,
      piece: move.piece,
      captured: move.captured ?? null,
      promotion: move.promotion ?? null,
      before: move.before,
      after: move.after,
      clock: null,
    });
  }
  if (!plies.length) throw new Error('No moves found. Paste a full move list, such as 1. e4 e5 2. Nf3 Nc6.');

  const ending = chess.isCheckmate() ? 'checkmate'
    : chess.isStalemate() ? 'stalemate'
    : chess.isInsufficientMaterial() ? 'insufficient material'
    : chess.isThreefoldRepetition() ? 'repetition'
    : chess.isDrawByFiftyMoves() ? 'the fifty-move rule'
    : null;
  if (ending === 'checkmate') result = plies.at(-1).color === 'w' ? '1-0' : '0-1';
  else if (ending === 'stalemate') result = '1/2-1/2';

  const player = (side) => ({
    name: headers[side]?.replace(/^\?+$/, '') || side,
    rating: Number.parseInt(headers[`${side}Elo`], 10) || null,
  });
  return { headers, startFen, plies, result, ending, white: player('White'), black: player('Black'), pgn };
}

/** Plays moves in engine notation from a position; stops quietly at anything unplayable. */
export function playLine(fen, lans) {
  const chess = new Chess(fen);
  const moves = [];
  for (const lan of lans) {
    try {
      moves.push(chess.move({ from: lan.slice(0, 2), to: lan.slice(2, 4), promotion: lan[4] }));
    } catch {
      break;
    }
  }
  return moves;
}

/** The position after `ply` half-moves (0 = start). */
export const fenAt = (game, ply) => (ply === 0 ? game.startFen : game.plies[ply - 1].after);
export const turnAt = (game, ply) => fenAt(game, ply).split(' ')[1];

/** The last few moves before index `i`: enough to tell whether a capture takes back. */
export const recentMoves = (moves, i) => moves.slice(Math.max(0, i - 3), i);
