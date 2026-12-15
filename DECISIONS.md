Live link: https://draw-me-something.vercel.app
Passcode (if any): none

# Decisions

Draw Me Something: a drawing-and-guessing game with an AI host on Nuance Live. Three modes: Versus (take turns drawing and guessing against Mira or Sonia), Team up (you and your host against the other persona, a second live session), and Describe it (one describes a secret word, the other draws and guesses).

## How the persona sees the canvas and how it draws, and why
- **Seeing:** only through the `inspect_canvas` tool, whose result is a JPEG of the canvas (`input_image`) plus facts (strokes, time left, earlier wrong guesses). After the game, the same tool returns up to 4 finished drawings, the documented limit. Nothing streams. An attention controller (`src/game/attention.js`) decides when to ask her to look: after a pause or a real change, and never twice at the same picture. Why: it is the only channel the brief allows, and looking on purpose sounds natural ("a wobbly circle… an egg?") and keeps token use flat.
- **Drawing:** I split the work. Nuance Live runs the personas (voice, face, conversation, tools), and a separate drawing model on OpenRouter produces the strokes. `draw_next_part` animates a stroke plan that this model returns as JSON. I tried Haiku, Sonnet and DeepSeek for it and settled on Sonnet 5.5 for plans, added parts and teammate turns, told to draw like a hurried party player. When the guesser is confused, the model chooses between adding a telling part or context (water and a fish for a walrus) and restarting with a different picture, such as a rebus. The persona never draws freehand, so a bad model reply cannot reach the canvas unchecked: every sketch is validated (`src/sketch-schema.js`). Without `OPENROUTER_API_KEY`, 16 bundled sketches are used instead.
- **Who decides:** the app owns the words and every verdict. The persona never receives the player's word, and the persona's own guesses go through `submit_guess` and are judged by the app (`src/judge.js`).

## Which parts of the API it leans on
- Session tokens: `POST /session-tokens` with persona, system prompt, `responses` delegation with 7 tools, the `stay_quiet` runtime tool, the camera off and an `end_user_id`, minted per Start.
- Tool calls with image results, and `conversation.append` (thinking / instructions) for live round context, so the reviewed prompt never changes per round.
- `response.create`, `session.floor.hold` and `session.floor.release`, transcript deltas (to judge spoken guesses before the persona answers), `speaking-changed`, and `user.muteAudio()` / `user.unmuteAudio()`, which routes the mic to one persona in the post-game chat.
- Two concurrent sessions in one page for the rival (2 of the 3 seats per Team up game).

## How I deploy it, and how I would roll back a bad release
`npm run deploy` runs `vercel build --prod && vercel deploy --prebuilt --prod`. Keys live in Vercel environment variables and the footer shows the commit hash. To roll back, run `vercel rollback` (or promote the previous deployment in the dashboard), check the footer hash, then fix forward on `main`.

## Three decisions, and what each one cost
1. **The app, not the persona, judges guesses.** Spoken guesses are judged from live transcript deltas, then only the guess is extracted ("don't tell me it's a mouse trap" becomes "mouse trap"). Cost: a text matcher (aliases plus edit distance) misses unusual synonyms, so Hint and Skip exist. It also took a prompt rule and early judging to stop her saying "the app isn't taking your answer".
2. **A second live persona as the rival** instead of a scripted bot. Cost: two seats per game, and turn-taking work: holds in both directions, a delayed hello, relaying what each says, and mic routing after the game. It also caused a bug where the rival went silent (see the next section).
3. **A sketch model for the AI's drawings.** Haiku was fast but its added parts looked like random lines, and DeepSeek was the cheapest but its doodles were often unreadable (a walrus nobody could guess). So I settled on Sonnet 5.5. Cost: OpenRouter dependency and about 20 times the cost per sketch. Plans are fetched a round ahead to hide the roughly 4 s latency, and the bundled fallback keeps the game playable without it.

## Where I went past the first pass, and why
- **Interruption and floor control:** "wait, I'm not done" holds her floor.
- **Retries and messages:** automatic capacity retries, and plain-language messages for each token and session failure.
- **Guarding against real people:** one tab at a time, microphone denial explained honestly, idle hang-up.
- **Team up became a real three-way game:** odd rounds you and your teammate take turns on one canvas; even rounds the rival draws and you two guess together.
- **The results screen became a conversation:** both AI players get a factual game summary, plus achievements computed from the game.
- **Every fix came from playing:** I shared the live link with a few friends during the build (I wish I'd had more testers). They liked the game modes and the UI, and found talking to the AI personas fun. Between their feedback and my own testing they turned up real bugs: the rival going silent, the teammate drawing a separate picture, chatter recorded as guesses, and drawings that were too rough. Each was reproduced in headless Chrome with real sessions before being fixed.

## What I deliberately did not do
No accounts, server-side storage, camera, or stored audio or transcripts. History is the last 5 results in `localStorage`. I also built no global rate-limit store: the per-instance limiter is best effort, and the Nuance limits are the real ceiling.

## What I would build with one more week
- An evaluation set for the sketch model (recognisability per word, judged against a fixed image set).
- An LLM-assisted synonym judge whose verdict the app still owns.
- A shared rate limit (KV).
- Mobile touch tuning.
- Human-vs-human rooms with an AI host.

## One real mistake, and the check that caught it
I always run a key scan before committing: `git grep --cached -F -e "$KEY" -e "$OR"`. Once my agent chained it after a test command with `&&`. The test grep failed, so the key variables were never set, and the scan ran with empty patterns. An empty pattern matches every file, and the output listed every tracked file. That looked alarming, and it was the clue: a real leak would list one or two files. Since then the agent checks that both keys are loaded before scanning (`[ ${#KEY} -gt 10 ]`), and an empty scan with the keys loaded is the pass condition. A second one: Team up rounds never fetched their sketch ahead, silently fell back to the bundled words, and served easy words like "cat". A player noticed, and the agent traced it while tuning timeouts.

## Time spent and AI use
About 5 h 45 min inside the window (start 19:18), plus the permitted preparation (docs study, hosting check) before it. I built it with Claude Code: Opus 5.5 for planning and complex tasks, Sonnet 5.5 for carrying out plans, and Astra 6.3 for the UI. The session is in `TRANSCRIPT.md`.
