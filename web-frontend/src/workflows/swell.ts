/** Least time between two waves, so a workflow that runs often stays calm. */
export const SWELL_PAUSE_MS = 30_000;

export interface SwellGate {
  /** Whether the wave may play for this run. Saying yes uses up the turn. */
  claim: (runId: string, now?: number) => boolean;
}

/** Lets one wave through per run, and runs close together share one. */
export function createSwellGate(): SwellGate {
  let lastRun: string | null = null;
  let lastPlayed = -Infinity;
  return {
    claim(runId, now = Date.now()) {
      if (runId === lastRun) return false;
      lastRun = runId;
      if (now - lastPlayed < SWELL_PAUSE_MS) return false;
      lastPlayed = now;
      return true;
    },
  };
}

/** Shared by the list and the editor: going from one to the other replays nothing. */
export const swellGate = createSwellGate();
