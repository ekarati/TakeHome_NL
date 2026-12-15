// Secret words. The player's words only need to be easy to draw; the persona's
// words come with sketches (generated live, or from the bundled fallback set).
// Aliases are other answers the referee accepts.

export const PLAYER_WORDS = {
  sun: [], house: ["home", "hut"], fish: [], tree: [], star: [], cat: ["kitten", "kitty"], car: [],
  apple: [], boat: ["ship", "sailboat"], flower: ["rose", "daisy"], cloud: [], moon: [], snake: [],
  key: [], ladder: [], glasses: ["spectacles", "sunglasses"], pizza: [], banana: [], mushroom: [],
  kite: [], bridge: [], candle: [], spider: [], rainbow: [], balloon: [], clock: [], mountain: ["hill"],
  hat: ["cap"], heart: [], egg: [], cake: [], ghost: [], bed: [], chair: [], book: [], lamp: ["light"],
};

/** Words the persona can draw from the bundled set if live generation fails. */
export const FALLBACK_WORDS = {
  house: ["home"], cat: ["kitten", "kitty"], sun: [], tree: [], fish: [], car: [],
  umbrella: [], guitar: [], rocket: ["spaceship", "rocket ship"], snowman: [],
  bicycle: ["bike"], apple: [], cup: ["mug"], star: [], flower: ["rose", "daisy"], boat: ["ship"],
};

/** Words the persona tries to draw with a live-generated sketch first. */
export const LIVE_WORDS = {
  lighthouse: [], teapot: ["kettle"], cactus: [], octopus: [], windmill: [], anchor: [],
  butterfly: [], camera: [], giraffe: [], penguin: [], volcano: [], helicopter: ["chopper"],
  ...FALLBACK_WORDS,
};

export function pick(list, exclude = new Set()) {
  const options = list.filter((w) => !exclude.has(w));
  return options[Math.floor(Math.random() * options.length)] ?? list[0];
}

export function aliasesFor(word) {
  return PLAYER_WORDS[word] ?? LIVE_WORDS[word] ?? [];
}
