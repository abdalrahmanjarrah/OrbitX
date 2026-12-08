// Duel-pulse pocket: while watching a class during an active duel, earned
// duel minutes are held here instead of being written immediately. A passed
// pulse flushes the pocket to the challenge docs; a missed pulse voids it.

export interface DuelPocketEntry {
  field: "progressPlayer1" | "progressPlayer2";
  minutes: number;
}

export type DuelPulsePocket = Map<string, DuelPocketEntry>;

export const addMinutesToDuelPocket = (
  pocket: DuelPulsePocket,
  challengeId: string,
  field: DuelPocketEntry["field"],
  minutes: number,
): void => {
  const existing = pocket.get(challengeId);
  pocket.set(challengeId, {
    field,
    minutes: (existing?.minutes || 0) + minutes,
  });
};

/**
 * Gap before the next pulse: 2–3 minutes for the first pulse of a watch
 * segment (short sessions must not end before any pulse can flush their
 * minutes), then 5–7 minutes between later pulses.
 */
export const duelPulseDelayMs = (random: () => number, isFirstPulse = false): number =>
  isFirstPulse
    ? 2 * 60_000 + Math.floor(random() * 60_000)
    : 5 * 60_000 + Math.floor(random() * 2 * 60_000);

/** Random 4-digit code shown on the pulse card. */
export const makeDuelPulseCode = (random: () => number): string =>
  String(1000 + Math.floor(random() * 9000));
