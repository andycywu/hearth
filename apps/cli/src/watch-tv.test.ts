import { describe, expect, it } from "vitest";
import { sayTo, simRoom } from "./sim-scenarios.js";
import type { SimFaults, SimState } from "./sim-tv.js";
import { rememberAsked, watchAsked } from "./watch-tv.js";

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

  it("a mute flag that reads true once and false a moment later is not a muted set: nothing is sent and nothing is said about it", async () => {
    // One wrong read. (The real set's mute after an application starts lasts longer than this covers; see watch-tv.ts.)
    const run = await said("我要看電視", { input: "hdmi3" }, { lieOnce: { getMute: true } });
    expect(run.sent.filter((c) => c.startsWith("setMute"))).toEqual([]);
    expect(run.reply).toBe("電視剛才在 HDMI 3，已經切回 HDMI 1。現在有畫面了。");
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

describe("telling the box where television comes from, by showing it", () => {
  it("takes the sentence of whoever is setting it up", () => {
    for (const s of ["記住這是看電視的地方", "記住現在這個是看電視的", "請幫我記住這裡是看電視的地方", "以後看電視就是這裡", "小爐，記住這是看電視的地方。",
      "Remember this is where we watch TV", "remember this input is the tv", "this is the tv input"]) {
      expect(rememberAsked(s), s).toBe(true);
    }
    for (const s of ["記住", "我要看電視", "記住我喜歡看電視", "remember to watch tv", "this is the tv"]) expect(rememberAsked(s), s).toBe(false);
  });

  it("reads the input from the set and saves that — nobody has to know it is HDMI 2", async () => {
    const saved: string[] = [];
    const home: { watchSource?: string; rememberWatchSource: (s: string) => Promise<void> } = { rememberWatchSource: async (s) => { saved.push(s); home.watchSource = s; } };
    const { agent, sim } = await simRoom({ start: { input: "hdmi2" } });
    const told = await sayTo(agent, sim, "記住這是看電視的地方", home);
    expect(saved).toEqual(["hdmi2"]);
    expect(told.reply).toBe("記住了：看電視是 HDMI 2。以後說「我要看電視」或「電視不能看了」，我就把電視轉回這裡。");
    expect(told.sent).toEqual(["getInputSource"]);

    // And from then on the parent's sentence has somewhere to go back to.
    await sayTo(agent, sim, "switch to hdmi 4", home);
    expect((await sayTo(agent, sim, "電視不能看了", home)).reply).toBe("電視剛才在 HDMI 4，已經切回 HDMI 2。現在有畫面了。");
  });

  it("remembers nothing when the set cannot be read", async () => {
    const saved: string[] = [];
    const { agent, sim } = await simRoom();
    // The box read HDMI 1 a moment ago and still believes it. The read that matters is this one, and it fails.
    sim.arm({ fail: { getInputSource: "no route" } });
    const told = await sayTo(agent, sim, "remember this is where we watch TV", { rememberWatchSource: async (s) => { saved.push(s); } });
    expect(saved).toEqual([]);
    expect(told.reply).toBe("I couldn't read which input the television is on, so I remembered nothing. Ask me again in a moment.");
  });

  it("a write that fails is said, and nothing is claimed", async () => {
    const { agent, sim } = await simRoom();
    const told = await sayTo(agent, sim, "記住這是看電視的地方", { rememberWatchSource: async () => { throw new Error("disk full"); } });
    expect(told.reply).toBe("我沒有辦法把它記下來。");
    expect(told.record).toEqual(["watch source not saved: disk full"]);
  });

  it("asked to watch before anyone has said: it says how to tell it, in one step, and touches nothing", async () => {
    const { agent, sim } = await simRoom({ start: { input: "hdmi3" } });
    const run = await sayTo(agent, sim, "我要看電視", { rememberWatchSource: async () => {} });
    expect(run.reply).toBe("我還不知道這個家的電視節目是從哪裡來的。請先把電視轉到平常看電視的畫面，然後跟我說「記住這是看電視的地方」。");
    expect(run.sent).toEqual([]);
    expect((await sayTo(agent, sim, "the tv is not working", { rememberWatchSource: async () => {} })).reply).toMatch(/^I don't know yet where television comes from in this house\./);
  });
});
