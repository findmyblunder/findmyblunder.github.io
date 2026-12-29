// Fetches a player's recent games. Both sites offer free public APIs that a
// browser may call directly, so no server or key is needed.

const CHESSCOM = 'https://api.chess.com/pub/player';
const LICHESS = 'https://lichess.org';
const PAGE = 20;

export const SITES = {
  chesscom: { label: 'Chess.com', feed: chesscomFeed, note: 'Chess.com can take a while to list a game that has just ended. Its PGN works straight away.' },
  lichess: { label: 'Lichess', feed: lichessFeed },
};

async function request(url, options, site) {
  let response;
  try {
    response = await fetch(url, options);
  } catch {
    throw new Error(`Could not reach ${site}. Check your connection and try again.`);
  }
  if (response.status === 404) throw Object.assign(new Error('Not found'), { missing: true });
  if (response.status === 429) throw new Error(`${site} is limiting requests right now. Wait a minute and try again.`);
  if (!response.ok) throw new Error(`${site} answered with an error (${response.status}). Try again shortly.`);
  return response;
}

/** The player's name in what was typed, which may be a name, @name or the address of a profile. Null if it cannot be one. */
export function readName(text) {
  const name = text.trim()
    .replace(/^(?:https?:\/\/)?(?:www\.)?(?:chess\.com\/(?:[a-z-]+\/)?member|lichess\.org\/@)\//i, '')
    .replace(/^@/, '').replace(/[/?#].*$/, '');
  return /^[\w-]{2,30}$/.test(name) ? name : null;
}

const capital = (s) => s.charAt(0).toUpperCase() + s.slice(1);

/**
 * A feed hands out games newest first, a page at a time:
 * `next()` resolves to { games, more }.
 */
function chesscomFeed(username) {
  const user = username.toLowerCase();
  let months = null;
  let waiting = [];
  return {
    async next() {
      try {
        months ??= (await (await request(`${CHESSCOM}/${encodeURIComponent(user)}/games/archives`, {}, 'Chess.com')).json()).archives;
      } catch (error) {
        throw error.missing ? new Error(`Chess.com has no player called “${username}”.`) : error;
      }
      while (waiting.length < PAGE && months.length) {
        const { games } = await (await request(months.at(-1), {}, 'Chess.com')).json();
        months.pop(); // only once it has arrived, so a failed month can be asked for again
        waiting.push(...games.filter((g) => g.rules === 'chess' && g.pgn).reverse().map(fromChesscom));
      }
      const games = waiting.slice(0, PAGE);
      waiting = waiting.slice(PAGE);
      return { games, more: waiting.length > 0 || months.length > 0 };
    },
  };
}

function fromChesscom(g) {
  const drawn = !['white', 'black'].some((side) => g[side].result === 'win');
  return {
    pgn: g.pgn,
    white: { name: g.white.username, rating: g.white.rating },
    black: { name: g.black.username, rating: g.black.rating },
    result: drawn ? '1/2-1/2' : g.white.result === 'win' ? '1-0' : '0-1',
    speed: capital(g.time_class),
    date: new Date(g.end_time * 1000),
  };
}

function lichessFeed(username) {
  let until = '';
  return {
    async next() {
      const query = new URLSearchParams({ max: PAGE, pgnInJson: 'true', clocks: 'true', perfType: 'ultraBullet,bullet,blitz,rapid,classical,correspondence', ...(until && { until }) });
      let text;
      try {
        const response = await request(`${LICHESS}/api/games/user/${encodeURIComponent(username)}?${query}`, { headers: { Accept: 'application/x-ndjson' } }, 'Lichess');
        text = await response.text();
      } catch (error) {
        throw error.missing ? new Error(`Lichess has no player called “${username}”.`) : error;
      }
      const rows = text.trim().split('\n').filter(Boolean).map((row) => JSON.parse(row));
      if (rows.length) until = String(rows.at(-1).createdAt - 1);
      return { games: rows.filter((g) => g.moves).map(fromLichess), more: rows.length === PAGE };
    },
  };
}

function fromLichess(g) {
  const player = (side) => {
    const p = g.players[side];
    return { name: p.user?.name ?? (p.aiLevel ? `Stockfish level ${p.aiLevel}` : 'Anonymous'), rating: p.rating ?? null };
  };
  return {
    pgn: g.pgn,
    white: player('white'),
    black: player('black'),
    result: g.winner ? (g.winner === 'white' ? '1-0' : '0-1') : '1/2-1/2',
    speed: capital(g.speed),
    date: new Date(g.lastMoveAt),
  };
}

/** Turns pasted text into PGN: usually it already is, but a Lichess link also works. */
export async function resolvePasted(text) {
  const link = text.trim().match(/^(?:https?:\/\/)?(?:www\.)?(lichess\.org|chess\.com)\/(\S+)$/i);
  if (!link) return text;
  if (link[1].toLowerCase() === 'chess.com') {
    throw new Error('Chess.com links do not include the moves. Use the Chess.com tab to find the game by username, or paste its PGN.');
  }
  const id = link[2].match(/^(?:game\/export\/)?([A-Za-z0-9]{8})/)?.[1];
  if (!id) throw new Error('That Lichess link does not point to a game.');
  try {
    const response = await request(`${LICHESS}/game/export/${id}?clocks=true&evals=false`, { headers: { Accept: 'application/x-chess-pgn' } }, 'Lichess');
    return await response.text();
  } catch (error) {
    throw error.missing ? new Error('Lichess could not find that game.') : error;
  }
}
