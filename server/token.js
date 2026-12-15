// POST /api/token: mints a single-use Nuance session token for one visitor.
// Shared by the Vite dev server (vite.config.js) and the Vercel function (api/token.js).
// The API key never leaves this module.
import { tokenRequestBody, PERSONAS, DEFAULT_PERSONA } from "./persona.js";
import { rateLimited, clientIp, json, sameOrigin } from "./http.js";

const NUANCE_API = process.env.NUANCE_API_URL ?? "https://api.nuancelabs.ai";
const VISITOR_ID = /^[A-Za-z0-9_-]{8,64}$/;

/** @param {Request} request */
export async function handleToken(request, env = process.env) {
  if (request.method !== "POST") return json(405, { code: "method_not_allowed" });
  if (!sameOrigin(request)) return json(403, { code: "forbidden_origin" });

  const apiKey = env.NUANCE_API_KEY;
  if (!apiKey) {
    console.error("NUANCE_API_KEY is not set");
    return json(500, { code: "server_not_configured", message: "The game server has no API key configured." });
  }

  let visitorId = "";
  let personaId = DEFAULT_PERSONA;
  try {
    const body = await request.json();
    visitorId = String(body?.visitorId ?? "");
    if (Object.hasOwn(PERSONAS, body?.persona)) personaId = body.persona;
  } catch {
    /* fall through to validation */
  }
  if (!VISITOR_ID.test(visitorId)) return json(400, { code: "bad_visitor" });

  // Best effort only: serverless instances don't share memory (see DECISIONS.md).
  const ip = clientIp(request);
  if (rateLimited(`ip:${ip}`, 30, 10 * 60_000) || rateLimited(`v:${visitorId}`, 8, 10 * 60_000)) {
    return json(429, { code: "too_many_starts", retryAfterSeconds: 60 });
  }

  let response;
  try {
    response = await fetch(`${NUANCE_API}/session-tokens`, {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify(tokenRequestBody(`visitor-${visitorId}`, personaId)),
      signal: AbortSignal.timeout(20_000),
    });
  } catch (error) {
    console.error("session-tokens request failed:", error?.name ?? error);
    return json(502, { code: "upstream_unreachable" });
  }

  const text = await response.text();
  let body = null;
  try {
    body = JSON.parse(text);
  } catch {
    /* non-JSON upstream answer */
  }
  if (!response.ok) {
    const code = body?.error?.code ?? body?.code ?? null;
    console.error(`POST /session-tokens ${response.status} ${code ?? ""}: ${body?.detail ?? text.slice(0, 300)}`);
    return json(response.status >= 500 ? 502 : response.status, {
      code: code ?? "token_refused",
      retryAfterSeconds: body?.retry_after_seconds ?? body?.error?.retry_after_seconds ?? null,
    });
  }
  if (body?.warnings?.length) console.warn("session-token warnings:", body.warnings);
  return json(200, { token: body.token });
}
