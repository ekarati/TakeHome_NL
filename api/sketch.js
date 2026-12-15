// Vercel Function: POST /api/sketch (see server/sketch.js).
import { handleSketch } from "../server/sketch.js";

export function POST(request) {
  return handleSketch(request);
}
