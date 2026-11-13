import { describe, expect, it } from "vitest";
import { Agent, type PlanOutcome, type StepOutcome, type StepStatus } from "@hearthkit/core";
import { createWebAdapter } from "@hearthkit/adapter-web";
import { createScriptedClient } from "@hearthkit/llm-connectors";
import { replyLanguage, sayOutcome } from "./say-outcome.js";
import { answerTurn } from "./voice-loop.js";

function step(capabilityId: string, args: Record<string, unknown>, status: StepStatus, more: Partial<StepOutcome> = {}): StepOutcome {
  return {
    step: { id: "s", action: { capabilityId, args }, expectedResult: [{ path: "x", equals: 1 }] } as unknown as StepOutcome["step"],
    status, attempts: status === "satisfied" || status === "denied" ? 0 : 1, ...more,
  };
}

function outcome(...outcomes: StepOutcome[]): PlanOutcome {
  return {
    plan: { id: "p", goal: { id: "g", desiredState: [] }, steps: outcomes.map((o) => o.step), createdAt: 0 } as unknown as PlanOutcome["plan"],
    outcomes, achieved: true, unmet: [],
  };
}

describe("replyLanguage", () => {
  it("is Chinese for a sentence with Chinese in it, English otherwise", () => {
    expect(replyLanguage("volume up")).toBe("en");
    expect(replyLanguage("音量大一點")).toBe("zh");
    expect(replyLanguage("切到 HDMI 3")).toBe("zh");
  });
});

describe("sayOutcome: a finished step is said as finished", () => {
  it("says what is now true, not the name of a function", () => {
    const volume = outcome(step("tv.audio.set_volume", { level: 45 }, "verified", { expected: "tv.volume = 45 ±8", actual: "45" }));
    expect(sayOutcome(volume, "en")).toBe("The volume is now 45.");
    expect(sayOutcome(volume, "zh")).toBe("音量已調到 45。");
    expect(sayOutcome(outcome(step("tv.input.switch", { source: "hdmi3" }, "verified")), "en")).toBe("Switched to HDMI 3.");
    expect(sayOutcome(outcome(step("tv.input.switch", { source: "hdmi3" }, "verified")), "zh")).toBe("已切換到 HDMI 3。");
    expect(sayOutcome(outcome(step("tv.audio.set_mute", { mute: true }, "verified")), "zh")).toBe("已靜音。");
    expect(sayOutcome(outcome(step("tv.audio.set_mute", { mute: false }, "verified")), "en")).toBe("Unmuted.");
    expect(sayOutcome(outcome(step("tv.display.set_layout", { layout: "panel" }, "verified")), "zh")).toBe("畫面已切換為縮小畫面。");
    expect(sayOutcome(outcome(step("tv.power.off", {}, "verified")), "en")).toBe("The TV is off.");
    expect(sayOutcome(outcome(step("ps5.power.on", {}, "verified")), "en")).toBe("The ps5 is on.");
    expect(sayOutcome(outcome(step("tv.power.on", {}, "verified")), "zh")).toBe("電視已開啟。");
  });

  it("says the number the set read back, when that is not the number that was asked for", () => {
    // Android maps 0-100 onto 15 steps: asked for 23, landed on 20, and 20 is what is true.
    const quantised = outcome(step("tv.audio.set_volume", { level: 23 }, "verified", { expected: "tv.volume = 23 ±8", actual: "20" }));
    expect(sayOutcome(quantised, "en")).toBe("The volume is now 20.");
  });

  it("several steps are several sentences, in order", () => {
    const both = outcome(step("ps5.power.on", {}, "verified"), step("tv.input.switch", { source: "hdmi2" }, "verified"));
    expect(sayOutcome(both, "en")).toBe("The ps5 is on. Switched to HDMI 2.");
  });

  it("says it was already so, rather than claiming to have done it", () => {
    expect(sayOutcome(outcome(step("tv.audio.set_mute", { mute: true }, "satisfied")), "en")).toBe("It's already muted.");
    expect(sayOutcome(outcome(step("tv.input.switch", { source: "hdmi4" }, "satisfied")), "zh")).toBe("已經在 HDMI 4 了。");
    const nothing: PlanOutcome = { ...outcome(), unmet: [] };
    expect(sayOutcome(nothing, "en")).toBe("It's already how you wanted it.");
    expect(sayOutcome(nothing, "zh")).toBe("已經是您要的狀態了。");
  });
});

describe("sayOutcome: what was not verified is never said as done", () => {
  it("unverified is sent and not confirmed", () => {
    const sent = outcome(step("tv.display.set_layout", { layout: "panel" }, "unverified", { detail: "nothing here can read it back" }));
    expect(sayOutcome(sent, "en")).toBe("I sent the command to change the picture to a smaller panel, but nothing here can confirm it.");
    expect(sayOutcome(sent, "zh")).toBe("已送出指令：把畫面切換為縮小畫面，但這裡無法確認是否完成。");
    expect(sayOutcome(sent, "en")).not.toMatch(/now|Done/);
  });

  it("a failure names what was tried, gives the reason, and asks before trying again", () => {
    const failed = { ...outcome(step("tv.audio.set_volume", { level: 45 }, "failed", { detail: "the television did not answer setVolume within 6000 ms" })), achieved: false };
    expect(sayOutcome(failed, "en")).toBe("I couldn't set the volume to 45: the television did not answer setVolume within 6000 ms. Shall I try again?");
    expect(sayOutcome(failed, "zh")).toBe("無法把音量調到 45：the television did not answer setVolume within 6000 ms。要再試一次嗎？");
  });

  it("a denial keeps its reason, and an unsupported step says this device cannot", () => {
    expect(sayOutcome(outcome(step("tv.input.switch", { source: "hdmi3" }, "denied", { detail: "Declined." })), "en")).toBe("I didn't switch to HDMI 3: Declined.");
    expect(sayOutcome(outcome(step("tv.app.launch", { appId: "netflix" }, "unsupported", { detail: "no provider can launch applications" })), "en"))
      .toBe("I can't open netflix here: no provider can launch applications.");
  });

  it("a capability with no sentence of its own falls back to its exact name, not to something vaguer", () => {
    expect(sayOutcome(outcome(step("lamp.colour.set", { hue: 20 }, "verified")), "en")).toBe("Done: lamp.colour.set(hue=20).");
    expect(sayOutcome(outcome(step("lamp.colour.set", { hue: 20 }, "failed", { detail: "no bridge" })), "zh")).toBe("無法lamp.colour.set(hue=20)：no bridge。要再試一次嗎？");
  });

  it("a blocked goal is said in the skill's own words", () => {
    expect(sayOutcome({ ...outcome(), blocked: "I can't tell how loud it is right now." }, "zh")).toBe("I can't tell how loud it is right now.");
  });
});

describe("a turn, on the in-memory television", () => {
  async function room() {
    const platform = createWebAdapter();
    await platform.init();
    await platform.system.setVolume(40);
    const agent = new Agent({ platform, llm: createScriptedClient(), confirm: async () => true });
    await agent.probeCapabilities();
    return { platform, agent };
  }

  it("replies in the language that was spoken, and keeps the exact record beside it", async () => {
    const { agent } = await room();
    const en = await answerTurn(agent, "volume up");
    expect(en.text).toBe("The volume is now 50.");
    expect(en.record).toEqual([expect.stringMatching(/^tv\.audio\.set_volume\(level=50\) — verified/)]);
    const zh = await answerTurn(agent, "音量小一點");
    expect(zh.text).toBe("音量已調到 40。");
    expect(zh.record).toHaveLength(1);
  });

  it("a language the host names wins over the look of the words", async () => {
    const { agent } = await room();
    expect((await answerTurn(agent, "volume up", { language: "zh" })).text).toBe("音量已調到 50。");
  });
});
