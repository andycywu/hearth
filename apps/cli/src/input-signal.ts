/**
 * A switch to a port with nothing plugged into it.
 *
 * The switch is `verified` — the set is on that input, and reads so — and the screen is black. The simulated
 * television pinned that as a limit on 2026-12-01: nothing in the HAL read whether a port had a signal. Now a set
 * may say (`SystemControl.hasSignal`, optional), and when it says there is none the reply adds so. The outcome word
 * does not change: the input did switch, and that is what was asked and what was read back.
 *
 * A source takes a moment to lock after a switch, and a read made at once reports the moment before — the lesson of
 * CEC standby and of the first application launch. So "no signal" is believed only when it is still the answer after
 * `settleMs`; a signal, or a set that cannot say, ends the wait at once.
 */
import type { PlanOutcome } from "@hearthkit/core";

export const SIGNAL_SETTLE_MS = 3_000;

export interface PictureRead {
  hasSignal: () => Promise<boolean | undefined>;
  settleMs?: number;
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

/** `false` when the set still says there is no signal after the wait; `true` or `undefined` otherwise. A read that throws is "cannot say". */
export async function pictureArrived(read: PictureRead): Promise<boolean | undefined> {
  const settleMs = read.settleMs ?? SIGNAL_SETTLE_MS;
  const everyMs = read.everyMs ?? 300;
  const sleep = read.sleep ?? ((ms: number) => new Promise<void>((done) => setTimeout(done, ms)));
  for (let waited = 0; ; waited += everyMs) {
    let has: boolean | undefined;
    try { has = await read.hasSignal(); } catch { return undefined; }
    if (has !== false) return has;
    if (waited >= settleMs) return false;
    await sleep(everyMs);
  }
}

export function sayNoSignal(language: "en" | "zh"): string {
  return language === "zh" ? "不過那個輸入現在沒有畫面。" : "Nothing is sending a picture there, though.";
}

/** Not a step and not an outcome word: a note beside the switch's own line. */
export const NO_SIGNAL_RECORD = "· the set reports no signal on that input (read after the switch; the switch itself stands)";
