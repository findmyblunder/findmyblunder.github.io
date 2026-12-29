// The import screen: find a game by username, paste a PGN, or pick a classic.

import { counting } from '../count.js';
import { prepareEngine } from '../engine.js';
import { DEPTHS } from '../evaluate.js';
import { parsePgn, readHeaders, splitPgn } from '../pgn.js';
import { SAMPLES } from '../samples.js';
import { RATINGS } from '../report.js';
import { readName, resolvePasted, SITES } from '../sources.js';
import { deleteReview, listReviews } from '../store.js';
import { badge } from './badges.js';
import { el, storage } from './dom.js';

const MEANINGS = {
  brilliant: 'A piece sacrifice that works.',
  great: 'Clearly better than anything else, or it turns the game around.',
  best: 'The engine’s first choice.',
  excellent: 'Nearly as good as the best move.',
  good: 'Sound, with something a little stronger available.',
  book: 'A known opening move.',
  tricky: 'Not the best, but it sets the opponent a real problem.',
  inaccuracy: 'Gives away 5 to 10% of the winning chances.',
  mistake: 'Gives away more than 10%.',
  blunder: 'Gives away more than 20%, and loses more than a pawn or allows mate.',
  miss: 'Lets an opponent’s mistake or a quick mate go unpunished.',
};
const SOURCE = 'https://github.com/findmyblunder/findmyblunder.github.io';
const TABS = { ...Object.fromEntries(Object.entries(SITES).map(([k, v]) => [k, v.label])), pgn: 'PGN' };
const dateText = (date) => date.toLocaleDateString(undefined, {
  day: 'numeric', month: 'short', year: date.getFullYear() === new Date().getFullYear() ? undefined : 'numeric',
});

export class Home {
  #sheet;
  #intro; // the headline, which index.html holds so that it is there at once
  #onReview;
  #onOpen;
  #tab = storage.get('postmortem.tab', 'chesscom');
  // Quick comes just as close to Chess.com, and phones need several times as long as computers.
  #level = storage.get('postmortem.level', matchMedia('(pointer: coarse)').matches ? 'quick' : 'standard');
  #page = null; // kept between visits, so that a list of games is still there after a review
  #redrawSaved = null;
  #request = 0; // ignores answers to searches that have been replaced

  /**
   * @param {HTMLElement} sheet
   * @param {{ onReview: (pick: {game: object, level: string, orientation: string}) => void, onOpen: (id: string) => void }} actions
   */
  constructor(sheet, { onReview, onOpen }) {
    this.#sheet = sheet;
    this.#intro = [...sheet.querySelectorAll('h1, .lead')];
    this.#onReview = onReview;
    this.#onOpen = onOpen;
    if (!TABS[this.#tab]) this.#tab = 'chesscom';
    if (!DEPTHS[this.#level]) this.#level = 'standard';
  }

  show() {
    if (this.#page) {
      this.#redrawSaved();
      this.#problem?.remove();
      this.#sheet.replaceChildren(this.#page);
      return;
    }
    this.source = el('div', { class: 'source' });
    this.results = el('div', { class: 'results', 'aria-live': 'polite' });
    this.#page = el('div', { class: 'home' },
      this.#intro, this.#tabs(), this.source, this.#depths(), this.results,
      this.#saved(),
      el('section', {},
        el('h2', {}, 'Try a famous game'),
        el('ul', { class: 'rows' }, SAMPLES.map((s) => el('li', {},
          el('button', { type: 'button', class: 'row', onclick: () => this.#start(s.pgn, 'w') },
            el('b', {}, s.title), el('span', {}, s.detail)))))),
      el('section', {},
        el('h2', {}, 'What the marks mean'),
        el('dl', { class: 'meanings' }, Object.entries(MEANINGS).map(([k, text]) => el('div', {},
          badge(k), el('dt', {}, RATINGS[k].label), el('dd', {}, text))))),
      el('section', { class: 'about' },
        el('h2', {}, 'About Find My Blunder'),
        el('p', {}, 'Find My Blunder is free and independent. It is not connected with Chess.com or Lichess, and its ratings and scores will not always match theirs.'),
        el('p', {}, 'Your games are analysed on your own device, and reviews are kept only in this browser. A username you search for goes only to the site it belongs to. There are no accounts, cookies or adverts. The site is hosted by GitHub, which can see visitors’ IP addresses, as any host can.'),
        counting && el('p', {}, 'Visits are counted with ', link('https://www.goatcounter.com/help/privacy', 'GoatCounter'), ': how many people come, from which site and country, on what kind of device, and how often reviews and share links are used. It stores no IP addresses, and is never sent usernames or games.'),
        el('p', {}, 'A share link holds the game itself, players’ names included, so anyone you send it to can see them.'),
        el('p', {}, 'Found a mistake, or missing something? ', link(`${SOURCE}/issues/new`, 'Send feedback on GitHub'), ' (needs a free GitHub account). The ', link(SOURCE, 'source code'), ' is there too.')),
      el('footer', {},
        el('p', {}, 'Engine: ', link('https://github.com/nmrugg/stockfish.js', 'Stockfish 19'), ' (GPLv3). Openings: ',
          link('https://github.com/lichess-org/chess-openings', 'lichess-org'), '.')),
    );
    this.#sheet.replaceChildren(this.#page);
    this.#showSource();
  }

  #tabs() {
    const tabs = Object.entries(TABS).map(([key, label]) => el('button', {
      type: 'button', role: 'tab', id: `tab-${key}`, 'aria-selected': String(key === this.#tab), 'aria-controls': 'source',
      tabindex: key === this.#tab ? '0' : '-1',
      onclick: () => {
        this.#tab = key;
        storage.set('postmortem.tab', key);
        tabs.forEach((t) => {
          const on = t.id === `tab-${key}`;
          t.setAttribute('aria-selected', String(on));
          t.tabIndex = on ? 0 : -1;
        });
        this.#showSource();
      },
      onkeydown: (e) => {
        const move = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
        if (!move) return;
        const next = tabs[(tabs.indexOf(e.currentTarget) + move + tabs.length) % tabs.length];
        next.focus();
        next.click();
      },
    }, label));
    return el('div', { class: 'tabs', role: 'tablist', 'aria-label': 'Where the game is' }, tabs);
  }

  #depths() {
    return el('fieldset', { class: 'depths' },
      el('legend', {}, 'Analysis'),
      Object.entries(DEPTHS).map(([key, { label }]) => el('label', {},
        el('input', { type: 'radio', name: 'level', value: key, checked: key === this.#level, onchange: () => {
          this.#level = key;
          storage.set('postmortem.level', key);
        } }), label)));
  }

  #showSource() {
    this.#request++;
    this.results.replaceChildren();
    this.source.id = 'source';
    this.source.setAttribute('role', 'tabpanel');
    this.source.setAttribute('aria-labelledby', `tab-${this.#tab}`);
    this.source.replaceChildren(this.#tab === 'pgn' ? this.#pgnForm() : this.#nameForm(this.#tab));
  }

  /* ---------- By username ---------- */

  #nameForm(site) {
    const key = `postmortem.user.${site}`;
    const input = el('input', {
      id: 'username', name: 'username', type: 'text', required: true, autocomplete: 'username', autocapitalize: 'off', spellcheck: 'false',
      placeholder: 'Username', value: storage.get(key, ''),
    });
    return el('form', { onsubmit: (e) => {
      e.preventDefault();
      const name = readName(input.value);
      if (!name && input.value.includes('/')) {
        this.#read(input.value); // it may be the address of a game
        return;
      }
      if (!name) {
        this.#request++;
        this.results.replaceChildren();
        this.fail(`That is not a username. Names on ${SITES[site].label} use only letters, digits, - and _.`);
        return;
      }
      input.value = name;
      storage.set(key, name);
      prepareEngine(); // while they choose a game
      this.#listGames(SITES[site], name);
    } },
      el('label', { for: 'username' }, `${SITES[site].label} username`),
      el('div', { class: 'field' }, input, el('button', { class: 'primary' }, 'Find games')));
  }

  async #listGames(site, name) {
    const request = ++this.#request;
    const feed = site.feed(name);
    const rows = el('ul', { class: 'rows games' });
    const status = el('p', { class: 'status' }, 'Looking for games…');
    const more = el('button', { type: 'button', class: 'quiet', hidden: true, onclick: () => load() }, 'Show older games');
    const note = site.note && el('p', { class: 'status', hidden: true }, site.note);
    this.results.replaceChildren(...[el('h2', {}, `Games by ${name}`), note, rows, status, more].filter(Boolean));
    const load = async () => {
      more.hidden = true;
      status.textContent = 'Looking for games…';
      status.classList.remove('error');
      try {
        const page = await feed.next();
        if (request !== this.#request) return;
        rows.append(...page.games.map((g) => this.#gameRow(g, name)));
        if (note) note.hidden = !rows.childElementCount;
        status.textContent = rows.childElementCount ? '' : `No standard chess games found for ${name}.`;
        more.hidden = !page.more;
      } catch (error) {
        if (request !== this.#request) return;
        status.textContent = error.message;
        status.classList.add('error');
        more.hidden = !rows.childElementCount; // the button doubles as another try
      }
    };
    await load();
  }

  #gameRow(g, name) {
    const isBlack = g.black.name.toLowerCase() === name.toLowerCase();
    const [me, them] = isBlack ? [g.black, g.white] : [g.white, g.black];
    const outcome = g.result === '1/2-1/2' ? 'Drew' : (g.result === '1-0') !== isBlack ? 'Won' : 'Lost';
    return el('li', {}, el('button', { type: 'button', class: 'row', onclick: () => this.#start(g.pgn, isBlack ? 'b' : 'w', { white: g.white, black: g.black }) },
      el('span', { class: `outcome ${outcome.toLowerCase()}` }, outcome),
      el('b', {}, them.name, them.rating ? el('i', {}, ` ${them.rating}`) : ''),
      el('span', {}, `${me === g.white ? 'White' : 'Black'}, ${g.speed}, ${dateText(g.date)}`)));
  }

  /* ---------- By PGN ---------- */

  #pgnForm() {
    const input = el('textarea', { id: 'pgn', name: 'pgn', rows: '6', required: true, spellcheck: 'false', placeholder: '1. e4 e5 2. Nf3 Nc6 3. Bb5 …' });
    const file = el('input', { type: 'file', id: 'pgn-file', accept: '.pgn,.txt,text/plain,application/x-chess-pgn', class: 'visually-hidden', onchange: async () => {
      if (file.files[0]) await this.#read(await file.files[0].text());
      file.value = '';
    } });
    const form = el('form', {
      onsubmit: (e) => {
        e.preventDefault();
        this.#read(input.value);
      },
      ondragover: (e) => e.preventDefault(),
      ondrop: async (e) => {
        const dropped = e.dataTransfer.files[0];
        if (!dropped) return;
        e.preventDefault();
        await this.#read(await dropped.text());
      },
    },
      el('label', { for: 'pgn' }, 'Paste a PGN or a Lichess link'), input,
      el('div', { class: 'field' },
        el('button', { class: 'primary' }, 'Review game'),
        el('label', { class: 'button quiet', for: 'pgn-file' }, 'Open a file'), file));
    return form;
  }

  /** Opens the game in this text, which may also be a link to one, or lists the games if there are several. */
  async #read(text) {
    const request = ++this.#request;
    this.results.replaceChildren(el('p', { class: 'status' }, 'Opening the game…'));
    let games = [];
    let problem = null;
    try {
      games = splitPgn(await resolvePasted(text));
    } catch (error) {
      problem = error.message;
    }
    if (request !== this.#request) return;
    this.results.replaceChildren();
    if (problem) this.fail(problem);
    else if (games.length > 1) this.#pickFrom(games);
    else this.#start(games[0] ?? '', 'w');
  }

  #pickFrom(games) {
    const shown = games.slice(0, 200);
    this.results.replaceChildren(
      el('h2', {}, `${games.length} games in this file`),
      el('ul', { class: 'rows' }, shown.map((pgn) => {
        const h = readHeaders(pgn);
        return el('li', {}, el('button', { type: 'button', class: 'row', onclick: () => this.#start(pgn, 'w') },
          el('b', {}, `${h.White || 'White'} – ${h.Black || 'Black'}`),
          el('span', {}, [h.Result, h.Date?.replace(/\.?\?\?/g, ''), h.Event].filter((x) => x && x !== '?').join(', '))));
      })));
    if (games.length > shown.length) this.results.append(el('p', { class: 'status' }, 'Showing the first 200.'));
  }

  /* ---------- Saved reviews ---------- */

  #saved() {
    const section = el('section', {});
    const draw = () => {
      const reviews = listReviews();
      section.hidden = !reviews.length;
      section.replaceChildren(el('h2', {}, 'Your reviews'),
        el('ul', { class: 'rows' }, reviews.map((r) => el('li', {},
          el('button', { type: 'button', class: 'row', onclick: () => this.#onOpen(r.id) },
            el('b', {}, `${r.white} – ${r.black}`),
            el('span', {}, `Accuracy ${r.accuracy.map((a) => (a === null ? '–' : a.toFixed(1))).join(' and ')}, ${dateText(new Date(r.saved))}`)),
          el('button', { type: 'button', class: 'remove', 'aria-label': `Remove ${r.white} – ${r.black}`, onclick: () => {
            deleteReview(r.id);
            draw();
          } }, '×')))));
    };
    draw();
    this.#redrawSaved = draw;
    return section;
  }

  /* ---------- Starting a review ---------- */

  #start(pgn, orientation, players) {
    try {
      const game = parsePgn(pgn);
      if (players) Object.assign(game, players);
      this.#onReview({ game, level: this.#level, orientation });
    } catch (error) {
      this.fail(error.message);
    }
  }

  #problem = null;

  /** Says what went wrong, under the form and above any list of games. */
  fail(message) {
    this.#problem?.remove();
    this.#problem = el('p', { class: 'status error', role: 'alert' }, message);
    this.results.prepend(this.#problem);
    this.#problem.scrollIntoView({ block: 'nearest' });
  }
}

const link = (href, text) => el('a', { href, rel: 'noopener' }, text);
