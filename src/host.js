// Which of Nuance's characters hosts the game. The page is written for "Mira";
// for another host the visible words are relabelled and so is what we tell the
// persona. The choice can change in the lobby without a reload: setHost swaps
// the host's name everywhere it is shown (the rival's name is written with a
// zero-width joiner, so it is never swapped by mistake).
export const HOSTS = { mira: "Mira", sonia: "Sonia" };

const fromQuery = new URLSearchParams(location.search).get("host");
let saved = null;
try { saved = JSON.parse(localStorage.getItem("dms-prefs") ?? "{}").host; } catch { /* ignore */ }
const pick = [fromQuery, saved].find((h) => Object.hasOwn(HOSTS, h)) ?? "mira";

export let hostId = pick;
export let hostName = HOSTS[pick];

/** Replace the default name in a string meant for the page or the persona. */
export const N = (text) => (typeof text === "string" && hostName !== "Mira" ? text.replaceAll("Mira", hostName) : text);

// The host picker names both hosts, so it is never relabelled.
const kept = (node) => !!(node.nodeType === 1 ? node : node.parentElement)?.closest("[data-keep-name]");

function relabel(root, from = "Mira", to = hostName) {
  if (from === to) return;
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let n = walker.nextNode(); n; n = walker.nextNode()) if (n.nodeValue.includes(from) && !kept(n)) n.nodeValue = n.nodeValue.replaceAll(from, to);
  if (root.querySelectorAll) {
    for (const e of root.querySelectorAll("[aria-label],[placeholder],[title],[alt]")) {
      if (kept(e)) continue;
      for (const a of ["aria-label", "placeholder", "title", "alt"]) { const v = e.getAttribute(a); if (v?.includes(from)) e.setAttribute(a, v.replaceAll(from, to)); }
    }
  }
}

/** Switch the host without reloading: swap the old host's name for the new one on the page. */
export function setHost(id) {
  if (!Object.hasOwn(HOSTS, id) || id === hostId) return false;
  const from = hostName;
  hostId = id;
  hostName = HOSTS[id];
  document.title = document.title.replaceAll(from, hostName);
  relabel(document.body, from, hostName);
  return true;
}

{
  document.title = N(document.title);
  relabel(document.body);
  // N() is a no-op while the host is Mira, so the observer can always run.
  new MutationObserver((records) => {
    for (const r of records) {
      if (kept(r.target)) continue;
      // Write only when the text really changes; writing the same value would fire the observer again forever.
      if (hostName === "Mira") continue;
      if (r.type === "characterData") { const v = r.target.nodeValue; if (v.includes("Mira")) r.target.nodeValue = N(v); }
      else if (r.type === "attributes") { const v = r.target.getAttribute(r.attributeName); if (v?.includes("Mira")) r.target.setAttribute(r.attributeName, N(v)); }
      else for (const added of r.addedNodes) added.nodeType === 3 ? (added.nodeValue.includes("Mira") && (added.nodeValue = N(added.nodeValue))) : added.nodeType === 1 && relabel(added);
    }
  }).observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ["aria-label", "placeholder", "title", "alt"] });
}
