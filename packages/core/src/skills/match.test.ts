import { describe, expect, it } from "vitest";
import { isPlannable, matchSkill, normalizeUtterance, spokenNumber } from "./match.js";

describe("matching a sentence to a scenario", () => {
  it("hears the television being switched off, in English and Chinese", () => {
    for (const s of ["turn off the tv", "Turn the TV off please", "switch off the TV", "關電視", "幫我關掉電視", "把電視關掉"]) {
      expect(matchSkill(s)?.skill.id, s).toBe("tv_power_off");
    }
  });

  it("hears it being switched on, in English and Chinese", () => {
    for (const s of ["turn on the tv", "Turn the TV on", "switch on the tv", "開電視", "幫我打開電視", "開啟電視"]) {
      expect(matchSkill(s)?.skill.id, s).toBe("tv_power_on");
    }
  });

  it("does not take other sentences for them", () => {
    expect(matchSkill("turn it down")?.skill.id).toBe("quieter");
    expect(matchSkill("switch to hdmi 2")?.skill.id).toBe("switch_input");
    expect(matchSkill("打開 Netflix")).toBeUndefined();
    expect(matchSkill("what is on tv tonight")).toBeUndefined();
    expect(matchSkill("turn off the lights")).toBeUndefined();
  });
});

describe("what a hosted recogniser really wrote (ModelPilot, ten clips, 2026-11-12)", () => {
  it("matches the sentence whichever script it came back in", () => {
    expect(normalizeUtterance("小卢小卢,大声一点。")).toContain("大聲一點");
    expect(matchSkill("小爐 大聲一點")?.skill.id).toBe("louder");
    expect(matchSkill("小卢小卢,大声一点。")?.skill.id).toBe("louder");
    expect(matchSkill("小爐小爐 小声一点")?.skill.id).toBe("quieter");
    // xiào for xiǎo: the same sound, written as another word, two days running.
    expect(matchSkill("小爐 笑聲疑點")?.skill.id).toBe("quieter");   // and yí for yì, in the same two runs
    expect(matchSkill("笑卢笑卢,笑声一点。")?.skill.id).toBe("quieter");
  });

  it("hears mute and unmute, and does not take one for the other", () => {
    for (const s of ["小爐小爐靜音", "小卢小卢静音", "叫盧靜音", "mute the tv", "Mute."]) expect(matchSkill(s)?.skill.id, s).toBe("mute");
    for (const s of ["取消靜音", "取消静音", "unmute", "Unmute the TV"]) expect(matchSkill(s)?.skill.id, s).toBe("unmute");
  });

  it("takes a named volume, in digits or as it is said in Chinese", () => {
    expect(matchSkill("小爐小爐,音量調到二十。")).toMatchObject({ skill: { id: "set_volume" }, params: { level: 20 } });
    expect(matchSkill("小炉小炉,音量掉到20")).toMatchObject({ skill: { id: "set_volume" }, params: { level: 20 } });
    expect(matchSkill("set the volume to 35")).toMatchObject({ skill: { id: "set_volume" }, params: { level: 35 } });
    // No number is an intent with nothing to plan: it goes to the model, which can ask.
    const bare = matchSkill("音量調到")!;
    expect(bare.skill.id).toBe("set_volume");
    expect(isPlannable(bare)).toBe(false);
    // Out of range is not a level.
    expect(isPlannable(matchSkill("volume to 250")!)).toBe(false);
  });

  it("reads numbers the way people say them", () => {
    expect([spokenNumber("二十"), spokenNumber("十"), spokenNumber("三十五"), spokenNumber("一百"), spokenNumber("兩"), spokenNumber("到 20 吧")])
      .toEqual([20, 10, 35, 100, 2, 20]);
    expect(spokenNumber("大聲一點")).toBe(1);   // which is why only `set_volume` asks for a number
    expect(spokenNumber("turn it up")).toBeUndefined();
  });

  it("moves the picture", () => {
    expect(matchSkill("小炉小炉,把画面缩小。")?.skill.id).toBe("picture_panel");
    expect(matchSkill("把畫面縮小")?.skill.id).toBe("picture_panel");
    expect(matchSkill("全螢幕")?.skill.id).toBe("picture_fullscreen");
    expect(matchSkill("go full screen")?.skill.id).toBe("picture_fullscreen");
  });
});

// 2026-11-13, the owner at the Pi: "hearth, volume up", twice, and nothing knew the phrase.
describe("the ordinary ways to ask for more or less volume", () => {
  it("are skills, in English and Chinese, as a recogniser writes them", () => {
    for (const up of ["volume up", "Hearth volume up", "Volume up.", "turn the volume up", "Turn up the volume, please", "raise the volume", "音量大一點", "音量调大", "音量調高", "声音大一点"]) {
      expect(matchSkill(up)?.skill.id, up).toBe("louder");
    }
    for (const down of ["volume down", "Volume down.", "turn the volume down", "turn down the volume", "lower the volume", "音量小一點", "音量调小", "音量調低", "声音小一点"]) {
      expect(matchSkill(down)?.skill.id, down).toBe("quieter");
    }
  });

  it("a level that was named is a level, not a step", () => {
    expect(matchSkill("turn the volume down to 20")?.skill.id).toBe("set_volume");
    expect(matchSkill("volume up to 35")?.skill.id).toBe("set_volume");
    expect(matchSkill("set volume to 35")?.skill.id).toBe("set_volume");
  });
});
