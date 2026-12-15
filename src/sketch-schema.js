// Validates and repairs model-generated sketches. Shared by the server (which
// checks OpenRouter output) and the page (which checks bundled data). Treats the
// input as untrusted: anything off-shape is clamped, trimmed or rejected.

const clamp = (n) => Math.max(0, Math.min(100, Math.round(n)));

/** @returns {{parts: {label: string, strokes: number[][][]}[]} | null} */
export function normalizeSketch(raw, word = "", { minStrokes = 3 } = {}) {
  const parts = Array.isArray(raw?.parts) ? raw.parts.slice(0, 8) : null;
  if (!parts) return null;
  const banned = word.toLowerCase();
  let strokeCount = 0;
  const out = [];
  for (const [i, part] of parts.entries()) {
    const strokes = [];
    for (const stroke of Array.isArray(part?.strokes) ? part.strokes : []) {
      if (!Array.isArray(stroke) || strokeCount >= 40) continue;
      const points = [];
      for (const p of stroke.slice(0, 80)) {
        if (Array.isArray(p) && Number.isFinite(p[0]) && Number.isFinite(p[1])) points.push([clamp(p[0]), clamp(p[1])]);
      }
      if (points.length >= 2) {
        strokes.push(points);
        strokeCount++;
      }
    }
    if (!strokes.length) continue;
    let label = typeof part?.label === "string" ? part.label.replace(/[^\w ,'-]/g, "").trim().slice(0, 40) : "";
    if (!label || (banned && label.toLowerCase().includes(banned))) label = `part ${i + 1}`;
    out.push({ label, strokes });
  }
  if (out.length === 0 || strokeCount < minStrokes) return null;
  return { parts: out };
}
