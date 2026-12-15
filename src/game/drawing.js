// Mira's drawing queue. One batch animates at a time; every continuation
// re-checks the round id so a late animation or fetch can never touch the next
// round. A batch is the next planned part, or (after wrong guesses or a request)
// a few adaptive strokes from the server; planned parts are the fallback.
import { normalizeSketch } from "../sketch-schema.js";

const MAX_ADAPT = 4;

export function createDrawing({ board, isLive, speed = 0.24 }) {
  let ctx = null;
  let chain = Promise.resolve();

  async function fetchAdapt(c, { adjust, guesses }) {
    try {
      const response = await fetch("/api/sketch", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ word: c.word, mode: "adapt", drawn: c.drawn.slice(-30), guesses, adjust }),
        signal: AbortSignal.timeout(7000),
      });
      if (!response.ok) return null;
      const sketch = normalizeSketch((await response.json())?.sketch, c.word, { minStrokes: 1 });
      return sketch?.parts?.[0] ?? null;
    } catch {
      return null;
    }
  }

  return {
    /** Start a round's sketch. `sketch` is the planned drawing {parts}. */
    begin(roundId, word, sketch) {
      ctx = { roundId, word, sketch, planned: 0, adapted: 0, drawn: [], seenWrong: 0, busy: false, batches: 0 };
      chain = Promise.resolve();
    },
    cancel() {
      ctx = null;
      board.cancelAnimation();
    },
    get busy() { return !!ctx?.busy; },
    get partsLeft() { return ctx ? ctx.sketch.parts.length - ctx.planned : 0; },
    get batches() { return ctx?.batches ?? 0; },
    hasNewWrong(list) { return !!ctx && ctx.adapted < MAX_ADAPT && list.length > ctx.seenWrong; },
    /**
     * Draw the next batch. Resolves only after the animation really finished.
     * @returns {{status: "completed"|"cancelled"|"rejected", adapted: boolean, partsLeft: number, finished: boolean}}
     */
    next({ adjust = "", wrongGuesses = [] } = {}) {
      const c = ctx;
      if (!c) return Promise.resolve({ status: "rejected", adapted: false, partsLeft: 0, finished: true });
      const job = chain.then(async () => {
        if (ctx !== c || !isLive(c.roundId)) return { status: "cancelled", adapted: false, partsLeft: 0, finished: true };
        c.busy = true;
        try {
          const newWrong = wrongGuesses.length > c.seenWrong;
          const plannedLeft = c.sketch.parts.length - c.planned;
          const mayAdapt = c.adapted < MAX_ADAPT && (adjust || newWrong || plannedLeft === 0 && c.planned > 0);
          let part = null;
          let adapted = false;
          if (mayAdapt && (adjust || newWrong)) {
            c.seenWrong = wrongGuesses.length;
            part = await fetchAdapt(c, { adjust, guesses: wrongGuesses.slice(-5) });
            if (ctx !== c || !isLive(c.roundId)) return { status: "cancelled", adapted: false, partsLeft: 0, finished: true };
            if (part) {
              adapted = true;
              c.adapted++;
            }
          }
          if (!part && plannedLeft > 0) part = c.sketch.parts[c.planned++];
          if (!part) return { status: "completed", adapted: false, partsLeft: 0, finished: true };
          const finished = await board.drawPart(part, { speed });
          if (!finished || ctx !== c) return { status: "cancelled", adapted: false, partsLeft: 0, finished: true };
          for (const st of part.strokes) c.drawn.push(st);
          c.batches++;
          const left = c.sketch.parts.length - c.planned;
          return { status: "completed", adapted, partsLeft: left, finished: left === 0 };
        } finally {
          c.busy = false;
        }
      });
      chain = job.catch(() => {});
      return job;
    },
  };
}
