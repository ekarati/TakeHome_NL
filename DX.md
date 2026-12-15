# DX notes

Up to three things in the Nuance Live API, SDK or docs that cost you the most
time. Be specific: the page, the call, the message you saw. Give the fix you
would ship for each one. If you met fewer than three, say so and leave the
rest empty.

## 1. The final user transcript arrives only after the persona has started answering
- **What happened:** the app, not the persona, judges spoken guesses. The docs (Transcripts) say "When the persona starts answering, `session.input_transcript.done` gives you the full text of what the user just said". So by the time the app has the player's final words, the persona is already replying without the verdict. Players heard "hmm, the app doesn't seem to be taking your answer", and then the round ended as correct a second later.
- **What it cost:** about an hour. The workaround judges the `session.input_transcript.delta` stream as it arrives, freezes the solve time at the first correct match, accepts a later `replaces_event_id` correction, and adds a prompt rule never to comment on the app's verdict.
- **The fix I would ship:** a final user-turn event (or an `end_of_turn` flag on the last delta) that fires before the response is generated. Also an option for the app to hold the reply until it has appended its context (for example `response.wait_for_app: true` on the turn, released by the app's next `append` or `response.create`).

## 2. A floor hold silently swallows appended instructions
- **What happened:** in Team up, a second session (the rival) gets `session.floor.hold` while the host speaks, so the two never talk at once. Requests to look and guess were sent to her with `conversation.append("instructions", …)`. After her first hello she went silent for the rest of the game. There was no error and no event, and the instructions simply never produced a turn. The Floor section says a hold "keeps the persona from speaking up on its own", but it doesn't say whether an appended instruction counts as "on its own" or whether it is queued or dropped when the hold ends.
- **What it cost:** a play-tester's game, and about 40 minutes to find. The fix was `session.floor.release` followed by `response.create`, which she then answered every time.
- **The fix I would ship:** document exactly which inputs a hold blocks (append kinds, `response.create`, tool results). Queue blocked instructions and deliver them on release, or emit a `conversation.append.deferred` / `dropped` event so the app can tell.

## 3. No way to join a conversation without a microphone
- **What happened:** players who decline the microphone, or have none, cannot play at all. The docs say `session.started` "arrives once the persona can hear the microphone, and may never come without one". So "type your guesses instead" was impossible, and the first error copy promised a typing fallback that could not work.
- **What it cost:** about 30 minutes to find out and rewrite every microphone message honestly ("Mira can only join when this browser can use your microphone"), plus a canvas-only warm-up so a declined microphone isn't a dead end.
- **The fix I would ship:** a `microphone: "none"` (listen-only) session option where the persona speaks and the user takes part through `append` and tool calls only. Typed input is common in games and on shared computers.
