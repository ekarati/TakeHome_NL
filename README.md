# Draw Me Something

**Live: https://draw-me-something.vercel.app**

A drawing-and-guessing game with an AI host you talk to face to face on Nuance Live. Pick Mira or Sonia as your host. The app keeps the secret words and judges every guess; the AI players only see the canvas when they look at it through a tool.

## Play it (about 5 minutes for a Quick game)

1. Choose a mode and a host, optionally ask the host questions first, then press **Start the game** and allow the microphone (the AI players need it to hear you).
2. **Versus:** take turns. When you draw, only you see the word; your host looks when you pause and guesses out loud. When she draws, say or type guesses, and say "I'm confused" if you're stuck: she adds a telling part or starts a clearer picture.
3. **Team up:** you and your host against the other persona, a second live session. Odd rounds you two take turns on one drawing while the rival guesses; even rounds the rival draws and you two guess together.
4. **Describe it:** take turns describing a secret word without saying it. The other one draws and then guesses.
5. **Results:** scores, achievements earned from what really happened, the drawings, and a live chat about the game with your host (and the rival after Team up: pick who you talk to).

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

Optional: add `OPENROUTER_API_KEY` to `.env.local` and the AI players' drawings come from a sketch model at runtime (`anthropic/claude-sonnet-5.5` for plans, added parts and teammate turns; override with `OPENROUTER_PLAN_MODEL` / `OPENROUTER_MODEL`). Without it the game uses 16 bundled sketches, and the "you describe, she draws" round of Describe it cannot draw your steps.

```
npm test          # 35 unit tests: rules and achievements, judge, attention, drawing, tools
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

- Unit tests: `npm test` (35 passing).
- Real Nuance sessions driven by headless Chrome with a fake microphone: Versus with typed guesses to the results chat, Team up with both personas (shared drawing turns, rival guesses, rival-drawn round, post-game "Talk to" switch), Describe it in both directions, the lobby chat with either persona, two tabs, hang up and reconnect, microphone denied, and simulated token refusals (capacity, rate limit, concurrency, offline).
- Not automated: speaking to Mira with a real voice, and listening to her. Those were checked by hand.

## Known limitations

- Mira cannot join without a working microphone (the SDK offers no mic-off option). The page says so in plain words and offers a canvas-only warm-up.
- The start rate limit is in memory per serverless instance, so it is not a global cap. The Nuance daily credits and concurrency limits are the real ceiling.
- Judging is a text match with aliases and edit distance, not understanding. Unusual synonyms can be marked wrong, which is why Hint and Give up exist.
- A Team up game uses 2 of the account's 3 concurrent sessions; if the rival can't get a seat, the game continues with your teammate against the clock.
- The post-game chat ends itself after 5 minutes to free the seat.
- The bundle is one 700 kB file, mostly the SDK.

## How it was built

The personas run on Nuance Live, and a separate drawing model on OpenRouter produces their sketches. I tried Haiku, Sonnet and DeepSeek for drawing and settled on Sonnet. Development used Claude Code: Opus 5.5 for planning and complex tasks, Sonnet 5.5 for carrying out plans, and Astra 6.3 for the UI. A few friends play-tested the live build along the way; their feedback and my own testing found several of the bugs fixed in the history.

## Repository notes

- `preparation/hello-world/` is the hosting check made before the assessment began. It is separate from the product.
- `docs/prompt-log.md` is written by a hook in `.claude/` and records the prompts used during the build.
