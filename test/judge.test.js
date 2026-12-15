import { test } from "node:test";
import assert from "node:assert/strict";
import { judgeGuess } from "../src/judge.js";

test("exact, plural, article, alias", () => {
  assert.equal(judgeGuess("cat", "cat"), "correct");
  assert.equal(judgeGuess("a cat", "cat"), "correct");
  assert.equal(judgeGuess("cats", "cat"), "correct");
  assert.equal(judgeGuess("kitten", "cat", ["kitten"]), "correct");
  assert.equal(judgeGuess("is it a bike?", "bicycle", ["bike"]), "correct");
});
test("wrong and close", () => {
  assert.equal(judgeGuess("dog", "cat"), "wrong");
  assert.equal(judgeGuess("", "cat"), "wrong");
  assert.equal(judgeGuess("umbrela", "umbrella"), "correct");
});
