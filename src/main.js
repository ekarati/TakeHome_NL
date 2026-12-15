// Draw Me Something: wiring. The app owns the truth (words, verdicts, score,
// timer); the persona is told about it through tool results and appends.
//   rules.js     pure scoring + the single round-ending path (tested)
//   attention.js when Mira looks at the canvas (tested)
//   drawing.js   Mira's drawing batches, cancelled by round id
//   tools.js     validated persona tools
//   session.js   the Nuance call and its plain-language errors
import { setupGuide } from "./guide.js";
import { createCanvas } from "./canvas.js";
import { createSession, explain, explainEnd, micProblem } from "./session.js";
import { judgeGuess, mentionsWord, isGuess, extractGuess } from "./judge.js";
import { hostId, hostName, setHost } from "./host.js";
import { PLAYER_WORDS, FALLBACK_WORDS, LIVE_WORDS, pick, aliasesFor } from "./words.js";
import { normalizeSketch } from "./sketch-schema.js";
import { createGame, roundId, finalizeRound, winner, highlights, achievements, MODES, ROUND_SECONDS, teamGoal, FULL_ROUNDS, QUICK_ROUNDS } from "./game/rules.js";
import { createAttention } from "./game/attention.js";
import { createDrawing } from "./game/drawing.js";
import { createTools } from "./tools.js";
import fallbackSketches from "./data/fallback-sketches.json";

const $ = (id) => document.getElementById(id);
const el = Object.fromEntries(
  ["intro","game","end","start","host-cancel","avatar-video","avatar-audio","host-overlay","host-overlay-text","caption","call-status","activity","activity-text",
   "mic-toggle","captions-toggle","sfx-toggle","volume","restart","hangup","you-status","round-num","round-role","word","timer","timer-fill","timer-text",
   "canvas","canvas-wrap","pen","point-ring","point-note","canvas-banner","toast","toast-text","toast-action","interstitial","toolbar","undo","redo","clear",
   "ask-look","hold","hint","give-up","scoreboard","scorecard","feed","guess-form","guess-input","guess-send","notice","notice-title","notice-body","notice-actions",
   "end-eyebrow","end-title","end-scores","highlights","recap","again","switch-mode","leave","end-note","takeover","take-here","commit","sr-status"]
    .map((id) => [id.replace(/-([a-z])/g, (_, c) => c.toUpperCase()), $(id)]),
);
el.commit.textContent = typeof __COMMIT__ === "string" ? __COMMIT__ : "dev";
const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)").matches;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------------------------------------------------------------- preferences

const prefs = (() => {
  let saved = {};
  try { saved = JSON.parse(localStorage.getItem("dms-prefs") ?? "{}"); } catch { /* ignore */ }
  const p = { mode: "versus", rounds: QUICK_ROUNDS, volume: 0.9, captions: true, sfx: true, ...saved };
  if (![QUICK_ROUNDS, FULL_ROUNDS].includes(p.rounds)) p.rounds = QUICK_ROUNDS;
  if (!MODES[p.mode]) p.mode = "versus";
  return {
    ...p,
    save() { try { localStorage.setItem("dms-prefs", JSON.stringify({ host: hostId, mode: this.mode, rounds: this.rounds, volume: this.volume, captions: this.captions, sfx: this.sfx })); } catch { /* private mode */ } },
  };
})();

// ---------------------------------------------------------------- state

let game = createGame(prefs.mode, undefined, prefs.rounds);
let transition = 0; // bumped on pause/restart so stale awaits give up
const call = { micAllowed: true, micMuted: false, personaSpeaking: false, userSpeaking: false, reply: "", startAttempts: 0, wantLive: false, lastAudioDoneAt: 0, lookUntil: 0, pointUntil: 0, captionTimer: 0 };

const attention = createAttention();
const board = createCanvas({ canvas: el.canvas, pen: el.pen, onChange: onBoardChange });
const drawing = createDrawing({ board, isLive: (id) => game.round?.id === id && game.phase === "round" && !game.round.final, speed: reducedMotion ? 50 : 0.24 });
const session = createSession({ video: el.avatarVideo, audio: el.avatarAudio, onChange: handleCallEvent, onInterfaceEvent: handleInterfaceEvent, onToolCall: handleToolCall });

// ---------------------------------------------------------------- small UI helpers

function show(screen) {
  for (const s of [el.intro, el.game, el.end]) s.hidden = s !== screen;
  if (screen !== el.game) $("settings").open = false;
  window.scrollTo(0, 0);
}
function announce(text) { el.srStatus.textContent = text; }
function setStatus(text, tone) {
  el.callStatus.textContent = text;
  el.callStatus.dataset.tone = tone;
  if (lobbyWith === "host") lobbyStatus(tone === "ok" ? null : text);
}
function hostOverlay(text, { cancel = false } = {}) {
  el.hostOverlay.hidden = !text;
  if (text) el.hostOverlayText.textContent = text;
  el.hostCancel.hidden = !cancel;
  el.hostOverlay.querySelector(".spinner").hidden = !cancel;
}
function youStatus(text) { el.youStatus.textContent = text ?? ""; }

function notice(problem, actions = []) {
  if (!problem) { el.notice.hidden = true; return; }
  el.noticeTitle.textContent = problem.title;
  el.noticeBody.textContent = problem.body;
  el.noticeActions.replaceChildren(...actions.map(([label, fn, primary]) => {
    const b = document.createElement("button");
    b.type = "button";
    b.className = `btn ${primary ? "btn-primary" : "btn-ghost"}`;
    b.textContent = label;
    b.addEventListener("click", fn);
    return b;
  }));
  el.notice.hidden = false;
  el.noticeActions.querySelector("button")?.focus({ preventScroll: true });
}

// Keep the active instruction when a temporary message or caption clears.
let roundHint = "";
function banner(text, tone = "info", ms = 0) {
  if (!ms && tone === "info") roundHint = text ?? "";
  el.canvasBanner.textContent = text ?? "";
  el.canvasBanner.dataset.tone = tone;
  el.canvasBanner.hidden = !text;
  clearTimeout(banner.t);
  if (text && ms) banner.t = setTimeout(() => banner(roundHint), ms);
}

function caption(speaker, text) {
  const other = speaker === el.caption ? $("rival-caption") : el.caption;
  other.hidden = true;
  speaker.textContent = text.slice(-170);
  speaker.hidden = !prefs.captions || !text;
  speaker.scrollTop = speaker.scrollHeight;
}

function toast(text, actionLabel, onAction) {
  if (!text) { el.toast.hidden = true; return; }
  el.toastText.textContent = text;
  el.toastAction.textContent = actionLabel ?? "";
  el.toastAction.hidden = !actionLabel;
  el.toastAction.onclick = onAction ?? null;
  el.toast.hidden = false;
}

function interstitial(title, body, tone = "none") {
  el.interstitial.dataset.tone = tone;
  const box = document.createElement("div");
  const strong = document.createElement("strong");
  strong.textContent = title;
  const p = document.createElement("p");
  p.textContent = body;
  box.append(strong, p);
  el.interstitial.replaceChildren(box);
  el.interstitial.hidden = false;
}

// Tiny sound effects (WebAudio, no assets). Off with the Sound button.
const sfx = (() => {
  let ac = null;
  const NOTES = { correct: [[660, 0], [880, 0.11], [1175, 0.22]], close: [[520, 0]], wrong: [[180, 0]], end: [[392, 0], [330, 0.14]], start: [[523, 0], [659, 0.1]] };
  return (kind) => {
    if (!prefs.sfx) return;
    try {
      ac ??= new AudioContext();
      for (const [f, at] of NOTES[kind] ?? []) {
        const o = ac.createOscillator(), g = ac.createGain();
        o.type = kind === "wrong" ? "triangle" : "sine";
        o.frequency.value = f;
        g.gain.setValueAtTime(0.0001, ac.currentTime + at);
        g.gain.exponentialRampToValueAtTime(0.12, ac.currentTime + at + 0.02);
        g.gain.exponentialRampToValueAtTime(0.0001, ac.currentTime + at + 0.2);
        o.connect(g).connect(ac.destination);
        o.start(ac.currentTime + at);
        o.stop(ac.currentTime + at + 0.22);
      }
    } catch { /* audio blocked: fine */ }
  };
})();

// ---------------------------------------------------------------- session wiring

function handleCallEvent(event) {
  switch (event.type) {
    case "state-changed":
      if (event.state === "connecting") setStatus("Connecting", "wait");
      if (event.state === "queued") { setStatus("Waiting for a seat", "wait"); hostOverlay("Lots of players right now. Waiting for a free seat…", { cancel: true }); }
      if (event.state === "connected") setStatus("Live", "ok");
      break;
    case "avatar-preparing":
      hostOverlay("Mira is getting ready. This can take up to 30 seconds.", { cancel: true });
      break;
    case "join-slow":
      hostOverlay("Still connecting, slower than usual. A VPN or privacy extension can block video calls.", { cancel: true });
      break;
    case "avatar-ready":
    case "avatar-presented":
      hostOverlay(null);
      el.avatarVideo.muted = false;
      if (event.type === "avatar-presented") onPersonaReady();
      break;
    case "speaking-changed":
      if (event.participant === "avatar") {
        call.personaSpeaking = event.isSpeaking;
        // The two AI players never talk over each other: the rival waits while the host speaks.
        if (rival.live) rival.send(event.isSpeaking ? { type: "session.floor.hold", seconds: 20, reason: "The host is speaking." } : { type: "session.floor.release" });
        clearTimeout(call.captionTimer);
        if (!event.isSpeaking) relayPostGame("host", call.reply);
        if (event.isSpeaking) { call.reply = ""; el.caption.textContent = ""; }
        else call.captionTimer = setTimeout(() => (el.caption.hidden = true), 2500);
      } else {
        call.userSpeaking = event.isSpeaking;
      }
      updateActivity();
      break;
    case "mic-silent-changed":
      youStatus(event.silent ? "No sound is reaching Mira from your microphone. Check it isn't muted on your device, or type your guesses." : "");
      break;
    case "media-failed":
      call.micAllowed = false;
      notice(micProblem(event.error?.reason), [["Try mic again", retryMic, true], ["Dismiss", () => notice(null)]]);
      syncMicUi();
      break;
    case "network-changed":
      if (event.quality === "lost") { setStatus("Connection lost", "bad"); banner("Your connection dropped. Trying to get it back…", "warn"); }
      else if (event.quality === "poor") setStatus("Weak connection", "warn");
      else { setStatus("Live", "ok"); if (el.canvasBanner.dataset.tone === "warn") banner(roundHint); }
      break;
    case "link-poor":
      banner("Your connection has been weak for a while, so Mira may stutter.", "warn", 6000);
      break;
    case "session-ended":
      onCallEnded(event);
      break;
  }
}

function transcriptOf(event) {
  return String(event.transcript ?? event.text ?? event.content ?? "");
}
const judgedEvents = new Map(); // input transcript event id -> verdict, so corrections never double count
let loggedShape = false;

let heard = ""; // the player's words so far in this turn, from the live transcript pieces

/** The persona may start answering before the final transcript arrives, so judge a correct guess as soon as it can be read. */
function judgeEarly(delta) {
  heard += String(delta ?? "");
  const r = game.round;
  if (!live(r) || !GUESS_ROLES.has(r.role) || !heard.trim()) return;
  if (isGuess(heard) && heard.trim().split(/\s+/).length <= 9 && judge(heard, r) === "correct") {
    const g = extractGuess(heard);
    const text = g && judge(g, r) === "correct" ? g : r.word;
    heard = "";
    playerGuess(text, "voice");
  }
}

function handleInterfaceEvent(event) {
  if (event.type === "session.input_transcript.delta") judgeEarly(event.delta);
  if (event.type === "session.output_transcript.delta") {
    call.reply += String(event.delta ?? "");
    clearTimeout(call.captionTimer);
    caption(el.caption, call.reply);
    if (lobbyWith === "host") lobbyCaption(call.reply);
    if (postGame.on) endCaption(hostName, call.reply);
    // Backup referee: Mira saying the word out loud counts as her guess (the app still decides).
    const r = game.round;
    if (live(r) && r.role === "human" && !r.holding && mentionsWord(call.reply, r.word, r.aliases)) solve(r, "ai", r.word, "said out loud");
    if (live(r) && r.role === "describe" && !r.leaked && mentionsWord(call.reply, r.word, r.aliases)) {
      r.leaked = true;
      banner("Mira let the word slip! This round won't score.", "warn", 6000);
      session.append("thinking", "You just said the secret word out loud by mistake, so this round will not score. Apologise in a few words and carry on.");
    }
  }
  if (event.type === "session.output_audio.done") call.lastAudioDoneAt = Date.now();
  if (event.type === "session.input_transcript.done") {
    heard = "";
    if (import.meta.env?.DEV && !loggedShape) { loggedShape = true; console.info("input_transcript.done shape", Object.keys(event)); }
    onPlayerSpoke(transcriptOf(event), event);
  }
  if (event.type === "error") console.warn("Nuance Live error event", event.error ?? event);
}

async function connect() {
  if (session.active) return;
  if (["paused", "warmup"].includes(game.phase) && game.mode === "team" && !rival.active) startRival();
  call.wantLive = true;
  notice(null);
  setStatus("Connecting", "wait");
  hostOverlay("Calling Mira…", { cancel: true });
  try {
    await session.start({ micAllowed: call.micAllowed });
    call.startAttempts = 0;
    if (!session.live && call.wantLive && game.phase !== "over") setStatus("Not connected", "bad");
  } catch (error) {
    console.warn("start failed", error);
    if (!call.wantLive) return; // the player cancelled
    const problem = explain(error);
    if (game.mode === "team" && game.phase !== "lobby") stopRival();
    setStatus("Not connected", "bad");
    hostOverlay("Mira isn't here right now.");
    if (problem.retry === "mic") {
      call.micAllowed = false;
      syncMicUi();
      if (game.phase === "lobby") {
        setLobbyChat(false);
        notice(problem, [["Close", () => notice(null), true]]);
      } else if (game.phase === "warmup") micPractice(problem);
      else notice(problem, [["Try mic again", retryMic, true]]);
      return;
    }
    if (problem.retry === "auto" && call.startAttempts < 3) {
      call.startAttempts++;
      const secs = Math.min(problem.wait ?? 5, 20);
      notice({ title: problem.title, body: `${problem.body} Next try in ${secs} seconds (attempt ${call.startAttempts + 1} of 4).` }, [["Stop trying", stopTrying]]);
      connect.timer = setTimeout(() => call.wantLive && connect(), secs * 1000);
      return;
    }
    call.startAttempts = 0;
    const actions = problem.retry === "none" ? [] : [["Try again", connect, true]];
    if (game.phase === "lobby") actions.push(["Close", () => endLobbyChat()]);
    else if (game.phase === "paused") actions.push(["See results", finishGame]);
    else actions.push(["Back to lobby", returnToLobby]);
    notice(problem, actions);
  }
}

function micPractice(problem) {
  call.wantLive = true;
  if (rival.active) stopRival();
  setStatus("Mic needed", "bad");
  hostOverlay("Practice only");
  el.roundNum.textContent = "Practice";
  el.hangup.textContent = "Back to lobby";
  banner("Doodle here. Allow the microphone to play with Mira.");
  notice(problem, [["Try mic again", retryMic, true], ["Just doodle", () => notice(null)]]);
}

function stopTrying() {
  clearTimeout(connect.timer);
  call.wantLive = false;
  call.startAttempts = 0;
  notice({ title: "Stopped trying", body: "Mira isn't connected. Press Try again whenever you're ready." }, [["Try again", connect, true]]);
}

el.hostCancel.addEventListener("click", async () => {
  call.wantLive = false;
  clearTimeout(connect.timer);
  await returnToLobby();
  announce("Cancelled. Back at the start screen.");
});

function onPersonaReady() {
  syncMicUi();
  if (call.micMuted || !call.micAllowed) session.conversation?.user.muteAudio().catch(() => {});
  sfx("start");
  const framing = game.mode === "describe"
    ? "This is a Describe it game: you and the player take turns describing. In your rounds you know a secret word and guide the player to draw it step by step without naming it, then they guess. In their rounds they describe their secret word and you draw what they say with draw_next_part, then guess with submit_guess. Be warm, clear and encouraging."
    : game.mode === "team"
    ? (game.hasRival || rivalState.wanted ? `This is a team game against ${RIVAL_PLAIN}, the rival AI player, and rounds alternate. In odd rounds you and the player draw a word together, taking turns on one picture, and ${RIVAL_PLAIN} tries to guess it. In even rounds ${RIVAL_PLAIN}'s picture is drawn and you and the player guess it together: share what you see and guess with submit_guess. In shared drawings the player always draws first and the app adds your strokes when it is your turn, so never say you will start or go first. You cannot hear the rival. Encourage, plan and celebrate together.` : `This is a team game: you and the player are partners against the clock. They need to solve ${teamGoal(game)} of the ${game.rounds.length} words together. Encourage, plan and celebrate together.`)
    : "This is a versus game: you and the player are friendly rivals and the highest score wins. Tease gently and celebrate good play.";
  if (game.phase === "lobby") {
    if (lobbyWith === "host") lobbyWelcome();
    return;
  }
  if (game.phase === "warmup" && call.metInLobby) {
    call.metInLobby = false;
    session.append("thinking", `${framing} The player has just pressed Start, so the game begins now. Stop explaining rules.`);
    session.send({ type: "response.create", response: { instructions: "Say in one short, excited sentence that the game is starting." } });
    const t = transition;
    setTimeout(() => t === transition && game.phase === "warmup" && nextRound(), 2800);
  } else if (game.phase === "warmup") {
    session.append("thinking", framing);
    session.send({ type: "response.create", response: { instructions: `Greet the player in one short, warm sentence: you are Mira, their AI host. Then say, in a few words, ${{ team: `that you two are a team against ${RIVAL_PLAIN}: in round one the player starts a drawing and you add to it while ${RIVAL_PLAIN} guesses, and in the next round ${RIVAL_PLAIN} draws and you two guess together`, describe: "that you take turns describing secret words without naming them: first you describe and they draw and guess, then they describe and you draw and guess", versus: "that you two are going head to head and round one is starting: they draw, you guess" }[game.mode]}.` } });
    const t = transition;
    setTimeout(() => t === transition && game.phase === "warmup" && nextRound(), 2800);
  } else if (game.phase === "paused") {
    session.append("thinking", `${framing} The call dropped and the player reconnected. ${scoreLine()} The current round restarts now.`);
    session.send({ type: "response.create", response: { instructions: "Welcome the player back in one short sentence and say the round is restarting." } });
    const entry = game.rounds[game.index];
    const resume = entry?.result ? game.index + 1 : game.index;
    resume >= game.rounds.length ? finishGame() : startRound(resume, { restart: true });
  } else if (game.phase === "over") {
    session.send({ type: "response.create", response: { instructions: "Say hi again in one short sentence and ask if they want another game." } });
  }
}

function scoreLine() {
  return game.mode !== "versus"
    ? `Team score ${game.team.score}, ${game.team.solved} of ${game.rounds.length} solved.`
    : `The score is player ${game.scores.you}, Mira ${game.scores.mira}.`;
}

function onCallEnded(event) {
  setStatus("Disconnected", "bad");
  call.personaSpeaking = false;
  el.caption.hidden = true;
  hostOverlay("Mira has left the call.");
  updateActivity();
  if (!call.wantLive) return; // we hung up on purpose
  call.wantLive = false;
  if (game.phase === "over") { hangUp("Call ended."); return; }
  if (game.phase === "lobby") {
    clearTimeout(lobbyWelcome.t);
    call.metInLobby = false;
    setLobbyChat(false);
    notice(explainEnd(event), [["OK", () => notice(null), true]]);
    return;
  }
  pauseRound();
  stopRival();
  const problem = explainEnd(event);
  notice(problem, problem.retry === "none" ? [["See results", finishGame]] : [["Reconnect", connect, true], ["See results", finishGame]]);
}

async function hangUp(reason) {
  stopRival();
  call.wantLive = false;
  clearTimeout(connect.timer);
  await session.stop();
  setStatus("Disconnected", "bad");
  hostOverlay(reason ?? "Call ended.");
  if (postGame.on) stopPostGameUi();
  if (game.phase === "over") {
    clearTimeout(finishGame.t);
    el.leave.hidden = true;
    el.endNote.textContent = "Call ended.";
  }
  el.caption.hidden = true;
  updateActivity();
}

// ---------------------------------------------------------------- microphone

async function preflightMic(attempt = transition) {
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    stream.getTracks().forEach((t) => t.stop());
    if (attempt !== transition) return;
    call.micAllowed = true;
  } catch (error) {
    if (attempt !== transition) return;
    call.micAllowed = false;
    const reason = error?.name === "NotAllowedError" ? "permission-denied" : error?.name === "NotFoundError" ? "device-not-found" : error?.name === "NotReadableError" ? "device-in-use" : "unknown";
    call.micProblem = micProblem(reason);
    notice(call.micProblem, [["Try mic again", retryMic, true], ["Dismiss", () => notice(null)]]);
  }
  syncMicUi();
}

async function retryMic() {
  notice(null);
  const attempt = transition;
  await preflightMic();
  if (!call.micAllowed || attempt !== transition) return;
  call.micMuted = false;
  if (session.live) await setMuted(false);
  else if (game.phase === "warmup") newGame();
  else if (!session.active && call.wantLive && game.phase !== "lobby") connect();
  syncMicUi();
}

async function setMuted(muted) {
  if (postGame.on) return routeMic(muted);
  await Promise.all([session, rival].filter(s => s.live).map(async s => {
    const user = s.conversation.user;
    if (muted) await user.muteAudio();
    else await user.unmuteAudio();
  }));
}

function syncMicUi() {
  const off = !call.micAllowed || call.micMuted;
  for (const button of [el.micToggle, $("end-mic")]) {
    button.textContent = !call.micAllowed ? "Retry mic" : call.micMuted ? "Unmute mic" : "Mute mic";
    button.setAttribute("aria-pressed", String(off));
  }
  if (live(game.round) && game.round.role === "ai") banner(off ? "Mic muted. Type your guess below." : "Say your guess out loud or type it below.");
  el.micToggle.dataset.off = String(off);
  youStatus(!session.live ? "" : !call.micAllowed ? "Mira can't hear you. Type your guesses in the box." : call.micMuted ? "Your mic is muted. Mira can't hear you." : "");
}

async function toggleMic() {
  if (!call.micAllowed) return retryMic();
  el.micToggle.disabled = $("end-mic").disabled = true;
  try {
    const muted = !call.micMuted;
    await setMuted(muted);
    call.micMuted = muted;
    syncMicUi();
  } catch {
    const message = "The microphone setting didn’t change on every call. Try again or end the call.";
    if (postGame.on) el.endNote.textContent = message;
    else youStatus(message);
  } finally {
    el.micToggle.disabled = $("end-mic").disabled = false;
  }
}
el.micToggle.addEventListener("click", toggleMic);
$("end-mic").addEventListener("click", toggleMic);

function applyVolume() {
  el.avatarAudio.volume = prefs.volume;
  el.avatarAudio.muted = prefs.volume === 0;
  const ra = document.getElementById("rival-audio"); if (ra) { ra.volume = prefs.volume; ra.muted = prefs.volume === 0; }
  el.volume.value = String(prefs.volume);
}
el.volume.addEventListener("input", () => { prefs.volume = Number(el.volume.value); applyVolume(); prefs.save(); });
function syncToggles() {
  el.captionsToggle.textContent = prefs.captions ? "Captions on" : "Captions off";
  el.captionsToggle.setAttribute("aria-pressed", String(prefs.captions));
  el.sfxToggle.textContent = prefs.sfx ? "Sound effects on" : "Sound effects off";
  el.sfxToggle.setAttribute("aria-pressed", String(prefs.sfx));
  if (!prefs.captions) el.caption.hidden = $("rival-caption").hidden = true;
}
el.captionsToggle.addEventListener("click", () => { prefs.captions = !prefs.captions; prefs.save(); syncToggles(); });
el.sfxToggle.addEventListener("click", () => { prefs.sfx = !prefs.sfx; prefs.save(); syncToggles(); if (prefs.sfx) sfx("start"); });

// ---------------------------------------------------------------- planning words and sketches

function planWords() {
  const used = new Set();
  game.used = used;
  for (const entry of game.rounds) {
    const list = entry.role === "human" ? Object.keys(PLAYER_WORDS) : Object.keys(LIVE_WORDS);
    entry.word = pick(list, used);
    used.add(entry.word);
    entry.aliases = aliasesFor(entry.word);
  }
  prepareSketch(game.rounds[0]); // fetch the first AI sketches ahead (Team up draws in round one)
  prepareSketch(game.rounds[1]);
}

function prepareSketch(entry) {
  if (!entry || !["ai", "rival"].includes(entry.role) || entry.sketchPromise) return;
  entry.sketchPromise = fetch("/api/sketch", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ word: entry.word }),
    signal: AbortSignal.timeout(21_000),
  })
    .then((r) => (r.ok ? r.json() : null))
    .then((data) => normalizeSketch(data?.sketch, entry.word))
    .catch(() => null)
    .then((sketch) => { entry.sketch = sketch; entry.source = sketch ? "live" : null; return sketch; });
}

/** Mira's sketch: the live one if ready, else a bundled one (swapping the word if none exists for it). */
async function sketchFor(entry) {
  prepareSketch(entry);
  const live = await Promise.race([entry.sketchPromise, wait(6000).then(() => null)]); // plans are fetched ahead; Sonnet takes ~4 s
  if (live) return live;
  if (!fallbackSketches[entry.word]) {
    const word = pick(Object.keys(FALLBACK_WORDS), game.used);
    game.used.add(word);
    entry.word = word;
    entry.aliases = aliasesFor(word);
  }
  entry.source = "bundled";
  return normalizeSketch(fallbackSketches[entry.word], entry.word);
}

// ---------------------------------------------------------------- rounds

const GUESS_ROLES = new Set(["ai", "describe", "rival"]); // rounds where the player guesses
const live = (r) => !!r && game.round === r && game.phase === "round" && !r.final && !r.pending;

function nextRound() {
  const index = game.index + 1;
  index >= game.rounds.length ? finishGame() : startRound(index);
}

async function startRound(index, { restart = false } = {}) {
  const t = ++transition;
  banner(null);
  game.index = index;
  game.attempt = restart ? game.attempt + 1 : 0;
  const entry = game.rounds[index];
  entry.result = null;
  game.phase = "between";
  clearInterval(game.tick);
  drawing.cancel();
  board.setEnabled(false);
  toast(null);
  el.feed.replaceChildren();
  el.guessInput.value = "";
  setHud(null);
  renderScores();
  // A shared team drawing needs the rival as guesser: give her a moment to finish joining,
  // and without her it is a normal "you draw" round.
  if ((entry.role === "together" || entry.role === "rival") && rival.active && !rival.live) {
    interstitial(`Round ${index + 1} of ${game.rounds.length}`, `Waiting for ${RIVAL} to join…`);
    const until = Date.now() + 20_000;
    while (rival.active && !rival.live && Date.now() < until && t === transition) await wait(300);
    if (t !== transition) return;
  }
  const role = !rival.live && entry.role === "together" ? "human" : !rival.live && entry.role === "rival" ? "ai" : entry.role;
  entry.playedAs = role;
  renderScores();
  const mine = role === "human";
  el.timer.hidden = false;
  el.roundNum.textContent = `Round ${index + 1} of ${game.rounds.length}`;
  el.roundRole.textContent = roleLine(role);
  el.word.replaceChildren();
  setTimer(ROUND_SECONDS, ROUND_SECONDS);
  interstitial(restart ? "Replaying this round" : `Round ${index + 1} of ${game.rounds.length}`, roleSub(role));
  announce(`Round ${index + 1} of ${game.rounds.length}. ${roleLine(role)}`);
  // A shared drawing has no planned sketch: turns only add to what the player drew.
  const sketch = role === "ai" || role === "rival" ? await sketchFor(entry) : role === "together" ? { parts: [] } : null;
  prepareSketch(game.rounds[index + 2]);
  await wait(reducedMotion ? 1000 : 2200);
  if (t !== transition) return;
  // The clock only starts once the host has finished talking (her greeting, or her reaction to the last round).
  await whenHostQuiet(1200);
  if (t !== transition) return;
  el.interstitial.hidden = true;

  board.clear();
  attention.reset();
  const startedAt = Date.now();
  const r = {
    id: roundId(game), index, role, word: entry.word, aliases: entry.aliases, sketch,
    startedAt, deadline: startedAt + ROUND_SECONDS * 1000,
    hintsUsed: 0, leaked: false, final: false, pending: false,
    guesses: [], wrong: [], holding: false, hints: [], autoHints: [],
    lastDrawAt: startedAt, nudges: 0, announced: new Set(), giveUpTimer: 0,
  };
  game.round = r;
  game.phase = "round";
  setHud(r);
  if (mine) {
    board.setEnabled(true);
    showSecretWord(r.word);
    setGuessing(false);
    banner(game.mode === "team" ? `${RIVAL} is away. Draw for Mira instead.` : "No letters or numbers. Pause for Mira to guess.");
    session.append("instructions", `Round ${index + 1} of ${game.rounds.length} starts now. The player is drawing a secret word that you do not know. Cheer them on in a few words, then stay quiet until you are asked to look at the canvas.`);
  } else if (role === "together") {
    board.setEnabled(true);
    showSecretWord(r.word);
    setGuessing(false);
    drawing.begin(r.id, r.word, sketch);
    r.turn = "you";
    turnBanner(r);
    session.append("instructions", `Round ${index + 1} of ${game.rounds.length}: a shared drawing. Your team's secret word is "${r.word}". You and the player take turns adding to one drawing so that ${RIVAL_PLAIN}, the rival, guesses it as fast as possible. The player starts: tell them in one short sentence that it's their turn to start the drawing. Never say you will start. The rival cannot hear you, but never say the word anyway. The app adds your strokes for you when it is your turn and tells you; then say a few words, like "your turn", without describing the picture.`);
  } else if (role === "rival") {
    showBlanks(r);
    setGuessing(true);
    drawing.begin(r.id, r.word, sketch);
    r.hostLookedAt = -1;
    r.lastHostNudge = 0;
    banner(`${RIVAL} is drawing. Guess it together with Mira: talk it through, then say or type your guess.`, "info", 7000);
    session.append("instructions", `Round ${index + 1} of ${game.rounds.length}: ${RIVAL_PLAIN}, the rival, is drawing a secret word that neither you nor the player knows. You and the player are a team guessing it together. When the app asks you to look, inspect the canvas, share what you notice with the player in a few words, bounce ideas off theirs, and send your best guess with submit_guess. Leave room for the player to guess too, and keep every turn short. Say one short sentence now that it's time to crack ${RIVAL_PLAIN}'s drawing together.`);
    whenHostQuiet(1200).then(() => game.round === r && rival.live && rival.send({ type: "response.create", response: { instructions: "It is your turn to draw: the app is drawing your picture on the canvas for you. Say one short, cheeky line that they will never get it. This round you do not look at the canvas, guess or describe the picture at all; just tease them now and then in a few words." } }));
  } else if (role === "instruct") {
    showSecretWord(r.word);
    setGuessing(false);
    drawing.begin(r.id, "", { parts: [] });
    banner("Describe one shape at a time without saying the word.");
    session.append("instructions", `Round ${index + 1} of ${game.rounds.length}: the player describes. They have a secret word you do not know and will tell you what to draw step by step. Each time they give a drawing step, call draw_next_part with that step in adjust, in their words (shapes, sizes, positions). After each step, say a few words and, when you have an idea, send a guess with submit_guess. Never draw anything they did not ask for. Ask them for the first step now in one short sentence.`);
  } else if (role === "describe") {
    board.setEnabled(true);
    showBlanks(r);
    setGuessing(true);
    banner("Follow Mira’s clues, then say or type your guess.");
    session.append("instructions", `Round ${index + 1} of ${game.rounds.length}: Describe it. Your secret word is "${r.word}". Never say, spell or rhyme it, never name the object or what it is for, and never say what the drawing will be. Guide the player to draw it one simple step at a time using shapes, sizes and positions on the canvas, for example "draw a big oval in the middle". Give one step, then wait for them to draw. When the app asks you to look, inspect the canvas and either say something like "close enough" and give the next step, or gently correct them. When the picture is complete, ask them what they think they drew. Give the first step now.`);
  } else {
    showBlanks(r);
    setGuessing(true);
    drawing.begin(r.id, r.word, sketch);
    banner(call.micAllowed && !call.micMuted ? "Say your guess out loud or type it below." : "Mic muted. Type your guess below.");
    session.append("instructions", `Round ${index + 1} of ${game.rounds.length} starts now and it is your turn to draw. Your secret word is "${r.word}". Never say, spell or rhyme it. Call draw_next_part now and keep calling it until your sketch is finished, saying only a few playful words between calls and never describing or naming what you draw.`);
  }
  game.tick = setInterval(tick, 250);
}

function pauseRound() {
  transition++;
  if (game.phase !== "round" && game.phase !== "between") return;
  clearInterval(game.tick);
  clearTimeout(game.round?.giveUpTimer);
  drawing.cancel();
  board.cancelAnimation();
  board.setEnabled(false);
  el.interstitial.hidden = true;
  toast(null);
  game.phase = "paused";
  setHud(null);
  setGuessing(false);
  banner("Paused while Mira is away. Reconnect to replay this round.", "warn");
}

function tick() {
  const r = game.round;
  if (!live(r)) return;
  const now = Date.now();
  const left = Math.max(0, (r.deadline - now) / 1000);
  setTimer(left, ROUND_SECONDS);
  for (const mark of [30, 10]) if (left <= mark && !r.announced.has(mark)) { r.announced.add(mark); announce(`${mark} seconds left`); }
  if (left <= 0) return endRound(r, { type: "timeout" });

  if (r.role === "together") nudgeRival(r);
  if (r.role === "human") {
    const decision = attention.decide({ speaking: call.personaSpeaking || call.userSpeaking, held: r.holding });
    if (decision) nudgeLook(decision);
  } else if (r.role === "together") {
    const decision = r.turn === "you" && attention.decide({ speaking: call.personaSpeaking || call.userSpeaking, held: false });
    if (decision && board.hasPlayerInk) teammateTurn(r);
  } else if (r.role === "rival") {
    autoHint(r, left);
    // The app draws the rival's picture, a part every few seconds, and adapts it after wrong guesses.
    const wantsMore = drawing.partsLeft > 0 || drawing.hasNewWrong(r.wrong);
    if (!drawing.busy && wantsMore && now - r.lastDrawAt > (drawing.batches === 0 ? 1200 : 3500)) {
      r.lastDrawAt = now;
      drawing.next({ wrongGuesses: r.wrong }).then((res) => { if (res.status === "completed") r.lastDrawAt = Date.now(); });
    }
    // Ask the teammate to look and think aloud when the picture has changed and nobody is talking.
    if (!board.isEmpty && board.version !== r.hostLookedAt && !call.personaSpeaking && !call.userSpeaking && !rivalState.speaking && now - r.lastHostNudge > 9000 && now - r.startedAt > 5000) {
      r.lastHostNudge = now;
      r.hostLookedAt = board.version;
      session.append("instructions", "Inspect the canvas now. Share what you see with the player in a few words, without saying you are looking, then send one guess with submit_guess unless the player is mid-guess.");
    }
  } else if (r.role === "instruct") {
    // Guarantee: if Mira does not draw a step the player described, the app draws it for her.
    const step = r.lastInstr;
    if (step && !step.handled && !drawing.busy && r.lastDrawAt < step.at && now - step.at > 6000) {
      step.handled = true;
      drawing.follow(step.text).then((res) => {
        if (res.status !== "completed" || game.round !== r) return;
        r.lastDrawAt = Date.now();
        session.append("thinking", `The app drew the player's step for you: "${step.text}". Guess with submit_guess when you have an idea, or ask for the next step.`);
      });
    }
  } else if (r.role === "describe") {
    const decision = attention.decide({ speaking: call.personaSpeaking || call.userSpeaking, held: false });
    if (decision) nudgeDescribe(decision);
    autoHint(r, left);
  } else {
    autoHint(r, left);
    // Guarantee: if Mira stalls, nudge her once per stall, then the app draws the next batch for her.
    const stalled = now - r.lastDrawAt;
    const first = drawing.batches === 0;
    const wantsMore = drawing.partsLeft > 0 || drawing.hasNewWrong(r.wrong);
    if (!drawing.busy && wantsMore) {
      if (stalled > (first ? 4500 : 3500) && r.nudgedFor !== r.lastDrawAt) {
        r.nudgedFor = r.lastDrawAt;
        session.append("instructions", "Keep drawing: call draw_next_part now.");
      } else if (stalled > (first ? 7000 : 6000)) {
        r.lastDrawAt = now;
        drawing.next({ wrongGuesses: r.wrong }).then((res) => { if (res.status === "completed") r.lastDrawAt = Date.now(); });
      }
    }
  }
  updateActivity();
}

function autoHint(r, left) {
  const used = 1 - left / ROUND_SECONDS;
  const wanted = used > 0.75 ? 2 : used > 0.45 ? 1 : 0;
  const letters = r.word.replace(/ /g, "").length;
  if (r.autoHints.length < Math.min(wanted, letters > 3 ? 2 : 1)) { revealLetter(r, r.autoHints); showBlanks(r); }
}

/** A turn banner that stays up, so it is always clear whose turn it is in a shared drawing. */
function turnBanner(r) {
  updateToolbar();
  el.roundRole.textContent = r.turn === "mira" ? "Mira is drawing" : "Your turn to draw";
  banner(r.turn === "mira" ? `Mira adds a detail. ${RIVAL} guesses.` : `Draw a few strokes, then pause for Mira. ${RIVAL} guesses.`);
}

/** Shared drawing: the player paused, so the teammate adds a part that fits both partners' strokes. */
async function teammateTurn(r) {
  attention.markNudged();
  attention.markInspected();
  r.turn = "mira";
  board.setEnabled(false);
  turnBanner(r);
  const res = await drawing.next({ wrongGuesses: r.wrong, context: board.playerStrokes(), turn: true });
  if (!live(r)) return;
  r.turn = "you";
  board.setEnabled(true);
  turnBanner(r);
  if (res.status === "completed") {
    r.lastDrawAt = Date.now();
    session.append("instructions", "You just added a part to the shared drawing. Tell the player it's their turn in a few playful words, without naming or describing anything.");
  } else if (res.status === "skipped") {
    banner("Mira passed this turn. Your turn: add a few strokes, then pause.", "info");
  }
}

/** Describe it: the player drew more, so the persona looks and gives the next step or a correction. */
function nudgeDescribe({ revision, strokes }) {
  attention.markNudged();
  call.lookUntil = Date.now() + 5000;
  session.append("thinking", `The player drew more (revision ${revision}, ${strokes} new stroke${strokes === 1 ? "" : "s"}).`);
  session.append("instructions", "Inspect the canvas now. Without saying you are looking, either say it is close enough and give the next step, or gently correct them, in one short sentence. Never name the object. If the picture is complete, ask them to guess.");
}

function nudgeLook({ reason, revision, strokes }) {
  attention.markNudged();
  call.lookUntil = Date.now() + 5000;
  session.append("thinking", `The canvas changed (revision ${revision}, ${strokes} new stroke${strokes === 1 ? "" : "s"} since you last looked; reason: ${reason}).`);
  session.append("instructions", "Inspect the canvas now. Say what you see straight away in a few words, without saying you are looking, then send one guess with submit_guess unless you already guessed everything that fits. If nothing has really changed, you may instead make one kind remark about how the drawing is going: the pace, a long pause or rubbing out.");
}

function onBoardChange(kind) {
  attention.onChange(kind);
  updateToolbar();
}

function revealLetter(r, bucket) {
  const open = [...r.word].map((ch, i) => i).filter((i) => r.word[i] !== " " && !r.hints.includes(i));
  if (!open.length) return false;
  const i = open[Math.floor(Math.random() * open.length)];
  r.hints.push(i);
  bucket.push(i);
  return true;
}

// ---------------------------------------------------------------- guessing

function recordGuess(r, who, text, verdict, via) {
  r.guesses.push(text);
  if (verdict !== "correct") r.wrong.push(text);
  addFeed(who, text, verdict, via);
  sfx(verdict === "correct" ? "correct" : verdict === "close" ? "close" : "wrong");
  announce(`${who === "you" ? "You" : who === "rival" ? RIVAL : "Mira"} guessed ${text}: ${VERDICT_TEXT[verdict]}.`);
}

function judge(text, r) {
  return judgeGuess(text, r.word, r.aliases);
}

function onPlayerSpoke(text, event) {
  const r = game.round;
  if (!text.trim() || !live(r)) return;
  if (event?.replaces_event_id && judgedEvents.get(event.replaces_event_id) === "correct") return;
  if (r.role === "instruct") r.lastInstr = { text: text.trim().slice(0, 200), at: Date.now() };
  if (r.role === "human" || r.role === "together" || r.role === "instruct") {
    if (!r.leaked && mentionsWord(text, r.word, r.aliases)) {
      r.leaked = true;
      banner("You said your word out loud! Mira heard it, so her guess won't score this round.", "warn", 6000);
      session.append("thinking", "The player just said their own secret word out loud by accident. If you guess it now, the app will not give you points. Do not repeat the word.");
    }
    return;
  }
  // A correct answer anywhere in what they said counts; otherwise only the guess
  // itself is recorded ("is it a mouse trap?" -> "mouse trap"), and talk is ignored.
  const g = extractGuess(text);
  const guess = judge(text, r) === "correct" ? (g && judge(g, r) === "correct" ? g : r.word) : g;
  if (!guess) return;
  const verdict = playerGuess(guess, "voice");
  if (event?.event_id) judgedEvents.set(event.event_id, verdict);
}

function playerGuess(text, via) {
  const r = game.round;
  if (!live(r) || !GUESS_ROLES.has(r.role)) return "wrong";
  const guess = text.trim().slice(0, 60);
  if (!guess) return "wrong";
  const verdict = judge(guess, r);
  if (verdict === "correct") { solve(r, "human", guess, via); return verdict; }
  recordGuess(r, "you", guess, verdict, via);
  const said = via === "typed" ? `typed the guess "${guess}"` : `said "${guess}"`;
  session.append("thinking", `The player ${said}. The app judged it ${verdict === "close" ? "close but not right" : "wrong"}. Do not say it is right.`);
  // Near-miss reactions: playful and specific to how the guess relates to the word, never a giveaway.
  const react = r.role === "rival"
    ? `React as their teammate in a few words to the guess "${guess}" being wrong, and suggest one different idea from what you saw, or ask what they see.`
    : `React in a few playful words to the wrong guess "${guess}", specific to how it relates to your word: the right family ("right animal kingdom!"), the right setting ("you're in the right bakery"), very close ("ooh, so close"), or way off with a joke. Vary it each time, never repeat a reaction, and never say the word or the detail that tells them apart unless the app gave a hint.`;
  if (r.role === "ai" && !call.personaSpeaking && !drawing.busy) {
    session.send({ type: "response.create", response: { instructions: `${react} Then call draw_next_part with a short adjust that makes your drawing clearer without naming anything.` } });
  } else if ((r.role === "describe" || r.role === "rival") && !call.personaSpeaking) {
    session.send({ type: "response.create", response: { instructions: react } });
  }
  return verdict;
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
      if (t >= maxMs || (t >= minMs && quietSince && Date.now() - quietSince >= 700) || !session.live) { clearInterval(poll); resolve(); }
    }, 120);
  });
}

/** Waits until a speaker has said her piece: she starts talking (within 4 s) and then stays quiet for a moment. */
function afterSpeech(isSpeaking, isLive, maxMs = 20_000) {
  return new Promise((resolve) => {
    const start = Date.now();
    let spoke = false;
    let quietSince = 0;
    const poll = setInterval(() => {
      const t = Date.now() - start;
      if (isSpeaking()) { spoke = true; quietSince = 0; } else if (!quietSince) quietSince = Date.now();
      const done = spoke ? Date.now() - quietSince >= 700 && quietSince : t >= 4000;
      if (done || t >= maxMs || !isLive()) { clearInterval(poll); resolve(); }
    }, 120);
  });
}

/** A correct guess. The solve time is frozen now; Mira's is only shown once she has finished saying it. */
function solve(r, solver, text, via) {
  if (!live(r)) return;
  r.pending = true;
  const at = Date.now();
  r.strokesAtSolve = board.strokeCount;
  r.drawingUnfinished = (r.role === "ai" || r.role === "rival") && (drawing.busy || drawing.partsLeft > 0);
  clearTimeout(r.giveUpTimer);
  toast(null);
  board.setEnabled(false);
  setHud(null);
  banner(null);
  if (solver === "human") {
    recordGuess(r, "you", text, "correct", via);
    return endRound(r, { type: "solved", solver, at });
  }
  if (solver === "rival") {
    afterSpeech(() => rivalState.speaking, () => rival.live).then(() => {
      if (game.round !== r || r.final) return;
      recordGuess(r, "rival", text, "correct", via);
      endRound(r, { type: "solved", solver, at });
    });
    return;
  }
  afterPersonaSpeech().then(() => {
    if (game.round !== r || r.final) return;
    recordGuess(r, "mira", text, "correct", via);
    endRound(r, { type: "solved", solver, at });
  });
}

function hint(r) {
  if (!GUESS_ROLES.has(r.role)) return { granted: false, message: "Hints only exist in the rounds where you guess." };
  if (r.hintsUsed >= 2) return { granted: false, message: "No more hints this round." };
  const revealed = revealLetter(r, []);
  if (!revealed) return { granted: false, message: "Every letter is already shown." };
  r.hintsUsed++;
  showBlanks(r);
  announce("A letter was revealed.");
  return { granted: true, hints_used: r.hintsUsed, message: "A letter is now visible on the player's screen. Say so in a few words." };
}

function hold(r, on) {
  r.holding = on;
  banner(on ? "Guesses paused. Keep drawing while the clock runs." : "Pause for Mira to guess.");
  setHud(r);
  if (on) {
    session.send({ type: "session.floor.hold", seconds: 90, reason: "The player asked you to wait before guessing." });
    session.append("thinking", "The player asked you to wait. Do not guess until they say you can.");
  } else {
    session.send({ type: "session.floor.release" });
    session.append("thinking", "You may guess again.");
    attention.request();
  }
}

function giveUp(r) {
  if (!live(r) || r.giveUpTimer) return;
  toast("Giving up this round in 3 seconds…", "Undo", () => { clearTimeout(r.giveUpTimer); r.giveUpTimer = 0; toast(null); });
  r.giveUpTimer = setTimeout(() => { r.giveUpTimer = 0; toast(null); endRound(r, { type: "gave_up" }); }, 3000);
}

function pointAt(x, y, note) {
  el.pointRing.style.left = `${x * 100}%`;
  el.pointRing.style.top = `${y * 100}%`;
  el.pointNote.textContent = note ?? "";
  el.pointRing.hidden = false;
  clearTimeout(pointAt.t);
  pointAt.t = setTimeout(() => (el.pointRing.hidden = true), 2000);
  call.pointUntil = Date.now() + 2000;
}

// ---------------------------------------------------------------- ending rounds

function describe(entry, result, r) {
  const team = game.mode !== "versus";
  const word = entry.word;
  const p = result.points;
  if (result.kind === "solved" && result.leaked) {
    return { head: "No points this time", sub: "The secret word was said out loud.", tone: "none", persona: ["thinking", "The word was given away, so this round does not score."] };
  }
  if (result.kind === "solved" && result.solver === "rival") {
    rival.append("thinking", `The app confirmed your guess: the word was "${word}". You scored ${p.rival} points.`);
    return { head: `${RIVAL} guessed your drawing in ${result.seconds}s!`, sub: `Team +${p.team} · ${RIVAL} +${p.rival}`, tone: "win", persona: ["instructions", `${RIVAL_PLAIN} guessed your team's shared drawing: the word was "${word}". Celebrate the teamwork in one short sentence.`] };
  }
  if (result.kind === "solved") {
    const guesser = result.solver === "human" ? "You" : "Mira";
    if (r.role === "rival") rival.append("instructions", `The other team guessed your drawing: the word was "${word}". React in a few good-natured words.`);
    if (team) return { head: `${guesser} got it in ${result.seconds}s!`, sub: `Team +${p.team}${game.team.streak >= 2 ? ` · streak ${game.team.streak}` : ""}`, tone: "win", persona: ["instructions", `The app confirmed ${result.solver === "human" ? "the player's guess" : "your guess"}: the word was "${word}". The team scored ${p.team} points${game.team.streak >= 2 ? ` and has a streak of ${game.team.streak}` : ""}. Celebrate together in one short sentence.`] };
    if (result.solver === "human") return { head: `You got it in ${result.seconds}s!`, sub: `+${p.you} you · +${p.mira} Mira for the drawing`, tone: "win", persona: ["instructions", `The app judged the player's guess correct: the word was "${word}". They scored ${p.you} points. Celebrate with them in one short sentence.`] };
    return { head: `Mira guessed it in ${result.seconds}s`, sub: `+${p.mira} Mira · +${p.you} you for the drawing`, tone: "mira", persona: ["thinking", `The app confirmed your guess: the word was "${word}". You scored ${p.mira} points and the player got ${p.you} for the drawing.`] };
  }
  if (result.kind === "gave_up") return { head: "Round skipped", sub: `The word was ${word}.`, tone: "none", persona: ["instructions", `The player gave up this round. The word was "${word}". Say something kind in one short sentence.`] };
  return { head: "Time's up", sub: `The word was ${word}.`, tone: "none", persona: ["instructions", `Time is up for this round. Nobody got it; the word was "${word}". React in one short sentence${team ? ", and keep the team spirit up" : ""}.`] };
}

async function endRound(r, outcome) {
  if (game.round !== r) return;
  const result = finalizeRound(game, r.id, outcome);
  if (!result) return;
  const t = ++transition;
  game.phase = "between";
  clearInterval(game.tick);
  clearTimeout(r.giveUpTimer);
  drawing.cancel();
  board.cancelAnimation();
  board.setEnabled(false);
  setGuessing(false);
  setHud(null);
  toast(null);
  banner(null);
  const entry = game.rounds[game.index];
  entry.word = r.word;
  entry.thumb = board.snapshot(320, 0.8);
  entry.wrongGuesses = r.wrong.slice();
  // Facts for achievements and the post-game chat.
  entry.guesserWrong = (r.role === "together" ? r.rivalWrong ?? [] : ["human", "instruct"].includes(r.role) ? r.wrong : []).slice();
  entry.strokesAtSolve = r.strokesAtSolve ?? 0;
  entry.drawingUnfinished = !!r.drawingUnfinished;
  entry.hintsUsed = r.hintsUsed;
  renderScores();
  showWord(r.word);
  if (result.kind !== "solved") sfx("end");
  const d = describe(entry, result, r);
  session.append(d.persona[0], d.persona[1], { whileSpeaking: "revise" });
  interstitial(d.head, `${d.sub}${game.index + 1 < game.rounds.length ? " Next round coming up…" : " That was the last round."}`, d.tone);
  announce(`${d.head} ${d.sub}`);
  await wait(reducedMotion ? 2500 : 3600);
  if (t !== transition) return;
  el.interstitial.hidden = true;
  nextRound();
}

function finishGame() {
  transition++;
  clearInterval(game.tick);
  drawing.cancel();
  board.cancelAnimation();
  game.phase = "over";
  notice(null);
  banner(null);
  toast(null);
  const verdict = winner(game);
  const marks = highlights(game);
  el.leave.hidden = !session.live;
  const complete = game.rounds.every(round => round.result);
  const played = game.rounds.some(round => round.result);
  el.endEyebrow.textContent = `${MODES[game.mode].label} · ${complete ? "Game over" : "Game ended early"}`;
  el.endTitle.textContent = complete ? {
    you: "You win!", mira: "Mira wins this time", tie: "It’s a tie!",
    "team-win": "Team goal reached!", "team-miss": "Goal missed this time",
  }[verdict] : played ? "Your sketches so far" : "No rounds completed";
  el.endScores.replaceChildren(...scoreBlocks());
  el.highlights.replaceChildren(...marks.map((m) => Object.assign(document.createElement("li"), { textContent: m.text })));
  el.recap.replaceChildren(...game.rounds.flatMap((round, i) => round.result ? [recapItem(round, i)] : []));
  show(el.end);
  el.endTitle.focus({ preventScroll: true });
  announce(`Game over. ${el.endTitle.textContent}`);
  startPostGame();
}

// ---------------------------------------------------------------- after the game: achievements and a chat about it
// The call stays open on the results screen so the player can talk the game over.
// Both AI players get the same factual summary; the host answers by default and the
// rival only when addressed, and each is told what the other said, so they never talk at once.

const POST_GAME_MINUTES = 5; // credit guard: the chat ends by itself
const postGame = { on: false, target: "host", withRival: false };

/** In the post-game chat with two AI players, only the one the player picked hears the microphone. */
async function routeMic(muted = call.micMuted) {
  const hears = (s) => !muted && (!postGame.on || !postGame.withRival || (postGame.target === "rival") === (s === rival));
  const calls = [session, rival].filter(s => s.live);
  const results = await Promise.allSettled(calls.map(s => hears(s) ? s.conversation.user.unmuteAudio() : s.conversation.user.muteAudio()));
  if (results.some(result => result.status === "rejected")) {
    if (muted !== call.micMuted) throw new Error("Could not switch microphone");
    if (postGame.on) el.endNote.textContent = "Couldn’t switch the microphone. Try again or end the conversation.";
    return;
  }
  $("end-host-slot").dataset.listening = String(hears(session));
  $("end-rival-slot").dataset.listening = String(hears(rival));
}

for (const input of document.querySelectorAll('input[name="talk-to"]')) {
  input.addEventListener("change", () => {
    if (!input.checked || !postGame.on) return;
    postGame.target = input.value;
    routeMic();
    const [to, other, toName] = postGame.target === "rival" ? [rival, session, RIVAL_PLAIN] : [session, rival, hostName];
    other.append("thinking", `The player is now talking to ${toName} and you cannot hear them. Stay quiet unless the app asks you to speak.`);
    to.append("thinking", "The player switched to talk to you and you can hear them now.");
    if (to === rival) to.send({ type: "session.floor.release" });
    to.send({ type: "response.create", response: { instructions: "The player has just turned to talk to you. Greet them in a few words and invite a question about the game." } });
  });
}

function loadHistory() {
  try { const list = JSON.parse(localStorage.getItem("dms-history") ?? "[]"); return Array.isArray(list) ? list.slice(-5) : []; } catch { return []; }
}
function saveHistory(record) {
  try { localStorage.setItem("dms-history", JSON.stringify([...loadHistory(), record].slice(-5))); } catch { /* private mode */ }
}

function renderAchievements(earned) {
  $("achievements-title").textContent = game.mode === "versus" ? "Your achievements" : "Team achievements";
  $("achievements").replaceChildren(...earned.map((a) => {
    const li = Object.assign(document.createElement("li"), { className: "badge" });
    const icon = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    icon.setAttribute("aria-hidden", "true");
    const art = document.createElementNS(icon.namespaceURI, "use");
    art.setAttribute("href", `/art/awards.svg#${a.id}`);
    icon.append(art);
    li.append(
      icon,
      Object.assign(document.createElement("strong"), { textContent: a.name }),
      Object.assign(document.createElement("span"), { textContent: a.text }),
    );
    if (a.round) li.append(Object.assign(document.createElement("small"), { textContent: `Round ${a.round} · ${a.word}` }));
    return li;
  }));
  $("achievements-box").hidden = !earned.length;
}

function gameSummary(earned, previous) {
  const doing = { human: "the player drew", ai: `${hostName} drew`, together: `the player and ${hostName} drew together and ${RIVAL_PLAIN} guessed`, rival: `${RIVAL_PLAIN} drew and the player and ${hostName} guessed`, describe: `${hostName} described and the player drew and guessed`, instruct: `the player described and ${hostName} drew and guessed` };
  const rounds = game.rounds.map((round, i) => {
    const r = round.result;
    const how = doing[round.playedAs ?? round.role];
    if (!r) return `Round ${i + 1} (${how}): not played.`;
    const by = { human: "the player", ai: hostName, rival: RIVAL_PLAIN }[r.solver];
    const outcome = r.kind === "solved" ? (r.leaked ? "solved, but the word was said out loud so it scored nothing" : `guessed by ${by} after ${r.seconds} seconds`) : r.kind === "gave_up" ? `skipped after ${r.seconds} seconds` : "nobody got it before time ran out";
    return `Round ${i + 1} (${how}): the word was "${round.word}", ${outcome}.${round.wrongGuesses?.length ? ` Wrong guesses on the way: ${round.wrongGuesses.join(", ")}.` : ""}${round.hintsUsed ? ` Hints used: ${round.hintsUsed}.` : ""}`;
  });
  const scores = game.mode === "versus"
    ? `Final score: player ${game.scores.you}, ${hostName} ${game.scores.mira}.`
    : `Team score ${game.team.score}, ${game.team.solved} solved, goal ${teamGoal(game)}${game.hasRival ? `; ${RIVAL_PLAIN} scored ${game.rival}` : ""}.`;
  const badges = earned.length ? `Achievements earned: ${earned.map((a) => `${a.name} (${a.text})`).join("; ")}.` : "No achievements this game.";
  const before = previous
    ? `Their previous ${MODES[game.mode].label} game on this device: ${previous.solved} of ${previous.rounds} solved, ${game.mode === "versus" ? `player ${previous.you} to ${previous.mira}` : `team score ${previous.team}`}.`
    : "There is no earlier game on this device to compare with.";
  return `Game summary (facts from the app). Mode: ${MODES[game.mode].label}. ${scores} ${rounds.join(" ")} ${badges} ${before}`;
}

function endCaption(name, text) {
  const c = $("end-caption");
  c.dataset.speaker = name;
  c.textContent = text.slice(-200);
  c.hidden = !prefs.captions || !text;
  if (!c.hidden) c.scrollTop = c.scrollHeight;
}

function placeEndVideos(on) {
  const hostV = el.avatarVideo, rivalV = $("rival-video");
  if (on) {
    $("end-host-slot").prepend(hostV);
    if (rival.live) { $("end-rival-name").textContent = RIVAL_PLAIN; $("end-rival-slot").hidden = false; $("end-rival-slot").prepend(rivalV); }
  } else {
    if (hostV.parentElement === $("end-host-slot")) videoHome.parent.insertBefore(hostV, videoHome.next);
    if (rivalV.parentElement === $("end-rival-slot")) rivalVideoHome.parent.insertBefore(rivalV, rivalVideoHome.next);
    $("end-rival-slot").hidden = true;
  }
  hostV.play?.().catch(() => {});
  rivalV.play?.().catch(() => {});
}

function startPostGame() {
  const earned = achievements(game);
  renderAchievements(earned);
  const previous = loadHistory().filter((h) => h.mode === game.mode).at(-1);
  if (!game.saved && game.rounds.some((r) => r.result)) {
    game.saved = true;
    saveHistory({ at: Date.now(), mode: game.mode, rounds: game.rounds.length, solved: game.rounds.filter((r) => r.result?.kind === "solved" && !r.result.leaked).length, team: game.team.score, you: game.scores.you, mira: game.scores.mira });
  }
  el.leave.hidden = true;
  if (!session.live) { $("end-chat").hidden = true; el.endNote.textContent = "Call ended."; return; }
  postGame.on = true;
  const withRival = rival.live;
  postGame.withRival = withRival;
  postGame.target = "host";
  document.querySelector('input[name="talk-to"][value="host"]').checked = true;
  $("talk-host").textContent = hostName;
  $("talk-rival").textContent = RIVAL_PLAIN;
  $("talk-to").hidden = !withRival;
  placeEndVideos(true);
  routeMic();
  $("end-chat").hidden = false;
  const summary = gameSummary(earned, previous);
  const scope = "Talk only about this game: how it went, the drawings, funny misunderstandings, what could have been drawn or guessed differently, how it compares with the previous game, or a fun team name. Use only the facts above and never invent moves; if you do not know, say so. To see the finished drawings, call inspect_canvas. Answer in one to three short sentences.";
  session.append("thinking", `${summary} The game is over and the player is still here to chat. ${scope}${withRival ? ` ${RIVAL_PLAIN}, the rival, is on the call too; the app tells you what she says. The player picks who they talk to on screen and starts with you; the app tells you when that changes, and only the one they picked can hear them.` : ""}`);
  session.send({ type: "response.create", response: { instructions: `The game is over. ${scoreLine()} React to the result in one or two short sentences, mention one real moment from the summary, and invite the player to ask you anything about the game.` } });
  if (withRival) {
    rival.append("thinking", `${summary} The game is over and you, ${RIVAL_PLAIN} the rival, are still on the call. ${scope} The player picks who they talk to on screen and starts with ${hostName}; you cannot hear them until they switch to you, and the app tells you when they do and what ${hostName} says. Until then, stay quiet unless the app asks you to speak.`);
    whenHostQuiet(1500).then(() => postGame.on && rival.live && rival.send({ type: "response.create", response: { instructions: "Add one short, good-natured line about the result and one real moment from the summary. Do not repeat what was just said." } }));
  }
  clearTimeout(finishGame.t);
  finishGame.t = setTimeout(() => game.phase === "over" && endPostGame(`The chat ended after ${POST_GAME_MINUTES} minutes to free the seat. Play again any time.`), POST_GAME_MINUTES * 60_000);
  el.endNote.textContent = `Voice chat stays open for ${POST_GAME_MINUTES} minutes.`;
}

/** Tells each AI player what the other just said, so they can refer to it when the player turns to them. */
function relayPostGame(from, text) {
  if (!postGame.on || !text.trim() || !rival.live || !session.live) return;
  const said = text.trim().slice(-300);
  if (from === "host") rival.append("thinking", `${hostName} just said: "${said}"`);
  else session.append("thinking", `${RIVAL_PLAIN} just said: "${said}"`);
}

function stopPostGameUi() {
  postGame.on = false;
  $("talk-to").hidden = true;
  routeMic();
  placeEndVideos(false);
  $("end-chat").hidden = true;
  $("end-caption").hidden = true;
}

async function endPostGame(message) {
  clearTimeout(finishGame.t);
  stopPostGameUi();
  await hangUp("Thanks for playing.");
  el.endNote.textContent = message;
}
$("end-chat-stop").addEventListener("click", () => endPostGame("Conversation ended. Play again whenever you like."));

function newGame(modeId = game.mode) {
  clearTimeout(finishGame.t);
  if (postGame.on) stopPostGameUi();
  transition++;
  clearInterval(game.tick);
  drawing.cancel();
  game = createGame(modeId, undefined, prefs.rounds);
  game.phase = "warmup";
  notice(null);
  el.hangup.textContent = "End call";
  show(el.game);
  board.clear();
  board.setEnabled(true);
  attention.reset();
  setHud(null);
  renderScores();
  el.roundNum.textContent = "Warm-up";
  el.roundRole.textContent = "Try the pens";
  $("host-role").textContent = { team: "Teammate", describe: "Partner", versus: "Opponent" }[game.mode];
  $("game-mode").textContent = game.mode === "versus" ? "Versus" : MODES[game.mode].label;
  $("settings").open = false;
  el.timer.hidden = true;
  el.word.replaceChildren();
  setTimer(ROUND_SECONDS, ROUND_SECONDS);
  el.feed.replaceChildren();
  el.guessInput.value = "";
  setGuessing(false);
  board.resize();
  if (!call.micAllowed) return micPractice(call.micProblem ?? micProblem("unknown"));
  planWords();
  banner("Doodle while Mira joins. This sketch won’t count.");
  if (game.mode === "team") {
    if (rival.live) onRivalReady();
    else if (session.live) startRival();
  } else stopRival();
  if (session.live) {
    session.append("thinking", `The player started a new game. Scores are back to zero.`);
    onPersonaReady();
  } else {
    connect();
  }
}

// ---------------------------------------------------------------- tools

const tools = createTools({
  board, attention, drawing, game: () => game, phase: () => game.phase,
  liveRound: () => (live(game.round) ? game.round : null),
  isCurrent: (r) => game.round === r && !r.final,
  judge, solve, recordGuess, hint, hold, giveUp, pointAt,
  noteInspected: () => { call.lookUntil = Date.now() + 1800; },
  noteDrew: () => { if (game.round) game.round.lastDrawAt = Date.now(); },
  playAgain: () => newGame(game.mode),
  recap: () => game.rounds.map((round, i) => ({ round, i })).filter(({ round }) => round.thumb && round.result).map(({ round, i }) => ({ label: `round ${i + 1}, "${round.word}"`, image: round.thumb })),
});

async function handleToolCall(toolCall, conversation) {
  const { output, options } = await tools.run(toolCall);
  await conversation.sendToolResult(toolCall.callId, output, options).catch((e) => console.warn("sendToolResult failed", e));
}

// ---------------------------------------------------------------- rendering

function setTimer(left, total) {
  const ratio = Math.max(0, Math.min(1, left / total));
  el.timerFill.style.strokeDashoffset = String(97.4 * (1 - ratio));
  const seconds = Math.ceil(left);
  el.timerText.textContent = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
  el.timer.dataset.low = String(left <= 10 && game.phase === "round");
  el.timer.setAttribute("aria-label", `${Math.ceil(left)} seconds left`);
}

function showSecretWord(word) {
  const wrap = document.createElement("div");
  wrap.className = "word-secret";
  const label = Object.assign(document.createElement("span"), { className: "word-label", textContent: game.round.role === "together" ? "Team word" : "Your word" });
  const strong = Object.assign(document.createElement("strong"), { textContent: word });
  const note = Object.assign(document.createElement("span"), { className: "word-note", textContent: game.round.role === "together" ? "Shared with Mira" : "Keep it secret" });
  wrap.append(label, strong, note);
  el.word.replaceChildren(wrap);
}

function showBlanks(r) {
  const wrap = document.createElement("div");
  wrap.className = "word-blanks";
  const letters = r.word.replace(/ /g, "").length;
  wrap.setAttribute("role", "img");
  wrap.setAttribute("aria-label", `${letters} letters${r.hints.length ? `, ${r.hints.length} revealed` : ""}`);
  for (const [i, ch] of [...r.word].entries()) {
    const span = document.createElement("span");
    span.className = ch === " " ? "gap" : "blank";
    span.textContent = ch !== " " && r.hints.includes(i) ? ch : "";
    wrap.append(span);
  }
  const count = Object.assign(document.createElement("span"), { className: "word-count", textContent: `${letters} letters` });
  el.word.replaceChildren(wrap, count);
}

function showWord(word) {
  const wrap = document.createElement("div");
  wrap.className = "word-secret is-revealed";
  wrap.append(Object.assign(document.createElement("span"), { className: "word-label", textContent: "The word was" }), Object.assign(document.createElement("strong"), { textContent: word }));
  el.word.replaceChildren(wrap);
}

function setGuessing(on) {
  el.guessForm.hidden = !on;
  el.guessInput.disabled = !on;
  el.guessSend.disabled = !on;
  el.guessInput.placeholder = "Type a guess…";
}

/** Which round actions make sense right now. */
function setHud(r) {
  const human = r?.role === "human", ai = r?.role === "ai";
  el.hold.hidden = !human;
  el.hint.hidden = !(ai || r?.role === "describe");
  el.giveUp.hidden = !r;
  el.hold.textContent = r?.holding ? "Resume guesses" : "Pause guesses";
  el.askLook.hidden = !human || r.holding;
  el.hold.setAttribute("aria-pressed", String(!!r?.holding));
  el.hint.disabled = !!r && r.hintsUsed >= 2;
  updateToolbar();
}

function updateToolbar() {
  const r = game.round;
  const draws = ["human", "describe", "together"].includes(r?.role);
  const warmup = game.phase === "warmup";
  const drawingNow = warmup || (live(r) && draws && r.turn !== "mira");
  el.toolbar.hidden = !warmup && !(game.phase === "round" && draws);
  el.clear.hidden = r?.role === "together";
  el.toolbar.dataset.locked = String(!drawingNow);
  for (const b of el.toolbar.querySelectorAll("button")) b.disabled = !drawingNow;
  el.clear.disabled = el.undo.disabled = !drawingNow || !board.hasPlayerInk;
  el.redo.disabled = !drawingNow || !board.canRedo;
  el.askLook.disabled = !drawingNow || board.isEmpty;
}

const VERDICT_TEXT = { correct: "Correct", close: "Close", wrong: "Not it" };
function addFeed(who, text, verdict, via) {
  const li = document.createElement("li");
  li.className = `feed-item is-${who}`;
  li.dataset.verdict = verdict;
  const name = Object.assign(document.createElement("span"), { className: "feed-who", textContent: who === "you" ? "You" : who === "rival" ? RIVAL : "Mira" });
  const said = Object.assign(document.createElement("span"), { className: "feed-text", textContent: text });
  const chip = Object.assign(document.createElement("span"), { className: "verdict", textContent: VERDICT_TEXT[verdict] });
  const how = Object.assign(document.createElement("span"), { className: "feed-via", textContent: via === "typed" ? "typed" : via === "voice" ? "said" : via });
  li.append(name, said, chip, how);
  el.feed.prepend(li);
}

function scoreBlocks() {
  const block = (name, value, cls = "") => {
    const div = Object.assign(document.createElement("div"), { className: `score ${cls}` });
    div.append(Object.assign(document.createElement("span"), { className: "score-name", textContent: name }), Object.assign(document.createElement("span"), { className: "score-val", textContent: String(value) }));
    return div;
  };
  if (game.mode === "versus") return [block("You", game.scores.you), block("Mira", game.scores.mira, "is-mira")];
  const scores = [
    block("Team points", game.team.score),
    block(`Solved (goal ${teamGoal(game)})`, game.team.solved, "is-team"),
  ];
  if (game.hasRival) scores.push(block(RIVAL, game.rival, "is-rival"));
  return scores;
}

function resultText(round) {
  const r = round.result;
  if (!r) return "";
  if (r.kind !== "solved") return r.kind === "gave_up" ? "Skipped" : "Time’s up";
  if (r.leaked) return "Word given away · 0 points";
  if (game.mode === "versus") return `You +${r.points.you} · Mira +${r.points.mira}`;
  return `Team +${r.points.team}` + (r.points.rival ? ` · ${RIVAL} +${r.points.rival}` : "");
}

function renderScores() {
  el.scoreboard.replaceChildren(...scoreBlocks());
  el.scoreboard.dataset.mode = game.mode;
  el.scorecard.replaceChildren(...game.rounds.map((round, i) => {
    const li = document.createElement("li");
    li.className = "match-round";
    li.dataset.who = round.role === "human" ? "you" : "mira";
    li.dataset.state = round.result ? (round.result.kind === "solved" && !round.result.leaked ? "won" : "missed") : i === game.index && game.phase !== "warmup" ? "now" : "next";
    li.append(
      Object.assign(document.createElement("span"), { className: "match-n", textContent: `Round ${i + 1}` }),
      Object.assign(document.createElement("strong"), { textContent: { human: "You draw", ai: "Mira draws", together: "Draw together", describe: "Mira describes", instruct: "You describe", rival: `${RIVAL} draws` }[round.playedAs ?? round.role] }),
      Object.assign(document.createElement("span"), { className: "match-result", textContent: resultText(round) || (li.dataset.state === "now" ? "Now" : "") }),
    );
    return li;
  }));
}

function recapItem(round, i) {
  const li = document.createElement("li");
  li.className = "recap-item";
  const img = document.createElement("img");
  img.alt = round.thumb ? `Round ${i + 1} drawing of ${round.word}` : "";
  if (round.thumb) img.src = round.thumb; else img.className = "is-empty";
  const meta = document.createElement("div");
  const r = round.result;
  const guesser = r && { human: "You", ai: "Mira", rival: RIVAL }[r.solver];
  const role = { human: "You drew", ai: "Mira drew", together: "Drawn together", describe: "Mira described", instruct: "You described", rival: `${RIVAL} drew` };
  meta.append(
    Object.assign(document.createElement("span"), { className: "match-n", textContent: `Round ${i + 1} · ${role[round.playedAs ?? round.role]}` }),
    Object.assign(document.createElement("strong"), { textContent: r ? round.word : "Not played" }),
  );
  if (guesser) meta.append(Object.assign(document.createElement("span"), { textContent: `${guesser} guessed it in ${r.seconds}s` }));
  if (r) meta.append(Object.assign(document.createElement("span"), { className: "muted", textContent: resultText(round) }));
  li.append(img, meta);
  return li;
}

/** What Mira is doing, from real state only. */
function updateActivity() {
  const now = Date.now();
  let text = "Waiting";
  let tone = "idle";
  if (!session.live) { text = session.active ? "Connecting" : "Not connected"; tone = "off"; }
  else if (call.personaSpeaking) { text = "Speaking"; tone = "on"; }
  else if (drawing.busy) { text = "Drawing"; tone = "on"; }
  else if (now < call.pointUntil) { text = "Pointing"; tone = "on"; }
  else if (now < call.lookUntil) { text = "Looking at the canvas"; tone = "on"; }
  else if (call.userSpeaking && !call.micMuted) { text = "Listening"; tone = "on"; }
  else if (game.round?.holding) { text = "Waiting for your go-ahead"; }
  el.activityText.textContent = text;
  el.activity.dataset.tone = tone;
}
setInterval(updateActivity, 400);

// ---------------------------------------------------------------- toolbar and actions

for (const b of el.toolbar.querySelectorAll(".swatch")) {
  b.addEventListener("click", () => {
    board.setColor(b.dataset.color);
    for (const o of el.toolbar.querySelectorAll(".swatch")) { o.classList.toggle("is-on", o === b); o.setAttribute("aria-checked", String(o === b)); }
    setTool("pen");
  });
}
for (const b of el.toolbar.querySelectorAll(".size")) {
  b.addEventListener("click", () => {
    board.setSize(Number(b.dataset.size));
    for (const o of el.toolbar.querySelectorAll(".size")) { o.classList.toggle("is-on", o === b); o.setAttribute("aria-checked", String(o === b)); }
  });
}
function setTool(tool) {
  board.setTool(tool);
  for (const o of el.toolbar.querySelectorAll(".tool")) { o.classList.toggle("is-on", o.dataset.tool === tool); o.setAttribute("aria-checked", String(o.dataset.tool === tool)); }
}
for (const b of el.toolbar.querySelectorAll(".tool")) b.addEventListener("click", () => setTool(b.dataset.tool));
el.undo.addEventListener("click", () => board.undo());
el.redo.addEventListener("click", () => board.redo());
el.clear.addEventListener("click", () => board.clear({ notify: true }));
document.addEventListener("keydown", (event) => {
  if (el.game.hidden || el.toolbar.dataset.locked === "true" || !(event.metaKey || event.ctrlKey) || event.key.toLowerCase() !== "z" || document.activeElement === el.guessInput) return;
  event.preventDefault();
  event.shiftKey ? board.redo() : board.undo();
});

el.askLook.addEventListener("click", () => {
  const r = game.round;
  if (!live(r) || r.role !== "human") return;
  if (board.isEmpty) return banner("Draw something first, then ask Mira to look.", "info", 3000);
  if (r.holding) hold(r, false);
  attention.request();
  banner("Mira is looking…", "info", 2000);
});
el.hold.addEventListener("click", () => { const r = game.round; if (live(r) && r.role === "human") hold(r, !r.holding); });
el.hint.addEventListener("click", () => {
  const r = game.round;
  if (!live(r)) return;
  const res = hint(r);
  setHud(r);
  if (res.granted) session.append("thinking", "The player used a hint: a letter of your word is now shown on their screen. Do not say anything that gives more away.");
  else banner(res.message, "info", 3000);
});
el.giveUp.addEventListener("click", () => { const r = game.round; if (live(r)) giveUp(r); });

// ---------------------------------------------------------------- settings

document.addEventListener("click", event => {
  if (!$("settings").contains(event.target)) $("settings").open = false;
});
document.addEventListener("keydown", event => {
  if (event.key === "Escape" && $("settings").open) {
    $("settings").open = false;
    $("settings").querySelector("summary").focus();
  }
});

el.restart.addEventListener("click", () => {
  if ((game.phase === "round" || game.phase === "between") && !confirm("Start over? Your score goes back to zero.")) return;
  el.interstitial.hidden = true;
  newGame();
});
el.hangup.addEventListener("click", async () => {
  if (["lobby", "warmup"].includes(game.phase)) return returnToLobby();
  pauseRound();
  await hangUp("You ended the call.");
  banner(null);
  notice({ title: "Call ended", body: "Your score is kept. Reconnect to replay this round, or see your results." }, [["Reconnect", connect, true], ["See results", finishGame]]);
});
el.again.addEventListener("click", () => newGame(game.mode));
el.switchMode.addEventListener("click", returnToLobby);
el.leave.addEventListener("click", () => hangUp("Call ended."));

async function returnToLobby() {
  clearTimeout(finishGame.t);
  transition++;
  clearInterval(game.tick);
  drawing.cancel();
  await hangUp("Thanks for playing.");
  el.interstitial.hidden = true;
  call.metInLobby = false;
  call.micMuted = false;
  syncMicUi();
  game = createGame(prefs.mode, undefined, prefs.rounds);
  notice(null);
  show(el.intro);
  el.start.disabled = false;
  el.start.textContent = "Start the game";
  setLobbyChat(false);
  document.querySelector("#modes input:checked")?.focus({ preventScroll: true });
  announce("Back at the start screen.");
}

// ---------------------------------------------------------------- one tab at a time, idle hang-up

const tabId = crypto.randomUUID();
const channel = "BroadcastChannel" in window ? new BroadcastChannel("draw-me-something") : null;
channel?.addEventListener("message", async ({ data }) => {
  if (data?.type !== "claim" || data.tab === tabId) return;
  if (game.phase === "lobby") {
    if (lobbyWith) await endLobbyChat("Chat moved to another tab.");
    return;
  }
  pauseRound();
  await hangUp("The game moved to another tab.");
  el.takeover.hidden = false;
  el.takeHere.focus();
});
el.takeHere.addEventListener("click", () => {
  el.takeover.hidden = true;
  channel?.postMessage({ type: "claim", tab: tabId });
  notice(null);
  if (game.phase !== "over") connect();
});

const visibility = {};
document.addEventListener("visibilitychange", () => {
  clearTimeout(visibility.t);
  if (document.hidden && (session.active || lobbyWith)) {
    visibility.t = setTimeout(async () => {
      if (game.phase === "lobby") {
        if (lobbyWith) await endLobbyChat("Chat ended while this tab was in the background.");
        return;
      }
      pauseRound();
      await hangUp("Mira left while you were away.");
      notice({ title: "Mira left while you were away", body: "The tab was in the background for a few minutes, so we ended the call to save your spot. Your score is kept." }, [["Reconnect", connect, true], ["See results", finishGame]]);
    }, 3 * 60_000);
  }
});
window.addEventListener("pagehide", () => {
  if (lobbyWith) setLobbyChat(false);
  if (session.active) session.stop();
  if (rival.active) rival.stop();
});

// ---------------------------------------------------------------- lobby

function syncModeRadios() {
  for (const input of document.querySelectorAll('input[name="mode"]')) input.checked = input.value === prefs.mode;
}
for (const input of document.querySelectorAll('input[name="host"]')) {
  input.checked = input.value === hostId;
  input.addEventListener("change", () => {
    if (!input.checked || input.value === hostId) return;
    switchHost(input.value);
  });
}
for (const input of document.querySelectorAll('input[name="rounds"]')) {
  input.checked = Number(input.value) === prefs.rounds;
  input.addEventListener("change", () => {
    if (!input.checked) return;
    prefs.rounds = Number(input.value);
    prefs.save();
    if (game.phase === "lobby") game = createGame(prefs.mode, undefined, prefs.rounds);
    syncLengthCard();
  });
}
function syncLengthCard() {
  const target = `${prefs.rounds === QUICK_ROUNDS ? 1 : 3} of ${prefs.rounds}`;
  const rule = {
    versus: "You draw first, then Mira draws. Faster guesses earn more points.",
    team: `Rounds alternate: you and Mira draw for ${RIVAL}, then ${RIVAL} draws for you two. Solve ${target} words to win.`,
    describe: `Mira describes first. Solve ${target} words together to win.`,
  }[prefs.mode];
  $("rules-text").textContent = `${rule} · About ${prefs.rounds === 2 ? 5 : 10} min`;
}
for (const input of document.querySelectorAll('input[name="mode"]')) {
  input.addEventListener("change", () => { if (input.checked) { prefs.mode = input.value; prefs.save(); syncModeWording(); } });
}


// ---------------------------------------------------------------- rival (team mode)
// In Team up the player and their host play against the other Nuance character,
// a second live session that only guesses. It sees the canvas only through its
// own inspect_canvas result, and the app judges its guesses like anyone else's.

let RIVAL_ID = hostId === "mira" ? "sonia" : "mira";
let RIVAL_PLAIN = RIVAL_ID === "mira" ? "Mira" : "Sonia";
// The page relabels "Mira" to the host's name; a zero-width joiner keeps the rival's name intact.
let RIVAL = RIVAL_ID === "mira" ? "Mi‍ra" : "Sonia";
/** Labels that name the host or the rival, set from code (the static page text is swapped by setHost). */
function applyNames() {
  RIVAL_ID = hostId === "mira" ? "sonia" : "mira";
  RIVAL_PLAIN = RIVAL_ID === "mira" ? "Mira" : "Sonia";
  RIVAL = RIVAL_ID === "mira" ? "Mi\u200Dra" : "Sonia";
  $("rival-name").textContent = RIVAL_PLAIN;
  el.caption.dataset.speaker = hostName;
  $("rival-caption").dataset.speaker = RIVAL_PLAIN;
  $("meet-other").textContent = `Talk to ${RIVAL}`;
  for (const input of document.querySelectorAll('input[name="host"]')) input.checked = input.value === hostId;
  for (const input of document.querySelectorAll('input[name="rival"]')) input.checked = input.value === RIVAL_ID;
}

/** Switch host (and so rival) in the lobby without reloading the page. */
function switchHost(id) {
  if (session.active || rival.active || lobbyWith || game.phase !== "lobby") return applyNames(); // only between games
  if (!setHost(id)) return;
  prefs.save();
  const url = new URL(location.href);
  if (url.searchParams.has("host")) { url.searchParams.delete("host"); history.replaceState(null, "", url.href); }
  applyNames();
  syncModeWording();
}
$("rival-name").textContent = RIVAL_PLAIN;
el.caption.dataset.speaker = hostName;
$("rival-caption").dataset.speaker = RIVAL_PLAIN;
const rivalVideoHome = { parent: $("rival-video").parentElement, next: $("rival-video").nextSibling };
$("meet-other").textContent = `Talk to ${RIVAL}`;
for (const input of document.querySelectorAll('input[name="rival"]')) {
  input.checked = input.value === RIVAL_ID;
  input.addEventListener("change", () => {
    if (!input.checked || input.value === RIVAL_ID) return;
    switchHost(input.value === "mira" ? "sonia" : "mira");
  });
}
const rivalState = { speaking: false, lookedAt: -1, lastNudge: 0, wanted: false };
const rival = createSession({
  persona: () => RIVAL_ID, rename: false, video: $("rival-video"), audio: $("rival-audio"),
  onChange: (event) => {
    if (event.type === "state-changed" && lobbyWith === "other") {
      lobbyStatus(event.state === "queued" ? "Waiting for a seat…" : null);
    }
    if (event.type === "state-changed") rivalStatus(event.state === "connected" ? "Live" : event.state === "connecting" || event.state === "queued" ? "Joining…" : "Left");
    if (event.type === "speaking-changed" && event.participant === "avatar") {
      rivalState.speaking = !!event.isSpeaking;
      clearTimeout(rivalState.captionTimer);
      if (!event.isSpeaking) relayPostGame("rival", rivalState.reply ?? "");
      if (event.isSpeaking) rivalState.reply = "";
      else rivalState.captionTimer = setTimeout(() => $("rival-caption").hidden = true, 2500);
      rivalStatus(event.isSpeaking ? "Speaking" : "Live");
      if (session.live && !game.round?.holding) session.send(event.isSpeaking ? { type: "session.floor.hold", seconds: 8, reason: "The rival player is speaking." } : { type: "session.floor.release" });
    }
    if (event.type === "avatar-presented") {
      $("rival-video").muted = true;
      if (game.phase !== "lobby") onRivalReady();
      else if (lobbyWith === "other") lobbyWelcome();
    }
    if (event.type === "session-ended" && lobbyWith === "other") {
      setLobbyChat(false);
      notice(explainEnd(event), [["OK", () => notice(null), true]]);
      return;
    }
    if (event.type === "session-ended" && game.mode === "team" && rivalState.wanted) {
      rivalStatus("Left");
      if (game.phase === "round" && (game.round.role === "together" || game.round.role === "rival") && !game.round.pending) {
        pauseRound();
        notice({ title: `${RIVAL} left the game`, body: "Restart this round with your teammate guessing, or see your results." },
          [["Restart round", () => { notice(null); startRound(game.index, { restart: true }); }, true], ["See results", finishGame]]);
      }
    }
  },
  onInterfaceEvent: (event) => {
    if (event.type === "session.output_transcript.delta") {
      rivalState.reply = ((rivalState.reply ?? "") + String(event.delta ?? "")).slice(-170);
      if (lobbyWith === "other") lobbyCaption(rivalState.reply);
      else if (postGame.on) endCaption(RIVAL_PLAIN, rivalState.reply);
      else {
        caption($("rival-caption"), rivalState.reply);
      }
    }
  },
  onToolCall: async (toolCall, conversation) => {
    const output = rivalTool(toolCall);
    await conversation.sendToolResult(toolCall.callId, output).catch((e) => console.warn("rival tool result failed", e));
  },
});

/** Resolves once the host has been quiet for `quietMs` (or after 15 s). */
function whenHostQuiet(quietMs = 1500) {
  return new Promise((resolve) => {
    const start = Date.now();
    let quietSince = Date.now();
    const t = setInterval(() => {
      if (call.personaSpeaking) quietSince = Date.now();
      if (Date.now() - quietSince >= quietMs || Date.now() - start > 15_000) { clearInterval(t); resolve(); }
    }, 200);
  });
}

function rivalStatus(text) { $("rival-status").textContent = text; }

async function startRival() {
  if (game.mode !== "team" || rival.active || !call.micAllowed) return;
  rivalState.wanted = true;
  $("rival").hidden = false;
  rivalStatus("Joining…");
  try {
    await rival.start({ micAllowed: true });
  } catch (error) {
    console.warn("rival could not join", error);
    rivalStatus("Couldn't join");
    banner(`${RIVAL} couldn't join (${explain(error).title.toLowerCase()}), so it's you and ${hostName} against the clock.`, "warn", 7000);
  }
}

async function stopRival() {
  rivalState.wanted = false;
  await rival.stop().catch(() => {});
  $("rival").hidden = true;
  $("rival-caption").hidden = true;
}

function onRivalReady() {
  if (call.micMuted) rival.conversation.user.muteAudio().catch(() => youStatus("The rival’s microphone connection could not be muted."));
  game.hasRival = true;
  renderScores();
  rival.append("thinking", `In this game you are NOT the host. You are ${RIVAL_PLAIN}, the rival player in a team game against the player and their AI host ${hostName}. Rounds alternate. In odd rounds they draw a secret word together on one canvas and you guess it as fast as you can; each correct guess scores for you, and for them. Use inspect_canvas when the app asks you to look, then send one short guess with submit_guess. In even rounds you are the drawer: the app draws your picture for you and they guess; you only banter and never say, hint at or describe what it is. You only hear the player, not ${hostName}. Keep it playful and competitive, very short, and never talk over anyone.`);
  // Let the host finish her greeting first, so the two never start talking at once.
  whenHostQuiet(2500).then(() => rival.live && rival.send({ type: "response.create", response: { instructions: `Say one short, cheeky hello: you are ${RIVAL_PLAIN}, their rival this game, and you plan to beat the player and ${hostName} to every word.` } }));
}

function rivalTool({ name, arguments: args }) {
  const r = game.round;
  const liveRound = live(r) && game.phase === "round";
  if (name === "inspect_canvas") {
    if (game.phase === "over") {
      const shots = game.rounds.map((round, i) => ({ round, i })).filter(({ round }) => round.thumb && round.result).slice(0, 4);
      if (shots.length) return [{ type: "input_text", text: `The game is over. The finished drawings, in order: ${shots.map(({ round, i }) => `round ${i + 1}, "${round.word}"`).join("; ")}.` }, ...shots.map(({ round }) => ({ type: "input_image", image_url: round.thumb }))];
    }
    if (!liveRound) return { round_running: false, message: "No round is running, so there is nothing to look at." };
    rivalState.lookedAt = board.version;
    if (r.role === "rival") return { round_running: true, message: "This round the app is drawing your picture for you. Just banter; the other team is guessing." };
    const text = `You are the rival. ${r.role === "human" ? "The player" : hostName} is drawing a secret word you do not know. ${board.strokeCount} strokes, ${Math.max(0, Math.round((r.deadline - Date.now()) / 1000))} seconds left.${r.rivalWrong?.length ? ` Your wrong guesses so far: ${r.rivalWrong.join(", ")}.` : ""}`;
    if (board.isEmpty) return `${text} The canvas is still empty.`;
    return [{ type: "input_text", text }, { type: "input_image", image_url: board.snapshot(640, 0.72) }];
  }
  if (name === "submit_guess") {
    const guess = String(args?.guess ?? "").trim().slice(0, 40);
    if (!liveRound) return { verdict: "not_counted", message: "No round is running right now." };
    if (!guess) return { verdict: "not_counted", message: "Send one word or a short phrase." };
    if (r.role === "rival") return { verdict: "not_counted", message: "You are drawing this round, so you cannot guess." };
    r.rivalWrong ??= [];
    if (r.rivalWrong.some((w) => w.toLowerCase() === guess.toLowerCase())) return { verdict: "repeat", message: `You already tried "${guess}". Try something different.` };
    const verdict = judge(guess, r);
    if (verdict === "correct") {
      solve(r, "rival", guess, "guess");
      return { verdict: "correct", message: "Correct! The point is yours and the round is over." };
    }
    r.rivalWrong.push(guess);
    recordGuess(r, "rival", guess, verdict, "guess");
    return { verdict, message: verdict === "close" ? "Close, but not it." : "Wrong. Try something different." };
  }
  return { done: false, message: "As the rival you can only look at the canvas and guess." };
}

/** Called from tick(): asks the rival to look when the drawing has changed, without crowding the conversation. */
function nudgeRival(r) {
  if (!rival.live || !game.hasRival) return;
  const now = Date.now();
  const gap = now - rivalState.lastNudge;
  const changed = board.version !== rivalState.lookedAt && !board.isEmpty;
  if (!changed || rivalState.speaking || call.personaSpeaking || gap < 11_000 || now - r.startedAt < 9_000) return;
  rivalState.lastNudge = now;
  // An explicit response: an appended instruction can be swallowed by the floor hold she gets while the host talks.
  rival.send({ type: "session.floor.release" });
  rival.send({ type: "response.create", response: { instructions: "Call inspect_canvas now. Say what you think in a few words without saying you are looking, then send one guess with submit_guess." } });
}

function roleLine(role) {
  if (role === "together") return `You and Mira draw together · ${RIVAL} (rival) guesses`;
  if (role === "rival") return `${RIVAL} (rival) draws · you and Mira guess`;
  if (role === "describe") return "Draw and guess";
  if (role === "instruct") return "Tell Mira what to draw";
  if (game.mode === "team") return role === "human" ? "You draw · Mira, your teammate, guesses" : "Mira, your teammate, draws · you guess";
  return role === "human" ? "Your turn to draw" : "Guess Mira’s drawing";
}
function roleSub(role) {
  if (role === "together") return `Take turns with Mira on one drawing. The faster ${RIVAL} guesses it, the more you score.`;
  if (role === "rival") return `${RIVAL} draws now. Work it out together with Mira and guess out loud or by typing.`;
  if (role === "describe") return "Mira knows the word and tells you what to draw. Guess it when you think you know.";
  if (role === "instruct") return "You know the word. Tell Mira what to draw, step by step, without saying it.";
  return role === "human" ? "Your turn to draw. Mira will guess." : "Mira draws. Say or type your guesses.";
}
/** Lobby wording follows the chosen mode, so it is always clear who is with you and who is against you. */
function syncModeWording() {
  const team = prefs.mode === "team";
  $("hosts-legend").textContent = team ? "Teammate" : prefs.mode === "describe" ? "Partner" : "Opponent";
  $("rivals").hidden = !team;
  syncLengthCard();
}
syncModeWording();

// ---------------------------------------------------------------- lobby chat
// Mira can join on the start screen to welcome the player and answer questions
// about the game. The reviewed prompt already keeps her on the game; the facts
// she may state are sent here, live. The same call carries on into the game.

const LOBBY_MINUTES = 4; // credit guard: a lobby chat that never starts a game ends itself
const videoHome = { parent: el.avatarVideo.parentElement, next: el.avatarVideo.nextSibling };

let lobbyWith = null; // "host" | "other": who is talking on the start screen
const stage = $("lobby-host");

function lobbyStatus(message) {
  const name = lobbyWith === "other" ? RIVAL_PLAIN : hostName;
  const live = stage.dataset.state === "live";
  $("lobby-status").textContent = message ?? (live ? `Ask ${name} about the game` : `Getting ${name} ready…`);
}

function lobbyCaption(text) {
  const line = $("lobby-caption");
  line.textContent = text.slice(-170);
  line.hidden = !prefs.captions || !text;
  line.scrollTop = line.scrollHeight;
}

function placeVideo(inLobby, who = lobbyWith) {
  const v = who === "other" ? $("rival-video") : el.avatarVideo;
  const home = who === "other" ? rivalVideoHome : videoHome;
  if (inLobby) $("lobby-video").append(v);
  else home.parent.insertBefore(v, home.next);
  v.play?.().catch(() => {});
}

function lobbyFacts(me) {
  const rounds = prefs.rounds;
  const other = me === hostName ? RIVAL_PLAIN : hostName;
  const mode = { versus: `Versus: the player plays against ${hostName}; they take turns drawing and guessing and the highest score wins.`,
    team: `Team up: the player and ${hostName} are a team against ${RIVAL_PLAIN}, the rival. Rounds alternate: in odd rounds the player and ${hostName} take turns adding strokes to one shared drawing and ${RIVAL_PLAIN} guesses it; in even rounds ${RIVAL_PLAIN} draws and the player and ${hostName} guess together. Faster solves score more.`,
    describe: `Describe it: the player and ${hostName} take turns describing. In ${hostName}'s rounds she has a secret word and tells the player, step by step, what to draw without naming it, checks the canvas and corrects them, and the player guesses. In the player's rounds they describe their secret word and ${hostName} draws what they say and guesses.` }[prefs.mode];
  return [
    `You are ${me}. The player is on the start screen and has not started a game yet. Here you only welcome them, explain how the game works and answer questions about it.`,
    `Facts you may state. There are two AI players, ${hostName} and ${other}; the player picks who they play with. There are three modes. ${mode} They have picked this mode now; the others are Versus, Team up and Describe it.`,
    `The game has ${rounds} rounds of up to two minutes each, and the words are tricky on purpose. The app, not the AI players, keeps the words, judges every guess and keeps score. Faster correct guesses score more. A hint reveals a letter and costs points. Give up ends a round.`,
    "They can change mode, length and players on screen. The microphone is needed to talk; the camera stays off and the app saves nothing.",
    "To begin they press Start the game; you cannot press it for them. If asked about anything unrelated to this game, say kindly that you are only here for the game and bring them back to it. Do not call any tools on this screen.",
  ].join(" ");
}

function lobbyWelcome() {
  // Only avatar-presented reaches here. A connected call may still have no picture.
  if (stage.dataset.state !== "loading") return;
  stage.dataset.state = "live";
  $("lobby-end").textContent = "End chat";
  el.start.disabled = false;
  lobbyStatus();
  call.metInLobby = true;
  const s = lobbyWith === "other" ? rival : session;
  const me = lobbyWith === "other" ? RIVAL_PLAIN : "Mira";
  s.append("thinking", lobbyFacts(lobbyWith === "other" ? RIVAL_PLAIN : hostName));
  s.send({ type: "response.create", response: { instructions: `Welcome the player to Draw Me Something in one or two short sentences: say you are ${me}, one of the AI players, and offer to explain the rules or answer any questions before they press Start.` } });
  clearTimeout(lobbyWelcome.t);
  lobbyWelcome.t = setTimeout(() => { if (game.phase === "lobby" && lobbyWith) endLobbyChat("The chat ended to save a seat. Start a game or ask again any time."); }, LOBBY_MINUTES * 60_000);
}

function setLobbyChat(on, who = lobbyWith) {
  if (stage.dataset.state === "loading") el.start.disabled = false;
  stage.dataset.state = on ? "loading" : "idle";
  if (on) {
    el.start.disabled = true;
    $("lobby-end").textContent = "Cancel";
  }
  lobbyCaption("");
  clearTimeout(lobbyWelcome.t);
  $("lobby-idle").hidden = on;
  $("lobby-live").hidden = !on;
  for (const input of document.querySelectorAll('input[name="host"], input[name="rival"]')) input.disabled = on; // switching player reloads the page
  if (who) placeVideo(on, who);
  if (!on) lobbyWith = null;
}

async function endLobbyChat(message) {
  if (!lobbyWith) return;
  const who = lobbyWith;
  transition++;
  clearTimeout(lobbyWelcome.t);
  notice(null);
  call.metInLobby = false;
  setLobbyChat(false, who);
  if (who === "other") await stopRival(); else await hangUp("Call ended.");
  $(who === "other" ? "meet-other" : "meet").focus({ preventScroll: true });
  if (message) notice({ title: "Chat ended", body: message }, [["OK", () => notice(null), true]]);
}

async function meet(who) {
  if (lobbyWith || el.start.disabled || session.active || rival.active || game.phase !== "lobby") return;
  channel?.postMessage({ type: "claim", tab: tabId });
  const attempt = ++transition;
  lobbyWith = who;
  setLobbyChat(true, who);
  lobbyStatus("Waiting for your microphone…");
  $("lobby-end").focus({ preventScroll: true });
  await preflightMic(attempt);
  if (who !== lobbyWith || transition !== attempt) return;
  if (!call.micAllowed) { setLobbyChat(false, who); return; }
  if (who === "host") connect();
  else {
    lobbyStatus();
    try { await rival.start({ micAllowed: true }); }
    catch (error) {
      if (who !== lobbyWith || transition !== attempt) return;
      setLobbyChat(false, who);
      notice(explain(error), [["OK", () => notice(null), true]]);
    }
  }
}
$("meet").addEventListener("click", () => meet("host"));
$("meet-other").addEventListener("click", () => meet("other"));
$("lobby-end").addEventListener("click", () => endLobbyChat());

el.start.addEventListener("click", async () => {
  if (el.start.disabled) return; // double click guard
  el.start.disabled = true;
  el.start.textContent = "Starting…";
  clearTimeout(lobbyWelcome.t);
  const chatted = lobbyWith;
  if (chatted) setLobbyChat(false, chatted);
  if (chatted === "other") {
    // The other AI player was answering questions: she stays on as the rival in Team up, otherwise she leaves.
    call.metInLobby = false;
    if (prefs.mode === "team") { rivalState.wanted = true; $("rival").hidden = false; } else stopRival();
  }
  channel?.postMessage({ type: "claim", tab: tabId });
  if (session.live) hostOverlay(null); // Mira is already here from the lobby chat
  else {
    el.start.textContent = "Waiting for mic…";
    const attempt = transition;
    await preflightMic();
    if (attempt !== transition) return;
  }
  if (game.phase === "lobby") newGame(prefs.mode);
  else el.start.disabled = false;
});

applyVolume();
syncToggles();
syncModeRadios();
updateToolbar();
setupGuide({ host: () => hostName, rival: () => RIVAL_PLAIN, prefs, reducedMotion });

// Test hook (dev server only): lets browser tests read the round and drive the referee.
if (import.meta.env?.DEV) window.__dms = { get game() { return game; }, get call() { return call; }, board };
