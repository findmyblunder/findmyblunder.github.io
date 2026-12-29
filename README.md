# Find My Blunder

**<https://findmyblunder.github.io/>**

Free chess game review, with no account and no daily limit. Import a game from
Chess.com, Lichess or a PGN and you get:

- a rating for every move, from Brilliant to Blunder
- accuracy and an estimated game rating for both players
- an evaluation graph and bar
- a coach that explains each move in words
- the best move in any position, played out on the board at the press of a button
- a choice of board colours and piece sets
- a link that opens the review for someone else
- a chance to retry your mistakes, or try any other move against the live engine

There is no server. Stockfish runs in the visitor's own browser, so the site is
a folder of static files and costs nothing to host. Reviews are kept in the
visitor's browser only.

## Run it on your computer

You need [Python](https://www.python.org/downloads/) 3.

```
python serve.py
```

This opens http://localhost:8000, or the next port if that one is in use.
Opening `index.html` directly does not work, because browsers refuse to load
modules and web workers from plain files.

## Publishing

GitHub Pages serves the site straight from the `main` branch. There is nothing to
build: push a change and it is live within about ten minutes.

To host a copy somewhere else, upload the folder to any host for static files. To
give it another name, change `index.html` and `404.html` (title and heading), `js/main.js` (page
title), `js/ui/home.js` (About section), `js/export.js` (the annotator in exported PGNs)
and `serve.py`. Link previews need the full address, which is in `index.html`, and
the picture `preview.png`, which is a 1200 by 630 screenshot of
`tools/preview.html`. Colours are at the top of `css/style.css`.

## Privacy and security

A share link holds the game, players' names included, after the `#` in the address.
Browsers do not send that part to a server, but anyone with the link can read it.
The review is worked out again on the device that opens it.

Usernames and game links go only to the site they belong to, Chess.com or
Lichess. Everything else the page needs, fonts included, comes from the site
itself, and there are no cookies.

Visits are counted with [GoatCounter](https://www.goatcounter.com/), which stores no
cookies or IP addresses. It is told that the page was opened and from which site, and
that a review was started, shared or opened from a link, but never a name or a game.
Its site code is in `js/count.js`, and `img-src` in `index.html` allows its address. If
you host a copy, empty the code and take that address out. The security policy at the top of
`index.html` holds the page to that, so a new outside service has to be added
there first.

## How the numbers are worked out

**Move ratings** follow the limits Chess.com
[publishes](https://support.chess.com/en/articles/8572705-how-are-moves-classified-what-is-a-blunder-or-brilliant-and-more).
Each engine score becomes a winning chance, which depends on the player's rating:
a pawn up means far less to a beginner than to a master. A move is then rated by
how much of that chance it gives away:

| Lost        | Rating                                                        |
| ----------- | ------------------------------------------------------------- |
| up to 2%    | Excellent                                                     |
| up to 5%    | Good                                                          |
| up to 10%   | Inaccuracy                                                    |
| more        | Mistake                                                       |
| over 20%    | Blunder, if it also loses more than a pawn or allows mate     |
| over 70%    | Blunder                                                       |

Best, Brilliant, Great, Tricky, Miss, Book and Forced have rules of their own in
`js/report.js`. Chess.com describes those only in words, so the exact limits were
set by comparing with seven of its reviews that players have posted. In the six
that show every count, 12% of moves ended up under a different rating, or 15% when
the limits were set without the game in question. That is about as much as this
site's own ratings change when the engine searches the same games another way.

**Accuracy** is 100 less the average cost of a move. The cost grows with the pawns
a move gives away, and they count for much less once either side is more than four
and a half ahead. Chess.com has not published its formula, so this one was fitted
to 1,248 of the scores it shows, for players rated 100 to 3,100. Tried on players
left out of the fitting, it is 2.1 points off on average, within 5 points 92% of
the time, and more than 10 points off 0.5% of the time. It agrees with Chess.com
on who played more accurately in 95% of games.

**Game rating** is a rough estimate. It starts from the average of both players'
ratings and compares the accuracy with what is typical at that level, which comes
to about 120 points either side of the examples players have posted.

**The evaluation bar and graph** use Chess.com's scale: even steps up to four
pawns, then a sliver left for the losing side until there is a forced mate.

**Book moves** are those that lead to a named opening or follow one of about 1,700
main lines in `tools/openings/main-lines.txt`. To add a line, write its moves there
and rebuild the book with `tools/build-openings.html`.

The same game always gives the same review at the same depth. It will not match
Chess.com move for move, because they use another engine and another opening book.
Positions where someone went wrong are searched again for longer before the review
is shown.

## What is where

```
index.html            the page
404.html              shown by GitHub Pages for addresses that do not exist
css/style.css         all styling, light and dark
js/main.js            decides which screen to show
js/engine.js          talks to Stockfish
js/evaluate.js        runs it over a whole game
js/report.js          move ratings, accuracy, game rating
js/coach.js           explanations
js/tactics.js         forks, pins, sacrifices and other board facts
js/count.js           counts visits, when switched on
js/share.js           links that hold a whole game
js/sources.js         Chess.com and Lichess import
js/ui/                board, its colours and pieces, graph, import screen,
                      review screen
data/openings.json    opening names and book moves, made by tools/build-openings.html
tools/tests.html      tests: run serve.py, then open /tools/tests.html
preview.png           the picture shown with links to the site, from tools/preview.html
icon.svg              the site's icon; icon-96.png and apple-touch-icon.png are pictures of it
pieces/               the four sets of chess pieces
fonts/                the two fonts, as Google Fonts serves them
lib/                  Stockfish and chess.js, unmodified
```

## Credits and licences

| Part | By | Licence |
| ---- | -- | ------- |
| [Stockfish.js 19](https://github.com/nmrugg/stockfish.js), lite single-threaded build | Stockfish and Stockfish.js contributors | GPLv3 (`lib/stockfish/Copying.txt`) |
| [chess.js 1.4](https://github.com/jhlywa/chess.js) | Jeff Hlywa | BSD 2-Clause (`lib/chessjs/LICENSE`) |
| [Chess openings](https://github.com/lichess-org/chess-openings) | Lichess contributors | CC0 |
| Rounded pieces, recoloured | [RhosGFX](https://rhosgfx.itch.io/) | CC0 |
| Classic and Wood pieces and the icon, drawn for this site | after Merida by Armando Hernandez Marroquin | GPLv2 or later, [as Lichess lists Merida](https://github.com/lichess-org/lila/blob/master/COPYING.md) |
| [Figtree](https://github.com/erikdkennedy/figtree) | The Figtree Project Authors | OFL 1.1 (`fonts/Figtree-OFL.txt`) |
| [Gabarito](https://github.com/naipefoundry/gabarito) | The Gabarito Project Authors | OFL 1.1 (`fonts/Gabarito-OFL.txt`) |

Stockfish is under the GPL. A published copy has to keep its licence file and the
link to its source code in the footer, and share the source of any changes made
to the engine itself.

Game imports use the public [Chess.com](https://www.chess.com/news/view/published-data-api)
and [Lichess](https://lichess.org/api) APIs. This project is not connected with
either site.
