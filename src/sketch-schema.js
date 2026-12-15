// Validates and repairs model-generated sketches. Shared by the server (which
// checks OpenRouter output) and the page (which checks bundled data). Treats the
// input as untrusted: anything off-shape is clamped, trimmed or rejected.

const clamp = (n) => Math.max(0, Math.min(100, Math.round(n)));

/** @returns {{parts: {label: string, strokes: number[][][]}[]} | null} */
/** The few colours a sketch part may ask for (the pen palette); anything else draws in the persona's ink. */
export const PART_COLORS = { blue: "#2b50d8", yellow: "#f4b400", green: "#1f9d55", red: "#e0442f", brown: "#8b5a2b" };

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
    const color = typeof part?.color === "string" ? PART_COLORS[part.color.toLowerCase()] : undefined;
    out.push(color ? { label, strokes, color } : { label, strokes });
  }
  if (out.length === 0 || strokeCount < minStrokes) return null;
  return { parts: out };
}
