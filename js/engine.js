// Talks to Stockfish, which runs in web workers on the visitor's own device.
//
// Scores leave this file from White's point of view: { cp: 35 } or { mate: -3 }
// (negative mate = Black mates).

const ENGINE_URL = new URL('../lib/stockfish/stockfish-19-lite-single.js', import.meta.url);
const WASM_URL = new URL('../lib/stockfish/stockfish-19-lite-single.wasm', import.meta.url);

// The smallest program that uses the vector instructions the engine is built with. Browsers from before 2023 may lack them.
const VECTORS = Uint8Array.of(0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 8, 1, 6, 0, 65, 0, 253, 15, 11);

let fetched = null;

/**
 * Gets the engine into the browser's cache before any worker asks for it. A
 * worker whose own download fails just goes quiet; this way the visitor is told.
 */
function fetchEngine() {
  if (!fetched) {
    fetched = (async () => {
      if (typeof WebAssembly !== 'object') throw new Error('The chess engine needs WebAssembly, which is turned off in this browser.');
      if (!WebAssembly.validate(VECTORS)) throw new Error('This browser is too old to run the chess engine. Update it, or open the site in another one.');
      const response = await fetch(WASM_URL).catch(() => null);
      if (!response?.ok) throw new Error('The chess engine could not be downloaded. Check your connection and try again.');
      await response.arrayBuffer();
    })();
    fetched.catch(() => { fetched = null; }); // allow another try
  }
  return fetched;
}

const NEVER = new Promise(() => {});
const BOOT_LIMIT = 60_000; // ms; a worker that cannot get enough memory may simply stay silent

/** Downloads the engine ahead of time, for a visitor who looks likely to need it. */
export const prepareEngine = () => { fetchEngine().catch(() => {}); };

export class Engine {
  #worker = null;
  #closed = false;
  #waiting = null; // { test, resolve, reject } for the UCI reply we are waiting on
  #onInfo = null;
  #searching = null; // promise of the search in progress
  #multipv = 0;

  constructor({ hash = 16 } = {}) {
    this.ready = fetchEngine().then(() => this.#boot(hash));
  }

  async #boot(hash) {
    if (this.#closed) return;
    this.#worker = new Worker(ENGINE_URL);
    this.#worker.onmessage = ({ data }) => String(data).split('\n').forEach((line) => this.#read(line));
    this.#worker.onerror = () => this.#waiting?.reject(new Error('The chess engine stopped unexpectedly.'));
    const limit = setTimeout(() => this.#waiting?.reject(new Error('The chess engine did not start. Reload the page, or try another browser.')), BOOT_LIMIT);
    try {
      await this.#ask('uci', (l) => l === 'uciok');
      this.#send(`setoption name Hash value ${hash}`);
      await this.#ask('isready', (l) => l === 'readyok');
    } finally {
      clearTimeout(limit);
    }
  }

  #send(command) {
    this.#worker.postMessage(command);
  }

  #ask(command, test) {
    return new Promise((resolve, reject) => {
      this.#waiting = { test, resolve, reject };
      this.#send(command);
    });
  }

  #read(line) {
    if (this.#onInfo && line.startsWith('info ')) this.#onInfo(line);
    if (this.#waiting?.test(line)) {
      const { resolve } = this.#waiting;
      this.#waiting = null;
      resolve(line);
    }
  }

  /**
   * Search one position. A search that is already running is ended first.
   * @param {{startFen: string, moves: string[], turn: 'w'|'b'}} position Moves are UCI. Sending the
   *   moves rather than a bare FEN lets the engine see repetitions.
   * @param {{nodes?: number, depth?: number, multipv?: number, fresh?: boolean, onUpdate?: Function}} options
   *   `fresh` forgets earlier searches first, so that the same position and effort always give the same answer.
   * @returns {Promise<{lines: Array<{cp?: number, mate?: number, pv: string[]}>, depth: number}>}
   */
  async search({ startFen, moves, turn }, { nodes, depth, multipv = 2, fresh = false, onUpdate } = {}) {
    await this.ready;
    while (this.#searching) await this.stop(); // checked again: another caller may have got in first
    if (this.#closed) return NEVER;

    const run = async () => {
      if (multipv !== this.#multipv) {
        this.#send(`setoption name MultiPV value ${multipv}`);
        this.#multipv = multipv;
      }
      if (fresh) this.#send('ucinewgame');
      this.#send(`position fen ${startFen}${moves.length ? ` moves ${moves.join(' ')}` : ''}`);

      const lines = [];
      let reached = 0;
      this.#onInfo = (text) => {
        const info = parseInfo(text, turn);
        if (!info) return;
        lines[info.index] = info.line;
        reached = Math.max(reached, info.depth);
        onUpdate?.({ lines: lines.filter(Boolean), depth: reached });
      };
      const limits = [nodes && `nodes ${nodes}`, depth && `depth ${depth}`].filter(Boolean).join(' ');
      await this.#ask(`go ${limits || 'infinite'}`, (l) => l.startsWith('bestmove'));
      this.#onInfo = null;
      return { lines: lines.filter(Boolean), depth: reached };
    };

    this.#searching = run().finally(() => { this.#searching = null; });
    return this.#searching;
  }

  /** Ends the search in progress; its promise resolves with what was found so far. */
  async stop() {
    if (!this.#searching) return;
    this.#send('stop');
    await this.#searching;
  }

  /** Shuts the engine down at once. A search in progress never resolves. */
  quit() {
    this.#closed = true;
    this.#worker?.terminate();
  }
}

/** Reads one UCI "info" line, or returns null when it carries no usable score. */
function parseInfo(text, turn) {
  const score = text.match(/ score (cp|mate) (-?\d+)/);
  const pv = text.match(/ pv (.+)$/);
  if (!score || !pv || /\b(upper|lower)bound\b/.test(text)) return null;
  const value = Number(score[2]) * (turn === 'w' ? 1 : -1);
  return {
    index: Number(text.match(/ multipv (\d+)/)?.[1] ?? 1) - 1,
    depth: Number(text.match(/ depth (\d+)/)?.[1] ?? 0),
    line: { [score[1]]: value, pv: pv[1].trim().split(/\s+/) },
  };
}

/** How many engines to run side by side without swamping the device. */
function poolSize() {
  const cores = navigator.hardwareConcurrency || 2;
  const memory = navigator.deviceMemory || 4; // GB; undefined outside Chromium
  return Math.max(1, Math.min(cores - 1, memory <= 4 ? 4 : 8));
}

/**
 * A team of engines that shares out lists of positions. The results do not
 * depend on how many engines there are, so if some of them fail, as they can
 * when a phone runs out of memory, the others do their work.
 */
export class EnginePool {
  #engines = [];
  #aborted;

  /** Aborting `signal` stops every engine at once, and whatever is under way rejects. */
  constructor(signal) {
    this.#aborted = new Promise((_, reject) => {
      signal?.addEventListener('abort', () => {
        this.quit();
        reject(signal.reason);
      }, { once: true });
    });
    this.#aborted.catch(() => {}); // it can also happen while nobody is waiting
  }

  /** Searches every position and resolves with the results in the same order. Entries may be null to skip them. */
  async searchAll(positions, { nodes, multipv = 2, onResult } = {}) {
    const results = new Array(positions.length).fill(null);
    const todo = [...positions.keys()].filter((i) => positions[i]);
    if (!todo.length) return results;
    while (this.#engines.length < Math.min(poolSize(), todo.length)) this.#engines.push(new Engine());

    let left = todo.length;
    const idle = [];
    await Promise.race([this.#aborted, new Promise((resolve, reject) => {
      const drop = (engine, error) => {
        engine.quit();
        this.#engines = this.#engines.filter((e) => e !== engine);
        if (!this.#engines.length) reject(error);
        else if (todo.length && idle.length) work(idle.pop());
      };
      const work = async (engine) => {
        for (let i = todo.shift(); i !== undefined; i = todo.shift()) {
          try {
            results[i] = await engine.search(positions[i], { nodes, multipv, fresh: true });
          } catch (error) {
            todo.push(i);
            drop(engine, error);
            return;
          }
          if (!--left) resolve();
          onResult?.(i, results[i]);
        }
        idle.push(engine);
      };
      // Positions are only handed to engines that are up and running.
      for (const engine of this.#engines) engine.ready.then(() => work(engine)).catch((error) => drop(engine, error));
    })]);
    return results;
  }

  quit() {
    this.#engines.forEach((engine) => engine.quit());
  }
}
