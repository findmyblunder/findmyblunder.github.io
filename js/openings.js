// Opening names and "book" moves, from the lichess-org/chess-openings collection.

let loading;

export function loadBook() {
  loading ??= fetch(new URL('../data/openings.json', import.meta.url)).then((r) => {
    if (!r.ok) throw new Error('The opening book could not be loaded.');
    return r.json();
  });
  loading.catch(() => { loading = undefined; }); // allow another try
  return loading;
}

const keyOf = (fen) => fen.split(' ').slice(0, 3).join(' ');

/**
 * What the book knows about a position: null if it is not in there, otherwise
 * { name, eco }, both null for a position on the way to a named opening.
 */
export function lookUp(book, fen) {
  const entry = book.positions[keyOf(fen)];
  if (entry === undefined) return null;
  const text = book.names[entry]; // "C60 Ruy Lopez"
  return { name: text?.slice(4) ?? null, eco: text?.slice(0, 3) ?? null };
}

/**
 * Finds how far a game follows known theory.
 * @returns {{ depth: number, names: string[], name: string|null, eco: string|null }}
 *   depth is the number of leading half-moves still in book; names[i] is the
 *   opening's name after half-move i + 1.
 */
export function findOpening(book, game) {
  const names = [];
  let latest = { name: null, eco: null };
  for (const ply of game.plies) {
    const found = lookUp(book, ply.after);
    if (!found) break;
    if (found.name) latest = found;
    names.push(latest.name);
  }
  return { depth: names.length, names, ...latest };
}
