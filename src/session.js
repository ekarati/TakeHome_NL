// One Nuance Live conversation at a time, and plain words for everything that
// can go wrong with it. The game (game.js) owns scores and rounds; this file
// only owns the call, so a dropped call never loses the game.
import {
  createNuanceConversation,
  getVisitorId,
  ApiError,
  ActiveSessionError,
  MediaAccessError,
  PolicyCurfewError,
  LegalRequiredError,
  MaintenanceError,
  WebRTCUnavailableError,
  JoinTimeoutError,
} from "@nuancelabs/js-sdk";

class TokenError extends Error {
  constructor(status, code, retryAfterSeconds) {
    super(`token ${status} ${code}`);
    this.status = status;
    this.code = code;
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

function visitorId() {
  try {
    const id = getVisitorId();
    if (/^[A-Za-z0-9_-]{8,64}$/.test(id)) return id;
  } catch {
    /* fall back below */
  }
  let id = localStorage.getItem("dms-visitor");
  if (!id) {
    id = crypto.randomUUID().replace(/-/g, "");
    localStorage.setItem("dms-visitor", id);
  }
  return id;
}

import { hostId, N } from "./host.js";

async function fetchToken(persona = hostId) {
  let response;
  try {
    response = await fetch("/api/token", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ visitorId: visitorId(), persona }),
    });
  } catch {
    throw new TokenError(0, "offline", null);
  }
  const body = await response.json().catch(() => ({}));
  if (!response.ok || !body.token) throw new TokenError(response.status, body.code ?? "token_refused", body.retryAfterSeconds ?? null);
  return body.token;
}

/**
 * Turns any start or call failure into words for the player.
 * retry: "auto" (we try again ourselves), "button" (they can), "none".
 */
export function explain(error) {
  const code = error?.code ?? null;
  const wait = error?.retryAfterSeconds ?? null;
  if (error instanceof TokenError) {
    if (code === "offline") return { title: "You seem to be offline", body: "We couldn't reach the game server. Check your internet connection, then try again.", retry: "button" };
    if (code === "too_many_starts" || code === "start_limit") return { title: "Too many starts in a short time", body: "Please wait a minute, then try again.", retry: "button", wait: wait ?? 60 };
    if (code === "capacity_unavailable" || code === "busy" || code === "unavailable") return { title: "Mira is busy with other players", body: "The service is short of capacity right now. We'll try again for you.", retry: "auto", wait: wait ?? 5 };
    if (code === "concurrency_limit") return { title: "Too many games running right now", body: "Every seat is taken at the moment. Try again in a minute.", retry: "button", wait: 30 };
    if (code === "legal_blocked") return { title: "Not available in your region", body: "This AI service isn't offered where you are, so the game can't start here.", retry: "none" };
    if (code === "credits_spent") return { title: "Out of play time for today", body: "This game has used today's conversation time. Please come back tomorrow.", retry: "none" };
    if (code === "organization_paused" || code === "policy_curfew") return { title: "New games are paused", body: "New conversations are paused for now. Please try again later.", retry: "none" };
    if (code === "app_review_held" || code === "app_review_refused") return { title: "The host isn't available yet", body: "The game's host is waiting on a check by the AI provider. Please try again later.", retry: "none" };
    if (code === "server_not_configured") return { title: "The game isn't set up", body: "The server is missing its API key, so Mira can't join. If you run this yourself, add NUANCE_API_KEY to .env.", retry: "none" };
    return { title: "Mira couldn't join", body: "The game server couldn't start a conversation. Try again in a moment.", retry: "button" };
  }
  if (error instanceof MediaAccessError) return micProblem(error.reason);
  if (error instanceof ActiveSessionError) return { title: "Another game is still running", body: "Close the other tab or window with this game, then try again.", retry: "button" };
  if (error instanceof PolicyCurfewError) return { title: "New games are paused for a while", body: "After repeated rule breaks, new conversations from this browser are paused. Please come back later.", retry: "none" };
  if (error instanceof LegalRequiredError) return { title: "The host isn't available", body: "The game's AI provider account needs attention. Please try again later.", retry: "none" };
  if (error instanceof MaintenanceError) return { title: "Down for maintenance", body: error.message || "The AI service is under maintenance. Please try again later.", retry: "button" };
  if (error instanceof WebRTCUnavailableError) return { title: "Your browser blocks video calls", body: "WebRTC is turned off in this browser, so Mira can't appear. Try another browser, such as Chrome.", retry: "none" };
  if (error instanceof JoinTimeoutError) return { title: "The call couldn't connect", body: "A VPN, firewall or privacy extension can block video calls. Try turning it off or switching networks, then try again.", retry: "button" };
  if (error instanceof ApiError) {
    if (code === "capacity_unavailable" || code === "busy" || code === "unavailable" || error.status === 503) return { title: "Mira is busy with other players", body: "The service is short of capacity right now. We'll try again for you.", retry: "auto", wait: wait ?? 5 };
    if (code === "concurrency_limit") return { title: "Too many games running right now", body: "Every seat is taken at the moment. Try again in a minute.", retry: "button", wait: 30 };
    if (code === "start_limit") return { title: "Too many games started this hour", body: "Please try again in a few minutes.", retry: "button", wait: wait ?? 120 };
    if (code === "credits_spent") return { title: "Out of play time for today", body: "This game has used today's conversation time. Please come back tomorrow.", retry: "none" };
    if (code === "legal_blocked") return { title: "Not available in your region", body: "This AI service isn't offered where you are, so the game can't start here.", retry: "none" };
    if (error.status === 401) return { title: "The start took too long", body: "The game's start pass expired. Press Try again for a fresh one.", retry: "button" };
  }
  return { title: "Mira couldn't join", body: "Something went wrong while starting the call. Try again in a moment.", retry: "button" };
}

export function micProblem(reason) {
  if (reason === "permission-denied") return { title: "Your microphone is blocked", body: "Mira can only join a call when this browser can use your microphone. Allow the microphone from the icon in your browser's address bar, then press Try mic again.", retry: "mic" };
  if (reason === "device-not-found") return { title: "No microphone found", body: "Plug in or turn on a microphone and press Try mic again.", retry: "mic" };
  if (reason === "device-in-use") return { title: "Your microphone is busy", body: "Another app is using it. Close that app and press Try mic again.", retry: "mic" };
  return { title: "The microphone didn't start", body: "Press Try mic again.", retry: "mic" };
}

/** Plain words for how a call ended. */
export function explainEnd(event) {
  switch (event.reason) {
    case "connection-lost": return { title: "The connection dropped", body: "Your score is safe. Reconnect to bring Mira back and replay this round.", retry: "button" };
    case "time-limit": return { title: "The call reached its time limit", body: "Your score is safe. Reconnect to keep playing.", retry: "button" };
    case "policy-violation": return { title: "The conversation was ended", body: event.message || "This conversation ended because something in it broke the AI provider's rules.", retry: "none" };
    case "age-check": return { title: "The conversation was ended", body: event.message || "It looked like someone under 18 was playing without an adult.", retry: "none" };
    case "refused": return { title: "Mira couldn't stay", body: event.message || "The service ended the call as it started. Try again in a moment.", retry: "button" };
    default:
      if (event.endReason === "error") return { title: "The call ended unexpectedly", body: "The service ended the call early, usually because it was short of capacity. Your score is safe; reconnect to keep playing.", retry: "button" };
      return { title: "The call ended", body: "Reconnect to keep playing.", retry: "button" };
  }
}

export function createSession({ video, audio, onChange, onInterfaceEvent, onToolCall, persona = () => hostId, rename = true }) {
  const name = rename ? N : (t) => t;
  let conversation = null;
  let unsubs = [];
  let generation = 0;

  function dispose() {
    unsubs.forEach((u) => u());
    unsubs = [];
  }

  return {
    get conversation() { return conversation; },
    get live() { return conversation?.state === "connected"; },
    get active() { return ["connecting", "queued", "connected"].includes(conversation?.state); },

    /** Starts a new call. Resolves on success; rejects with an error for explain(). */
    async start({ micAllowed }) {
      await this.stop();
      const gen = ++generation;
      const c = createNuanceConversation({
        token: () => fetchToken(typeof persona === "function" ? persona() : persona), // read at start: the host can change in the lobby
        mediaDevices: { cameraEnabled: false },
        maxSessionSeconds: 15 * 60,
      });
      conversation = c;
      const guard = (fn) => (...args) => gen === generation && fn(...args);
      unsubs.push(
        c.onChange(guard((event) => {
          if (event.type === "tracks-changed") {
            c.avatar.videoTrack?.attach(video);
            c.avatar.audioTrack?.attach(audio);
          }
          onChange(event, c);
        })),
        c.onInterfaceEvent(guard((event) => onInterfaceEvent(event, c))),
        c.onToolCall(guard((call) => onToolCall(call, c))),
      );
      await c.connect();
      if (gen !== generation) return;
      if (!micAllowed && c.state === "connected") await c.user.muteAudio().catch(() => {});
    },

    async stop() {
      generation++;
      const c = conversation;
      dispose();
      conversation = null;
      if (c && c.state !== "idle" && c.state !== "disconnected") await c.disconnect().catch(() => {});
    },

    send(event) {
      if (!this.live) return Promise.resolve();
      const out = event?.response?.instructions ? { ...event, response: { ...event.response, instructions: name(event.response.instructions) } } : event;
      return conversation.sendInterfaceEvent(out).catch((e) => console.warn("send failed", e));
    },
    append(kind, text, options) {
      if (!this.live) return Promise.resolve();
      return conversation.append(kind, name(text).slice(0, 1990), options).catch((e) => console.warn("append failed", e));
    },
  };
}
