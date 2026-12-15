// Decides WHEN the persona should look at the player's canvas. Pure and
// clock-injected so it is unit-tested. Rule of thumb: look when something
// meaningful changed and the player paused, never while anyone is talking,
// never twice at the same picture, and let the player ask explicitly.

export function createAttention({ now = () => Date.now(), idleMs = 1500, minGapMs = 4000, maxGapMs = 10000, inFlightMs = 15000 } = {}) {
  const s = { revision: 0, inspected: 0, strokesSince: 0, structural: false, lastChangeAt: 0, lastInspectAt: now(), flightAt: 0, explicit: false };

  return {
    /** kind: "stroke" | "undo" | "redo" | "erase" | "clear" */
    onChange(kind) {
      s.revision++;
      s.lastChangeAt = now();
      if (kind === "stroke") s.strokesSince++;
      else s.structural = true;
    },
    /** The player asked ("Ask Mira to look" or by voice). */
    request() {
      s.explicit = true;
    },
    markNudged() {
      s.flightAt = now();
      s.explicit = false;
    },
    /** Called by the inspect tool with the revision it actually captured. */
    markInspected(revision = s.revision) {
      const changed = revision !== s.inspected;
      s.inspected = revision;
      s.strokesSince = 0;
      s.structural = false;
      s.lastInspectAt = now();
      s.flightAt = 0;
      s.explicit = false;
      return { changed };
    },
    /** Returns null, or why Mira should look now. */
    decide({ speaking = false, held = false } = {}) {
      if (held || speaking) return null;
      const t = now();
      if (s.flightAt && t - s.flightAt < inFlightMs) return null; // a look is already in flight
      if (s.explicit) return { reason: "asked", revision: s.revision, strokes: s.strokesSince };
      if (s.revision === s.inspected) return null; // nothing new to see
      if (t - s.lastInspectAt < minGapMs) return null;
      const idle = t - s.lastChangeAt >= idleMs;
      if (s.structural && idle) return { reason: "revised", revision: s.revision, strokes: s.strokesSince };
      if (s.strokesSince >= 2 && idle) return { reason: "paused", revision: s.revision, strokes: s.strokesSince };
      if (t - s.lastInspectAt >= maxGapMs && t - s.lastChangeAt >= idleMs * 2.5) return { reason: "periodic", revision: s.revision, strokes: s.strokesSince };
      return null;
    },
    reset() {
      Object.assign(s, { revision: 0, inspected: 0, strokesSince: 0, structural: false, lastChangeAt: 0, lastInspectAt: now(), flightAt: 0, explicit: false });
    },
    get revision() { return s.revision; },
    get inspectedRevision() { return s.inspected; },
  };
}
