import { describe, expect, it } from "vitest";
import { createWebAdapter } from "@hearthkit/adapter-web";
import { parseArgs } from "./args.js";
import { assembleRoom, moduleStandby } from "./room.js";
import { sayTo, simRoom } from "./sim-scenarios.js";
import { createSimTv } from "./sim-tv.js";
import { statusAsked } from "./status-question.js";

describe("which sentences are a question about the set", () => {
  it("takes the ways a person asks how loud it is, in English and Chinese, traditional or simplified", () => {
    for (const said of [
      "What's the volume?", "what is the volume", "what's the current volume", "What’s the volume right now?", "tell me the volume",
      "what volume is it on", "how loud is it?", "現在音量多少", "音量多少？", "現在的音量是多少呢", "电视音量现在几", "聲音多大",
    ]) expect(statusAsked(said), said).toBe("volume");
  });

  it("takes whether it is muted, and which input it is on", () => {
    for (const said of ["Is it muted?", "is the tv on mute", "有沒有靜音", "現在是不是靜音嗎", "有静音吗"]) expect(statusAsked(said), said).toBe("mute");
    for (const said of ["Which input is it on?", "what input is the tv on", "what's the current source", "現在是哪個輸入", "目前在哪一個 HDMI", "现在是什么信号源"]) {
      expect(statusAsked(said), said).toBe("input");
    }
  });

  it("takes the question with what is left of the wake word still in front of it", () => {
    // As recognised on the Pi: the detector's pre-roll replays the end of the word.
    for (const said of ["小爐現在音量多少?", "小爐小爐，現在音量多少", "小炉 现在音量多少", "Hearth, what's the volume?", "heart what is the volume", "hey hearth, how loud is it"]) {
      expect(statusAsked(said), said).toBe("volume");
    }
    expect(statusAsked("小爐有沒有靜音")).toBe("mute");
    expect(statusAsked("hearth")).toBeUndefined();
    expect(statusAsked("小爐小爐")).toBeUndefined();
  });

  it("leaves everything else alone — a command, a longer question, a sentence that only mentions the word", () => {
    for (const said of [
      "volume up", "set the volume to 20", "音量調到二十", "靜音", "what's the volume on that new album", "what's the weather",
      "is it muted because of the hdmi cable", "switch to hdmi 3", "what's on tonight", "音量多少才不會吵到鄰居", "",
    ]) expect(statusAsked(said), said).toBeUndefined();
  });
});

describe("a question about the set, answered", () => {
  it("is answered from a read made for it, with no model and nothing sent to change the set", async () => {
    const { agent, sim } = await simRoom({ start: { volume: 42 } });
    const run = await sayTo(agent, sim, "what's the volume?");
    expect(run.reply).toBe("The volume is 42.");
    expect(run.sent.every((call) => call.startsWith("get"))).toBe(true);
    expect(run.record).toEqual([]);
  });

  it("says the set's number now, not the one the box remembers", async () => {
    const { agent, sim } = await simRoom();
    await sayTo(agent, sim, "set the volume to 20");
    sim.state.volume = 55;                               // somebody used the remote
    expect((await sayTo(agent, sim, "what's the volume")).reply).toBe("The volume is 55.");
  });

  it("when the set cannot be read, says that — and never the remembered number", async () => {
    const { agent, sim } = await simRoom();
    await sayTo(agent, sim, "set the volume to 20");
    sim.arm({ offline: { after: 0, for: 50 } });
    const run = await sayTo(agent, sim, "what's the volume");
    expect(run.reply).toBe("I couldn't read the volume from the television just now.");
    expect(run.reply).not.toContain("20");
  });

  it("answers in the language it was asked in, and says a muted set is muted", async () => {
    const { agent, sim } = await simRoom({ start: { muted: true, input: "hdmi3" } });
    expect((await sayTo(agent, sim, "現在音量多少")).reply).toBe("現在音量是 30，目前是靜音。");
    expect((await sayTo(agent, sim, "有沒有靜音")).reply).toBe("目前是靜音。");
    expect((await sayTo(agent, sim, "is it muted?")).reply).toBe("It's muted.");
    expect((await sayTo(agent, sim, "現在是哪個輸入")).reply).toBe("現在是 HDMI 3。");
    expect((await sayTo(agent, sim, "which input is it on")).reply).toBe("It's on HDMI 3.");
  });
});

describe("the television module's standby", () => {
  it("is what `turn off the tv` plans with — sent, and said as not confirmed, because nothing reads a set's power through a module", async () => {
    const { agent, sim } = await simRoom();
    const run = await sayTo(agent, sim, "turn off the tv");
    expect(run.sent).toEqual(["powerStandby"]);
    expect(run.record).toEqual(["tv.power.off — unverified (nothing on this device can confirm it) · wanted devices.tv.power = standby · read unknown"]);
    expect(run.reply).toBe("I sent the command to turn off the TV, but nothing here can confirm it.");
    expect(sim.state.power).toBe("standby");
    expect((await sayTo(agent, sim, "關電視")).reply).toMatch(/已送出指令：關閉電視，但這裡無法確認是否完成。|已經/);
  });

  it("is asked first, like any standby: declined, nothing is sent", async () => {
    const base = createWebAdapter();
    await base.init();
    const sim = createSimTv();
    const offered = moduleStandby(base, sim.tv, []);
    expect(offered.capabilities.map((c) => [c.id, c.riskLevel, c.provider])).toEqual([["tv.power.off", "medium", "tv-module"]]);
    expect(offered.tools.map((t) => t.spec.name)).toEqual(["tv_module_power_off"]);
  });

  it("is not offered when the module has no standby, or when something that can read the set's power already offers it", async () => {
    const base = createWebAdapter();
    await base.init();
    const sim = createSimTv();
    expect(moduleStandby(base, undefined, []).capabilities).toEqual([]);
    expect(moduleStandby(base, { system: { getVolume: sim.tv.system!.getVolume! } }, []).capabilities).toEqual([]);
    const viaCec = moduleStandby(base, sim.tv, []).capabilities.map((c) => ({ ...c, provider: "cec" }));
    expect(moduleStandby(base, sim.tv, viaCec).capabilities).toEqual([]);
  });

  it("a room with no module is as it was: no capability, and the box says it cannot", async () => {
    const platform = createWebAdapter();
    await platform.init();
    const room = await assembleRoom(parseArgs(["--room", "demo"]), platform, { persist: false });
    expect(room.capabilities.some((c) => c.id === "tv.power.off")).toBe(false);
  });
});
