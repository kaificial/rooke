# Rooke

  **A 3D chess game where you can watch the engine think.**

  TypeScript · Three.js · a chess engine written from scratch, running in a Web Worker

https://github.com/user-attachments/assets/731acd73-5cc7-4116-ab39-b1134f733ea8

---

## Why I built this

Every chess engine I've played against felt like a black box. You make a move and then it plays something insanely smart (or stupid), and you never find out why. 

Rooke is built around that pause. While the engine searches, it shows its work on the board: arrows for the moves it's weighing, a wireframe for the position and placement it's calculating, and a running log that explains each idea (per move) in plain text. It's made for people who are still learning chess (me included) and want an intuitive feel for how a strong player looks at a position/move.

## Game modes

| Mode | What happens |
|---|---|
| **Versus AI** | You play white and Rooke plays black, with all of its thinking drawn on the board. You can hide it if you just want to play normally. |
| **Sandbox** | No engine. Move both sides yourself, play against friends in person, or test ideas/strategies |
| **Rooke vs Stockfish** | Watch Rooke play [Stockfish](https://stockfishchess.org/), probably the strongest open source engine. Both think out loud with the same arrows and log, and you choose how strong Stockfish plays. |


---

## Getting started

You need Node.js 20 or newer.

```bash
git clone https://github.com/kaificial/rooke
cd rooke
npm install
npm run dev
```

Open the `localhost` address Vite prints then play. 

### Scripts

| Command | What it does |
|---|---|
| `npm run dev` | Start the Vite dev server |
| `npm test` | Unit tests for the rules, the engine and the clock (Vitest) |
| `npm run typecheck` | Type check with `tsc`, no output |
| `npm run build` | Type check, then build for production into `dist/` |
| `npm run preview` | Serve the production build through Vite |
| `npm start` | Serve `dist/` with the small Express server in `server.cjs` (run `build` first) |
| `npm run match` | Play headless games, Rooke vs Stockfish or vs the previous engine |
| `npm run bench` | Fixed depth search benchmark: nodes and nodes per second |

---

## The engine

The engine lives in `src/engine/` and it's from scratch, with no chess library. It runs in a **Web Worker**, so the search happens on its own thread.


### Thinking 

Rooke thinks for a fixed amount of time, using **iterative deepening**: it searches 1 move ahead, then 2, then 3, until time runs out or it finds a forced mate. Each pass is cheap next to the following one, and what it learns makes the next pass a lot faster, so it always has a good answer ready. If time runs out in the middle of a pass, any moves already proven better still count. With only one legal move, it just plays it.

### How strong is it?

Measured with `npm run match`: headless games from a small opening book, both sides getting the same time per move.

| Opponent (200 ms per move each) | Games | Rooke's score |
|---|---|---|
| The previous Rooke engine | 80 | 89% (+69 =4 −7) |
| Stockfish, `UCI_Elo` 2300 | 24 | 79% (+18 =2 −4) |
| Stockfish, `UCI_Elo` 2600 | 24 | 27% (+6 =1 −17) |
| Stockfish, `UCI_Elo` 2900 | 24 | 2% (=1 −23) |

That puts Rooke at around **2450–2500 on Stockfish's scale** at this speed. Twenty four games per row is still a small sample, so read that as ± 100 or so. The 89% score against the previous engine is worth about +350 Elo.

Full strength Stockfish still mogs, and by a lot: it's one of the strongest programs ever written.



### Tech stack

| Layer | Tools |
|---|---|
| Language | TypeScript |
| 3D graphics | Three.js |
| Animation | GSAP |
| AI | Custom engine in a Web Worker; Stockfish (WASM) as an opponent |
| Styling | Plain CSS |
| Build | Vite |
| Tests | Vitest |
| CI | GitHub Actions |
| Server | Express |
| Fonts | Geist, Geist Mono, Silkscreen and VT323 (Google Fonts) |

---

## Project layout

```text
├── src/
│   ├── main.ts        # Entry point: builds the scene, shows the home page
│   ├── app.ts         # Wires up a game for the chosen mode
│   ├── config.ts      # Tunables: clock, engine think time, pacing, links
│   ├── core/          # Pure chess: Position, hashing, move generation, Game, notation
│   ├── engine/        # Fast board, search, evaluation, transposition table (Web Worker)
│   ├── scene/         # Three.js: stage, board, pieces, BoardView, dither pass
│   ├── ai/            # Worker client, Rooke and Stockfish players, narrator, visualizer
│   ├── game/          # GameController, chess clock, tap input
│   ├── ui/            # Home page, HUD, menu bar, alerts, pixel sprites
│   └── styles/        # tokens, base, desktop, landing and HUD stylesheets
├── scripts/           # Match runner, benchmark, rules check, the previous engine for A/B tests
├── docs/              # Diagrams used in this README
├── public/            # Logo and favicon (plus stockfish/, copied in on install)
├── .github/workflows/ # CI
├── index.html         # App shell and font links
├── server.cjs         # Express server for the production build
└── vite.config.ts     # Build and test config
```

Most of the numbers worth tweaking, such as think time, replay pacing, clock length and animation speed, are in `src/config.ts`.

---

## Stockfish and licensing

The Rooke vs Stockfish mode runs [Stockfish](https://stockfishchess.org/) through [stockfish.js](https://github.com/nmrugg/stockfish.js), a WebAssembly build. Stockfish is free software under the GNU General Public License v3. Its license is copied next to the engine (`public/stockfish/COPYING.txt`) and ships with the build, and its source is available at the links above.

Rooke's own engine contains no Stockfish code. Stockfish only plays the other side of the board, and helps check Rooke's rules in `npm run verify:rules`

---

Made by Kai Kim
