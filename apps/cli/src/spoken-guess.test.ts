import { describe, expect, it } from "vitest";
import { Agent, type CompletionResult, type LlmClient } from "@hearthkit/core";
import { createWebAdapter } from "@hearthkit/adapter-web";
import { spokenGuessRule, vouchedFor, type Utterance } from "./spoken-guess.js";
import { answer } from "./voice-loop.js";

/** A model that, whatever it was told, calls one tool and then reports what came back — the confident guesser. */
function guesser(name: string, args: Record<string, unknown>): LlmClient {
  return {
    id: "guesser",
    async complete(req): Promise<CompletionResult> {
      const result = req.messages.find((m) => m.role === "tool");
      if (!result) return { wantsToolCalls: true, message: { role: "assistant", content: "", toolCalls: [{ id: "c1", name, args }] } };
      return { wantsToolCalls: false, message: { role: "assistant", content: result.content } };
    },
  };
}

async function room(llm: LlmClient) {
  const platform = createWebAdapter();
  await platform.system.setVolume(23);
  let now: Utterance | undefined;
  const agent = new Agent({ platform, llm, unattended: true });
  agent.policy.add(spokenGuessRule(() => now));
  return { platform, agent, say: (text: string, confidence?: number) => { now = { text, ...(confidence !== undefined ? { confidence } : {}) }; } };
}

describe("a spoken sentence nothing vouches for", () => {
  it("changes nothing — the mishearing that set the volume to 10 (2026-11-04)", async () => {
    const r = await room(guesser("set_volume", { level: 10 }));
    r.say("小音量");
    const reply = await answer(r.agent, "小音量");
    expect(await r.platform.system.getVolume()).toBe(23);
    expect(reply).toMatch(/小音量/);
  });

  it("is still read from: a question costs nothing when it is misheard", async () => {
    const r = await room(guesser("get_volume", {}));
    r.say("音量多少啊亮");
    expect(await answer(r.agent, "音量多少啊亮")).toMatch(/23/);
  });

  it("acts when a local skill matched the words", async () => {
    const r = await room(guesser("set_volume", { level: 10 }));
    r.say("小聲一點");
    await answer(r.agent, "小聲一點");
    expect(await r.platform.system.getVolume()).toBeLessThan(23);
  });

  it("acts when the recogniser vouched for the words, and not below the bar", async () => {
    const sure = await room(guesser("set_volume", { level: 20 }));
    // A sentence no local skill knows, so only the recogniser's confidence can vouch for it. ("音量調到二十" was
    // this test's sentence until 2026-11-12, when it became a skill of its own — see the last assertion.)
    sure.say("幫我弄成二十", 0.93);
    await answer(sure.agent, "幫我弄成二十");
    expect(await sure.platform.system.getVolume()).toBe(20);

    const unsure = await room(guesser("set_volume", { level: 20 }));
    unsure.say("幫我弄成二十", 0.41);
    await answer(unsure.agent, "幫我弄成二十");
    expect(await unsure.platform.system.getVolume()).toBe(23);
    // The named-volume sentence is vouched for by its pattern whatever the confidence.
    expect(vouchedFor({ text: "音量調到二十", confidence: 0.41 })).toBe("skill");
  });

  it("leaves typed commands alone: a keyboard does not mishear", async () => {
    const r = await room(guesser("set_volume", { level: 10 }));
    await answer(r.agent, "小音量");
    expect(await r.platform.system.getVolume()).toBe(10);
  });
});

describe("vouchedFor", () => {
  it("names what vouched", () => {
    expect(vouchedFor({ text: "turn it down" })).toBe("skill");
    expect(vouchedFor({ text: "把字幕打開", confidence: 0.9 })).toBe("confidence");
    expect(vouchedFor({ text: "把畫面縮小" })).toBe("skill");
    expect(vouchedFor({ text: "小面梭AS" })).toBeUndefined();
  });
});
