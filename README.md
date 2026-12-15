# Draw Me Something

**Live: https://draw-me-something.vercel.app**

A drawing-and-guessing game against Mira, an AI host you talk to face to face on Nuance Live. Four rounds on one shared canvas: you draw and Mira guesses, then Mira draws and you guess, then again. The app keeps the secret words and judges every guess. Mira only repeats the verdict.

## Play it (about 4 minutes)

1. Press **Start the game** and allow the microphone. Mira needs it to join.
2. **Rounds 1 and 3, you draw.** The word is shown only to you. Talk while you draw. Mira looks when you pause and guesses out loud.
3. **Rounds 2 and 4, Mira draws.** She draws stroke by stroke. Say or type your guess. Use **Hint** for a letter.
4. Pick **Versus** (points against Mira) or **Team** (reach a shared goal together) in the lobby.
5. The end screen shows the score, highlights and a gallery of all four drawings.

## Run it locally

Node 22.12 or newer.

```
npm install
npm run dev
```

Create `.env` first with one line:

```
NUANCE_API_KEY=your_key_here
```

Open http://localhost:5173. That is all that is needed to play.

Optional: add `OPENROUTER_API_KEY` to `.env.local` and Mira's drawings are planned by a model at runtime (`anthropic/claude-haiku-5.5`, set in `server/sketch.js`). Without it the game uses 16 bundled sketches. Nothing else changes.

```
npm test          # 22 unit tests: rules, judge, attention, tools
npm run build     # production bundle in dist/
npm run deploy    # Vercel prebuilt production deploy (needs vercel login and link)
```

`.env.example` shows the variable names.

## How it works

- **Server** (`server/`, mounted by Vite in dev and by `api/*.js` on Vercel): `/api/token` mints a single-use Nuance session token (the long-lived key never reaches the browser; origin check and a best-effort rate limit) and `/api/sketch` asks OpenRouter for a hand-drawn sketch as JSON strokes.
- **Browser** (`src/`): Nuance Live SDK for the call; `game/rules.js` for rounds and scoring; `judge.js` for guesses; `canvas.js` for the shared canvas; `tools.js` for what Mira may do.
- **Mira's tools** (validated, role- and phase-scoped): `inspect_canvas` (the only way she sees the drawing, returned as an image), `submit_guess`, `draw_next_part`, `point_at`, `get_game_state`, `request_hint`, `game_action`.
- **Attention controller** (`game/attention.js`): decides when Mira looks at your drawing (after a pause or a change, never twice at the same picture).
- **Adaptive drawing** (`game/drawing.js`): Mira draws in small batches and the next batch reacts to your wrong guesses.

See `DECISIONS.md` for the reasoning and `DX.md` for friction with the Nuance SDK.

## Tests and verification

- Unit tests: `npm test` (22 passing).
- Real Nuance sessions driven by headless Chrome with a fake microphone: a versus round with typed guesses, a full team game to the end screen, two tabs, hang up and reconnect, microphone denied, and simulated token refusals (capacity, rate limit, offline).
- Not automated: speaking to Mira with a real voice, and listening to her. Those were checked by hand.

## Known limitations

- Mira cannot join without a working microphone (the SDK offers no mic-off option). The page says so in plain words and offers a canvas-only warm-up.
- The start rate limit is in memory per serverless instance, so it is not a global cap. The Nuance daily credits and concurrency limits are the real ceiling.
- Judging is a text match with aliases and edit distance, not understanding. Unusual synonyms can be marked wrong, which is why Hint and Give up exist.
- The bundle is one 700 kB file, mostly the SDK.

## Repository notes

- `preparation/hello-world/` is the hosting check made before the assessment began. It is separate from the product.
- `docs/prompt-log.md` is written by a hook in `.claude/` and records the prompts used during the build.
