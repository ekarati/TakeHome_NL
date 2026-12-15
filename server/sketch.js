// POST /api/sketch {word}: asks a fast model on OpenRouter for a rough doodle of
// the persona's secret word, as stroke parts in a 0..100 box. Optional: without
// OPENROUTER_API_KEY (or on any failure) the page uses its bundled sketches.
import { json, rateLimited, clientIp, sameOrigin } from "./http.js";
import { normalizeSketch } from "../src/sketch-schema.js";

// Chosen by a benchmark of 5 fast models (see DECISIONS.md): ~2 s, valid JSON 17/17.
const DEFAULT_MODEL = "anthropic/claude-haiku-5.5";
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
- Make it look hand-drawn, not geometric: slightly lopsided proportions, uneven curves, wobbly lines, loops that do not quite close, parts a little off-center. Never use perfect circles, rectangles or symmetry.
- No letters, numbers, text or symbols such as plus signs anywhere.
- Each label is a short generic part name ("roof", "wheels", "handle", "eyes"). A label must NEVER contain the secret word or a synonym of it.

Example for the word "kite":
{"parts":[{"label":"frame","strokes":[[[50,12],[72,38],[50,70],[28,38],[50,12]]]},{"label":"cross sticks","strokes":[[[50,12],[50,70]],[[28,38],[72,38]]]},{"label":"tail","strokes":[[[50,70],[46,76],[52,81],[47,86],[53,90]]]},{"label":"bows","strokes":[[[44,77],[50,75],[44,79]],[[45,86],[52,85],[46,88]]]}]}`;

export async function handleSketch(request, env = process.env) {
  if (request.method !== "POST") return json(405, { code: "method_not_allowed" });
  if (!sameOrigin(request)) return json(403, { code: "forbidden_origin" });
  const apiKey = env.OPENROUTER_API_KEY;
  if (!apiKey) return json(503, { code: "sketch_unavailable" });

  let word = "";
  try {
    word = String((await request.json())?.word ?? "").toLowerCase().trim();
  } catch {
    /* validated below */
  }
  if (!WORD.test(word)) return json(400, { code: "bad_word" });
  if (rateLimited(`sketch:${clientIp(request)}`, 30, 10 * 60_000)) return json(429, { code: "too_many_sketches" });

  const started = Date.now();
  try {
    const response = await fetch("https://openrouter.ai/api/v1/chat/completions", {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        model: env.OPENROUTER_MODEL || DEFAULT_MODEL,
        messages: [
          { role: "system", content: SKETCH_SYSTEM },
          { role: "user", content: `Secret word: "${word}". Draw it ${STYLES[Math.floor(Math.random() * STYLES.length)]}.` },
        ],
        temperature: 1,
        max_tokens: 1500,
        reasoning: { enabled: false },
        response_format: { type: "json_object" },
      }),
      signal: AbortSignal.timeout(9_000),
    });
    if (!response.ok) {
      console.error(`sketch: OpenRouter ${response.status}`);
      return json(502, { code: "sketch_failed" });
    }
    const data = await response.json();
    const content = data?.choices?.[0]?.message?.content ?? "";
    const sketch = normalizeSketch(JSON.parse(content.replace(/^```(?:json)?|```$/g, "").trim()), word);
    if (!sketch) return json(502, { code: "sketch_invalid" });
    return json(200, { sketch, ms: Date.now() - started });
  } catch (error) {
    console.error("sketch: failed", error?.name ?? error);
    return json(502, { code: "sketch_failed" });
  }
}
