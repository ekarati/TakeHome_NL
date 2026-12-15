// Vercel Function: POST /api/token (see server/token.js).
import { handleToken } from "../server/token.js";

export function POST(request) {
  return handleToken(request);
}
