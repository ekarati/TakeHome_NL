import { test, mock } from "node:test";
import assert from "node:assert/strict";
import { createDrawing } from "../src/game/drawing.js";

const sketch = { parts: [1, 2, 3].map((i) => ({ label: `p${i}`, strokes: [[[i, i], [i + 5, i + 5]]] })) };
const fakeBoard = () => ({ drawn: [], cleared: 0, drawPart(part) { this.drawn.push(part.label); return Promise.resolve(true); }, clear() { this.cleared++; }, cancelAnimation() {} });

test("draws the planned parts in order, then reports finished parts", async () => {
  const board = fakeBoard();
  const d = createDrawing({ board, isLive: () => true });
  d.begin("r1", "kite", sketch);
  const a = await d.next();
  const b = await d.next();
  const c = await d.next();
  assert.deepEqual(board.drawn, ["p1", "p2", "p3"]);
  assert.equal(a.status, "completed"); assert.equal(c.partsLeft, 0);
  const done = await d.next();
  assert.equal(done.finished, true);
});

test("a stale round never draws", async () => {
  const board = fakeBoard();
  let live = true;
  const d = createDrawing({ board, isLive: () => live });
  d.begin("r1", "kite", sketch);
  live = false;
  assert.equal((await d.next()).status, "cancelled");
  assert.deepEqual(board.drawn, []);
});

test("after enough wrong guesses it starts a different picture", async () => {
  const board = fakeBoard();
  const fresh = { parts: [{ label: "new1", strokes: [[[10, 10], [20, 20]], [[30, 30], [40, 40]]] }, { label: "new2", strokes: [[[50, 50], [60, 60]], [[70, 70], [80, 80]]] }] };
  const fetchMock = mock.method(globalThis, "fetch", async (_url, init) => {
    const body = JSON.parse(init.body);
    return new Response(JSON.stringify({ sketch: body.mode === "pivot" ? fresh : { parts: [{ label: "extra", strokes: [[[5, 5], [9, 9]]] }] } }), { status: 200 });
  });
  try {
    const d = createDrawing({ board, isLive: () => true });
    d.begin("r1", "kite", sketch);
    await d.next(); await d.next();
    const res = await d.next({ wrongGuesses: ["a", "b", "c"] });
    assert.equal(res.pivoted, true);
    assert.equal(board.cleared, 1);
    assert.equal(board.drawn.at(-1), "new1");
  } finally {
    fetchMock.mock.restore();
  }
});

test("follow draws the player's described step without the word, and reports a failed step", async () => {
  const board = fakeBoard();
  const sent = [];
  const fetchMock = mock.method(globalThis, "fetch", async (_url, init) => {
    const body = JSON.parse(init.body);
    sent.push(body);
    if (body.adjust === "hello") return new Response(JSON.stringify({ code: "sketch_invalid" }), { status: 502 });
    return new Response(JSON.stringify({ sketch: { parts: [{ label: "circle", strokes: [[[40, 40], [60, 60]]] }] } }), { status: 200 });
  });
  try {
    const d = createDrawing({ board, isLive: () => true });
    d.begin("r2", "", { parts: [] });
    assert.equal((await d.follow("draw a big circle")).status, "completed");
    assert.equal((await d.follow("hello")).status, "failed");
    assert.deepEqual(board.drawn, ["circle"]);
    assert.equal(sent[0].mode, "follow");
    assert.equal(sent[0].word, undefined);
  } finally {
    fetchMock.mock.restore();
  }
});

test("a confused guesser: when the model asks to restart, the board is cleared and a fresh picture starts", async () => {
  const board = fakeBoard();
  const fresh = { parts: [{ label: "new1", strokes: [[[10, 10], [20, 20]], [[30, 30], [40, 40]]] }, { label: "new2", strokes: [[[50, 50], [60, 60]], [[70, 70], [80, 80]]] }] };
  const fetchMock = mock.method(globalThis, "fetch", async (_url, init) => {
    const body = JSON.parse(init.body);
    return new Response(JSON.stringify(body.mode === "pivot" ? { sketch: fresh } : { restart: true }), { status: 200 });
  });
  try {
    const d = createDrawing({ board, isLive: () => true });
    d.begin("r1", "kite", sketch);
    await d.next();
    const res = await d.next({ adjust: "I'm confused" });
    assert.equal(res.pivoted, true);
    assert.equal(board.cleared, 1);
    assert.deepEqual(board.drawn, ["p1", "new1"]);
  } finally {
    fetchMock.mock.restore();
  }
});
