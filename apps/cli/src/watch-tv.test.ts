import { describe, expect, it } from "vitest";
import { sayTo, simRoom } from "./sim-scenarios.js";
import type { SimFaults, SimState } from "./sim-tv.js";
import { watchAsked } from "./watch-tv.js";

/** A household whose television comes in on HDMI 1, and one sentence said to a set in some state. */
const HOME = { watchSource: "hdmi1" };
const said = async (sentence: string, start: Partial<SimState> = {}, faults: SimFaults = {}) => {
  const { agent, sim } = await simRoom({ start });
  sim.arm(faults);
  return sayTo(agent, sim, sentence, HOME);
};

describe("the sentences of someone whose television has stopped being a television", () => {
  it("takes asking to watch, in the words people use", () => {
    for (const s of ["我要看電視", "我想看電視", "看電視", "要看第四台", "回到電視", "切回電視", "小爐我要看電視。", "I want to watch TV", "watch tv", "Watch the television, please.", "back to the tv"]) {
      expect(watchAsked(s), s).toBe("watch");
    }
  });

  it("takes saying it is not working — which names no input, no volume and no fault", () => {
    for (const s of ["電視不能看了", "電視壞了", "電視又壞掉了", "電視怎麼了", "電視沒有畫面", "電視沒畫面了", "電視沒有聲音", "電視黑黑的", "沒有畫面", "怎麼沒聲音了", "看不到電視了",
      "the tv is not working", "The TV is broken.", "the tv isn't working", "there's no picture", "no sound", "what's wrong with the tv"]) {
      expect(watchAsked(s), s).toBe("broken");
    }
  });

  it("is not every sentence about a television", () => {
    for (const s of ["關電視", "打開電視", "電視", "我要看 netflix", "我要看電視上的新聞然後幫我訂披薩", "電視多少錢", "音量大一點", "watch netflix", "is the tv on", "turn on the tv"]) {
      expect(watchAsked(s), s).toBeUndefined();
    }
  });
});

describe("put the set back where television comes from, and say what was wrong", () => {
  it("a wrong key left it on another input", async () => {
    const run = await said("我要看電視", { input: "hdmi3" });
    expect(run.record).toEqual(["tv.input.switch(source=hdmi1) — verified · wanted tv.input = hdmi1 · read hdmi1"]);
    expect(run.reply).toBe("電視剛才在 HDMI 3，已經切回 HDMI 1。現在有畫面了。");
    expect(run.state.input).toBe("hdmi1");
    expect((await said("the tv is not working", { input: "hdmi3" })).reply).toBe("It was on HDMI 3; it is back on HDMI 1. A picture is coming in now.");
  });

  it("it was muted, or turned down to nothing — the same complaint, two causes, each named", async () => {
    const muted = await said("電視沒有聲音", { muted: true });
    expect(muted.reply).toBe("電視本來是靜音，聲音已經打開。");
    expect(muted.state.muted).toBe(false);

    const silent = await said("電視沒聲音了", { volume: 0 });
    expect(silent.reply).toBe("音量本來只有 0，已經調到 15。");
    expect(silent.record).toEqual(["tv.audio.set_volume(level=15) — verified · wanted tv.volume = 15 ±8 · read 15"]);
    expect(silent.state.volume).toBe(15);
  });

  it("several things at once are each done, read back and said", async () => {
    const run = await said("小爐電視不能看了", { input: "hdmi2", muted: true, volume: 2 });
    expect(run.statuses).toEqual(["verified", "verified", "verified"]);
    expect(run.reply).toBe("電視剛才在 HDMI 2，已經切回 HDMI 1。電視本來是靜音，聲音已經打開。音量本來只有 2，已經調到 15。現在有畫面了。");
    expect(run.state).toMatchObject({ input: "hdmi1", muted: false, volume: 15 });
  });

  it("nothing was wrong as far as the box can read: it says what it read, sends nothing, and points at the box it cannot see", async () => {
    const run = await said("電視壞了");
    expect(run.reply).toBe("我這邊看起來電視沒有問題：在 HDMI 1、沒有靜音、音量 30、有畫面進來。如果還是看不到，請看看機上盒。");
    expect(run.sent.filter((c) => c.startsWith("set"))).toEqual([]);
    expect(run.record).toEqual([]);
  });

  it("the set is right and the set-top box is off: said as that, with the one thing a person can do", async () => {
    const back = await said("我想看電視", { input: "hdmi3" }, { noSignal: ["hdmi1"] });
    expect(back.reply).toBe("電視剛才在 HDMI 3，已經切回 HDMI 1。不過 HDMI 1 現在沒有畫面進來，可能是機上盒沒有開。請看看機上盒的燈有沒有亮。");
    expect(back.statuses).toEqual(["verified"]);

    const there = await said("沒有畫面", { signal: false }, { noSignal: ["hdmi1"] });
    expect(there.reply).toBe("電視開在 HDMI 1，這邊沒有錯，可是 HDMI 1 現在沒有畫面進來，可能是機上盒沒有開。請看看機上盒的燈有沒有亮。");
    expect(there.record).toEqual(["the set reports no signal on that input (nothing was switched)"]);
    expect((await said("no picture", { signal: false }, { noSignal: ["hdmi1"] })).reply)
      .toBe("The television is on HDMI 1, which is right, but nothing is coming in there — the set-top box may be off. Have a look at whether its light is on.");
  });

  it("a set that cannot say whether a picture is coming in is not said to have one", async () => {
    const run = await said("電視壞了", {}, { blindToSignal: true });
    expect(run.reply).toBe("我這邊看起來電視沒有問題：在 HDMI 1、沒有靜音、音量 30。如果還是看不到，請看看機上盒。");
    expect((await said("我要看電視", { input: "hdmi3" }, { blindToSignal: true })).reply).toBe("電視剛才在 HDMI 3，已經切回 HDMI 1。");
  });

  it("a switch the set did not make is said as a failure, in a sentence, and offers to try again", async () => {
    const run = await said("我要看電視", { input: "hdmi3" }, { ackOnly: ["setInputSource"] });
    expect(run.statuses).toEqual(["failed"]);
    expect(run.reply).toBe("我想把電視切回 HDMI 1，可是沒有成功。要再試一次嗎？");
    expect(run.record[0]).toMatch(/failed \(read back tv\.input = hdmi3, wanted tv\.input = hdmi1\)/);
    expect((await said("watch tv", { input: "hdmi3" }, { ackOnly: ["setInputSource"] })).reply).toBe("I tried to put it back on HDMI 1 and it didn't work. Shall I try again?");
  });

  it("a household that has not said where television comes from is left as it was", async () => {
    const { agent, sim } = await simRoom({ start: { input: "hdmi3" } });
    const run = await sayTo(agent, sim, "我要看電視");
    expect(run.sent.filter((c) => c.startsWith("set"))).toEqual([]);
    expect(run.state.input).toBe("hdmi3");
  });
});
