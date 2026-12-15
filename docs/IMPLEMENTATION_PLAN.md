# Implementation plan: from first pass to full product

Source of ideas: `reference/GAME_IMPROVEMENT_IDEAS.md` (the user's backlog; P0/P1/P2 tags come from it).
Authority: the brief (`docs/BRIEF.md`) > user decisions > this plan. Project rules: `CLAUDE.md`.
Written 2026-12-14 20:20 CST. **Hard deadline 2026-12-15 01:18 CST. Phase 9 (delivery) must start by 23:45 at the latest, whatever is unfinished.**

---

## 0. Read this first (rules for the implementing agent)

1. **Prompt reviews are scarce.** Every new combination of `SYSTEM_PROMPT` + `TOOLS` + `TOOL_INSTRUCTIONS` in `server/persona.js` is reviewed by Nuance against a daily quota (`app_review_held`), and refusals can pause the key. Change `server/persona.js` **only in Phase 2, once**, then mint a token to confirm (see Phase 2). Everything round- or mode-specific goes through runtime appends (`session.append`) and tool results, never the prompt. Never mention the AI model/company, never let the persona claim to be human, English only.
2. **Commits:** small, at the end of each phase, message describing the change. **No `Co-Authored-By` or any Claude attribution lines** (user preference, saved in memory). Never commit `.env`, `.env.local`, `reference/*.pdf` (contains the API key), `.vercel/`. Before each commit: `git status --short` and the key scan in §8.
3. **Keep it runnable.** After every phase: `npx vite build` passes, `npm test` passes, the dev server loads, and a manual test checklist is handed to the user (you cannot use a microphone; never claim a live persona behaviour works until the user confirms it).
4. **Verify SDK contracts** in `node_modules/@nuancelabs/js-sdk/index.d.ts` (v0.44.0) and `reference/nuance-docs.txt` (grep, don't read whole). Already verified and in use: `onToolCall`, `sendToolResult(callId, output, {reply:false})`, image results as `[{type:"input_text",text},{type:"input_image",image_url:"data:image/jpeg;base64,..."}]` (max 4 images), `append(kind, text, {whileSpeaking})`, `sendInterfaceEvent({type:"response.create",response:{instructions}})`, `setTools`, `onChange` events (`speaking-changed`, `mic-silent-changed`, `media-failed`, `network-changed`, `session-ended`, `avatar-presented`, `join-slow`, `queue-changed`), interface events `session.input_transcript.done` (has `replaces_event_id` on corrections), `session.output_transcript.delta`. Floor control: `{type:"session.floor.hold", seconds, reason}` / `{type:"session.floor.release"}`; interrupt: `{type:"session.output_audio.interrupt"}`; typed user text: `response.item.create` `{type:"message",role:"user",content}` then `response.create`.
5. **OpenRouter stays optional.** `OPENROUTER_API_KEY` exists locally and in Vercel; the evaluator's local run has only `NUANCE_API_KEY`. Every OpenRouter path must have a working fallback (bundled sketches / planned parts).
6. Deploy (production, public alias https://draw-me-something.vercel.app): commit first, then
   `vercel build --prod && vercel deploy --prebuilt --prod`. Add this as `npm run deploy` in Phase 0. The footer shows the commit hash baked at build time (`vite.config.js`).
7. Keep `docs/engineering-notes.md` updated at each phase end: what shipped, what was tested, known issues, time. Also log **real** mistakes and trade-offs there for DECISIONS.md (do not invent any).

## 1. Current state (audit, 20:17)

Working and deployed (commit `062a099`; uncommitted fixes on top, see Phase 0):
- `server/token.js` mints tokens (persona `mira`, camera off, `end_user_id` from SDK visitor id, origin check, in-memory rate limit). `server/sketch.js` asks OpenRouter (`anthropic/claude-haiku-5.5`, ~2-3 s) for a doodle as `{parts:[{label,strokes}]}` in a 0..100 box. Both mounted by `vite.config.js` (dev) and `api/*.js` (Vercel).
- `src/canvas.js`: player pointer strokes, undo/clear, persona pen-drag animation with humanized wobble, JPEG snapshots, `version` counter.
- `src/main.js` (~1000 lines, everything else): intro with live demo sketch + match card, mic preflight, connect with plain-language errors and auto-retry on capacity, 4 alternating 60 s rounds, fixed 7 s "look" beat, tools `look_at_canvas` / `submit_guess` / `draw_next_part`, referee (`src/judge.js`), letter hints, scoring, deferred reveal of Mira's correct guess until she stops speaking, reconnect replays the round, tab takeover via BroadcastChannel, hide-tab hang-up after 3 min, end screen with thumbnails.
- `src/session.js`: SDK wrapper + error → words. `src/words.js`, `src/data/fallback-sketches.json` (16 words).

Gaps against the backlog (what this plan builds): no modes (no co-op), no lobby choice; fixed-interval looking instead of an attention controller; drawing is not adaptive to guesses; no voice commands / hint / give-up / hold-guesses; no pointing; no captions or real activity status; no eraser/redo, preferences, sound toggle; recap has no highlights; guess judge lacks negation/"or"/last-guess policy; no round IDs on tool results; monolithic `main.js`; no tests; DECISIONS/DX/TRANSCRIPT/README not written.

User feedback already received (keep fixed): persona drew too fast, too perfect, too descriptive; reveal came before she finished speaking; low rapport. Fixes are in the uncommitted diff — keep them.

## 2. Target architecture (map onto the existing code, don't rewrite working parts)

```
src/
  main.js            boot + wiring only (screens, event listeners)          [shrinks]
  game/rules.js      PURE: modes, round plan, deadlines, scoring policies,  [new, tested]
                     finalizeRound(state, outcome) single path, streaks
  game/state.js      authoritative game store: {gameId, mode, rounds[], index,
                     phase, round:{id, word, deadline, revision...}} + subscribe()  [new]
  game/attention.js  visual attention controller (when Mira inspects)       [new, tested]
  game/drawing.js    Mira's drawing queue: planned parts + adaptive batches,
                     cancellation by roundId                                [new]
  tools.js           tool registry: name -> {roles, phases, validate(args), run()}  [new]
  judge.js           + negation, "X or Y", last-guess policy                [extend, tested]
  canvas.js          + eraser, redo, revision events, overlay layer (point_at) [extend]
  session.js         unchanged API; add activity status hooks               [small]
  ui/*.js            lobby, hud (status, captions, score), feed, gallery, notices [split from main.js]
server/
  persona.js         ONE new prompt + tool set (Phase 2)
  sketch.js          + POST /api/sketch {mode:"adapt"} for adaptive batches [extend]
test/                node:test unit tests (no new deps): judge, rules, attention, tools validation
```

State machine (from the backlog, mapped): `lobby → connecting → (warmup) → round(human|ai) → result → … → gallery`; `round → paused` on call end; `paused → round` (replay same round, same word, fresh timer) or `gallery`. Each round has `roundId = ${gameId}:${index}:${attempt}`. **Every async continuation (tool result, animation end, adapt fetch, deferred reveal, timers) re-checks `roundId` before touching state.** `finalizeRound` is the only function that ends a round, idempotent per roundId (first outcome wins; timer vs correct-guess race resolved by comparing `guessAt <= deadline`).

## 3. Phases

Time budgets are ceilings. If a phase overruns by >50%, cut its P2 items and move on.

### Phase 0 — Baseline safety (20:20–20:35)
- Commit the current uncommitted fixes (persona tone, slower/looser drawing, deferred reveal, hover bug fix). Commit message lists them.
- `package.json`: add `"deploy": "vercel build --prod && vercel deploy --prebuilt --prod"`; `test` already `node --test test/`.
- Add `test/judge.test.js` covering current judge behaviour (exact, plural, alias, typo, close, sentence containing word). Run `npm test`.
- Deploy; curl the live alias (`/` 200, `POST /api/token` returns a token); check footer hash equals `git rev-parse --short HEAD`.
- **Done when:** committed, deployed, tests pass.

### Phase 1 — Core refactor: authoritative state, rules, tool registry, judge (20:35–21:25) [P0]
- Create `src/game/rules.js` (pure): `MODES = {versus, team}`, `planRounds(mode)` (4 rounds alternating human/ai; **round length 50 s** so 4 rounds + transitions + ~30 s connect fit under 5 min), `scoreOutcome(mode, outcome)`:
  - versus (keep current): guesser `50 + 50*timeLeftRatio`, drawer bonus 30, zero if the word was leaked; hint used reduces guesser points by 15 each.
  - team: `100 + floor(50*ratio) - 10*hintsUsed` (min 100 when solved), `+10` if streak ≥ 2 where streak **includes** the current solve; unsolved = 0 and resets streak; goal "solve 3 of 4".
  - `finalizeRound(state, outcome)` idempotent by roundId.
- Create `src/game/state.js`: single store + `subscribe`; move game/round state out of `main.js`. Timer derives from `deadline` (`Date.now()`), pause stores `remainingMs`.
- Create `src/tools.js`: registry `{ name, roles:["human-draws"|"ai-draws"], phases:["round"], validate(args) -> {ok, value|error}, run(ctx) }`. Unknown tool, wrong role/phase, stale roundId, bad args → `{error:{message}}` the persona can say. Tool results always include `round_id`, `canvas_version`, `time_left_s`. Duplicate `callId` → return the first result (memo map per round).
- Extend `src/judge.js`: negation ("not a cat", "isn't a cat", "no cat") → not a guess; "cat or dog" → judge each candidate, correct if any (document policy); "I thought cat, now dog" → use the last candidate after "now|actually|no wait"; substrings never score ("caterpillar" vs "cat" → wrong/close, never correct). Add tests for every row of the backlog's table §4.4.
- `test/rules.test.js`: scoring both modes, streak convention, finalize idempotency, timeout-vs-correct race.
- **Done when:** game plays exactly as before through the new modules (user smoke test), tests pass, commit.

### Phase 2 — Persona contract, ONE review (21:25–21:45) [P0/P1]
Rewrite `server/persona.js` once, covering both modes and all tools, then stop touching it.
- Prompt: keep the current character (playful, cheeky, AI host named Mira, says she's an AI, English only), add: mode framing comes from the app at game start ("versus": friendly rivalry; "team": encouraging partner); never claim to see the canvas without a successful `inspect_canvas`; distinguish guesses from facts; never reveal hidden state or change scores; react to real events only; very short lines; allow silence; when drawing, no describing/naming; when a player asks to change the drawing ("make it bigger", "what's that bit?"), use `draw_next_part` with `adjust`.
- Tools (≤16, small descriptions, JSON Schema with `additionalProperties:false`):
  - `inspect_canvas {}` (replaces `look_at_canvas`): image + metadata.
  - `submit_guess {guess}`.
  - `draw_next_part {adjust?: string ≤ 80}`: next batch of Mira's drawing; `adjust` = what to emphasize or clarify.
  - `point_at {x:0..1, y:0..1, note?: string ≤ 40}`: briefly highlight a spot on the canvas (P2 visual).
  - `get_game_state {}`: role-filtered (never the human's word).
  - `request_hint {}`: in AI-draws rounds reveals a letter on the player's screen (costs points per mode rules).
  - `game_action {action: "hold_guesses"|"resume_guesses"|"give_up"|"look_again"|"play_again"}`: app validates; `give_up` requires the player's clear intent (tool description says so) and the app still shows a 3 s "Giving up… Undo" toast before finalizing.
- `TOOL_INSTRUCTIONS`: one line per tool, as now.
- Mint once via the dev server (`curl -X POST localhost:5173/api/token -H 'content-type: application/json' -d '{"visitorId":"devtest-phase2"}'`) and check the server log for `warnings`. If refused (`app_review_refused`), read `detail`, fix only that part, retry **at most once**; if refused twice, restore the committed prompt and tell the user.
- Update `main.js`/`tools.js` names (`look_at_canvas` → `inspect_canvas`) in the same commit.
- **Done when:** token mints with no warnings; commit.

### Phase 3 — Visual attention controller (21:45–22:10) [P0/P1]
Replace the fixed 7 s beat in `tick()` with `src/game/attention.js` (pure, tested with fake clock):
- Inputs: canvas revisions (stroke end, undo, erase, clear), pointer-idle time, persona/user speaking, inspect in flight, explicit requests (button "Ask Mira to look", voice "look again" via `game_action`).
- Rule: inspect when **changed since last inspection** AND (pointer idle ≥ 1.5 s after ≥ 2 new strokes, OR a clear/undo happened, OR ≥ 10 s since last inspection with any change) AND nobody speaking AND none in flight AND ≥ 4 s since last inspection. Explicit request bypasses idle/min-gap (not in-flight).
- Before nudging, send `append("thinking", "The canvas changed: revision N, +K strokes since you last looked.")` then `append("instructions", "Inspect the canvas and react…")`. Tool result echoes the revision actually captured; `changed_since_last_inspection` boolean. Same revision twice → result says "unchanged since your last look; don't repeat earlier guesses".
- Snapshot only the canvas (already true), 640 px JPEG.
- **Done when:** tests for each trigger; user confirms Mira looks after pauses, not constantly, and re-guesses after an erase.

### Phase 4 — Adaptive drawing (22:10–22:50) [P1, signature]
- `server/sketch.js`: accept `{word, mode:"adapt", drawn:[compact strokes so far, ≤ 40 strokes], guesses:[last 4 wrong], adjust}` → model returns **1–3 new strokes** (same schema, one part) that emphasize the most distinguishing feature given the wrong guesses or the request. Same validation (`normalizeSketch`), 6 s timeout, `max_tokens` 600. Prompt: "the player guessed X, Y; add the feature that tells it apart; don't redraw existing lines; no text".
- `src/game/drawing.js`: queue per roundId. `draw_next_part(adjust?)`: if `adjust` or new wrong guesses since last batch and OpenRouter available → adapt batch (fallback: next planned part); else next planned part. When planned parts run out, further calls with wrong guesses produce adapt batches (cap 4 extra). One batch animates at a time; a new call waits for the current batch. Cancel animation on finalize/restart/pause (by roundId). Result `{status:"completed"|"cancelled"|"rejected", canvas_version, parts_left, adapted:true|false}` sent only after the animation really finished.
- Mira's speech on wrong guesses: append thinking "player guessed horse (wrong)" so she can respond "not a horse… let me fix that" and call `draw_next_part` with `adjust`.
- **Done when:** user sees a wrong guess lead to a new distinguishing stroke batch; without OpenRouter (unset the env locally) the round still completes with planned parts.

### Phase 5 — Team-up mode (22:50–23:10) [P1]
- Lobby: two choices on the intro ("Versus Mira" default, "Team up"), remembered in `localStorage`. Copy from backlog §2.2. Changing mode resets only game state, not the call.
- Rules from Phase 1. HUD in team mode: one shared score, "Solved 2 of 4 · goal 3", streak indicator. Mode framing append at game start and on mode change. Same rounds, tools, canvas.
- End: team gallery celebrates both ("You drew X, Mira guessed it in 12 s").
- **Done when:** both modes reach an ending; tests for team scoring pass.

### Phase 6 — Onboarding, presentation, accessibility (23:10–23:35) [P0 for onboarding, P1 polish]
Follow `.claude/skills/ui-guidelines` (read SKILL.md + references/field-guide.md first). Keep the existing visual identity (two inks, match card, live demo sketch).
- Lobby: one sentence per role, mode choice, Start, mic note; Start disabled + "Starting…" after click (double-click guard).
- Connecting: practice canvas clearly labeled "Warm-up, not scored", cleared at round 1; real status from SDK events with a Cancel button (calls `session.stop()`).
- Real activity status under the video, from events only: Listening (user speaking), Looking (inspect tool in flight), Drawing (animation running), Speaking (`speaking-changed` avatar), Waiting. Live caption of Mira's current sentence (`output_transcript.delta`, cleared at reply start), with a toggle.
- Round HUD controls (visible equivalents of voice commands): Hint (AI-draws rounds), Give up (confirm toast with Undo 3 s), Hold guesses / Resume (human-draws rounds; sends floor hold with reason, release on resume), Ask Mira to look.
- Canvas: eraser (player strokes only), redo, keyboard shortcuts (Cmd/Ctrl+Z, Shift+Cmd/Ctrl+Z), touch tested via devtools emulation, overlay layer for `point_at` (ring + note, 2 s, excluded from snapshots).
- Settings persisted (localStorage): Mira volume, captions on/off, sound effects on/off (short WebAudio blips for correct/close/round end; off by default if `prefers-reduced-motion`? no, separate), mode.
- Accessibility: visible focus everywhere, all controls keyboard-operable, `aria-live` for verdicts and timer milestones (not every second), verdicts always word + colour, contrast ≥ 4.5:1, 320 px reflow, reduced motion respected.
- **Done when:** user checks desktop + narrow (devtools 390 px) + keyboard-only pass.

### Phase 7 — Final gallery and highlights (inside Phase 6 slot if time; else cut) [P1]
- Gallery of real snapshots (already captured per round) with word, who drew, solved by, time; highlights computed from real data only: fastest solve, closest miss (a "close" verdict), funniest = longest chain of wrong guesses. Farewell append passes one real highlight so Mira can mention it. Play again (same mode) / Switch mode / I'm done (hangs up).

### Phase 8 — Reliability pass (23:35–23:45, plus fixes found by the user earlier) [P0]
Walk the backlog §6 table and §7 "Real people" list on the dev server and on the live link; fix what breaks. Must-check: decline mic (does `connect()` reject with `MediaAccessError` or emit `media-failed`? handle both; typed guesses then reach Mira via `response.item.create`), double-click Start, two tabs, idle 5 min before Start, restart during Mira's drawing, end call mid-round + reconnect, `capacity_unavailable` (simulate by throwing an `ApiError`-shaped error in dev only, remove after), refresh during a game, persona off-topic/rude/"what's the word?" handling. Record which ones were verified live vs by reasoning.

### Phase 9 — Freeze and deliver (start by 23:45, finish by 00:50) [P0]
1. Feature freeze. `npm test`, `npx vite build`, commit, `npm run deploy`, verify live: incognito cold run to the ending (user), footer hash = HEAD, token route OK, no key in bundle: `grep -r "nk_" .vercel/output/static` returns nothing.
2. Clean-checkout test: `git clone . /tmp/dms-check && cd /tmp/dms-check && cp ../TakeHome_NL/.env . && npm install && npm run dev` → persona appears (user confirms). Time the install.
3. `README.md` at root: live link, one-line pitch, `npm install` / `npm run dev`, `.env` with `NUANCE_API_KEY` (OpenRouter optional), Node ≥ 22.12, tests, deploy/rollback, mention `preparation/hello-world` as the pre-assessment hosting check.
4. `DECISIONS.md` (template already at root; line 1 live link, line 2 passcode blank, line 3 demo link if needed): how Mira sees (inspect tool + attention controller) and draws (tool-driven batches from an OpenRouter plan + adaptive batches, bundled fallback, humanized animation), API parts used, deploy/rollback (`vercel rollback` / promote previous deployment; prebuilt deploys pin the commit), three decisions with costs, where we went past the first pass, what we did not do, one more week, one real mistake + check (candidates that really happened: hover appended pointer points to Mira's stroke — caught by the user's manual test; `vercel link` appended `.env*` to `.gitignore`, overriding `!.env.example` — caught by `git check-ignore`; prompt-log hook made every build "+local" — caught by grepping the bundle for the hash), time spent (~6 h).
5. `DX.md`: only real friction (candidates: images reach the persona only via tool results so attention must be orchestrated by appends; no doc on how long `submit_guess`-style tool calls lag the spoken words, which forced the deferred-reveal workaround; SDK pinned 0.40.0 in quickstart vs 0.44.0 latest). Say fewer than three if fewer.
6. `TRANSCRIPT.md`: export this agent session from `~/.claude/projects/-Users-ekarati-Developer-TakeHome-NL/*.jsonl` (user + assistant text, tool names) with a script that **redacts** `nk_…`, `st_…`, `sk-or-…` patterns; also include `docs/prompt-log.md`. Grep the result for both real keys before committing.
7. `demo.mp4`: the user records ≤ 3 min of a real session (QuickTime screen recording with sound). If > ~25 MB, upload elsewhere (no sign-in) and put the link on DECISIONS.md line 3.
8. Zip: `git archive` is NOT enough (needs `.git`). Build with `zip -r ../submission.zip . -x 'node_modules/*' '.env' '.env.local' '.vercel/*' 'dist/*' 'reference/*.pdf' '*.DS_Store'`; then `unzip -l` to inspect, confirm `.git/` present, size ≤ 30 MB, and run the key scan on the unzipped copy and on `git log -p`. Hand the zip path + live link to the user for upload (user uploads; never submit on their behalf).

## 4. Cut list (in order) if behind schedule
1. `point_at` visuals (keep the tool registered; return "not available" gracefully).
2. Sound effects toggle.
3. Highlights in the gallery (keep the plain gallery).
4. Adapt batches after planned parts run out (keep adapt only on wrong guesses).
5. Team-up mode (last resort: hide the mode switch, keep rules code).
Never cut: Phase 0, 1 (judge + finalize safety), 2, 8 must-checks, 9.

## 5. Manual test script to hand the user after each phase (adapt per phase)
Chrome, http://localhost:5173 (dev server: `npm run dev`). 1) Start, allow mic. 2) Round 1 draw: pause after 2 strokes → Mira looks; erase → she looks again. 3) Round 2: guess wrong out loud ("horse") → she adjusts the drawing. 4) Say "give me a hint" / press Hint. 5) Interrupt her mid-sentence. 6) Mute mic, type a guess. 7) End call mid-round → Reconnect. Report: time-to-first-words, any wrong verdict, anything confusing on screen.

## 8. Key scan (run before every commit and on the zip)
```
KEY=$(grep NUANCE_API_KEY .env | cut -d= -f2); OR=$(grep OPENROUTER_API_KEY .env.local | cut -d= -f2)
git grep --cached -l -F "$KEY"; git grep --cached -l -F "$OR"   # both must print nothing
```
