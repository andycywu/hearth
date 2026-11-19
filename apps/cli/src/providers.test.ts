import { describe, expect, it } from "vitest";
import { Agent } from "@hearthkit/core";
import { createWebAdapter } from "@hearthkit/adapter-web";
import { createCecTransport, createMockCecBus, MOCK_LIVING_ROOM } from "@hearthkit/adapter-cec";
import { createScriptedClient } from "@hearthkit/llm-connectors";
import { TvUnsupportedError } from "@hearthkit/platform-api";
import { parseArgs } from "./args.js";
import { actionProviders, providerNotes } from "./providers.js";
import { assembleRoom } from "./room.js";
import { runReport } from "./report.js";
import { withTv, type TvModule } from "./tv-module.js";

const provider = (rows: ReturnType<typeof actionProviders>, action: string): string | undefined => rows.find((r) => r.action === action)?.provider;

async function agentOn(platform: ReturnType<typeof createWebAdapter>, withCec = false) {
  await platform.init();
  const room = await assembleRoom(parseArgs(["--room", "demo"]), platform, {
    persist: false,
    ...(withCec ? { transports: async () => [createCecTransport(createMockCecBus(MOCK_LIVING_ROOM))] } : {}),
  });
  const agent = new Agent({
    platform, llm: createScriptedClient(), devices: room.devices,
    ...(room.capabilities.length ? { capabilities: room.capabilities } : {}),
    ...(room.tools.length ? { tools: room.tools } : {}),
  });
  await agent.probeCapabilities();
  return agent;
}

describe("who performs each action", () => {
  it("on a box alone, everything it offers is the box's", async () => {
    const agent = await agentOn(createWebAdapter());
    const rows = actionProviders(agent.capabilities, { platform: "mock" });
    expect(provider(rows, "set the volume")).toMatch(/^this box \(/);
    expect(provider(rows, "set the volume")).not.toMatch(/not the television/);
    expect(rows.every((r) => r.available || r.provider.startsWith("nothing — "))).toBe(true);
  });

  it("on a Pi with no television module, says the volume is the box's own and not the television's", async () => {
    const agent = await agentOn(createWebAdapter());
    const rows = actionProviders(agent.capabilities, { platform: "linux" });
    expect(provider(rows, "set the volume")).toMatch(/— the box's own audio, not the television's$/);
    expect(provider(rows, "mute and unmute")).toMatch(/not the television's/);
    expect(provider(rows, "switch the input")).not.toMatch(/own audio/);
  });

  // The first report from the Pi (2026-11-19) gave both of these to the box as if it could do them to the television.
  it("does not credit the box with key presses it says it cannot make, or with the television's applications", async () => {
    const agent = await agentOn(createWebAdapter());
    const rows = actionProviders(agent.capabilities, { platform: "linux", keysAvailable: false });
    expect(rows.find((r) => r.action === "press a remote key")).toEqual({
      action: "press a remote key", provider: "nothing — key injection is not available on this box", available: false,
    });
    expect(provider(rows, "launch an application")).toMatch(/— applications installed on the box, not the television's$/);
    // A box that can press keys, or does not say, keeps them; and a module's keys are the module's whatever the box says.
    expect(provider(actionProviders(agent.capabilities, { platform: "linux", keysAvailable: true }), "press a remote key")).toMatch(/^this box/);
    const tv: TvModule = { name: "far tv", navigation: { sendKey: async () => {} } };
    expect(provider(actionProviders(agent.capabilities, { tv, platform: "linux", keysAvailable: false }), "press a remote key")).toBe("the television module (far tv)");
  });

  it("names the television module for exactly the members it supplied", async () => {
    const tv: TvModule = {
      name: "far tv @ 10.0.0.2",
      system: { getVolume: async () => 20, setVolume: async () => {} },
      display: { getLayout: async () => "fullscreen", setLayout: async () => {} },
    };
    const agent = await agentOn(withTv(createWebAdapter(), tv) as ReturnType<typeof createWebAdapter>);
    const rows = actionProviders(agent.capabilities, { tv, platform: "linux" });
    expect(provider(rows, "set the volume")).toBe("the television module (far tv @ 10.0.0.2)");
    expect(provider(rows, "read the volume")).toBe("the television module (far tv @ 10.0.0.2)");
    expect(provider(rows, "move the picture")).toBe("the television module (far tv @ 10.0.0.2)");
    // Mute was not given by the module: it is still the box's, and on a Pi that is said.
    expect(provider(rows, "mute and unmute")).toMatch(/^this box .* not the television's$/);
  });

  it("gives HDMI-CEC the power of each device it found, one row per device", async () => {
    const agent = await agentOn(createWebAdapter(), true);
    const rows = actionProviders(agent.capabilities, { platform: "linux" });
    expect(provider(rows, "turn on the ps5")).toMatch(/^HDMI-CEC/);
    expect(provider(rows, "turn off the ps5")).toMatch(/^HDMI-CEC/);
    expect(rows.filter((r) => r.action === "turn on the ps5")).toHaveLength(1);
  });

  it("says nothing performs what the probe withdrew, with the probe's reason", async () => {
    const box = createWebAdapter();
    const refusing = withTv(box, {
      system: { setInputSource: async () => { throw new TvUnsupportedError("setInputSource", "this set has no input API"); } },
    }) as ReturnType<typeof createWebAdapter>;
    const agent = await agentOn(refusing);
    agent.capabilities.withdraw("tv.input.switch", "this set has no input API");
    const rows = actionProviders(agent.capabilities, { platform: "linux" });
    expect(rows.find((r) => r.action === "switch the input")).toEqual({
      action: "switch the input", provider: "nothing — this set has no input API", available: false,
    });
  });
});

describe("providerNotes", () => {
  it("is one line per provider with what it performs, then a line for each thing nothing does", () => {
    expect(providerNotes([
      { action: "read the volume", provider: "the television module (far tv)", available: true },
      { action: "set the volume", provider: "the television module (far tv)", available: true },
      { action: "turn on the ps5", provider: "HDMI-CEC", available: true },
      { action: "launch an application", provider: "nothing — not offered on this box", available: false },
    ])).toEqual([
      "performed by the television module (far tv): read the volume, set the volume",
      "performed by HDMI-CEC: turn on the ps5",
      "performed by nothing — not offered on this box: launch an application",
    ]);
  });
});

describe("hearth report", () => {
  it("carries who performs each action in its notes", async () => {
    const tv: TvModule = { name: "far tv", system: { getVolume: async () => 20, setVolume: async () => {} } };
    const platform = withTv(createWebAdapter(), tv);
    await platform.init();
    const out: string[] = [];
    await runReport(parseArgs(["report", "--room", "empty", "--intents", "turn it down"]), platform, { out: (t) => { out.push(t); }, err: () => {} }, { tv });
    expect(out[0]).toMatch(/- performed by the television module \(far tv\): read the volume, set the volume/);
    expect(out[0]).toMatch(/- performed by this box \(/);
  });
});
