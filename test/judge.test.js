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

import { guessCandidates, isGuess } from "../src/judge.js";
test("backlog table: negation, substring, corrections, or", () => {
  assert.equal(judgeGuess("Cat!", "cat"), "correct");
  assert.equal(judgeGuess("Is it a cat?", "cat"), "correct");
  assert.equal(judgeGuess("Kitten?", "cat"), "wrong");
  assert.equal(judgeGuess("kitten", "cat", ["kitten"]), "correct");
  assert.notEqual(judgeGuess("Caterpillar", "cat"), "correct");
  assert.equal(judgeGuess("It's not a cat", "cat"), "wrong");
  assert.equal(isGuess("it's not a cat"), false);
  assert.equal(judgeGuess("I thought cat, but now dog", "cat"), "wrong");
  assert.equal(judgeGuess("I thought dog, but now cat", "cat"), "correct");
  assert.equal(judgeGuess("cat or dog", "cat"), "correct");
  assert.deepEqual(guessCandidates("cat or dog"), ["cat", "dog"]);
});

import { extractGuess } from "../src/judge.js";
test("extractGuess keeps the guess and drops talk", () => {
  assert.equal(extractGuess("Is it a mouse trap?"), "mouse trap");
  assert.equal(extractGuess("maybe a periscope"), "periscope");
  assert.equal(extractGuess("Giraffe!"), "giraffe");
  assert.equal(extractGuess("I think it's the cuckoo clock"), "cuckoo clock");
  assert.equal(extractGuess("not a cat, it's a dog"), "dog");
  assert.equal(extractGuess("What trash"), null);
  assert.equal(extractGuess("Isn't helping me at all, honestly."), null);
  assert.equal(extractGuess("And this was not like Get it at all."), null);
  assert.equal(extractGuess("would two of the words"), null);
});
test("extractGuess handles framing phrases", () => {
  assert.equal(extractGuess("Dont tell me this is a mouse trap"), "mouse trap");
  assert.equal(extractGuess("this must be a periscope"), "periscope");
  assert.equal(extractGuess("looks like a snail"), "snail");
});
