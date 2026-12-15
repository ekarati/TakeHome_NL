import { test } from "node:test";
import assert from "node:assert/strict";
import { validateArgs, createTools } from "../src/tools.js";
import { createGame } from "../src/game/rules.js";

test("argument validation", () => {
  assert.ok(validateArgs("submit_guess", { guess: "cat" }).value);
  assert.ok(validateArgs("submit_guess", {}).error);
  assert.ok(validateArgs("submit_guess", { guess: "x".repeat(41) }).error);
  assert.ok(validateArgs("submit_guess", { guess: "cat", extra: 1 }).error);
  assert.ok(validateArgs("point_at", { x: 0.5, y: 2 }).error);
  assert.ok(validateArgs("point_at", { x: 0.5, y: 0.2 }).value);
  assert.ok(validateArgs("game_action", { action: "format_disk" }).error);
  assert.ok(validateArgs("draw_next_part", {}).value);
  assert.ok(validateArgs("nope", {}).error);
});

function fakeCtx(role = "human") {
  const solved = [];
  const r = { id: "g:0:0", role, deadline: Date.now() + 30000, wrong: [], holding: false };
  return {
    solved,
    liveRound: () => r, phase: () => "round", isCurrent: () => true,
    game: () => ({ ...createGame(), index: 0, phase: "round" }),
    board: { version: 3, strokeCount: 2, isEmpty: true, snapshot: () => "data:image/jpeg;base64,AA" },
    attention: { markInspected: () => ({ changed: true }), request() {} },
    judge: (g) => (g === "cat" ? "correct" : "wrong"),
    solve: (rr, who, text) => solved.push([who, text]),
    recordGuess: (rr, who, text) => rr.wrong.push(text),
    noteInspected() {}, noteDrew() {}, drawing: { next: async () => ({ status: "completed", partsLeft: 2, finished: false, adapted: false }), batches: 1 },
    hold: () => {}, hint: () => ({ granted: true }), giveUp: () => {}, pointAt: () => {}, playAgain: () => {},
  };
}

test("submit_guess: correct goes through the app's solve path once", async () => {
  const ctx = fakeCtx("human");
  const tools = createTools(ctx);
  const call = { callId: "c1", name: "submit_guess", arguments: { guess: "cat" } };
  const a = await tools.run(call);
  const b = await tools.run(call); // duplicate call id
  assert.equal(a.output.verdict, "correct");
  assert.strictEqual(a, b);
  assert.equal(ctx.solved.length, 1);
});
test("role is enforced even if the tool was offered", async () => {
  const tools = createTools(fakeCtx("ai"));
  const r = await tools.run({ callId: "c2", name: "submit_guess", arguments: { guess: "cat" } });
  assert.equal(r.output.verdict, "not_counted");
  const h = createTools(fakeCtx("human"));
  const d = await h.run({ callId: "c3", name: "draw_next_part", arguments: {} });
  assert.equal(d.output.round_over, true);
});
test("game state for a guessing persona never contains a word", async () => {
  const tools = createTools(fakeCtx("human"));
  const s = await tools.run({ callId: "c4", name: "get_game_state", arguments: {} });
  assert.ok(!JSON.stringify(s).includes("word"));
  assert.equal(s.output.of, 4);
});
test("the host sees the same cooperative score and goal in a quick game", async () => {
  for (const mode of ["team", "describe"]) {
    const game = createGame(mode, "test", 2);
    game.team.score = 125;
    game.team.solved = 1;
    const ctx = fakeCtx(game.rounds[0].role);
    const tools = createTools({ ...ctx, game: () => game });
    const { output } = await tools.run({ callId: "state", name: "get_game_state", arguments: {} });
    assert.equal(output.of, 2);
    assert.deepEqual(output.team, { score: 125, solved: 1, goal: 1, streak: 0 });
  }
});
test("bad arguments come back as an error the persona can say", async () => {
  const tools = createTools(fakeCtx("human"));
  const r = await tools.run({ callId: "c5", name: "submit_guess", arguments: { guess: 42 } });
  assert.ok(r.output.error.message);
});
