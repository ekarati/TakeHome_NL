import { test } from "node:test";
import assert from "node:assert/strict";
import { createGame, finalizeRound, scoreSolve, winner, achievements, ROUND_SECONDS } from "../src/game/rules.js";

function live(mode = "versus") {
  const g = createGame(mode, "t");
  g.index = 0;
  g.rounds[0].word = "cat";
  const startedAt = 1_000_000;
  g.round = { id: "t:0:0", startedAt, deadline: startedAt + ROUND_SECONDS * 1000, hintsUsed: 0, leaked: false, final: false };
  return { g, startedAt };
}

test("versus: faster guess scores more, drawer gets a bonus", () => {
  const fast = scoreSolve("versus", { timeLeftRatio: 1, solver: "human" });
  const slow = scoreSolve("versus", { timeLeftRatio: 0, solver: "human" });
  assert.equal(fast.you, 100); assert.equal(slow.you, 50); assert.equal(fast.mira, 30);
});
test("versus: leaked word gives the persona nothing", () => {
  const p = scoreSolve("versus", { timeLeftRatio: 1, solver: "ai", leaked: true });
  assert.deepEqual(p, { team: 0, you: 0, mira: 0 });
});
test("hints cost points", () => {
  assert.equal(scoreSolve("versus", { timeLeftRatio: 1, solver: "human", hintsUsed: 2 }).you, 70);
  assert.equal(scoreSolve("team", { timeLeftRatio: 1, hintsUsed: 2, streak: 1 }).team, 130);
});
test("team: streak includes the current solve, bonus from the second", () => {
  assert.equal(scoreSolve("team", { timeLeftRatio: 0, streak: 1 }).team, 100);
  assert.equal(scoreSolve("team", { timeLeftRatio: 0, streak: 2 }).team, 110);
});
test("finalize is idempotent: first outcome wins", () => {
  const { g, startedAt } = live();
  const a = finalizeRound(g, "t:0:0", { type: "solved", solver: "human", at: startedAt + 10_000 });
  const b = finalizeRound(g, "t:0:0", { type: "timeout" });
  assert.equal(a.kind, "solved"); assert.equal(b, null);
  assert.equal(g.scores.you, 96); // 50 + round(50 * 110/120) = 96
});
test("stale round id is ignored", () => {
  const { g } = live();
  assert.equal(finalizeRound(g, "t:0:1", { type: "timeout" }), null);
  assert.equal(g.round.final, false);
});
test("a solve stamped after the deadline is a timeout", () => {
  const { g, startedAt } = live();
  const r = finalizeRound(g, "t:0:0", { type: "solved", solver: "human", at: startedAt + 121_000 }, startedAt + 121_000);
  assert.equal(r.kind, "timeout"); assert.equal(g.scores.you, 0);
});
test("team: timeout resets the streak", () => {
  const { g, startedAt } = live("team");
  g.team.streak = 2;
  finalizeRound(g, "t:0:0", { type: "timeout" }, startedAt + 121_000);
  assert.equal(g.team.streak, 0);
});

test("team: the rival guessing the shared drawing scores for both sides", () => {
  const { g, startedAt } = live("team");
  g.hasRival = true;
  finalizeRound(g, "t:0:0", { type: "solved", solver: "rival", at: startedAt + 60_000 });
  assert.equal(g.team.score, 125); // 100 + floor(50 * 0.5)
  assert.equal(g.rival, 75); // 50 + round(50 * 0.5)
  assert.equal(g.team.solved, 1); assert.equal(g.team.streak, 1);
});

test("plans: team rounds are shared drawings, describe rounds are described", () => {
  assert.deepEqual(createGame("team", "t", 2).rounds.map((r) => r.role), ["together", "rival"]);
  assert.deepEqual(createGame("team", "t", 4).rounds.map((r) => r.role), ["together", "rival", "together", "rival"]);
  assert.deepEqual(createGame("describe", "t", 4).rounds.map((r) => r.role), ["describe", "instruct", "describe", "instruct"]);
  assert.deepEqual(createGame("versus", "t", 2).rounds.map((r) => r.role), ["human", "ai"]);
});

test("the rival earns a small drawing bonus when the team guesses her picture", () => {
  assert.equal(scoreSolve("team", { timeLeftRatio: 0.5, solver: "human", drawer: "rival" }).rival, 30);
  assert.equal(scoreSolve("team", { timeLeftRatio: 0.5, solver: "human" }).rival, 0);
});

const round = (role, result, extra = {}) => ({ role, word: "kite", result, hintsUsed: 0, ...extra });
const solvedBy = (solver, leftMs = 60_000) => ({ kind: "solved", solver, leftMs, seconds: 10, points: {} });

test("achievements come only from what happened", () => {
  const game = { mode: "versus", rounds: [
    round("human", solvedBy("ai"), { strokesAtSolve: 3, guesserWrong: ["hat", "Hat", "boat", "sun", "cup"] }),
    round("ai", solvedBy("human", 2000), { drawingUnfinished: true }),
  ] };
  const ids = achievements(game).map((a) => a.id).sort();
  assert.deepEqual(ids, ["abstraction", "clutch", "mindReader", "minimalist", "noClues", "plotTwist", "whisperer"].sort());
  assert.ok(achievements(game).every((a) => a.to === "you"));
});

test("no achievements for unplayed or leaked rounds, and co-op ones go to the team", () => {
  assert.deepEqual(achievements({ mode: "versus", rounds: [round("human", null), round("ai", null)] }), []);
  const leaked = { mode: "versus", rounds: [round("human", { ...solvedBy("ai"), leaked: true }, { strokesAtSolve: 1 })] };
  assert.ok(!achievements(leaked).some((a) => a.id === "whisperer"));
  const team = { mode: "team", rounds: [round("together", solvedBy("rival"), { strokesAtSolve: 12 }), round("rival", solvedBy("ai"), { hintsUsed: 1 })] };
  const got = achievements(team);
  assert.deepEqual(got.map((a) => a.id), ["duo"]);
  assert.equal(got[0].to, "team");
});
