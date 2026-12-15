// Which of Nuance's characters hosts the game. The page is written for "Mira";
// for another host the visible words are relabelled and so is what we tell the
// persona. The choice is made in the lobby and applied on reload, so text is
// never relabelled back.
export const HOSTS = { mira: "Mira", sonia: "Sonia" };

const fromQuery = new URLSearchParams(location.search).get("host");
let saved = null;
try { saved = JSON.parse(localStorage.getItem("dms-prefs") ?? "{}").host; } catch { /* ignore */ }
const pick = [fromQuery, saved].find((h) => Object.hasOwn(HOSTS, h)) ?? "mira";

export const hostId = pick;
export const hostName = HOSTS[pick];

/** Replace the default name in a string meant for the page or the persona. */
export const N = (text) => (typeof text === "string" && hostName !== "Mira" ? text.replaceAll("Mira", hostName) : text);

// The host picker names both hosts, so it is never relabelled.
const kept = (node) => !!(node.nodeType === 1 ? node : node.parentElement)?.closest("[data-keep-name]");

function relabel(root) {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let n = walker.nextNode(); n; n = walker.nextNode()) if (n.nodeValue.includes("Mira") && !kept(n)) n.nodeValue = N(n.nodeValue);
  if (root.querySelectorAll) {
    for (const e of root.querySelectorAll("[aria-label],[placeholder],[title],[alt]")) {
      if (kept(e)) continue;
      for (const a of ["aria-label", "placeholder", "title", "alt"]) { const v = e.getAttribute(a); if (v?.includes("Mira")) e.setAttribute(a, N(v)); }
    }
  }
}

if (hostName !== "Mira") {
  document.title = N(document.title);
  relabel(document.body);
  new MutationObserver((records) => {
    for (const r of records) {
      if (kept(r.target)) continue;
      if (r.type === "characterData") { if (r.target.nodeValue.includes("Mira")) r.target.nodeValue = N(r.target.nodeValue); }
      else if (r.type === "attributes") { const v = r.target.getAttribute(r.attributeName); if (v?.includes("Mira")) r.target.setAttribute(r.attributeName, N(v)); }
      else for (const added of r.addedNodes) added.nodeType === 3 ? (added.nodeValue = N(added.nodeValue)) : added.nodeType === 1 && relabel(added);
    }
  }).observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ["aria-label", "placeholder", "title", "alt"] });
}
