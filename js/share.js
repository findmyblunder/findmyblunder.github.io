// Links that hold a whole game, so that a review can be opened in another browser.
// The game is in the part of the address after the #, which browsers never send to a server.

import { Chess } from '../lib/chessjs/chess.js';
import { DEPTHS } from './evaluate.js';
import { parsePgn } from './pgn.js';

const LONGEST = 8000; // characters; a game of 300 moves needs about 1,000
const TAGS = ['Date', 'Result', 'Event', 'TimeControl', 'Termination', 'FEN'];
const DAMAGED = 'This review link is incomplete or damaged. Ask for it to be sent again.';

/** Every legal move, in an order that depends on nothing but the position. A move's place in it fits in one byte. */
const legalMoves = (chess) => chess.moves({ verbose: true }).sort((a, b) => (a.lan < b.lan ? -1 : 1));

/** Four letters or digits that show whether a link arrived whole. */
function checksum(text) {
  let sum = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) sum = Math.imul(sum ^ text.charCodeAt(i), 0x01000193);
  return (sum >>> 0).toString(36).padStart(4, '0').slice(-4);
}

/** The address part that opens this game, analysed at `level` and seen from `orientation`. */
export function shareHash({ game, level, orientation }) {
  const { white, black, headers, startFen, plies, result } = game;
  const tags = { ...headers, Result: result, FEN: headers.FEN && startFen };
  const details = [level, orientation, white.name, white.rating, black.name, black.rating, ...TAGS.map((tag) => tags[tag]?.slice(0, 100) || 0)];
  const moves = plies.map((ply) => legalMoves(new Chess(ply.before)).findIndex((move) => move.lan === ply.lan));
  const bytes = [...new TextEncoder().encode(JSON.stringify(details)), 0, ...moves];
  const code = btoa(bytes.map((byte) => String.fromCharCode(byte)).join('')).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  return `#game-${code}${checksum(code)}`;
}

/** Reads such an address part back: { game, level, orientation }, or null if it is not one. Throws if it is damaged. */
export function readShareHash(hash) {
  if (!hash.startsWith('#game-')) return null;
  try {
    const code = hash.slice(6, -4);
    if (hash.length > LONGEST || checksum(code) !== hash.slice(-4)) throw new Error('not whole');
    const bytes = Uint8Array.from(atob(code.replace(/-/g, '+').replace(/_/g, '/')), (char) => char.charCodeAt(0));
    const end = bytes.indexOf(0);
    const [level, orientation, white, whiteElo, black, blackElo, ...rest] = JSON.parse(new TextDecoder().decode(bytes.slice(0, end)));
    const headers = { White: white, Black: black, WhiteElo: whiteElo, BlackElo: blackElo, ...Object.fromEntries(TAGS.map((tag, i) => [tag, rest[i]])) };
    const chess = headers.FEN ? new Chess(headers.FEN) : new Chess();
    const moves = [...bytes.slice(end + 1)].map((place) => chess.move(legalMoves(chess)[place].san).san);
    const tags = Object.entries(headers).filter(([, value]) => value).map(([tag, value]) => `[${tag} "${String(value).replace(/(["\\])/g, '\\$1')}"]`);
    return {
      game: parsePgn(`${tags.join('\n')}\n\n${moves.join(' ')}`),
      level: Object.hasOwn(DEPTHS, level) ? level : 'standard',
      orientation: orientation === 'b' ? 'b' : 'w',
    };
  } catch {
    throw new Error(DAMAGED);
  }
}
