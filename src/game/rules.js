// Pure game rules: modes, round plan, scoring and the single path that ends a
// round. No DOM, no SDK, so it is unit-tested. The app owns this state; the
// persona only ever receives confirmed outcomes.

export const ROUND_SECONDS = 120;
export const FULL_ROUNDS = 4;
export const QUICK_ROUNDS = 2;
/** Team target: three of four words, or one of two in a quick game. */
export const teamGoal = (game) => (game.rounds.length <= QUICK_ROUNDS ? 1 : 3);
export const MODES = {
  versus: { id: "versus", label: "Versus Mira", blurb: "Challenge Mira in a drawing-and-guessing showdown." },
  team: { id: "team", label: "Team up", blurb: "You and your teammate draw together; the rival guesses." },
  describe: { id: "describe", label: "Describe it", blurb: "Your host describes a secret word step by step; you draw it, then guess." },
};

/** Four alternating rounds: the human draws first. */
export function planRoles(count = FULL_ROUNDS, mode = "versus") {
  if (mode === "team") return ["together", "rival", "together", "rival"].slice(0, count); // odd: player + teammate draw, the rival guesses; even: the rival draws, the team guesses
  if (mode === "describe") return ["describe", "instruct", "describe", "instruct"].slice(0, count); // take turns describing: persona describes / player draws, then player describes / persona draws
  return ["human", "ai", "human", "ai"].slice(0, count);
}

export function createGame(mode = "versus", id = Math.random().toString(36).slice(2, 8), rounds = FULL_ROUNDS) {
  return {
    id,
    mode: MODES[mode] ? mode : "versus",
    phase: "lobby", // lobby | warmup | between | round | paused | over
    rounds: planRoles(rounds, MODES[mode] ? mode : "versus").map((role) => ({ role, word: null, aliases: [], result: null, thumb: null })),
    index: -1,
    attempt: 0,
    scores: { you: 0, mira: 0 },
    team: { score: 0, solved: 0, streak: 0 },
    rival: 0, // the rival AI's points in a team game
    hasRival: false, // set once the rival has joined
    round: null,
  };
}

export function roundId(game, index = game.index, attempt = game.attempt) {
  return `${game.id}:${index}:${attempt}`;
}

/** Points for a correct guess. `streak` already includes the current solve. */
export function scoreSolve(mode, { timeLeftRatio, hintsUsed = 0, streak = 1, leaked = false, solver, drawer = null }) {
  const ratio = Math.max(0, Math.min(1, timeLeftRatio));
  if (mode === "team" || mode === "describe") {
    if (leaked) return { team: 0, you: 0, mira: 0, rival: 0 };
    const bonus = Math.max(0, Math.floor(50 * ratio) - 10 * hintsUsed);
    const team = 100 + bonus + (streak >= 2 ? 10 : 0);
    // In a shared drawing the rival is the guesser: her correct guess means the team's picture worked.
    // When the rival drew, the team's solve also earns her a small bonus for a readable drawing.
    return { team, you: 0, mira: 0, rival: solver === "rival" ? 50 + Math.round(50 * ratio) : drawer === "rival" ? 30 : 0 };
  }
  if (leaked && solver === "ai") return { team: 0, you: 0, mira: 0 };
  const guesser = Math.max(20, 50 + Math.round(50 * ratio) - 15 * hintsUsed);
  return solver === "ai"
    ? { team: 0, you: 30, mira: guesser } // drawer (you) earns a bonus too
    : { team: 0, you: guesser, mira: 30 };
}

/**
 * The only function that ends a round. Idempotent per roundId: the first outcome
 * wins. A solve that arrives after the deadline counts as a timeout, so a
 * simultaneous guess and timer expiry resolves the same way every time.
 * outcome: { type: "solved", solver: "human"|"ai"|"rival", at } | { type: "timeout" } | { type: "gave_up" } | { type: "skipped" }
 * @returns the result object, or null if the round was not live / already final.
 */
export function finalizeRound(game, id, outcome, now = Date.now()) {
  const r = game.round;
  if (!r || r.id !== id || r.final) return null;
  r.final = true;
  const entry = game.rounds[game.index];
  let result;
  const solved = outcome.type === "solved" && (outcome.at ?? now) <= r.deadline;
  if (solved) {
    const at = outcome.at ?? now;
    const timeLeftRatio = Math.max(0, (r.deadline - at) / (r.deadline - r.startedAt));
    const streak = game.team.streak + 1;
    const points = scoreSolve(game.mode, { timeLeftRatio, hintsUsed: r.hintsUsed, streak, leaked: r.leaked, solver: outcome.solver, drawer: r.role === "rival" ? "rival" : null });
    game.scores.you += points.you;
    game.scores.mira += points.mira;
    game.rival += points.rival ?? 0;
    game.team.score += points.team;
    if (points.team > 0) {
      game.team.solved += 1;
      game.team.streak = streak;
    }
    result = { kind: "solved", solver: outcome.solver, seconds: Math.round((at - r.startedAt) / 1000), leftMs: r.deadline - at, points, leaked: r.leaked };
  } else {
    if (game.mode !== "versus") game.team.streak = 0;
    const kind = outcome.type === "solved" ? "timeout" : outcome.type;
    result = { kind, solver: null, seconds: Math.round((now - r.startedAt) / 1000), points: { team: 0, you: 0, mira: 0, rival: 0 } };
  }
  entry.result = result;
  return result;
}

export function winner(game) {
  if (game.mode !== "versus") return game.team.solved >= teamGoal(game) ? "team-win" : "team-miss";
  const { you, mira } = game.scores;
  return you > mira ? "you" : you < mira ? "mira" : "tie";
}

/** Real highlights only, computed from what happened. */
export function highlights(game) {
  const out = [];
  const solved = game.rounds.map((r, i) => ({ ...r, i })).filter((r) => r.result?.kind === "solved");
  if (solved.length) {
    const fastest = solved.reduce((a, b) => (b.result.seconds < a.result.seconds ? b : a));
    out.push({ kind: "fastest", text: `Fastest solve: ${fastest.word} in ${fastest.result.seconds}s (round ${fastest.i + 1})` });
  }
  const longest = game.rounds.map((r, i) => ({ ...r, i })).filter((r) => (r.wrongGuesses?.length ?? 0) >= 3).sort((a, b) => b.wrongGuesses.length - a.wrongGuesses.length)[0];
  if (longest) out.push({ kind: "misses", text: `Most misses: ${longest.wrongGuesses.slice(0, 4).join(", ")}… for ${longest.word}` });
  return out;
}

/**
 * Fun, session-specific achievements, computed only from what happened (no model calls).
 * Each round entry carries: role, result, wrongGuesses, guesserWrong (the AI guesser's wrong guesses),
 * strokesAtSolve (the player's drawing), drawingUnfinished (an AI was still drawing), hintsUsed.
 * `to` names who earned it: "you" in versus, "team" in the co-op modes.
 */
export const ACHIEVEMENTS = {
  mindReader: { icon: "⚡", name: "Mind Reader", text: "Guessed before the AI finished drawing" },
  abstraction: { icon: "🌀", name: "Master of Abstraction", text: "The AI needed five or more guesses for your drawing" },
  whisperer: { icon: "🧠", name: "AI Whisperer", text: "The AI guessed your drawing within three strokes" },
  duo: { icon: "🤝", name: "Telepathic Duo", text: "Solved every round of a co-op game" },
  minimalist: { icon: "✏️", name: "Minimalist", text: "Got a word across in five strokes or fewer" },
  plotTwist: { icon: "🎭", name: "Plot Twist", text: "The AI made three different wrong guesses in one round" },
  noClues: { icon: "💡", name: "No Clues Needed", text: "Finished every round without asking for a hint" },
  clutch: { icon: "⏰", name: "Clutch Artist", text: "Solved a word in the final three seconds" },
};
const PLAYER_DRAWS = new Set(["human", "together"]); // the player's own drawing, an AI guesses
const AI_GUESSES = new Set(["human", "together", "instruct"]);
const PLAYER_GUESSES = new Set(["ai", "describe", "rival"]);

export function achievements(game) {
  const rounds = game.rounds.map((r, i) => ({ ...r, i }));
  const played = rounds.filter((r) => r.result);
  const solved = played.filter((r) => r.result.kind === "solved" && !r.result.leaked);
  const aiSolved = (r) => r.result.solver === "ai" || r.result.solver === "rival";
  const earned = new Map();
  const add = (id, round) => { if (!earned.has(id)) earned.set(id, { id, ...ACHIEVEMENTS[id], round: round == null ? null : round + 1, word: round == null ? null : rounds[round].word }); };
  for (const r of solved) {
    if (PLAYER_GUESSES.has(r.role) && r.result.solver === "human" && r.drawingUnfinished) add("mindReader", r.i);
    if (AI_GUESSES.has(r.role) && aiSolved(r) && (r.guesserWrong?.length ?? 0) + 1 >= 5) add("abstraction", r.i);
    if (PLAYER_DRAWS.has(r.role) && aiSolved(r) && r.strokesAtSolve > 0 && r.strokesAtSolve <= 3) add("whisperer", r.i);
    if (PLAYER_DRAWS.has(r.role) && aiSolved(r) && r.strokesAtSolve > 0 && r.strokesAtSolve <= 5) add("minimalist", r.i);
    if (r.result.leftMs != null && r.result.leftMs <= 3000) add("clutch", r.i);
  }
  for (const r of played) {
    if (AI_GUESSES.has(r.role) && new Set((r.guesserWrong ?? []).map((w) => w.toLowerCase())).size >= 3) add("plotTwist", r.i);
  }
  const complete = played.length === rounds.length && rounds.length > 0;
  if (complete && game.mode !== "versus" && solved.length === rounds.length && solved.every((r) => r.result.solver !== "rival" || r.role === "together")) add("duo", null);
  if (complete && solved.length >= Math.ceil(rounds.length / 2) && played.every((r) => !r.hintsUsed)) add("noClues", null);
  const to = game.mode === "versus" ? "you" : "team";
  return [...earned.values()].map((a) => ({ ...a, to }));
}
