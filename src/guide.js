import { createCanvas, PERSONA_COLOR } from "./canvas.js";
import drawings from "./data/fallback-sketches.json";

const $ = id => document.getElementById(id);
const ink = "#1e2131";

function pagesFor(mode, host, rival, rounds) {
  const target = rounds === 2 ? "one of two words" : "three of four words";
  const draw = {
    title: "Draw a secret word",
    copy: `Play with ${host}, your AI host. Sketch the word without saying it or writing letters or numbers. Pause so ${host} can look and guess out loud.`,
    cue: "Your word · rocket", word: "rocket", result: `${host} guesses “rocket”`, color: ink,
  };
  const guess = {
    title: "Take a guess",
    copy: `When ${host} draws, say your guess or type it below the canvas. Try as often as you like. A hint reveals a letter and costs points.`,
    cue: `${host} draws`, word: "fish", result: "You got it!  Fish",
  };
  const guides = {
    intro: [draw, guess, {
      title: "Ready to play?",
      copy: "Pick a mode, then press Start and allow your microphone. Your AI host speaks English and your camera stays off. Each round lasts up to two minutes.",
      cue: "Try a warm-up doodle", word: "cat", result: "The clock waits for the intro", color: ink,
    }],
    versus: [draw, guess, {
      title: "Race for points",
      copy: "The faster the guess, the more the guesser scores. The artist gets 30 points for a solved drawing. The highest total wins.",
      cue: "Example round", word: "sun", result: "You guessed it · +30 for the artist",
    }],
    team: [{
      title: "You start the sketch",
      copy: `You and ${host} share a secret word. Draw a few strokes, then pause so ${host} can add to the same picture. Keep passing the pen back and forth.`,
      cue: `You + ${host} · house`, word: "house", result: "Two pens, one drawing", shared: true,
    }, {
      title: `Help ${rival} guess`,
      copy: `${rival} is the rival guesser. When she gets it right, both sides score. Your team wins by getting her to guess ${target}. Don’t say the word!`,
      cue: "Your team draws", word: "boat", result: `${rival} guesses “boat”`, shared: true,
    }],
    describe: [{
      title: "Listen, draw, guess",
      copy: `${host} knows the word. Draw one step at a time and pause for feedback. Say or type your guess when you recognize the picture.`,
      cue: "“Draw a big circle…”", word: "sun", result: "You guess “sun”", color: ink,
    }, {
      title: "Now give the clues",
      copy: `Tell ${host} which shapes to draw and where. She draws and guesses. Saying the word costs the round. Solve ${target} together to win.`,
      cue: "“Add a handle on the right…”", word: "cup", result: `${host} guesses “cup”`,
    }],
  };
  return guides[mode];
}

export function setupGuide({ host, rival, prefs, reducedMotion }) {
  const dialog = $("guide");
  const canvas = createCanvas({ canvas: $("demo-canvas"), pen: $("demo-pen") });
  const key = "dms-walkthrough";
  let pages, index, run = 0;
  async function example(page) {
    const id = ++run;
    canvas.clear();
    canvas.resize();
    $("demo-result").hidden = true;
    $("demo-cue").textContent = page.cue;
    const parts = drawings[page.word].parts;
    for (const [i, part] of parts.entries()) {
      const color = page.shared ? (i % 2 ? PERSONA_COLOR : ink) : page.color;
      const done = await canvas.drawPart(part, { color, speed: 1.3, pause: 90, instant: reducedMotion });
      if (!done || run !== id) return;
    }
    $("demo-result").textContent = page.result;
    $("demo-result").hidden = false;
  }

  function showPage(i) {
    index = i;
    const page = pages[i];
    $("guide-title").textContent = page.title;
    $("guide-copy").textContent = page.copy;
    $("guide-progress").textContent = `${i + 1} of ${pages.length}`;
    $("guide-back").disabled = i === 0;
    $("guide-next").textContent = i === pages.length - 1 ? "Got it" : "Next";
    $("replay-demo").hidden = reducedMotion;
    dialog.scrollTop = 0;
    example(page);
  }

  function open(mode) {
    pages = pagesFor(mode, host, rival, prefs.rounds);
    $("guide-name").textContent = { intro: "Draw Me Something", versus: "Versus", team: "Team up", describe: "Describe it" }[mode];
    $("tour-skip").textContent = mode === "intro" ? "Skip" : "Close";
    dialog.showModal();
    showPage(0);
  }
  $("how").onclick = () => open("intro");
  for (const button of document.querySelectorAll("[data-guide]")) {
    button.onclick = () => open(button.dataset.guide);
  }
  $("guide-next").onclick = () => index + 1 === pages.length ? dismiss() : showPage(index + 1);
  $("guide-back").onclick = () => showPage(index - 1);
  $("replay-demo").onclick = () => example(pages[index]);
  $("tour-skip").onclick = dismiss;
  dialog.addEventListener("cancel", event => {
    event.preventDefault();
    dismiss();
  });
  function dismiss() {
    run++;
    canvas.cancelAnimation();
    // A session cookie covers other tabs as well. Store only a dismissal flag.
    try {
      document.cookie = `${key}=seen; Path=/; SameSite=Strict`;
      sessionStorage.setItem(key, "seen");
    } catch { /* storage disabled */ }
    dialog.close();
  }
  try {
    if (document.cookie.split("; ").includes(`${key}=seen`) || sessionStorage.getItem(key)) return;
  } catch { /* still offer the guide */ }
  open("intro");
}
