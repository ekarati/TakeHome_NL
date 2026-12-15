// POST /api/sketch {word}: asks a fast model on OpenRouter for a rough doodle of
// the persona's secret word, as stroke parts in a 0..100 box. Optional: without
// OPENROUTER_API_KEY (or on any failure) the page uses its bundled sketches.
import { json, rateLimited, clientIp, sameOrigin } from "./http.js";
import { normalizeSketch } from "../src/sketch-schema.js";

// Chosen by a benchmark of 5 fast models (see DECISIONS.md): ~2 s, valid JSON 17/17.
// Adaptive parts and shared-drawing turns: Haiku's additions looked like random lines in play, so they use Sonnet too.
const DEFAULT_MODEL = "anthropic/claude-sonnet-5.5";
// Full sketches and fresh pictures: compared by eye against Sonnet 5.5 on three hard words.
// Recognisable drawings at ~1.5 s and roughly 1/20 of Sonnet's price per sketch.
// Players found DeepSeek's doodles (a walrus) too poor, so plans use Sonnet 5.5, the best in that comparison.
// Plans are fetched a round ahead, so its ~4 s latency is hidden.
const PLAN_MODEL = "anthropic/claude-sonnet-5.5";
const STYLES = [
  "in a quick, sloppy way",
  "from a slightly unusual angle, a bit lopsided",
  "like a kid would, wonky and cheerful",
  "with a funny extra detail that still lets people guess it",
  "big and bold, in as few strokes as possible",
];
const WORD = /^[a-z][a-z -]{1,23}$/;

export const SKETCH_SYSTEM = `You are the drawing hand in a party drawing-and-guessing game. You draw a secret word as a quick marker doodle, the way a person would sketch it in about 30 seconds: the classic, iconic version of the thing, with its few most telling features, so a guesser can recognize it. No shading, no polish, no tiny details.

Output JSON only, no prose, exactly this shape:
{"parts":[{"label":"...","strokes":[[[x,y],[x,y],...],...]}]}

Rules:
- Canvas is 0..100 on both axes, x to the right, y DOWN. Integers only. Center the drawing; it should be big, spanning roughly 12..88 on its longer side.
- 3 to 6 parts, in the order a person draws: main outline first, then secondary shapes, telling details last.
- 6 to 30 strokes in total (most doodles need 8 to 16). Even a very simple object gets at least 3 parts and 6 strokes: add a few quick doodle touches that fit it, such as a shine mark, a ground or shadow line, sparkle or motion lines. A stroke is one continuous pen line of 2 to 40 points. Keep consecutive points close: round shapes need 10 to 16 points, and a closed shape repeats its first point at the end.
- Use the most recognizable viewpoint (side view for vehicles and animals, front view for buildings and people).
- Draw like a hurried player at a party, not an illustrator: slightly uneven shapes, lines that overshoot or don't quite close, a little lopsided, as few strokes as will do, no neat symmetry or tidy detail. It must still read clearly as the word. Parts must roughly connect where they touch in the real object.
- No letters, numbers, text or symbols such as plus signs anywhere.
- Each label is a short generic part name ("roof", "wheels", "handle", "eyes"). A label must NEVER contain the secret word or a synonym of it.

Example for the word "kite":
{"parts":[{"label":"frame","strokes":[[[50,12],[72,38],[50,70],[28,38],[50,12]]]},{"label":"cross sticks","strokes":[[[50,12],[50,70]],[[28,38],[72,38]]]},{"label":"tail","strokes":[[[50,70],[46,76],[52,81],[47,86],[53,90]]]},{"label":"bows","strokes":[[[44,77],[50,75],[44,79]],[[45,86],[52,85],[46,88]]]}]} Optionally give a part a "color" of "blue", "yellow", "green", "red" or "brown" when the real colour really helps recognition (blue water, a yellow sun, green leaves, a red apple); most parts need none and then stay in the default ink.`;

export const ADAPT_SYSTEM = `You are the drawing hand in a party drawing-and-guessing game. You are partway through a quick marker doodle of a secret word, and the guesser is confused. Decide like a clever player which of two moves helps most:

1. ADD to the drawing when it is still clean and on the right track: ONE new part with 1 to 4 strokes. Either the most iconic feature that is still missing (for a walrus its two long tusks; for a giraffe its long neck), or telling context around it (for a walrus some water with a fish; for a camel a sand dune and the sun). Attach it in the right place relative to the existing drawing, in empty space, never a random line, never a second copy, never over existing lines.
2. RESTART when the drawing is already crowded or messy, or the wrong guesses show it reads as something else entirely and one more part will not fix it. Then return only {"restart":true} and the app will draw a fresh, clearer picture.

Output JSON only: either {"parts":[{"label":"...","strokes":[[[x,y],[x,y],...],...]}]} with exactly one part, or {"restart":true}.
Rules: canvas is 0..100 on both axes, x right, y DOWN, integers. Each stroke 2 to 30 points, close together; closed shapes repeat their first point. Scruffy and quick, like a hurried player at a party: slightly uneven shapes, lines that overshoot or don't quite close, a little lopsided, few strokes, no neat symmetry; still clearly recognisable. No letters, numbers or text. The label is a short generic part name and never contains the secret word. Optionally give the part a "color" of "blue", "yellow", "green", "red" or "brown" when the real colour really helps recognition (blue water, a yellow sun); otherwise leave it out.`;

export const FOLLOW_SYSTEM = `You are the drawing hand in a party game. A player is describing a secret object to you one step at a time without naming it, and you draw exactly what each instruction says, like a person with a marker: simple shapes, the size and position they asked for, placed relative to what is already drawn. Do not guess the object and do not add anything they did not ask for. If the instruction is not a drawing step, draw nothing.

Return ONLY JSON: {"parts":[{"label":"...","strokes":[[[x,y],...],...]}]} with one part of 1 to 5 strokes, or {"parts":[]} for no drawing. Canvas is 0..100 on both axes, x right, y DOWN, integers; "the middle" is around 50,50, "big" spans about 40 units. Each stroke 2 to 40 points close together; closed shapes repeat their first point. Scruffy and quick, like a hurried player at a party: slightly uneven shapes, lines that overshoot or don't quite close, a little lopsided, few strokes, no neat symmetry; still clearly recognisable. No letters, numbers or text. The label is a short generic shape name.`;

export const TURN_SYSTEM = `You are the second player in a party game where two partners take turns adding to ONE shared marker drawing of a secret word, so that a guesser recognises it. Your partner drew most of what is there. Continue THEIR drawing: add ONE missing part (1 to 4 strokes) that attaches to their lines, in their position and scale, and makes the word clearer. For a rocket that could be fins at the base, a round window inside the body or flames under it; for a face, eyes inside the head. Look at what is already there and add what is missing.

Never draw the object again, never trace or redraw their outline, and never start a separate drawing elsewhere on the canvas. Put the new part inside or right next to the existing drawing's bounding box.

Return ONLY JSON: {"parts":[{"label":"...","strokes":[[[x,y],...],...]}]} with exactly one part. Canvas is 0..100 on both axes, x right, y DOWN, integers. Each stroke 2 to 30 points close together; closed shapes repeat their first point. Scruffy and quick, like a hurried player at a party: slightly uneven shapes, lines that overshoot or don't quite close, a little lopsided, few strokes, no neat symmetry; still clearly recognisable. No letters, numbers or text. The label is a short generic part name and never contains the secret word. Optionally give a part a "color" of "blue", "yellow", "green", "red" or "brown" when the real colour really helps recognition (blue water, a yellow sun, green leaves, a red apple); most parts need none and then stay in the default ink.`;

export const PIVOT_SYSTEM = `You are the drawing hand in a skribbl-style party game. The guesser could not recognise your first doodle of the secret word, so start over with a DIFFERENT idea that gets the word across another way, like a clever player would:
- a rebus: split the word into its sounds or syllables and draw one easy-to-recognise thing for each, side by side (for "periscope": a platypus for "peri", next to a spyglass tube for "scope");
- or the thing in use, or the scene around it, or something strongly associated with it.
Pick the single funniest idea that still lets a person work it out. Avoid whatever the wrong guesses already suggest. Do not draw the same picture again.

Output JSON only, exactly this shape: {"parts":[{"label":"...","strokes":[[[x,y],[x,y],...],...]}]}
Rules: canvas is 0..100 on both axes, x right, y DOWN, integers. 3 to 6 parts (one per object or detail), 8 to 24 strokes in total, each stroke 2 to 40 points close together, closed shapes repeat their first point. Arrange separate objects so they do not overlap: left and right halves, or top and bottom. Scruffy and quick, like a hurried player at a party: slightly uneven shapes, lines that overshoot or don't quite close, a little lopsided, few strokes, no neat symmetry; still clearly recognisable. No letters, numbers, text or symbols. Each label is a short generic part name and never contains the secret word or a synonym. Optionally give a part a "color" of "blue", "yellow", "green", "red" or "brown" when the real colour really helps recognition (blue water, a yellow sun, green leaves, a red apple); most parts need none and then stay in the default ink.`;

/** The JSON object in a model reply, even when the model wrote a sentence or a code fence around it. */
function jsonPart(text) {
  const start = text.indexOf("{"), end = text.lastIndexOf("}");
  return start >= 0 && end > start ? text.slice(start, end + 1) : text;
}

/** Bounding box of the strokes so far, so a turn stays on the partner's drawing. */
function box(strokes) {
  const pts = strokes.flat();
  if (!pts.length) return "nothing yet (the canvas is empty)";
  const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
  return `x ${Math.min(...xs)} to ${Math.max(...xs)} and y ${Math.min(...ys)} to ${Math.max(...ys)}`;
}

export async function handleSketch(request, env = process.env) {
  if (request.method !== "POST") return json(405, { code: "method_not_allowed" });
  if (!sameOrigin(request)) return json(403, { code: "forbidden_origin" });
  const apiKey = env.OPENROUTER_API_KEY;
  if (!apiKey) return json(503, { code: "sketch_unavailable" });

  let word = "";
  let body = {};
  try {
    body = (await request.json()) ?? {};
    word = String(body.word ?? "").toLowerCase().trim();
  } catch {
    /* validated below */
  }
  const follow = body.mode === "follow"; // draws the player's instruction; the persona does not know the word
  if (follow) word = "";
  else if (!WORD.test(word)) return json(400, { code: "bad_word" });
  const turn = body.mode === "turn"; // continue the partner's drawing in a shared team round
  const adapt = body.mode === "adapt" || follow || turn;
  const pivot = body.mode === "pivot";
  const guesses = Array.isArray(body.guesses) ? body.guesses.slice(0, 6).map((g) => String(g).replace(/[^\w '-]/g, "").slice(0, 30)) : [];
  const adjust = typeof body.adjust === "string" ? body.adjust.replace(/[^\w ,'.-]/g, "").slice(0, follow ? 200 : 80) : "";
  const drawn = Array.isArray(body.drawn)
    ? body.drawn.slice(0, 40).map((st) => (Array.isArray(st) ? st.slice(0, 40).map((p) => [Math.round(+p?.[0] || 0), Math.round(+p?.[1] || 0)]) : []))
    : [];
  if (rateLimited(`sketch:${clientIp(request)}`, 30, 10 * 60_000)) return json(429, { code: "too_many_sketches" });

  // A fresh picture is not latency critical and benefits from a stronger model.
  const model = adapt ? env.OPENROUTER_MODEL || DEFAULT_MODEL : env.OPENROUTER_PLAN_MODEL || PLAN_MODEL;
  const started = Date.now();
  try {
    const response = await fetch("https://openrouter.ai/api/v1/chat/completions", {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        model,
        messages: [
          { role: "system", content: turn ? TURN_SYSTEM : follow ? FOLLOW_SYSTEM : pivot ? PIVOT_SYSTEM : adapt ? ADAPT_SYSTEM : SKETCH_SYSTEM },
          {
            role: "user",
            content: pivot
              ? `Secret word: "${word}".\nWrong guesses so far: ${guesses.join(", ") || "none"}.\nDraw a different kind of picture.`
              : turn
              ? `Secret word: "${word}".\nThe existing drawing spans ${box(drawn)}.\nStrokes drawn so far (JSON): ${JSON.stringify(drawn)}\nWrong guesses so far: ${guesses.join(", ") || "none"}.\nAdd one missing part that continues this drawing.`
              : follow
              ? `Strokes drawn so far (JSON): ${JSON.stringify(drawn)}\nThe player's instruction: "${adjust}".\nDraw this step.`
              : adapt
              ? `Secret word: "${word}".\nThe existing drawing spans ${box(drawn)}.\nStrokes drawn so far (JSON): ${JSON.stringify(drawn)}\nWrong guesses so far: ${guesses.join(", ") || "none"}.\nGuesser asked for: ${adjust || "nothing specific"}.\nAdd the next part.`
              : `Secret word: "${word}". Draw it ${STYLES[Math.floor(Math.random() * STYLES.length)]}.`,
          },
        ],
        temperature: 1,
        max_tokens: adapt ? 700 : 4000,
        reasoning: /haiku|flash|mini/.test(model) ? { enabled: false } : { effort: adapt ? "minimal" : "low" }, // Sonnet 5.5 cannot turn reasoning off
        response_format: { type: "json_object" },
      }),
      signal: AbortSignal.timeout(adapt ? 9_000 : 20_000),
    });
    if (!response.ok) {
      console.error(`sketch: OpenRouter ${response.status}`);
      return json(502, { code: "sketch_failed" });
    }
    const data = await response.json();
    const content = data?.choices?.[0]?.message?.content ?? "";
    if (env.SKETCH_DEBUG) console.log("sketch raw:", content.slice(0, 600));
    const parsed = JSON.parse(jsonPart(content));
    // A confused guesser: the model may decide the drawing is beyond saving and ask for a fresh one.
    if (body.mode === "adapt" && parsed?.restart === true) return json(200, { restart: true, ms: Date.now() - started });
    const sketch = normalizeSketch(parsed, word, { minStrokes: adapt ? 1 : pivot ? 4 : 3 });
    if (sketch && adapt) sketch.parts = sketch.parts.slice(0, 1);
    if (!sketch) {
      console.warn(`sketch: invalid model output for "${word}" (${adapt ? "adapt" : "plan"})`);
      return json(502, { code: "sketch_invalid" });
    }
    return json(200, { sketch, ms: Date.now() - started });
  } catch (error) {
    console.error("sketch: failed", error?.name ?? error);
    return json(502, { code: "sketch_failed" });
  }
}
