// Secret words. The player's words only need to be easy to draw; the persona's
// words come with sketches (generated live, or from the bundled fallback set).
// Aliases are other answers the referee accepts.

export const PLAYER_WORDS = {
  flamingo: [], unicycle: [], "disco ball": ["mirror ball"], bagpipes: ["bagpipe"], "hot air balloon": ["air balloon"],
  scarecrow: [], jellyfish: ["jelly fish"], "bubble bath": ["bath", "bubbles"], trampoline: [], accordion: [],
  mermaid: [], "ice cream truck": ["ice cream van"], "lawn mower": ["lawnmower", "mower"], "banana peel": ["banana skin"],
  "pirate ship": ["pirate boat"], wheelbarrow: [], "haunted house": ["spooky house"], toaster: [], sloth: [],
  "roller coaster": ["rollercoaster"], snorkel: [], pinata: ["piñata"], "treasure map": ["pirate map"], moustache: ["mustache"],
  hammock: [], tuba: [], igloo: [], "bouncy castle": ["bounce house"], "mad scientist": ["scientist"], dentist: [],
  "snow globe": ["snowglobe"], karaoke: ["microphone"], "traffic cone": ["cone"], "magic carpet": ["flying carpet"],
};

/** Words the persona can draw from the bundled set if live generation fails. */
export const FALLBACK_WORDS = {
  house: ["home"], cat: ["kitten", "kitty"], sun: [], tree: [], fish: [], car: [],
  umbrella: [], guitar: [], rocket: ["spaceship", "rocket ship"], snowman: [],
  bicycle: ["bike"], apple: [], cup: ["mug"], star: [], flower: ["rose", "daisy"], boat: ["ship"],
};

/** Words the persona tries to draw with a live-generated sketch first. */
export const LIVE_WORDS = {
  llama: ["alpaca"], hippo: ["hippopotamus"], walrus: [], "bowling ball": [], "garden gnome": ["gnome"], dinosaur: ["t rex", "trex"],
  "birthday cake": [], vampire: ["dracula"], robot: [], snail: [], "space shuttle": [], "wizard hat": ["witch hat"],
  "pogo stick": [], "sandcastle": ["sand castle"], "ferris wheel": [], "toilet paper": ["toilet roll"],
  "cuckoo clock": [], "mouse trap": ["mousetrap"], "fire hydrant": ["hydrant"], periscope: [], "rubber duck": ["duck"],
};

export function pick(list, exclude = new Set()) {
  const options = list.filter((w) => !exclude.has(w));
  return options[Math.floor(Math.random() * options.length)] ?? list[0];
}

export function aliasesFor(word) {
  return PLAYER_WORDS[word] ?? LIVE_WORDS[word] ?? FALLBACK_WORDS[word] ?? [];
}
