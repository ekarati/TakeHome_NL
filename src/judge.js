// The app's referee. Pure functions: the persona's opinion never decides a guess.

const FILLER = new Set(["a", "an", "the", "is", "it", "its", "it's", "that", "this", "i", "think", "maybe", "um", "uh", "like", "oh", "ok", "okay", "so", "a", "my", "guess", "be", "could", "would", "must", "some", "kind", "of", "sort"]);

export function normalize(text) {
  return String(text ?? "")
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z\s'-]/g, " ")
    .replace(/[-']/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function singular(word) {
  if (word.length > 4 && word.endsWith("ies")) return `${word.slice(0, -3)}y`;
  if (word.length > 4 && /(ches|shes|xes|sses)$/.test(word)) return word.slice(0, -2);
  if (word.length > 3 && word.endsWith("s") && !word.endsWith("ss")) return word.slice(0, -1);
  return word;
}

export function editDistance(a, b) {
  if (a === b) return 0;
  const prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let diag = prev[0];
    prev[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const tmp = prev[j];
      prev[j] = Math.min(prev[j] + 1, prev[j - 1] + 1, diag + (a[i - 1] === b[j - 1] ? 0 : 1));
      diag = tmp;
    }
  }
  return prev[b.length];
}

const key = (text) => normalize(text).split(" ").filter((w) => w && !FILLER.has(w)).map(singular).join(" ");

const NEGATION = /\b(?:it'?s |it is |that'?s |that is |this is )?(?:not|isn'?t|aren'?t|wasn'?t|never|no)\s+(?:a |an |the )?[a-z]+/g;
const SWITCH = /\b(?:now|actually|wait|rather|no wait|instead)\b/;

/** Splits speech into the guesses it really contains: drops negated words, keeps the final correction, splits "X or Y". */
export function guessCandidates(text) {
  let t = ` ${String(text ?? "").toLowerCase().replace(/[.!?,;]/g, " ")} `;
  const parts = t.split(SWITCH);
  if (parts.length > 1 && parts[parts.length - 1].trim()) t = parts[parts.length - 1];
  t = t.replace(NEGATION, " ");
  return t.split(/\bor\b/).map((x) => x.trim()).filter((x) => key(x));
}

export function isGuess(text) {
  return guessCandidates(text).length > 0;
}

/**
 * Judges one guess against the secret word and its accepted aliases.
 * "correct": exact after normalising (articles, plurals, punctuation), or one
 * typo in a long word. "close": two typos, or one contains the other.
 * A spoken sentence counts if the answer appears in it as whole words.
 * @returns {"correct" | "close" | "wrong"}
 */
export function judgeGuess(guess, word, aliases = []) {
  const candidates = guessCandidates(guess);
  if (candidates.length === 0) return "wrong";
  const rank = { wrong: 0, close: 1, correct: 2 };
  let best = "wrong";
  for (const c of candidates) {
    const v = judgeOne(c, word, aliases);
    if (rank[v] > rank[best]) best = v;
  }
  return best;
}

function judgeOne(guess, word, aliases) {
  const g = key(guess);
  if (!g) return "wrong";
  const answers = [word, ...aliases].map(key).filter(Boolean);
  const padded = ` ${g} `;
  let close = false;
  for (const answer of answers) {
    if (g === answer || padded.includes(` ${answer} `)) return "correct";
    const compact = g.replace(/ /g, "");
    const target = answer.replace(/ /g, "");
    const d = editDistance(compact, target);
    if (target.length >= 6 && d <= 1) return "correct";
    if ((target.length >= 4 && d <= 2) || (compact.length >= 3 && (target.includes(compact) || compact.includes(target)))) close = true;
    for (const token of g.split(" ")) {
      if (token.length >= 6 && target.length >= 6 && editDistance(token, target) <= 1) return "correct";
      if (token.length >= 3 && token !== target && (target.startsWith(token) || editDistance(token, target) <= 2)) close = true;
    }
  }
  return close ? "close" : "wrong";
}

/** True when a spoken line gives the word away (used to keep rounds fair). */
export function mentionsWord(text, word, aliases = []) {
  const padded = ` ${key(text)} `;
  return [word, ...aliases].map(key).some((a) => a && padded.includes(` ${a} `));
}

/** Points for a correct guess: faster is worth more. */
export function guessPoints(secondsLeft, roundSeconds) {
  const ratio = Math.max(0, Math.min(1, secondsLeft / roundSeconds));
  return 50 + Math.round(50 * ratio);
}
export const DRAWER_BONUS = 30;
