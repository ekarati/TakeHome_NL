// The shared canvas: the player's pointer strokes, the persona's animated
// marker strokes, and JPEG snapshots for the persona's look_at_canvas tool.
// Strokes are kept as data in a 0..1 space so any screen size renders them.

const ASPECT = 4 / 3;
export const PERSONA_COLOR = "#6b3fa0"; // the AI ink: purple, outside the pen palette, so its coloured parts stand out

export function createCanvas({ canvas, pen, onChange }) {
  const ctx = canvas.getContext("2d");
  /** @type {{color: string, size: number, points: number[][], by: string}[]} */
  let strokes = [];
  let current = null;
  let enabled = false;
  let color = "#1d1d1f";
  let size = 0.008;
  let animating = null; // { cancel: () => void }
  let tool = "pen";
  let redoStack = [];
  let erasing = false;
  let version = 0;

  function resize() {
    const rect = canvas.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(rect.width * dpr);
    canvas.height = Math.round((rect.width / ASPECT) * dpr);
    render();
  }
  new ResizeObserver(resize).observe(canvas);

  function drawStroke(c, s, w, h) {
    const pts = s.points;
    if (!pts.length) return;
    c.strokeStyle = s.color;
    c.fillStyle = s.color;
    c.lineWidth = Math.max(1.5, s.size * w);
    c.lineCap = "round";
    c.lineJoin = "round";
    if (pts.length === 1) {
      c.beginPath();
      c.arc(pts[0][0] * w, pts[0][1] * h, c.lineWidth / 2, 0, Math.PI * 2);
      c.fill();
      return;
    }
    c.beginPath();
    c.moveTo(pts[0][0] * w, pts[0][1] * h);
    for (let i = 1; i < pts.length - 1; i++) {
      const mx = ((pts[i][0] + pts[i + 1][0]) / 2) * w;
      const my = ((pts[i][1] + pts[i + 1][1]) / 2) * h;
      c.quadraticCurveTo(pts[i][0] * w, pts[i][1] * h, mx, my);
    }
    const last = pts[pts.length - 1];
    c.lineTo(last[0] * w, last[1] * h);
    c.stroke();
  }

  function paint(c, w, h, list) {
    c.fillStyle = "#ffffff";
    c.fillRect(0, 0, w, h);
    for (const s of list) drawStroke(c, s, w, h);
  }

  function render() {
    paint(ctx, canvas.width, canvas.height, current ? [...strokes, current] : strokes);
  }

  function toPoint(event) {
    const rect = canvas.getBoundingClientRect();
    return [
      Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width)),
      Math.max(0, Math.min(1, (event.clientY - rect.top) / rect.height)),
    ];
  }

  canvas.addEventListener("pointerdown", (event) => {
    if (!enabled || event.button > 0) return;
    canvas.setPointerCapture(event.pointerId);
    if (tool === "eraser") {
      erasing = true;
      eraseAt(toPoint(event));
      return;
    }
    current = { color, size, points: [toPoint(event)], by: "player" };
    render();
  });
  canvas.addEventListener("pointermove", (event) => {
    if (erasing) return eraseAt(toPoint(event));
    if (current?.by !== "player") return; // hovering must never touch the persona's stroke
    const events = event.getCoalescedEvents?.() ?? [event];
    for (const e of events) current.points.push(toPoint(e));
    render();
  });
  const finish = () => {
    if (erasing) {
      erasing = false;
      return;
    }
    if (current?.by !== "player") return;
    strokes.push(current);
    current = null;
    redoStack = [];
    version++;
    render();
    onChange?.("stroke");
  };

  /** Stroke-level eraser: removes the player's strokes under the pointer, never the persona's. */
  function eraseAt([x, y]) {
    const radius = 0.025;
    const r2 = radius * radius;
    const hit = strokes.findIndex((st) => st.by === "player" && st.points.some((p, i) => {
      const q = st.points[i + 1] ?? p;
      const dx = q[0] - p[0], dy = q[1] - p[1];
      const len = dx * dx + dy * dy;
      const t = len ? Math.max(0, Math.min(1, ((x - p[0]) * dx + (y - p[1]) * dy) / len)) : 0;
      const cx = p[0] + t * dx - x, cy = p[1] + t * dy - y;
      return cx * cx + cy * cy < r2;
    }));
    if (hit < 0) return;
    strokes.splice(hit, 1);
    version++;
    render();
    onChange?.("erase");
  }
  canvas.addEventListener("pointerup", finish);
  canvas.addEventListener("pointercancel", finish);
  canvas.addEventListener("lostpointercapture", finish);

  /** Densifies a polyline and adds a slow wobble, so it reads as hand-drawn. */
  let hand = null; // one slight tilt/scale/shift per drawing, like a real hand
  function newHand() {
    const r = (a) => (Math.random() - 0.5) * 2 * a;
    hand = { rot: r(0.05), scale: 1 + r(0.05), dx: r(0.02), dy: r(0.02) };
  }
  function humanize(points, seed) {
    const out = [];
    for (let i = 0; i < points.length - 1; i++) {
      const [x1, y1] = points[i];
      const [x2, y2] = points[i + 1];
      const steps = Math.max(1, Math.ceil(Math.hypot(x2 - x1, y2 - y1) / 0.006));
      for (let k = 0; k < steps; k++) out.push([x1 + ((x2 - x1) * k) / steps, y1 + ((y2 - y1) * k) / steps]);
    }
    out.push(points[points.length - 1]);
    // Each stroke drifts as a whole, wobbles slowly and shakes a little.
    const ox = (Math.random() - 0.5) * 0.008;
    const oy = (Math.random() - 0.5) * 0.008;
    // The far end drifts away from where it should land, so loops never quite close.
    const ex = (Math.random() - 0.5) * 0.012;
    const ey = (Math.random() - 0.5) * 0.012;
    const n = out.length;
    return out.map(([x, y], i) => {
      const edge = Math.min(1, i / 4, (n - 1 - i) / 4); // ends wobble less, middles more
      const t = n > 1 ? i / (n - 1) : 0;
      return [
        x + ox + ex * t * t + Math.sin(i * 0.11 + seed) * 0.006 * edge + (Math.random() - 0.5) * 0.0015,
        y + oy + ey * t * t + Math.cos(i * 0.09 + seed * 1.7) * 0.006 * edge + (Math.random() - 0.5) * 0.0015,
      ];
    });
  }

  function movePen(point, visible) {
    if (!pen) return;
    pen.hidden = !visible;
    if (!point) return;
    const rect = canvas.getBoundingClientRect();
    pen.style.transform = `translate(${point[0] * rect.width}px, ${point[1] * rect.height}px)`;
  }

  /**
   * Animates one part of a persona sketch (strokes in a 0..100 box) as a
   * marker being dragged. Resolves when drawn, or early if cancelled.
   */
  function drawPart(part, { speed = 0.24, color = part.color ?? PERSONA_COLOR, pause, instant = false } = {}) {
    cancelAnimation();
    // Map the square 0..100 box into the middle of the 4:3 canvas.
    const box = 0.84;
    if (!hand) newHand();
    const toCanvas = ([x, y]) => {
      const u = (x / 100 - 0.5) * box * hand.scale;
      const v = (y / 100 - 0.5) * box * hand.scale;
      const c = Math.cos(hand.rot), sn = Math.sin(hand.rot);
      return [0.5 + hand.dx + (u * c - v * sn) / ASPECT, 0.5 + hand.dy + u * sn + v * c];
    };
    const queue = part.strokes.map((stroke, i) => humanize(stroke.map(toCanvas), i * 2.3 + Math.random()));
    if (instant) {
      for (const points of queue) strokes.push({ color, size: 0.009, points, by: "persona" });
      version += queue.length;
      render();
      return Promise.resolve(true);
    }
    return new Promise((resolve) => {
      let cancelled = false;
      let stroke = null;
      let index = 0;
      let last = performance.now();
      let pauseUntil = 0;
      const done = () => {
        if (stroke) {
          strokes.push(stroke);
          stroke = null;
          version++;
        }
        movePen(null, false);
        current = null;
        animating = null;
        render();
        resolve(!cancelled);
      };
      animating = { cancel: () => { cancelled = true; done(); } };
      const tick = (now) => {
        if (cancelled) return;
        const dt = Math.min(64, now - last);
        last = now;
        if (now < pauseUntil) return requestAnimationFrame(tick);
        if (!stroke) {
          const next = queue.shift();
          if (!next) return done();
          stroke = { color, size: 0.009, points: [next[0]], by: "persona", source: next, pace: 0.7 + Math.random() * 0.7 };
          index = 1;
        }
        // Advance along the stroke at roughly constant pen speed (canvas widths per second).
        let budget = (speed * dt * (stroke.pace ?? 1)) / 1000;
        const src = stroke.source;
        while (budget > 0 && index < src.length) {
          const prev = stroke.points[stroke.points.length - 1];
          budget -= Math.hypot(src[index][0] - prev[0], src[index][1] - prev[1]);
          stroke.points.push(src[index++]);
        }
        current = stroke;
        movePen(stroke.points[stroke.points.length - 1], true);
        render();
        if (index >= src.length) {
          delete stroke.source;
          strokes.push(stroke);
          stroke = null;
          current = null;
          version++;
          pauseUntil = now + (pause ?? 380 + Math.random() * 520); // pen lifts between strokes
        }
        requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    });
  }

  function cancelAnimation() {
    animating?.cancel();
  }

  return {
    setEnabled(value) {
      enabled = value;
      canvas.classList.toggle("is-locked", !value);
      if (!value) finish();
    },
    setColor(value) { color = value; },
    setSize(value) { size = value; },
    undo() {
      for (let i = strokes.length - 1; i >= 0; i--) {
        if (strokes[i].by === "player") {
          redoStack.push(strokes.splice(i, 1)[0]);
          version++;
          render();
          onChange?.("undo");
          return;
        }
      }
    },
    redo() {
      const st = redoStack.pop();
      if (!st) return;
      strokes.push(st);
      version++;
      render();
      onChange?.("redo");
    },
    setTool(value) { tool = value; erasing = false; canvas.style.cursor = value === "eraser" ? "cell" : ""; },
    get canRedo() { return redoStack.length > 0; },
    get hasPlayerInk() { return strokes.some((st) => st.by === "player"); },
    /** Clears everything. `notify` tells listeners (the player pressed Clear), not a round reset. */
    clear({ notify = false } = {}) {
      redoStack = [];
      hand = null;
      cancelAnimation();
      strokes = [];
      current = null;
      version++;
      render();
      if (notify) onChange?.("clear");
    },
    drawPart,
    cancelAnimation,
    get version() { return version; },
    get isEmpty() { return strokes.length === 0; },
    get playerStrokeCount() { return strokes.filter((st) => st.by === "player").length; },
    /** The player's strokes in the 0..100 sketch box, thinned, for the drawing model's context. */
    playerStrokes(max = 30) {
      return strokes.filter((st) => st.by === "player").slice(-max).map((st) => {
        const step = Math.max(1, Math.ceil(st.points.length / 24));
        return st.points.filter((_, i) => i % step === 0 || i === st.points.length - 1).map(([x, y]) => [Math.round(x * 100), Math.round(y * 100)]);
      });
    },
    get strokeCount() { return strokes.length; },
    /** A small JPEG of the canvas on white, for the persona's eyes and the recap. */
    snapshot(width = 640, quality = 0.72) {
      const off = document.createElement("canvas");
      off.width = width;
      off.height = Math.round(width / ASPECT);
      paint(off.getContext("2d"), off.width, off.height, strokes);
      return off.toDataURL("image/jpeg", quality);
    },
    resize,
  };
}
