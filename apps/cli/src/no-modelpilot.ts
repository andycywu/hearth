/**
 * The model client a box has when it has no ModelPilot.
 *
 * Hearth talks to ModelPilot and to nothing else (2026-11-10): conversation, planning, recognition and speech all go
 * to the router, which chooses the provider and holds the providers' keys. Until that day a box with no credential
 * fell back to the offline scripted brain, a keyword matcher that *looked* like a model and answered a handful of
 * commands. That fallback is gone from the product: the local skills still act — "turn it down", "mute", the
 * television's power over CEC are planned and verified on the box without any model — and anything that would have
 * needed one is answered with the fact, not with a guess.
 *
 * Nothing here reaches the network. The id is what the status line and the trajectory record show, so a turn that
 * was answered this way is never mistaken for one a model answered.
 */
import type { CompletionRequest, CompletionResult, LlmClient } from "@hearthkit/core";

export const NO_MODELPILOT_ID = "no-modelpilot";

/** What the person hears when no ModelPilot is configured and the sentence was not a local skill. */
export const NO_MODELPILOT_REPLY =
  "I can change the volume, mute, and the television's power on my own, but nothing is configured to answer that: " +
  "set a ModelPilot key in ~/.config/hearth/env and run `hearth setup --modelpilot official`.";

export function createNoModelPilotClient(reply: string = NO_MODELPILOT_REPLY): LlmClient {
  const result = (): CompletionResult => ({
    message: { role: "assistant", content: reply },
    wantsToolCalls: false,
  });
  return {
    id: NO_MODELPILOT_ID,
    async complete(_req: CompletionRequest): Promise<CompletionResult> {
      return result();
    },
  };
}
