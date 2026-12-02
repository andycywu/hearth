import { describe, expect, it } from "vitest";
import { createWebAdapter } from "@hearthkit/adapter-web";
import { appAsked, findApp, patientLaunches } from "./app-launch.js";
import { sayTo, simRoom } from "./sim-scenarios.js";
import { answerTurn } from "./voice-loop.js";
import { createSimTv, SIM_APPS } from "./sim-tv.js";
import { withTv } from "./tv-module.js";

const apps = (list = SIM_APPS) => ({
  findAppsByName: async (q: string) => list.filter((a) => a.name.toLowerCase().includes(q.toLowerCase())),
});

describe("which sentences ask for an application", () => {
  it("takes `open <name>` when that is the whole sentence, in English and Chinese", () => {
    expect(appAsked("Open Netflix")).toBe("netflix");
    expect(appAsked("please launch the YouTube app")).toBe("youtube");
    expect(appAsked("start up netflix, please")).toBe("netflix");
    expect(appAsked("打開 Netflix")).toBe("netflix");
    expect(appAsked("幫我開啟 YouTube 應用程式")).toBe("youtube");
    expect(appAsked("启动 netflix")).toBe("netflix");
  });

  it("takes it with what is left of the wake word in front", () => {
    expect(appAsked("小爐打開 Netflix")).toBe("netflix");
    expect(appAsked("Hearth, open YouTube.")).toBe("youtube");
  });

  it("is not every sentence with the word in it", () => {
    for (const said of ["netflix", "can you open netflix and play something funny", "what does open source mean", "volume up", "open", "打開", "我想看 netflix"]) {
      expect(appAsked(said), said).toBeUndefined();
    }
  });
});

describe("which application a name means", () => {
  it("is the one whose name is exactly that, or the only one that contains it", async () => {
    expect((await findApp(apps(), "netflix"))?.id).toBe("com.netflix.ninja");
    expect((await findApp(apps(), "you"))?.id).toBe("com.youtube.tv");
    const two = [{ id: "a", name: "YouTube" }, { id: "b", name: "YouTube Kids" }];
    expect((await findApp(apps(two), "youtube"))?.id).toBe("a");
  });

  it("is nobody when there is none, when several contain it and none is exactly it, or when the set cannot be asked", async () => {
    expect(await findApp(apps(), "disney")).toBeUndefined();
    expect(await findApp(apps(), "flix")).toBeUndefined();                 // Netflix and Brokenflix
    expect(await findApp({ findAppsByName: async () => { throw new Error("no route"); } }, "netflix")).toBeUndefined();
  });
});

describe("open an application, against the simulated set", () => {
  it("launches it, reads which application is in front, and says so by name", async () => {
    const { agent, sim } = await simRoom();
    const run = await sayTo(agent, sim, "open netflix");
    expect(run.sent).toEqual(["launchApp(com.netflix.ninja)", "getForegroundApp"]);
    expect(run.record).toEqual(["tv.app.launch(appId=com.netflix.ninja) — verified · wanted tv.foregroundApp = com.netflix.ninja · read com.netflix.ninja"]);
    expect(run.reply).toBe("Opened Netflix.");
  });

  it("does not call a launch done because the set accepted it: nothing in front is `unverified`, something else in front is `failed`", async () => {
    const { agent, sim } = await simRoom();
    sim.arm({ launchFails: ["tv.broken.app"] });
    const nothing = await sayTo(agent, sim, "open brokenflix");
    expect(nothing.statuses).toEqual(["unverified"]);
    expect(nothing.reply).toBe("I sent the command to open Brokenflix, but nothing here can confirm it.");

    sim.arm({});
    await sayTo(agent, sim, "open netflix");
    sim.arm({ launchFails: ["tv.broken.app"] });
    const other = await sayTo(agent, sim, "open brokenflix");
    expect(other.statuses).toEqual(["failed"]);
    expect(other.reply).toMatch(/^I couldn't open Brokenflix: read back tv\.foregroundApp = com\.netflix\.ninja, wanted tv\.foregroundApp = tv\.broken\.app\. Shall I try again\?$/);
  });

  it("sends nothing for a name the set does not have, or one that could be two applications — and says so itself", async () => {
    const { agent, sim } = await simRoom();
    const said: Record<string, string> = {
      "open disney": 'I couldn\'t find an app called "disney" on the television.',
      "open flix": 'More than one app matches "flix": Netflix, Brokenflix. Say its full name.',
      "打開 Disney": "電視上找不到叫「disney」的應用程式。",
      "小爐打開 flix": "符合「flix」的應用程式不只一個：Netflix、Brokenflix。請說完整的名稱。",
    };
    for (const [sentence, reply] of Object.entries(said)) {
      const run = await sayTo(agent, sim, sentence);
      expect(run.sent.filter((c) => c.startsWith("launchApp")), sentence).toEqual([]);
      expect(run.statuses, sentence).toEqual([]);
      expect(run.reply, sentence).toBe(reply);
    }
  });

  it("does not hand the name to a model to pick the nearest one", async () => {
    // The first real set, 2026-12-01: "open netflix-not-here" went to conversation, and the model searched for
    // "Netflix" and launched it. The model here would do the same, and is never asked.
    const asked: string[] = [];
    const agent = { pursueIntent: async () => undefined, run: async (text: string) => { asked.push(text); return "launched something"; } };
    const turn = await answerTurn(agent as never, "open netflix-not-here", { apps: apps() });
    expect(turn.text).toBe('I couldn\'t find an app called "netflix-not-here" on the television.');
    expect(asked).toEqual([]);
    // A set that cannot be asked is said to be that, not "not found".
    const dark = await answerTurn(agent as never, "open netflix", { apps: { findAppsByName: async () => { throw new Error("no route"); } } });
    expect(dark.text).toBe("I couldn't ask the television which apps it has just now.");
    // Without the set's applications nothing here applies: the sentence goes where it always went.
    expect((await answerTurn(agent as never, "open netflix-not-here")).text).toBe("launched something");
  });

  it("leaves 「打開電視」 to the power skill: it names no application", async () => {
    const { agent, sim } = await simRoom();
    const run = await sayTo(agent, sim, "打開電視");
    expect(run.sent.filter((c) => c.startsWith("launchApp"))).toEqual([]);
    expect(run.reply).not.toMatch(/已打開/);
  });

  it("a sentence a skill takes never reaches the set's applications, however loosely the set matches names", async () => {
    // A module whose table matched parts of names made "open tv" mean an application called "… TV" (2026-12-02).
    const asked: string[] = [];
    const loose = { findAppsByName: async (q: string) => { asked.push(q); return [{ id: "rtv", name: "Rakuten TV" }]; } };
    const pursued: string[] = [];
    const agent = {
      pursueIntent: async (text: string) => { pursued.push(text); return undefined; },
      pursue: async () => { throw new Error("launched an application"); },
      run: async () => "conversation",
    };
    for (const said of ["打開電視", "turn on the tv", "volume up"]) await answerTurn(agent as never, said, { apps: loose });
    expect(asked).toEqual([]);
    expect(pursued).toEqual(["打開電視", "turn on the tv", "volume up"]);
  });

  it("「打開 TV」 and \"open the tv\" are the television itself: power, in the words the power skill does not take", async () => {
    const asked: string[] = [];
    const loose = { findAppsByName: async (q: string) => { asked.push(q); return [{ id: "rtv", name: "Rakuten TV" }]; } };
    const skills: string[] = [];
    const agent = {
      pursueIntent: async () => undefined,
      pursueSkill: async (id: string) => { skills.push(id); return undefined; },
      pursue: async () => { throw new Error("launched an application"); },
      run: async () => "conversation",
    };
    for (const said of ["open tv", "Open the TV.", "打開 TV", "小爐打開TV", "launch the television", "启动电视机"]) await answerTurn(agent as never, said, { apps: loose });
    expect(asked).toEqual([]);
    expect(skills).toEqual(Array(6).fill("tv_power_on"));
    // And against the simulated set it is the same answer as the sentence the skill does take.
    const a = await simRoom(); const b = await simRoom();
    expect((await sayTo(a.agent, a.sim, "open the tv")).reply).toBe((await sayTo(b.agent, b.sim, "turn on the tv")).reply);
    // An application whose name merely contains the word is still an application.
    expect(appAsked("open rakuten tv")).toBe("rakuten tv");
  });

  it("asks in Chinese, answers in Chinese", async () => {
    const { agent, sim } = await simRoom();
    expect((await sayTo(agent, sim, "打開 YouTube")).reply).toBe("已打開 YouTube。");
    // Asked again: the goal is already met as far as the box knows, and nothing is sent.
    const again = await sayTo(agent, sim, "打開 YouTube");
    expect(again.reply).toBe("已經是您要的狀態了。");
    expect(again.sent).toEqual([]);
  });
});

describe("a television module's applications", () => {
  it("take the box's place — a box beside a television has none of its own", async () => {
    const base = createWebAdapter();
    await base.init();
    const sim = createSimTv();
    const platform = withTv(base, sim.tv);
    expect((await platform.apps.findAppsByName("netflix")).map((a) => a.id)).toEqual(["com.netflix.ninja"]);
    await platform.apps.launchApp("com.youtube.tv");
    expect((await platform.apps.getForegroundApp())?.name).toBe("YouTube");
  });

  it("are bounded like every other call into a module", async () => {
    const base = createWebAdapter();
    await base.init();
    const sim = createSimTv({ faults: { delayMs: { launchApp: 200 } } });
    await expect(withTv(base, sim.tv, { timeoutMs: 40 }).apps.launchApp("com.netflix.ninja")).rejects.toThrow("the television did not answer launchApp within 40 ms");
  });

  it("a module without them leaves the box's as they were", async () => {
    const base = createWebAdapter();
    await base.init();
    expect(withTv(base, { system: {} }).apps).toBe(base.apps);
  });
});

describe("a launch waits for the application to come to the front", () => {
  // The first real set, 2026-12-01: launch accepted in 19 ms, in front 450 ms later, read at once as nothing.
  const set = async (frontAfterReads: number | undefined) => {
    const base = createWebAdapter();
    await base.init();
    const calls: string[] = [];
    let reads = 0;
    const slept: number[] = [];
    const platform = patientLaunches({
      ...base,
      apps: {
        ...base.apps,
        launchApp: async (id: string) => { calls.push(`launch ${id}`); },
        getForegroundApp: async () => {
          calls.push("read");
          if (frontAfterReads === -1) throw new Error("no route");
          return frontAfterReads !== undefined && ++reads > frontAfterReads ? { id: "yt", name: "YouTube" } : null;
        },
      },
    }, { settleMs: 1000, everyMs: 250, sleep: async (ms) => { slept.push(ms); } });
    return { platform, calls, slept };
  };

  it("returns as soon as the set names it", async () => {
    const { platform, calls, slept } = await set(2);
    await platform.apps.launchApp("yt");
    expect(calls).toEqual(["launch yt", "read", "read", "read"]);
    expect(slept).toEqual([250, 250]);
  });

  it("gives up after the wait and returns all the same — the read-back decides, not this", async () => {
    const { platform, calls, slept } = await set(undefined);
    await expect(platform.apps.launchApp("yt")).resolves.toBeUndefined();
    expect(calls.filter((c) => c === "read")).toHaveLength(4);
    expect(slept).toEqual([250, 250, 250, 250]);
  });

  it("does not wait on a set whose foreground cannot be asked, and a refused launch is still a refusal", async () => {
    const { platform, slept } = await set(-1);
    await platform.apps.launchApp("yt");
    expect(slept).toEqual([]);
    const base = createWebAdapter();
    await base.init();
    const refusing = patientLaunches({ ...base, apps: { ...base.apps, launchApp: async () => { throw new Error("refused"); } } });
    await expect(refusing.apps.launchApp("yt")).rejects.toThrow("refused");
  });
});
