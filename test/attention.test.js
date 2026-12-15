import { test } from "node:test";
import assert from "node:assert/strict";
import { createAttention } from "../src/game/attention.js";

function make() {
  let t = 100_000;
  const a = createAttention({ now: () => t });
  return { a, tick: (ms) => (t += ms) };
}

test("does not look at an empty or unchanged canvas", () => {
  const { a, tick } = make();
  tick(20_000);
  assert.equal(a.decide(), null);
  a.onChange("stroke"); a.onChange("stroke");
  tick(2000);
  assert.equal(a.decide().reason, "paused");
  a.markInspected();
  tick(30_000);
  assert.equal(a.decide(), null); // same picture: never twice
});
test("waits for a pause and at least two strokes", () => {
  const { a, tick } = make();
  tick(10_000);
  a.onChange("stroke");
  tick(3000);
  assert.equal(a.decide(), null); // one stroke only
  a.onChange("stroke");
  tick(500);
  assert.equal(a.decide(), null); // still drawing
  tick(1500);
  assert.equal(a.decide().reason, "paused");
});
test("never while someone is speaking or while held", () => {
  const { a, tick } = make();
  tick(10_000);
  a.onChange("stroke"); a.onChange("stroke"); tick(3000);
  assert.equal(a.decide({ speaking: true }), null);
  assert.equal(a.decide({ held: true }), null);
  assert.ok(a.decide());
});
test("an erase triggers a fresh look after the minimum gap", () => {
  const { a, tick } = make();
  tick(10_000);
  a.onChange("stroke"); a.onChange("stroke"); tick(2000);
  a.markInspected(); tick(1000);
  a.onChange("erase"); tick(2000);
  assert.equal(a.decide(), null); // gap since last look < 4 s
  tick(2000);
  assert.equal(a.decide().reason, "revised");
});
test("explicit request bypasses idle but not an in-flight look", () => {
  const { a, tick } = make();
  tick(10_000);
  a.request();
  assert.equal(a.decide().reason, "asked");
  a.markNudged();
  a.request();
  assert.equal(a.decide(), null); // in flight
  tick(16_000);
  assert.equal(a.decide().reason, "asked"); // flight timed out
});
test("inspect reports whether the canvas changed", () => {
  const { a } = make();
  a.onChange("stroke");
  assert.equal(a.markInspected().changed, true);
  assert.equal(a.markInspected().changed, false);
});
