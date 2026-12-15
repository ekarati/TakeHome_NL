// The persona's tools. Each handler independently validates the arguments, the
// role and the phase (a tool being "available" is never the authorization
// boundary), returns compact truthful results, and answers a repeated call id
// with its first answer. The persona never receives the player's secret word.

import { teamGoal } from "./game/rules.js";

const fail = (message) => ({ output: { error: { message } } });
const str = (v, max) => (typeof v === "string" && v.trim().length > 0 && v.length <= max ? v.trim() : null);
const num = (v, lo, hi) => (typeof v === "number" && Number.isFinite(v) && v >= lo && v <= hi ? v : null);

const SCHEMAS = {
  inspect_canvas: {},
  get_game_state: {},
  request_hint: {},
  submit_guess: { guess: (v) => str(v, 40) },
  draw_next_part: { adjust: (v) => (v === undefined || v === "" ? "" : str(v, 80)) },
  point_at: { x: (v) => num(v, 0, 1), y: (v) => num(v, 0, 1), note: (v) => (v === undefined ? "" : str(v, 40) ?? "") },
  game_action: { action: (v) => (["hold_guesses", "resume_guesses", "give_up", "look_again", "play_again"].includes(v) ? v : null) },
};

/** Returns {value} or {error}. Unknown keys are rejected. */
export function validateArgs(name, args) {
  const schema = SCHEMAS[name];
  if (!schema) return { error: `Unknown tool ${name}.` };
  const input = args && typeof args === "object" && !Array.isArray(args) ? args : {};
  for (const k of Object.keys(input)) if (!(k in schema)) return { error: `${name} does not take "${k}".` };
  const value = {};
  for (const [k, check] of Object.entries(schema)) {
    const v = check(input[k]);
    const optional = k === "adjust" || k === "note";
    if (v === null || (v === undefined && !optional)) return { error: `${name} needs a valid "${k}".` };
    value[k] = v;
  }
  return { value };
}

export function createTools(ctx) {
  const memo = new Map();

  function meta(r) {
    return { round_id: r.id, canvas_version: ctx.board.version, time_left_s: Math.max(0, Math.round((r.deadline - Date.now()) / 1000)) };
  }

  async function dispatch({ name, arguments: rawArgs }) {
    const checked = validateArgs(name, rawArgs);
    if (checked.error) return fail(checked.error);
    const args = checked.value;
    const r = ctx.liveRound();
    const idle = (message) => ({ output: { round_running: false, message } });

    switch (name) {
      case "inspect_canvas": {
        if (!r && ctx.phase() === "over" && ctx.recap) {
          // After the game: the finished drawings, one image per round (the API allows up to 4).
          const shots = ctx.recap().slice(0, 4);
          if (!shots.length) return idle("The game is over and there are no drawings to look at.");
          return { output: [{ type: "input_text", text: `The game is over. These are the finished drawings, in order: ${shots.map((x) => x.label).join("; ")}.` }, ...shots.map((x) => ({ type: "input_image", image_url: x.image }))] };
        }
        if (!r) return idle(ctx.phase() === "over" ? "The game is over." : "No round is running right now, so there is nothing to look at.");
        const { changed } = ctx.attention.markInspected();
        ctx.noteInspected();
        const strokes = ctx.board.strokeCount;
        const who = r.role === "rival"
          ? `The rival is drawing a secret word that neither you nor the player knows; you two are a team guessing it.${r.wrong.length ? ` Your team's wrong guesses so far: ${r.wrong.join(", ")}.` : ""}`
          : r.role === "instruct"
          ? `The player is describing their secret word to you step by step and you draw what they say.${r.wrong.length ? ` Your wrong guesses so far: ${r.wrong.join(", ")}.` : ""}`
          : r.role === "human"
          ? `The player is drawing their secret word.${r.wrong.length ? ` Your wrong guesses so far: ${r.wrong.join(", ")}.` : ""}`
          : r.role === "describe"
          ? `The player is drawing from your step-by-step description of your secret word "${r.word}". Never say the word. Compare what they drew with what you asked for.`
          : r.role === "together"
          ? `This is your team's shared drawing of the secret word "${r.word}"; the rival is guessing it.`
          : "This is your own drawing of your secret word.";
        const text = `${who} Round ${ctx.game().index + 1} of ${ctx.game().rounds.length}, round_id ${r.id}, canvas revision ${ctx.board.version}, ${strokes} strokes, ${Math.max(0, Math.round((r.deadline - Date.now()) / 1000))} seconds left. ${changed ? "The canvas changed since you last looked." : "The canvas is unchanged since you last looked, so do not repeat an earlier guess."}`;
        if (ctx.board.isEmpty) return { output: `${text} The canvas is still empty.` };
        return { output: [{ type: "input_text", text }, { type: "input_image", image_url: ctx.board.snapshot(640, 0.72) }] };
      }

      case "submit_guess": {
        if (!r || (r.role !== "human" && r.role !== "instruct" && r.role !== "rival")) return { output: { verdict: "not_counted", message: r ? "It's your turn to draw, not to guess." : "No guessing round is running right now." } };
        if (r.holding) return { output: { verdict: "held", message: "The player asked you to wait. Do not guess until they say you can.", ...meta(r) } };
        const verdict = ctx.judge(args.guess, r);
        if (verdict !== "correct" && r.wrong.some((w) => w.toLowerCase() === args.guess.toLowerCase())) {
          return { output: { verdict: "repeat", message: `You already guessed "${args.guess}" and it was wrong. Try something different.`, ...meta(r) } };
        }
        if (verdict === "correct") {
          ctx.solve(r, "ai", args.guess, "guess");
          return { output: { verdict: "correct", message: "Correct! The app has confirmed it and is ending the round.", ...meta(r) } };
        }
        ctx.recordGuess(r, "mira", args.guess, verdict, "guess");
        return { output: { verdict, message: verdict === "close" ? "Close, but not it. Try a related word." : "Wrong. Do not guess this word again.", ...meta(r) } };
      }

      case "draw_next_part": {
        if (r?.role === "together") return { output: { done: false, message: "In a shared drawing the app adds your strokes for you when it is your turn. Just cheer the player on." } };
        if (r?.role === "rival") return { output: { done: false, message: "The rival is drawing this round. You and the player are guessing together: look, share ideas, and guess with submit_guess." } };
        if (r?.role === "instruct") {
          const instruction = String(args.adjust ?? "").trim();
          if (!instruction) return { output: { done: false, message: "Put the player's latest drawing instruction in adjust, in their words." } };
          const res = await ctx.drawing.follow(instruction);
          if (res.status === "cancelled" || res.status === "rejected" || !ctx.isCurrent(r)) return { output: { round_over: true, message: "The round is over. Stop drawing." } };
          ctx.noteDrew();
          return { output: { status: res.status, message: res.status === "completed" ? "Drawn as they described. Say a few words, and send a guess with submit_guess if you have an idea; otherwise ask for the next step." : "That step could not be drawn. Ask the player to describe it with simple shapes and positions.", ...meta(r) } };
        }
        if (r?.role === "describe") return { output: { done: false, message: "In this mode the player draws from your description. Do not draw; describe the next step instead." } };
        if (!r || r.role !== "ai") return { output: { round_over: true, message: r ? "It's the player's turn to draw, not yours." : "The round is over. Stop drawing." } };
        const result = await ctx.drawing.next({ adjust: args.adjust, wrongGuesses: r.wrong });
        if (result.status === "cancelled" || result.status === "rejected" || !ctx.isCurrent(r)) return { output: { round_over: true, status: "cancelled", message: "The round is over. Stop drawing." } };
        ctx.noteDrew();
        const left = result.partsLeft;
        const message = result.pivoted
          ? "The guesses were stuck, so you scribbled that out and started a different picture that gets the idea across another way. Say one playful line like 'okay, new angle' without describing or naming anything, then keep going if parts remain."
          : result.finished
          ? "Your sketch is complete for now. Say one short playful line, like asking if they can see it yet. Do not describe or name the drawing. If wrong guesses keep piling up you can call draw_next_part again to try a new approach."
          : result.adapted ? "You added a clearer detail because of the guesses. React in a few words without describing it, then keep going if the round is still running."
          : "Call draw_next_part again now.";
        const quiet = !result.finished && !result.adapted && !result.pivoted && ctx.drawing.batches % 3 !== 0;
        return { output: { status: result.status, adapted: result.adapted, new_picture: !!result.pivoted, parts_left: left, message, ...meta(r) }, options: quiet ? { reply: false } : undefined };
      }

      case "point_at": {
        if (!r) return idle("No round is running right now.");
        ctx.pointAt(args.x, args.y, args.note);
        return { output: { shown: true, message: "Highlighted for two seconds.", ...meta(r) }, options: { reply: false } };
      }

      case "get_game_state": {
        const g = ctx.game();
        if (!r) return { output: { phase: g.phase, round: g.index + 1, of: g.rounds.length, message: "No round is running." } };
        const state = {
          mode: g.mode,
          round: g.index + 1,
          of: g.rounds.length,
          you_are: {
            human: "guessing the player's drawing", ai: "drawing your own secret word",
            instruct: "drawing what the player describes, then guessing",
            rival: "guessing the rival's drawing together with the player",
            describe: "describing your secret word for the player to draw",
            together: "drawing together, " + (r.turn === "you" ? "player's turn" : "your turn"),
          }[r.role],
          ...meta(r),
          your_wrong_guesses: r.role === "human" || r.role === "rival" ? r.wrong : undefined,
          player_wrong_guesses: r.role === "ai" ? r.wrong : undefined,
          guessing_on_hold: r.role === "human" ? r.holding : undefined,
        };
        if (g.mode !== "versus") state.team = { score: g.team.score, solved: g.team.solved, goal: teamGoal(g), streak: g.team.streak };
        else state.score = { player: g.scores.you, you: g.scores.mira };
        return { output: state };
      }

      case "request_hint": {
        if (!r || (r.role !== "ai" && r.role !== "describe")) return { output: { granted: false, message: "Hints only exist in the rounds where the player guesses." } };
        const res = ctx.hint(r);
        return { output: { ...res, ...meta(r) } };
      }

      case "game_action": {
        const a = args.action;
        if (a === "play_again") {
          if (ctx.phase() !== "over") return { output: { done: false, message: "The game isn't over yet." } };
          ctx.playAgain();
          return { output: { done: true, message: "Starting a new game." }, options: { reply: false } };
        }
        if (!r) return idle("No round is running right now.");
        if (a === "hold_guesses" || a === "resume_guesses") {
          if (r.role !== "human") return { output: { done: false, message: "Only the player's drawing round has guessing to hold." } };
          ctx.hold(r, a === "hold_guesses");
          return { output: { done: true, message: a === "hold_guesses" ? "Okay, stay quiet until they say you can guess." : "You can guess again.", ...meta(r) } };
        }
        if (a === "look_again") {
          if (r.role !== "human") return { output: { done: false, message: "Looking again is only for the player's drawing round." } };
          ctx.attention.request();
          return { output: { done: true, message: "Call inspect_canvas now.", ...meta(r) } };
        }
        if (a === "give_up") {
          ctx.giveUp(r);
          return { output: { done: true, message: "The app is ending the round shortly; the player can undo that.", ...meta(r) }, options: { reply: false } };
        }
        return fail("Unknown action.");
      }
    }
    return fail(`Unknown tool ${name}.`);
  }

  return {
    async run(call) {
      if (memo.has(call.callId)) return memo.get(call.callId);
      let result;
      try {
        result = await dispatch(call);
      } catch (error) {
        console.warn("tool failed", call.name, error);
        result = fail(`${call.name} failed in the app. Tell the player briefly and carry on.`);
      }
      memo.set(call.callId, result);
      if (memo.size > 60) memo.delete(memo.keys().next().value);
      return result;
    },
  };
}
