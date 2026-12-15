// Mira's drawing queue. One batch animates at a time; every continuation
// re-checks the round id so a late animation or fetch can never touch the next
// round. A batch is the next planned part, or (after wrong guesses or a request)
// a few adaptive strokes from the server; planned parts are the fallback.
import { normalizeSketch } from "../sketch-schema.js";

const MAX_ADAPT = 3;
const MAX_PIVOT = 2; // fresh, different pictures when guesses keep failing
const PIVOT_AFTER = 3; // wrong guesses since the last picture

export function createDrawing({ board, isLive, speed = 0.24 }) {
  let ctx = null;
  let chain = Promise.resolve();

  async function fetchAdapt(c, { adjust, guesses, context = [], mode = "adapt" }) {
    try {
      const response = await fetch("/api/sketch", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ word: c.word, mode, drawn: [...context, ...c.drawn].slice(-36), guesses, adjust }),
        signal: AbortSignal.timeout(10_000),
      });
      if (!response.ok) return null;
      const data = await response.json();
      if (data?.restart === true && mode === "adapt") return "restart";
      const sketch = normalizeSketch(data?.sketch, c.word, { minStrokes: 1 });
      return sketch?.parts?.[0] ?? null;
    } catch {
      return null;
    }
  }

  async function fetchPivot(c, guesses) {
    try {
      const response = await fetch("/api/sketch", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ word: c.word, mode: "pivot", guesses }),
        signal: AbortSignal.timeout(21_000),
      });
      if (!response.ok) return null;
      return normalizeSketch((await response.json())?.sketch, c.word, { minStrokes: 4 });
    } catch {
      return null;
    }
  }

  async function fetchFollow(c, instruction) {
    try {
      const response = await fetch("/api/sketch", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mode: "follow", drawn: c.drawn.slice(-36), adjust: instruction }),
        signal: AbortSignal.timeout(10_000),
      });
      if (!response.ok) return null;
      const sketch = normalizeSketch((await response.json())?.sketch, "", { minStrokes: 1 });
      return sketch?.parts?.[0] ?? null;
    } catch {
      return null;
    }
  }

  const canPivot = (c, list) => !!c && c.pivots < MAX_PIVOT && c.batches >= 2 && list.length - c.pivotAt >= PIVOT_AFTER;

  return {
    /** Start a round's sketch. `sketch` is the planned drawing {parts}. */
    begin(roundId, word, sketch) {
      ctx = { roundId, word, sketch, planned: 0, adapted: 0, drawn: [], seenWrong: 0, busy: false, batches: 0, pivots: 0, pivotAt: 0 };
      chain = Promise.resolve();
    },
    cancel() {
      ctx = null;
      board.cancelAnimation();
    },
    get busy() { return !!ctx?.busy; },
    get partsLeft() { return ctx ? ctx.sketch.parts.length - ctx.planned : 0; },
    get batches() { return ctx?.batches ?? 0; },
    hasNewWrong(list) { return !!ctx && ((ctx.adapted < MAX_ADAPT && list.length > ctx.seenWrong) || canPivot(ctx, list)); },
    /**
     * Draw the next batch. Resolves only after the animation really finished.
     * @returns {{status: "completed"|"cancelled"|"rejected", adapted: boolean, partsLeft: number, finished: boolean}}
     */
    /** Draw one step the player described (the persona does not know the word). */
    follow(instruction) {
      const c = ctx;
      if (!c) return Promise.resolve({ status: "rejected" });
      const job = chain.then(async () => {
        if (ctx !== c || !isLive(c.roundId)) return { status: "cancelled" };
        c.busy = true;
        try {
          const part = await fetchFollow(c, instruction);
          if (ctx !== c || !isLive(c.roundId)) return { status: "cancelled" };
          if (!part) return { status: "failed" };
          const finished = await board.drawPart(part, { speed });
          if (!finished || ctx !== c) return { status: "cancelled" };
          for (const st of part.strokes) c.drawn.push(st);
          c.batches++;
          return { status: "completed" };
        } finally {
          c.busy = false;
        }
      });
      chain = job.catch(() => {});
      return job;
    },
    next({ adjust = "", wrongGuesses = [], context = [], turn = false } = {}) {
      const c = ctx;
      if (!c) return Promise.resolve({ status: "rejected", adapted: false, partsLeft: 0, finished: true });
      const job = chain.then(async () => {
        if (ctx !== c || !isLive(c.roundId)) return { status: "cancelled", adapted: false, partsLeft: 0, finished: true };
        c.busy = true;
        try {
          let part = null;
          let adapted = false;
          let pivoted = false;
          if (turn) {
            // A turn in a shared drawing: one new part that fits what both partners drew so far.
            c.seenWrong = wrongGuesses.length;
            part = await fetchAdapt(c, { adjust, guesses: wrongGuesses.slice(-5), context, mode: "turn" });
            if (ctx !== c || !isLive(c.roundId)) return { status: "cancelled", adapted: false, partsLeft: 0, finished: true };
            // Never fall back to the planned sketch here: that would draw a second, separate picture on top of the partner's.
            if (!part) return { status: "skipped", adapted: false, partsLeft: 0, finished: false };
            adapted = true;
          }
          if (!turn && canPivot(c, wrongGuesses)) {
            const fresh = await fetchPivot(c, wrongGuesses.slice(-6));
            if (ctx !== c || !isLive(c.roundId)) return { status: "cancelled", adapted: false, partsLeft: 0, finished: true };
            if (fresh) {
              board.clear();
              Object.assign(c, { sketch: fresh, planned: 0, adapted: 0, drawn: [], seenWrong: wrongGuesses.length, pivotAt: wrongGuesses.length, pivots: c.pivots + 1 });
              pivoted = true;
            } else {
              c.pivotAt = wrongGuesses.length; // do not hammer a failing endpoint
            }
          }
          const newWrong = wrongGuesses.length > c.seenWrong;
          const mayAdapt = !turn && !pivoted && c.adapted < MAX_ADAPT;
          if (mayAdapt && (adjust || newWrong)) {
            c.seenWrong = wrongGuesses.length;
            part = await fetchAdapt(c, { adjust, guesses: wrongGuesses.slice(-5) });
            if (ctx !== c || !isLive(c.roundId)) return { status: "cancelled", adapted: false, partsLeft: 0, finished: true };
            if (part === "restart") {
              // The model judged the drawing beyond saving: start a fresh, different picture.
              part = null;
              const fresh = c.pivots < MAX_PIVOT ? await fetchPivot(c, wrongGuesses.slice(-6)) : null;
              if (ctx !== c || !isLive(c.roundId)) return { status: "cancelled", adapted: false, partsLeft: 0, finished: true };
              if (fresh) {
                board.clear();
                Object.assign(c, { sketch: fresh, planned: 0, adapted: 0, drawn: [], seenWrong: wrongGuesses.length, pivotAt: wrongGuesses.length, pivots: c.pivots + 1 });
                pivoted = true;
              }
            }
            if (part) {
              adapted = true;
              c.adapted++;
            }
          }
          if (!part && c.sketch.parts.length - c.planned > 0) part = c.sketch.parts[c.planned++];
          if (!part) return { status: "completed", adapted: false, partsLeft: 0, finished: true };
          const finished = await board.drawPart(part, { speed });
          if (!finished || ctx !== c) return { status: "cancelled", adapted: false, partsLeft: 0, finished: true };
          for (const st of part.strokes) c.drawn.push(st);
          c.batches++;
          const left = c.sketch.parts.length - c.planned;
          return { status: "completed", adapted, pivoted, partsLeft: left, finished: left === 0 && c.pivots >= MAX_PIVOT };
        } finally {
          c.busy = false;
        }
      });
      chain = job.catch(() => {});
      return job;
    },
  };
}
