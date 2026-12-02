/**
 * A switch to a port with nothing plugged into it.
 *
 * The switch is `verified` — the set is on that input, and reads so — and the screen is black. The simulated
 * television pinned that as a limit on 2026-12-01: nothing in the HAL read whether a port had a signal. Now a set
 * may say (`SystemControl.hasSignal`, optional), and when it says there is none the reply adds so. The outcome word
 * does not change: the input did switch, and that is what was asked and what was read back.
 *
 * A read made straight after a switch reports the moment before — the lesson of CEC standby and of the first
 * application launch — and here it is wrong in both directions. The first version of this believed "signal" at
 * once and waited only on "no signal", on the guess that a source is slow to lock. The first real set (2026-12-02)
 * did the opposite: on each of three dead ports it answered "signal present" for the first 250–500 ms after the
 * switch and "no signal" from then on, so that version would never have said anything. So neither answer is
 * believed before `settleMs`; after it a signal is believed at once, and "no signal" only when it is still the
 * answer at `lockMs`, which leaves a source that really is slow to lock the time to do it. A set that cannot say
 * ends the wait whenever it says so.
 */
import type { PlanOutcome } from "@hearthkit/core";

/** Before this, the set may still be answering for the input it left. Measured: stable by 0.8 s on the one set tried. */
export const SIGNAL_SETTLE_MS = 1_500;
/** After this, "no signal" is the answer. */
export const SIGNAL_LOCK_MS = 4_000;

export interface PictureRead {
  hasSignal: () => Promise<boolean | undefined>;
  settleMs?: number;
  lockMs?: number;
  everyMs?: number;
  sleep?: (ms: number) => Promise<void>;
}

/** The input a plan switched the set to, when that step was verified — the only case in which a signal is asked after. */
export function switchedTo(outcome: PlanOutcome): string | undefined {
  const step = [...outcome.outcomes].reverse().find((o) => o.step.action.capabilityId === "tv.input.switch");
  if (!step || step.status !== "verified") return undefined;
  const source = (step.step.action.args as Record<string, unknown> | undefined)?.["source"];
  return typeof source === "string" ? source : "";
}

/** `false` when the set still says there is no signal at `lockMs`; `true` or `undefined` otherwise. A read that throws is "cannot say". */
export async function pictureArrived(read: PictureRead): Promise<boolean | undefined> {
  const settleMs = read.settleMs ?? SIGNAL_SETTLE_MS;
  const lockMs = Math.max(read.lockMs ?? SIGNAL_LOCK_MS, settleMs);
  const everyMs = read.everyMs ?? 300;
  const sleep = read.sleep ?? ((ms: number) => new Promise<void>((done) => setTimeout(done, ms)));
  if (settleMs > 0) await sleep(settleMs);
  for (let waited = settleMs; ; waited += everyMs) {
    let has: boolean | undefined;
    try { has = await read.hasSignal(); } catch { return undefined; }
    if (has !== false) return has;
    if (waited >= lockMs) return false;
    await sleep(everyMs);
  }
}

export function sayNoSignal(language: "en" | "zh"): string {
  return language === "zh" ? "不過那個輸入現在沒有畫面。" : "Nothing is sending a picture there, though.";
}

/** Not a step and not an outcome word: a note beside the switch's own line. */
export const NO_SIGNAL_RECORD = "the set reports no signal on that input (read after the switch; the switch itself stands)";
