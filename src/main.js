// The game: rounds, timer, referee, and the bridge between the shared canvas and
// the persona. The app owns the truth (words, verdicts, score); the persona is
// told about it through tool results and appends.
import { createCanvas, PERSONA_COLOR } from "./canvas.js";
import { createSession, explain, explainEnd, micProblem } from "./session.js";
import { judgeGuess, mentionsWord, guessPoints, DRAWER_BONUS } from "./judge.js";
import { PLAYER_WORDS, FALLBACK_WORDS, LIVE_WORDS, pick, aliasesFor } from "./words.js";
import { normalizeSketch } from "./sketch-schema.js";
import fallbackSketches from "./data/fallback-sketches.json";

const ROUND_SECONDS = 60;
const LOOK_EVERY_MS = 7000; // the persona looks at the player's drawing on a fixed beat
const ROUNDS = ["you", "mira", "you", "mira"];

const $ = (id) => document.getElementById(id);
const el = {
  intro: $("intro"), game: $("game"), end: $("end"),
  start: $("start"), video: $("avatar-video"), audio: $("avatar-audio"),
  hostOverlay: $("host-overlay"), hostOverlayText: $("host-overlay-text"), speaking: $("speaking"),
  callStatus: $("call-status"), micToggle: $("mic-toggle"), volume: $("volume"),
  restart: $("restart"), hangup: $("hangup"), youStatus: $("you-status"),
  roundNum: $("round-num"), roundRole: $("round-role"), word: $("word"),
  timer: $("timer"), timerFill: $("timer-fill"), timerText: $("timer-text"),
  canvas: $("canvas"), pen: $("pen"), banner: $("canvas-banner"), interstitial: $("interstitial"),
  toolbar: $("toolbar"), undo: $("undo"), clear: $("clear"), look: $("done-drawing"),
  scoreYou: $("score-you"), scoreMira: $("score-mira"), scorecard: $("scorecard"), feed: $("feed"),
  guessForm: $("guess-form"), guessInput: $("guess-input"), guessSend: $("guess-send"),
  notice: $("notice"), noticeTitle: $("notice-title"), noticeBody: $("notice-body"), noticeActions: $("notice-actions"),
  endTitle: $("end-title"), endScores: $("end-scores"), recap: $("recap"), again: $("again"), leave: $("leave"), endNote: $("end-note"),
  takeover: $("takeover"), takeHere: $("take-here"), commit: $("commit"),
};

el.commit.textContent = typeof __COMMIT__ === "string" ? __COMMIT__ : "dev";
const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)").matches;

// ---------------------------------------------------------------- state

const game = {
  phase: "intro", // intro | warmup | between | round | over
  index: -1,
  rounds: [],
  scores: { you: 0, mira: 0 },
  round: null,
  greeted: false,
};
const call = { micAllowed: true, micMuted: false, personaSpeaking: false, userSpeaking: false, reply: "", startAttempts: 0, wantLive: false };

const board = createCanvas({ canvas: el.canvas, pen: el.pen, onStroke: () => updateLookButton() });

// ---------------------------------------------------------------- tiny ui helpers

function show(screen) {
  for (const s of [el.intro, el.game, el.end]) s.hidden = s !== screen;
}

function setStatus(text, tone) {
  el.callStatus.textContent = text;
  el.callStatus.dataset.tone = tone;
}

function hostOverlay(text) {
  el.hostOverlay.hidden = !text;
  if (text) el.hostOverlayText.textContent = text;
}

function notice(problem, actions = []) {
  if (!problem) {
    el.notice.hidden = true;
    return;
  }
  el.noticeTitle.textContent = problem.title;
  el.noticeBody.textContent = problem.body;
  el.noticeActions.replaceChildren(
    ...actions.map(([label, fn, primary]) => {
      const b = document.createElement("button");
      b.type = "button";
      b.className = `btn ${primary ? "btn-primary" : "btn-ghost"}`;
      b.textContent = label;
      b.addEventListener("click", fn);
      return b;
    }),
  );
  el.notice.hidden = false;
}

function banner(text, tone = "info", ms = 0) {
  el.banner.textContent = text ?? "";
  el.banner.dataset.tone = tone;
  el.banner.hidden = !text;
  clearTimeout(banner.t);
  if (text && ms) banner.t = setTimeout(() => (el.banner.hidden = true), ms);
}

function youStatus(text) {
  el.youStatus.textContent = text ?? "";
}

// ---------------------------------------------------------------- session wiring

const session = createSession({
  video: el.video,
  audio: el.audio,
  onChange: handleCallEvent,
  onInterfaceEvent: handleInterfaceEvent,
  onToolCall: handleToolCall,
});

function handleCallEvent(event, c) {
  switch (event.type) {
    case "state-changed":
      if (event.state === "connecting") setStatus("Connecting", "wait");
      if (event.state === "queued") {
        setStatus("Waiting for a seat", "wait");
        hostOverlay("Lots of players right now. Waiting for a free seat…");
      }
      if (event.state === "connected") setStatus("Live", "ok");
      break;
    case "avatar-preparing":
      hostOverlay("Mira is getting ready. This can take up to 30 seconds.");
      break;
    case "join-slow":
      hostOverlay("Still connecting, slower than usual. A VPN or privacy extension can block video calls.");
      break;
    case "avatar-ready":
    case "avatar-presented":
      hostOverlay(null);
      el.video.muted = false;
      if (event.type === "avatar-presented") onPersonaReady();
      break;
    case "speaking-changed":
      if (event.participant === "avatar") {
        call.personaSpeaking = event.isSpeaking;
        el.speaking.hidden = !event.isSpeaking;
        if (event.isSpeaking) call.reply = "";
      } else {
        call.userSpeaking = event.isSpeaking;
        if (!call.micMuted && call.micAllowed) youStatus(event.isSpeaking ? "Mira hears you…" : "");
      }
      break;
    case "mic-silent-changed":
      youStatus(event.silent ? "No sound is reaching Mira from your microphone. Check it isn't muted on your device, or type your guesses." : "");
      break;
    case "media-failed":
      call.micAllowed = false;
      notice(micProblem(event.error?.reason), [["Try mic", retryMic, true], ["Keep typing", () => notice(null)]]);
      syncMicUi();
      break;
    case "network-changed":
      if (event.quality === "lost") {
        setStatus("Connection lost", "bad");
        banner("Your connection dropped. Trying to get it back…", "warn");
      } else if (event.quality === "poor") {
        setStatus("Weak connection", "warn");
      } else {
        setStatus("Live", "ok");
        if (el.banner.dataset.tone === "warn") banner(null);
      }
      break;
    case "link-poor":
      banner("Your connection has been weak for a while, so Mira may stutter.", "warn", 6000);
      break;
    case "session-ended":
      onCallEnded(event);
      break;
  }
}

function handleInterfaceEvent(event) {
  if (event.type === "session.output_transcript.delta") {
    call.reply += String(event.delta ?? "");
    // Backup referee: a correct word said out loud counts as Mira's guess.
    const r = game.round;
    if (game.phase === "round" && r?.who === "you" && !r.solved && mentionsWord(call.reply, r.word, r.aliases)) {
      solveRound("mira", { deferred: { text: r.word, via: "said out loud" } });
    }
  }
  if (event.type === "session.input_transcript.done") onPlayerSpoke(String(event.transcript ?? event.text ?? ""));
  if (event.type === "error") console.warn("Nuance Live error event", event.error ?? event);
}

async function connect() {
  if (session.active) return;
  call.wantLive = true;
  notice(null);
  setStatus("Connecting", "wait");
  hostOverlay("Calling Mira…");
  try {
    await session.start({ micAllowed: call.micAllowed });
    call.startAttempts = 0;
    if (!session.live && call.wantLive && game.phase !== "over") {
      // connect() resolved but the server ended the session while joining.
      setStatus("Not connected", "bad");
    }
  } catch (error) {
    console.warn("start failed", error);
    const problem = explain(error);
    setStatus("Not connected", "bad");
    hostOverlay("Mira isn't here right now.");
    if (problem.retry === "mic") {
      call.micAllowed = false;
      syncMicUi();
      notice(problem, [["Try again without mic", connect, true]]);
      return;
    }
    if (problem.retry === "auto" && call.startAttempts < 3) {
      call.startAttempts++;
      const wait = Math.min(problem.wait ?? 5, 20);
      notice({ title: problem.title, body: `${problem.body} Next try in ${wait} seconds (attempt ${call.startAttempts + 1} of 4).` }, [["Stop trying", stopTrying]]);
      connect.timer = setTimeout(() => call.wantLive && connect(), wait * 1000);
      return;
    }
    call.startAttempts = 0;
    notice(problem, problem.retry === "none" ? [] : [["Try again", connect, true]]);
  }
}

function stopTrying() {
  clearTimeout(connect.timer);
  call.wantLive = false;
  call.startAttempts = 0;
  notice({ title: "Stopped trying", body: "Mira isn't connected. Press Try again whenever you're ready." }, [["Try again", connect, true]]);
}

function onPersonaReady() {
  syncMicUi();
  if (!call.micAllowed) session.conversation?.user.muteAudio().catch(() => {});
  else if (call.micMuted) session.conversation?.user.muteAudio().catch(() => {});
  if (game.phase === "warmup") {
    session.send({
      type: "response.create",
      response: { instructions: "Greet the player in one short, warm sentence: you are Mira, their AI host. Then say round one is starting: they draw, you guess." },
    });
    setTimeout(() => game.phase === "warmup" && nextRound(), 2500);
  } else if (game.phase === "round" || game.phase === "between") {
    // Reconnected mid-game: brief the persona and replay this round from the start.
    session.append("thinking", `The call dropped and the player reconnected. The score is player ${game.scores.you}, Mira ${game.scores.mira}. The current round restarts now.`);
    session.send({ type: "response.create", response: { instructions: "Welcome the player back in one short sentence and say the round is restarting." } });
    startRound(game.index, { restart: true });
  } else if (game.phase === "over") {
    session.send({ type: "response.create", response: { instructions: "Say hi again in one short sentence and ask if they want another game." } });
  }
}

function onCallEnded(event) {
  setStatus("Disconnected", "bad");
  el.speaking.hidden = true;
  call.personaSpeaking = false;
  hostOverlay("Mira has left the call.");
  if (!call.wantLive) return; // we hung up on purpose
  call.wantLive = false;
  pauseRound();
  const problem = explainEnd(event);
  notice(problem, problem.retry === "none" ? [["See results", finishGame]] : [["Reconnect", connect, true], ["See results", finishGame]]);
}

async function hangUp(reason) {
  call.wantLive = false;
  clearTimeout(connect.timer);
  await session.stop();
  setStatus("Disconnected", "bad");
  hostOverlay(reason ?? "Call ended.");
  el.speaking.hidden = true;
}

// ---------------------------------------------------------------- microphone

async function preflightMic() {
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    stream.getTracks().forEach((t) => t.stop());
    call.micAllowed = true;
  } catch (error) {
    call.micAllowed = false;
    const reason = error?.name === "NotAllowedError" ? "permission-denied" : error?.name === "NotFoundError" ? "device-not-found" : error?.name === "NotReadableError" ? "device-in-use" : "unknown";
    notice(micProblem(reason), [["Try mic", retryMic, true], ["Keep typing", () => notice(null)]]);
  }
  syncMicUi();
}

async function retryMic() {
  notice(null);
  await preflightMic();
  if (call.micAllowed && session.live) {
    try {
      await session.conversation.user.unmuteAudio();
      call.micMuted = false;
    } catch (error) {
      call.micAllowed = false;
      notice(micProblem(error?.reason), [["Try mic", retryMic, true], ["Keep typing", () => notice(null)]]);
    }
  }
  syncMicUi();
}

function syncMicUi() {
  const off = !call.micAllowed || call.micMuted;
  el.micToggle.textContent = !call.micAllowed ? "Mic blocked" : call.micMuted ? "Unmute mic" : "Mute mic";
  el.micToggle.setAttribute("aria-pressed", String(off));
  el.micToggle.dataset.off = String(off);
  youStatus(!call.micAllowed ? "Mira can't hear you. Type your guesses in the box." : call.micMuted ? "Your mic is muted. Mira can't hear you." : "");
}

el.micToggle.addEventListener("click", async () => {
  if (!call.micAllowed) return retryMic();
  call.micMuted = !call.micMuted;
  const user = session.live ? session.conversation.user : null;
  await (call.micMuted ? user?.muteAudio() : user?.unmuteAudio())?.catch(() => {});
  syncMicUi();
});

el.volume.addEventListener("input", () => {
  el.audio.volume = Number(el.volume.value);
  el.audio.muted = Number(el.volume.value) === 0;
});

// ---------------------------------------------------------------- rounds

function planGame() {
  const used = new Set();
  game.rounds = ROUNDS.map((who) => {
    const list = who === "you" ? Object.keys(PLAYER_WORDS) : Object.keys(LIVE_WORDS);
    const word = pick(list, used);
    used.add(word);
    return { who, word, aliases: aliasesFor(word), sketch: null, sketchPromise: null, result: null, thumb: null };
  });
  game.used = used;
  game.scores = { you: 0, mira: 0 };
  game.index = -1;
  renderScores();
  // Fetch Mira's first sketch now, a round ahead, so drawing starts without a wait.
  prepareSketch(game.rounds[1]);
}

function prepareSketch(round) {
  if (!round || round.who !== "mira" || round.sketchPromise) return;
  round.sketchPromise = fetch("/api/sketch", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ word: round.word }),
    signal: AbortSignal.timeout(10_000),
  })
    .then((r) => (r.ok ? r.json() : null))
    .then((data) => normalizeSketch(data?.sketch, round.word))
    .catch(() => null)
    .then((sketch) => {
      round.sketch = sketch;
      round.source = sketch ? "live" : null;
      return sketch;
    });
}

/** Mira's sketch for this round: the live one if ready, else a bundled one (changing the word if needed). */
async function sketchFor(round) {
  prepareSketch(round);
  const live = await Promise.race([round.sketchPromise, new Promise((r) => setTimeout(() => r(null), 2500))]);
  if (live) return live;
  let word = round.word;
  if (!fallbackSketches[word]) {
    word = pick(Object.keys(FALLBACK_WORDS), game.used);
    game.used.add(word);
    round.word = word;
    round.aliases = aliasesFor(word);
  }
  round.source = "bundled";
  return normalizeSketch(fallbackSketches[word], word);
}

function nextRound() {
  const index = game.index + 1;
  if (index >= game.rounds.length) return finishGame();
  startRound(index);
}

async function startRound(index, { restart = false } = {}) {
  game.index = index;
  const round = game.rounds[index];
  game.phase = "between";
  clearInterval(game.tick);
  board.cancelAnimation();
  board.setEnabled(false);
  el.feed.replaceChildren();
  renderScores();
  const mine = round.who === "you";
  el.roundNum.textContent = `Round ${index + 1} of ${game.rounds.length}`;
  el.roundRole.textContent = mine ? "You draw · Mira guesses" : "Mira draws · you guess";
  el.word.replaceChildren();
  setTimer(ROUND_SECONDS, ROUND_SECONDS);

  interstitial(
    restart ? "Replaying this round" : `Round ${index + 1} of ${game.rounds.length}`,
    mine ? "Your turn to draw. Mira will guess." : "Mira draws. Say or type your guesses.",
  );
  const sketch = mine ? null : await sketchFor(round);
  prepareSketch(game.rounds[index + 2]);
  await wait(reducedMotion ? 1200 : 2600);
  if (game.index !== index || game.phase !== "between") return;
  el.interstitial.hidden = true;

  board.clear();
  game.round = {
    ...round,
    sketch,
    startedAt: Date.now(),
    deadline: Date.now() + ROUND_SECONDS * 1000,
    solved: false,
    leaked: false,
    guesses: [],
    partIndex: 0,
    drawing: Promise.resolve(),
    lastDrawAt: Date.now(),
    nudges: 0,
    lookAt: 0,
    lookVersion: -1,
    lookPending: false,
    hints: [],
  };
  game.phase = "round";

  if (mine) {
    board.setEnabled(true);
    showSecretWord(round.word);
    el.look.hidden = false;
    setGuessing(false);
    banner(index === 0 ? "Draw your word here. No letters or numbers! Mira looks every few seconds." : "Draw your word. Mira looks every few seconds.", "info", 5000);
    session.append("instructions", `Round ${index + 1} of 4 starts now. The player is drawing a secret word that you do not know. Cheer them on in a few words, then stay quiet until you are asked to look at the canvas.`);
  } else {
    el.look.hidden = true;
    showBlanks(round.word, []);
    setGuessing(true);
    banner(call.micAllowed && !call.micMuted ? "Say your guesses out loud, or type them below." : "Type your guesses below.", "info", 5000);
    session.append("instructions", `Round ${index + 1} of 4 starts now and it is your turn to draw. Your secret word is "${round.word}". Never say, spell or rhyme it. Call draw_next_part now and keep calling it until your sketch is finished, describing the shapes in a few words as you go.`);
  }
  game.tick = setInterval(tick, 500);
}

function pauseRound() {
  if (game.phase !== "round" && game.phase !== "between") return;
  clearInterval(game.tick);
  board.cancelAnimation();
  board.setEnabled(false);
  el.interstitial.hidden = true;
  game.phase = "between";
  banner("Paused while Mira is away. Reconnect to replay this round.", "warn");
}

function tick() {
  const r = game.round;
  if (game.phase !== "round" || !r) return;
  const left = Math.max(0, (r.deadline - Date.now()) / 1000);
  setTimer(left, ROUND_SECONDS);
  if (r.solved) return;
  if (left <= 0) return endRound(null);

  if (r.who === "you") {
    // Fixed-beat looking: only when there is something new to see and nobody is mid-sentence.
    if (r.lookPending && Date.now() - r.lookAt > 15000) r.lookPending = false;
    if (!r.lookPending && !board.isEmpty && board.version !== r.lookVersion && Date.now() - r.lookAt >= LOOK_EVERY_MS && !call.personaSpeaking && !call.userSpeaking) {
      askToLook();
    }
  } else {
    // Hints: reveal letters as time runs down.
    const used = 1 - left / ROUND_SECONDS;
    const wanted = used > 0.75 ? 2 : used > 0.45 ? 1 : 0;
    const letters = r.word.replace(/ /g, "").length;
    if (r.hints.length < Math.min(wanted, letters > 3 ? 2 : 1)) {
      const candidates = [...r.word].map((ch, i) => i).filter((i) => r.word[i] !== " " && !r.hints.includes(i));
      r.hints.push(candidates[Math.floor(Math.random() * candidates.length)]);
      showBlanks(r.word, r.hints);
    }
    // If the persona stops drawing with parts left, nudge it, then draw for it.
    const partsLeft = r.sketch.parts.length - r.partIndex;
    if (partsLeft > 0 && !r.busy && Date.now() - r.lastDrawAt > 9000) {
      if (r.nudges < 2) {
        r.nudges++;
        r.lastDrawAt = Date.now();
        session.append("instructions", "Keep drawing: call draw_next_part now.");
      } else {
        r.lastDrawAt = Date.now();
        drawNextPart("app").then(() => banner("Mira's drawing tool was slow, so the game drew the next part for her.", "info", 4000));
      }
    }
  }
}

function askToLook() {
  const r = game.round;
  r.lookPending = true;
  r.lookAt = Date.now();
  session.append("instructions", "Look at the canvas now with look_at_canvas, react in a few words to what you see, and send one guess with submit_guess.");
}

el.look.addEventListener("click", () => {
  const r = game.round;
  if (game.phase !== "round" || r?.who !== "you" || r.lookPending) return;
  if (board.isEmpty) return banner("Draw something first, then ask Mira to look.", "info", 3000);
  askToLook();
  banner("Mira is looking…", "info", 2500);
});

function updateLookButton() {
  el.look.disabled = board.isEmpty;
}

/** Draws the next part of Mira's sketch, one part at a time even if calls overlap. */
function drawNextPart(by = "persona") {
  const r = game.round;
  const job = r.drawing.then(async () => {
    if (game.round !== r || game.phase !== "round" || r.solved) return { round_over: true };
    const part = r.sketch.parts[r.partIndex];
    if (!part) return { parts_left: 0 };
    r.partIndex++;
    r.busy = true;
    await board.drawPart(part, { speed: reducedMotion ? 50 : 0.55 });
    r.busy = false;
    r.lastDrawAt = Date.now();
    return { drawn: part.label, parts_left: r.sketch.parts.length - r.partIndex, by };
  });
  r.drawing = job.catch(() => {});
  return job;
}

function onPlayerSpoke(text) {
  const r = game.round;
  if (!text || game.phase !== "round" || !r || r.solved) return;
  if (r.who === "you") {
    if (!r.leaked && mentionsWord(text, r.word, r.aliases)) {
      r.leaked = true;
      banner("You said your word out loud! Mira heard it, so her guess won't score this round.", "warn", 6000);
      session.append("thinking", "The player just said their own secret word out loud by accident. If you guess it now, the app will not give you points. Do not repeat the word.");
    }
    return;
  }
  const words = text.trim().split(/\s+/);
  if (words.length > 8) {
    // Long sentences are chat, unless they contain the answer.
    if (judgeGuess(text, r.word, r.aliases) !== "correct") return;
  }
  playerGuess(text, "voice");
}

function playerGuess(text, via) {
  const r = game.round;
  if (game.phase !== "round" || r?.who !== "mira" || r.solved) return;
  const guess = text.trim().slice(0, 60);
  if (!guess) return;
  const verdict = judgeGuess(guess, r.word, r.aliases);
  r.guesses.push(guess);
  addFeed("you", guess, verdict, via);
  if (verdict === "correct") return solveRound("you");
  const said = via === "typed" ? `typed the guess "${guess}"` : `said "${guess}"`;
  session.append("thinking", `The player ${said}. The app judged it ${verdict === "close" ? "close but not right" : "wrong"}. Do not say it is right.`);
  if (via === "typed" && !call.personaSpeaking) session.send({ type: "response.create", response: { instructions: `React in a few words to the player's ${verdict === "close" ? "close" : "wrong"} guess and keep the round going.` } });
}

el.guessForm.addEventListener("submit", (event) => {
  event.preventDefault();
  const text = el.guessInput.value;
  el.guessInput.value = "";
  playerGuess(text, "typed");
  el.guessInput.focus();
});

/** Resolves once Mira has stopped talking (after at least minMs), or after maxMs. */
function afterPersonaSpeech(minMs = 1600, maxMs = 7000) {
  return new Promise((resolve) => {
    const start = Date.now();
    let quietSince = 0;
    const poll = setInterval(() => {
      const t = Date.now() - start;
      if (call.personaSpeaking) quietSince = 0;
      else if (!quietSince) quietSince = Date.now();
      if (t >= maxMs || (t >= minMs && quietSince && Date.now() - quietSince >= 700) || !session.live) {
        clearInterval(poll);
        resolve();
      }
    }, 120);
  });
}

function solveRound(winner, { deferred = null } = {}) {
  const r = game.round;
  if (r.solved) return;
  r.solved = true;
  const left = Math.max(0, (r.deadline - Date.now()) / 1000);
  let points = guessPoints(left, ROUND_SECONDS);
  if (winner === "mira" && r.leaked) points = 0;
  game.scores[winner] += points;
  const drawer = r.who === "you" ? "you" : "mira";
  const bonus = points ? DRAWER_BONUS : 0;
  game.scores[drawer] += bonus;
  const result = { winner, points, bonus, seconds: Math.round(ROUND_SECONDS - left) };
  if (!deferred) return endRound(result);
  // Mira's guess is only confirmed on screen once she has finished saying it.
  clearInterval(game.tick);
  afterPersonaSpeech().then(() => {
    if (game.round !== r || game.phase !== "round") return;
    addFeed("mira", deferred.text, "correct", deferred.via);
    endRound(result);
  });
}

async function endRound(result) {
  const r = game.round;
  if (game.phase !== "round") return;
  game.phase = "between";
  clearInterval(game.tick);
  board.cancelAnimation();
  board.setEnabled(false);
  setGuessing(false);
  el.look.hidden = true;
  banner(null);
  const round = game.rounds[game.index];
  round.result = result ?? { winner: null, points: 0 };
  round.word = r.word;
  round.thumb = board.snapshot(320, 0.8);
  round.source = r.source ?? round.source;
  renderScores();
  showWord(r.word);

  const n = game.index + 1;
  let line;
  if (!result) {
    line = `Time's up. The word was ${r.word}.`;
    session.append("instructions", `Time is up for round ${n}. Nobody guessed it; the word was "${r.word}". React in one short sentence.`, { whileSpeaking: "revise" });
  } else if (result.winner === "you") {
    line = `You got it in ${result.seconds}s! +${result.points}`;
    session.append("instructions", `The app judged the player's guess correct: the word was "${r.word}". They scored ${result.points} points. Celebrate in one short sentence.`, { whileSpeaking: "revise" });
  } else {
    line = result.points ? `Mira got it in ${result.seconds}s. +${result.points} for Mira, +${result.bonus} for your drawing` : "Mira guessed it, but it doesn't score: the word was said out loud.";
    session.append("thinking", `The app confirmed your guess is correct. The word was "${r.word}". ${result.points ? `You scored ${result.points} points and the player got ${result.bonus} for the drawing.` : "It does not score because the player said the word out loud."}`);
  }
  interstitial(line, n < game.rounds.length ? "Next round coming up…" : "That was the last round.", result ? (result.winner === "you" ? "win" : "mira") : "none");
  await wait(reducedMotion ? 2500 : 3800);
  if (game.phase !== "between" || game.index !== n - 1) return;
  el.interstitial.hidden = true;
  nextRound();
}

function finishGame() {
  clearInterval(game.tick);
  board.cancelAnimation();
  game.phase = "over";
  notice(null);
  const { you, mira } = game.scores;
  el.endTitle.textContent = you > mira ? "You win!" : you < mira ? "Mira wins this time" : "It's a tie";
  el.endScores.innerHTML = "";
  el.endScores.append(scoreBlock("You", you), scoreBlock("Mira", mira));
  el.recap.replaceChildren(...game.rounds.map(recapItem));
  show(el.end);
  el.again.focus();
  if (session.live) {
    session.send({ type: "response.create", response: { instructions: `The game is over. Final score: player ${you}, Mira ${mira}. Say a warm goodbye in two short sentences and say they can press Play again.` } });
    // Free the seat once the goodbye has played; Play again reconnects.
    clearTimeout(finishGame.t);
    finishGame.t = setTimeout(() => game.phase === "over" && hangUp("Mira has left to make room for the next player."), 25000);
    el.endNote.textContent = "Mira will leave the call in a moment to make room for other players.";
  } else {
    el.endNote.textContent = "";
  }
}

function newGame() {
  clearTimeout(finishGame.t);
  game.phase = "warmup";
  planGame();
  show(el.game);
  board.clear();
  board.setEnabled(true);
  el.roundNum.textContent = "Warm-up";
  el.roundRole.textContent = "Doodle anything while Mira joins";
  el.word.replaceChildren();
  setTimer(ROUND_SECONDS, ROUND_SECONDS);
  el.feed.replaceChildren();
  if (session.live) {
    session.append("thinking", "The player started a new game. Scores are back to zero.");
    onPersonaReady();
  } else {
    connect();
  }
}

// ---------------------------------------------------------------- tools

async function handleToolCall(toolCall, conversation) {
  let output;
  let options;
  try {
    ({ output, options } = await runTool(toolCall));
  } catch (error) {
    console.warn("tool failed", toolCall.name, error);
    output = { error: { message: `${toolCall.name} failed in the app. Tell the player briefly and carry on.` } };
  }
  await conversation.sendToolResult(toolCall.callId, output, options).catch((e) => console.warn("sendToolResult failed", e));
}

async function runTool({ name, arguments: args }) {
  const r = game.round;
  const live = game.phase === "round" && r && !r.solved;
  const secondsLeft = live ? Math.round((r.deadline - Date.now()) / 1000) : 0;

  if (name === "look_at_canvas") {
    if (r) r.lookPending = false;
    if (!live) return { output: { round_running: false, message: game.phase === "over" ? "The game is over." : "No round is running right now, so there is nothing to look at." } };
    if (r.who === "you") r.lookVersion = board.version;
    const wrong = r.guesses.filter(Boolean);
    const status = r.who === "you"
      ? `Round ${game.index + 1} of 4. The player is drawing their secret word; ${secondsLeft} seconds left. ${board.isEmpty ? "The canvas is still empty." : `The canvas has ${board.strokeCount} strokes.`}${wrong.length ? ` Your wrong guesses so far: ${wrong.join(", ")}.` : ""}`
      : `Round ${game.index + 1} of 4. This is your own drawing of your secret word; ${secondsLeft} seconds left.`;
    if (board.isEmpty) return { output: status };
    return { output: [{ type: "input_text", text: status }, { type: "input_image", image_url: board.snapshot(640, 0.7) }] };
  }

  if (name === "submit_guess") {
    const guess = typeof args?.guess === "string" ? args.guess.trim().slice(0, 40) : "";
    if (!guess) return { output: { error: { message: "submit_guess needs a guess: one word or a short phrase." } } };
    if (!live || r.who !== "you") return { output: { verdict: "not_counted", message: live ? "It's your turn to draw, not to guess." : "No guessing round is running right now." } };
    const verdict = judgeGuess(guess, r.word, r.aliases);
    r.guesses.push(verdict === "correct" ? null : guess);
    if (verdict === "correct") {
      solveRound("mira", { deferred: { text: guess, via: "guess" } });
      return { output: { verdict: "correct", message: "Correct! The app has ended the round and updated the score." } };
    }
    addFeed("mira", guess, verdict, "guess");
    return { output: { verdict, message: verdict === "close" ? "Close, but not it. Try a related word." : "Wrong. Do not guess this word again." } };
  }

  if (name === "draw_next_part") {
    if (!live || r.who !== "mira") return { output: { round_over: true, message: live ? "It's the player's turn to draw, not yours." : "The round is over. Stop drawing." } };
    const result = await drawNextPart("persona");
    if (result.round_over) return { output: { round_over: true, message: "The round is over. Stop drawing." } };
    const left = result.parts_left;
    return {
      output: {
                parts_left: left,
        seconds_left: Math.round((r.deadline - Date.now()) / 1000),
        message: left > 0 ? "Call draw_next_part again now." : "Your sketch is finished. Stop drawing and say one short playful line, like asking if they can see it yet. Do not describe or name the drawing.",
      },
      options: left > 0 ? { reply: false } : undefined,
    };
  }

  return { output: { error: { message: `Unknown tool ${name}.` } } };
}

// ---------------------------------------------------------------- rendering

function setTimer(left, total) {
  const ratio = Math.max(0, Math.min(1, left / total));
  el.timerFill.style.strokeDashoffset = String(97.4 * (1 - ratio));
  el.timerText.textContent = String(Math.ceil(left));
  el.timer.dataset.low = String(left <= 10 && game.phase === "round");
  el.timer.setAttribute("aria-label", `${Math.ceil(left)} seconds left`);
}

function showSecretWord(word) {
  const wrap = document.createElement("div");
  wrap.className = "word-secret";
  wrap.innerHTML = `<span class="word-label">Your secret word</span><strong></strong><span class="word-note">Only you can see this</span>`;
  wrap.querySelector("strong").textContent = word;
  el.word.replaceChildren(wrap);
}

function showBlanks(word, revealed) {
  const wrap = document.createElement("div");
  wrap.className = "word-blanks";
  wrap.setAttribute("aria-label", `${word.replace(/ /g, "").length} letters`);
  for (const [i, ch] of [...word].entries()) {
    const span = document.createElement("span");
    span.className = ch === " " ? "gap" : "blank";
    span.textContent = ch === " " ? "" : revealed.includes(i) ? ch : "";
    wrap.append(span);
  }
  const count = document.createElement("span");
  count.className = "word-count";
  count.textContent = `${word.replace(/ /g, "").length} letters`;
  el.word.replaceChildren(wrap, count);
}

function showWord(word) {
  const wrap = document.createElement("div");
  wrap.className = "word-secret is-revealed";
  wrap.innerHTML = `<span class="word-label">The word was</span><strong></strong>`;
  wrap.querySelector("strong").textContent = word;
  el.word.replaceChildren(wrap);
}

function setGuessing(on) {
  el.guessInput.disabled = !on;
  el.guessSend.disabled = !on;
  el.guessInput.placeholder = on ? "Type a guess…" : "Guessing opens when Mira draws";
}

const VERDICT_TEXT = { correct: "Correct", close: "Close", wrong: "Not it" };
function addFeed(who, text, verdict, via) {
  const li = document.createElement("li");
  li.className = `feed-item is-${who}`;
  li.dataset.verdict = verdict;
  const name = document.createElement("span");
  name.className = "feed-who";
  name.textContent = who === "you" ? "You" : "Mira";
  const said = document.createElement("span");
  said.className = "feed-text";
  said.textContent = text;
  const chip = document.createElement("span");
  chip.className = "verdict";
  chip.textContent = VERDICT_TEXT[verdict];
  const how = document.createElement("span");
  how.className = "feed-via";
  how.textContent = via === "typed" ? "typed" : via === "voice" ? "said" : via;
  li.append(name, said, chip, how);
  el.feed.prepend(li);
}

function renderScores() {
  el.scoreYou.textContent = String(game.scores.you);
  el.scoreMira.textContent = String(game.scores.mira);
  el.scorecard.replaceChildren(
    ...game.rounds.map((round, i) => {
      const li = document.createElement("li");
      li.className = "match-round";
      li.dataset.who = round.who;
      li.dataset.state = i === game.index && !round.result ? "now" : round.result ? (round.result.winner ? "won" : "missed") : "next";
      const result = round.result
        ? round.result.winner === "you" ? `You guessed it +${round.result.points}` : round.result.winner === "mira" ? `Mira guessed it +${round.result.points}` : "Not guessed"
        : i === game.index ? "Now" : "";
      li.innerHTML = `<span class="match-n">Round ${i + 1}</span><strong>${round.who === "you" ? "You draw" : "Mira draws"}</strong><span class="match-result"></span>`;
      li.querySelector(".match-result").textContent = result;
      return li;
    }),
  );
}

function scoreBlock(name, value) {
  const div = document.createElement("div");
  div.className = "score";
  div.innerHTML = `<span class="score-name"></span><span class="score-val"></span>`;
  div.querySelector(".score-name").textContent = name;
  div.querySelector(".score-val").textContent = String(value);
  return div;
}

function recapItem(round, i) {
  const li = document.createElement("li");
  li.className = "recap-item";
  const img = document.createElement("img");
  img.alt = round.thumb ? `Round ${i + 1} drawing` : "";
  if (round.thumb) img.src = round.thumb;
  else img.className = "is-empty";
  const meta = document.createElement("div");
  const r = round.result;
  meta.innerHTML = `<span class="match-n">Round ${i + 1} · ${round.who === "you" ? "you drew" : "Mira drew"}</span><strong></strong><span class="muted"></span>`;
  meta.querySelector("strong").textContent = round.result ? round.word : "Not played";
  meta.querySelector(".muted").textContent = !r ? "" : r.winner === "you" ? `You guessed it in ${r.seconds}s (+${r.points})` : r.winner === "mira" ? (r.points ? `Mira guessed it in ${r.seconds}s (+${r.points})` : "Mira guessed it, no points") : "Nobody guessed it";
  li.append(img, meta);
  return li;
}

function interstitial(title, body, tone = "none") {
  el.interstitial.dataset.tone = tone;
  el.interstitial.innerHTML = `<div><strong></strong><p></p></div>`;
  el.interstitial.querySelector("strong").textContent = title;
  el.interstitial.querySelector("p").textContent = body;
  el.interstitial.hidden = false;
}

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------------------------------------------------------------- toolbar

for (const b of el.toolbar.querySelectorAll(".swatch")) {
  b.addEventListener("click", () => {
    board.setColor(b.dataset.color);
    for (const o of el.toolbar.querySelectorAll(".swatch")) {
      o.classList.toggle("is-on", o === b);
      o.setAttribute("aria-checked", String(o === b));
    }
  });
}
for (const b of el.toolbar.querySelectorAll(".size")) {
  b.addEventListener("click", () => {
    board.setSize(Number(b.dataset.size));
    for (const o of el.toolbar.querySelectorAll(".size")) {
      o.classList.toggle("is-on", o === b);
      o.setAttribute("aria-checked", String(o === b));
    }
  });
}
el.undo.addEventListener("click", () => board.undo());
el.clear.addEventListener("click", () => {
  if (game.phase === "round" && game.round?.who === "mira") return;
  board.clear();
});
document.addEventListener("keydown", (event) => {
  if ((event.metaKey || event.ctrlKey) && event.key === "z" && document.activeElement !== el.guessInput) {
    event.preventDefault();
    board.undo();
  }
});

// ---------------------------------------------------------------- settings

el.restart.addEventListener("click", () => {
  if (game.phase === "round" || game.phase === "between") {
    if (!confirm("Start over? Your score goes back to zero.")) return;
  }
  el.interstitial.hidden = true;
  newGame();
});
el.hangup.addEventListener("click", async () => {
  pauseRound();
  await hangUp("You ended the call.");
  banner(null);
  notice({ title: "Call ended", body: "Your score is kept. Reconnect to replay this round, or see your results." }, [["Reconnect", connect, true], ["See results", finishGame]]);
});
el.again.addEventListener("click", () => newGame());
el.leave.addEventListener("click", async () => {
  await hangUp("Thanks for playing.");
  el.endNote.textContent = "Thanks for playing! You can close this tab, or press Play again any time.";
});

// ---------------------------------------------------------------- one tab at a time

const tabId = crypto.randomUUID();
const channel = "BroadcastChannel" in window ? new BroadcastChannel("draw-me-something") : null;
channel?.addEventListener("message", async ({ data }) => {
  if (data?.type !== "claim" || data.tab === tabId) return;
  if (game.phase === "intro") return;
  pauseRound();
  await hangUp("The game moved to another tab.");
  el.takeover.hidden = false;
  el.takeHere.focus();
});
el.takeHere.addEventListener("click", () => {
  el.takeover.hidden = true;
  channel?.postMessage({ type: "claim", tab: tabId });
  notice(null);
  if (game.phase === "over") return;
  connect();
});

// Hang up if the tab sits hidden for a long time, so a forgotten tab doesn't hold a seat.
document.addEventListener("visibilitychange", () => {
  clearTimeout(visibility.t);
  if (document.hidden && session.active) {
    visibility.t = setTimeout(async () => {
      pauseRound();
      await hangUp("Mira left while you were away.");
      notice({ title: "Mira left while you were away", body: "The tab was in the background for a few minutes, so we ended the call to save your spot. Your score is kept." }, [["Reconnect", connect, true], ["See results", finishGame]]);
    }, 3 * 60_000);
  }
});
const visibility = {};

window.addEventListener("pagehide", () => {
  if (session.active) session.stop();
});

// ---------------------------------------------------------------- intro

el.start.addEventListener("click", async () => {
  el.start.disabled = true;
  stopDemo();
  channel?.postMessage({ type: "claim", tab: tabId });
  show(el.game);
  board.resize();
  hostOverlay("Waiting for your microphone…");
  await preflightMic();
  newGame();
  el.start.disabled = false;
});

let demoRunning = true;
function stopDemo() {
  demoRunning = false;
  demoBoard.cancelAnimation();
}
const demoBoard = createCanvas({ canvas: $("demo-canvas"), pen: $("demo-pen") });
async function runDemo() {
  const words = ["bicycle", "rocket", "umbrella", "snowman"];
  for (let i = 0; demoRunning; i++) {
    const word = words[i % words.length];
    const sketch = normalizeSketch(fallbackSketches[word], word);
    demoBoard.clear();
    $("demo-word").textContent = word.replace(/./g, "_ ").trim();
    $("demo-caption").textContent = "Mira is drawing. Can you guess it?";
    for (const part of sketch.parts) {
      if (!demoRunning) return;
      await demoBoard.drawPart(part, { speed: reducedMotion ? 50 : 0.45 });
    }
    if (!demoRunning) return;
    $("demo-word").textContent = word;
    $("demo-caption").textContent = "In the game, you'd say it out loud.";
    if (reducedMotion) return;
    await wait(2600);
  }
}
requestAnimationFrame(() => {
  demoBoard.resize();
  runDemo();
});

export { PERSONA_COLOR };
