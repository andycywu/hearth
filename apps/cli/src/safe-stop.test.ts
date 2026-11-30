import { describe, expect, it } from "vitest";
import { Agent, type CompletionResult, type LlmClient } from "@hearthkit/core";
import { createWebAdapter } from "@hearthkit/adapter-web";
import { createCecTransport, createMockCecBus, MOCK_LIVING_ROOM } from "@hearthkit/adapter-cec";
import { createScriptedClient } from "@hearthkit/llm-connectors";
import { parseArgs } from "./args.js";
import { assembleRoom } from "./room.js";
import { answerTurn } from "./voice-loop.js";

/**
 * Stopping in the middle of a turn.
 *
 * "Play ps5" is two steps on this room — wake the console over CEC, then switch the television to its input. The
 * stop arrives while the first is being reported, which is the moment a person's Ctrl-C lands in practice: something
 * has been sent, and something else is about to be.
 */
async function livingRoom(llm: LlmClient = createScriptedClient()) {
  const platform = createWebAdapter();
  await platform.init();
  await platform.system.setInputSource("hdmi1");
  const room = await assembleRoom(parseArgs(["--room", "demo"]), platform, {
    persist: false,
    transports: async () => [createCecTransport(createMockCecBus(MOCK_LIVING_ROOM))],
  });
  const agent = new Agent({
    platform, llm, devices: room.devices, capabilities: room.capabilities, tools: room.tools,
    confirm: async () => true,
  });
  await agent.probeCapabilities();
  return { platform, agent };
}

describe("a turn that is told to stop", () => {
  it("unstopped, the plan has two steps and both run — so the test below is stopping something real", async () => {
    const { platform, agent } = await livingRoom();
    const turn = await answerTurn(agent, "play ps5");
    expect(turn.record).toHaveLength(2);
    expect(turn.stopped).toBeUndefined();
    expect(await platform.system.getInputSource()).toBe("hdmi2");
  });

  it("finishes and reads back the step already sent, starts no other, and says how many were left", async () => {
    const { platform, agent } = await livingRoom();
    const stop = new AbortController();
    agent.events.on("plan:step", () => { stop.abort(); });       // the stop lands as the first step is reported
    const turn = await answerTurn(agent, "play ps5", { signal: stop.signal });
    expect(turn.record).toEqual([expect.stringMatching(/^ps5\.power\.on — verified/)]);
    expect(turn.text).toBe("The ps5 is on. Stopped: 1 more step was not started.");
    expect(turn.stopped).toBe(true);
    expect(turn.retry).toBe(false);                                // a stop is not a failure to be offered again
    expect(await platform.system.getInputSource()).toBe("hdmi1");  // the television was not touched
  });

  it("says so in Chinese to someone who asked in Chinese", async () => {
    const { agent } = await livingRoom();
    const stop = new AbortController();
    agent.events.on("plan:step", () => { stop.abort(); });
    const turn = await answerTurn(agent, "打 ps5", { signal: stop.signal });
    expect(turn.text).toBe("ps5 已開啟。已停止，還有 1 個步驟沒有執行。");
  });

  it("stopped before anything was sent, sends nothing", async () => {
    const { platform, agent } = await livingRoom();
    const stop = new AbortController();
    stop.abort();
    const turn = await answerTurn(agent, "play ps5", { signal: stop.signal });
    expect(turn.record).toEqual([]);
    expect(turn.text).toBe("Stopped: 2 more steps were not started.");
    expect(await platform.system.getInputSource()).toBe("hdmi1");
  });

  it("a conversation that is stopped is abandoned, not answered", async () => {
    const never: LlmClient = { id: "slow", complete: () => new Promise<CompletionResult>(() => {}) };
    const { agent } = await livingRoom(never);
    const stop = new AbortController();
    const turn = answerTurn(agent, "what is on tonight?", { signal: stop.signal });
    setTimeout(() => stop.abort(), 20);
    await expect(turn).rejects.toThrow();
  });
});
