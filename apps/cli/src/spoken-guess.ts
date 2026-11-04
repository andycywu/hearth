/**
 * Do not act on a guess at what was said.
 *
 * Found replaying recorded commands into the Pi (2026-11-04): the on-box recogniser heard "小爐小爐，音量調到二十" as "小音量", and
 * the model set the volume to 10 and answered as if that had been asked. A mishearing is the recogniser's; acting on it is
 * ours. So a sentence that came from a microphone may change the room only when something vouches for the words:
 *
 *  - a local skill matched it ("小聲一點", "switch to HDMI 3") — those patterns are narrow enough that matching one is
 *    itself evidence of a clear sentence; or
 *  - the recogniser reported a confidence at or above the bar. The on-box recogniser reports none, so for now that is
 *    a hosted recogniser's to give.
 *
 * Otherwise a step that changes something is refused with the words that were heard, and the answer asks for them again.
 * Reading — "what's the volume?" — is never refused: a wrong reading costs a sentence, a wrong action costs the room.
 * Typed commands are not touched: a keyboard does not mishear.
 */
import { matchSkill, type Capability, type PolicyRule } from "@hearthkit/core";

export interface Utterance {
  /** The words, as they will be acted on. */
  text: string;
  /** 0..1 from the recogniser, when it reports one. */
  confidence?: number | undefined;
}

/** Default bar for a recogniser's confidence. A guess until a hosted recogniser's numbers are measured against real speech. */
export const MIN_SPOKEN_CONFIDENCE = 0.8;

/** A capability that leaves the room different: it declares an effect, or is risky enough to have been marked so. */
export function changesState(capability: Capability): boolean {
  return (capability.sideEffects?.length ?? 0) > 0 || capability.riskLevel !== "low";
}

/** Why an utterance is clear enough to act on, or undefined when nothing vouches for it. */
export function vouchedFor(u: Utterance, minConfidence = MIN_SPOKEN_CONFIDENCE): "skill" | "confidence" | undefined {
  if (matchSkill(u.text)) return "skill";
  if (u.confidence !== undefined && u.confidence >= minConfidence) return "confidence";
  return undefined;
}

/**
 * The policy rule. `current` answers the spoken utterance this turn is about, or undefined for a typed one — the host
 * sets it when a turn starts and clears it when the turn ends.
 */
export function spokenGuessRule(current: () => Utterance | undefined, minConfidence = MIN_SPOKEN_CONFIDENCE): PolicyRule {
  return {
    id: "spoken-guess",
    decide: (req) => {
      const u = current();
      if (!u || !changesState(req.capability) || vouchedFor(u, minConfidence)) return undefined;
      return {
        effect: "deny",
        rule: "spoken-guess",
        reason:
          `Not done: the microphone's words were "${u.text}", which is not clear enough to act on. ` +
          "Nothing was changed. Say what was heard and ask the person to say it again, in their language.",
      };
    },
  };
}
