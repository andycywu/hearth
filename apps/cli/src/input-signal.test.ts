import { describe, expect, it } from "vitest";
import { pictureArrived } from "./input-signal.js";
import { sayTo, simRoom } from "./sim-scenarios.js";

/** A set whose answers are given in order; the last one repeats. */
const set = (answers: (boolean | undefined | Error)[]) => {
  let reads = 0;
  const slept: number[] = [];
  return {
    slept,
    reads: () => reads,
    read: {
      hasSignal: async () => {
        const a = answers[Math.min(reads++, answers.length - 1)];
        if (a instanceof Error) throw a;
        return a;
      },
      settleMs: 600, lockMs: 1500, everyMs: 300, sleep: async (ms: number) => { slept.push(ms); },
    },
  };
};

describe("whether a picture arrived after a switch", () => {
  it("is not asked before the set has stopped answering for the input it left", async () => {
    // The first real set, 2026-12-02: a dead port read "signal present" for the first 250–500 ms after the switch.
    // Nothing is read in that time, so the early answer is never seen — here the set would have said `true` first.
    const tv = set([false]);
    expect(await pictureArrived(tv.read)).toBe(false);
    expect(tv.slept[0]).toBe(600);
  });

  it("a source that locks late is a picture, not a dead port", async () => {
    const tv = set([false, false, true]);
    expect(await pictureArrived(tv.read)).toBe(true);
    expect(tv.slept).toEqual([600, 300, 300]);
  });

  it("no signal is believed only when it is still the answer at the end of the wait", async () => {
    const tv = set([false]);
    expect(await pictureArrived(tv.read)).toBe(false);
    expect(tv.slept).toEqual([600, 300, 300, 300]);
    expect(tv.reads()).toBe(4);
  });

  it("a signal after the settle is believed at once", async () => {
    const tv = set([true]);
    expect(await pictureArrived(tv.read)).toBe(true);
    expect(tv.slept).toEqual([600]);
    expect(tv.reads()).toBe(1);
  });

  it("a set that cannot say, or cannot be asked, claims nothing", async () => {
    expect(await pictureArrived(set([undefined]).read)).toBeUndefined();
    expect(await pictureArrived(set([false, new Error("no route")]).read)).toBeUndefined();
  });
});

describe("a switch to a port with nothing plugged in, against the simulated set", () => {
  it("is still verified, and the reply says the port is dead — in the language spoken", async () => {
    const { agent, sim } = await simRoom();
    sim.arm({ noSignal: ["hdmi3"] });
    const en = await sayTo(agent, sim, "switch to hdmi 3");
    expect(en.statuses).toEqual(["verified"]);
    expect(en.reply).toBe("Switched to HDMI 3. Nothing is sending a picture there, though.");
    expect(en.record[1]).toBe("the set reports no signal on that input (read after the switch; the switch itself stands)");
    expect(en.sent).toContain("hasSignal");

    const other = await simRoom();
    other.sim.arm({ noSignal: ["hdmi3"] });
    expect((await sayTo(other.agent, other.sim, "切換到 HDMI 3")).reply).toMatch(/不過那個輸入現在沒有畫面。$/);
  });

  it("asks nothing about a signal when no input was switched, and says nothing when there is one", async () => {
    const { agent, sim } = await simRoom();
    expect((await sayTo(agent, sim, "volume up")).sent).not.toContain("hasSignal");
    const live = await sayTo(agent, sim, "switch to hdmi 2");
    expect(live.sent).toContain("hasSignal");
    expect(live.reply).toBe("Switched to HDMI 2.");
  });

  it("a switch the set did not make is a failure and is not also described as a dead port", async () => {
    const { agent, sim } = await simRoom();
    sim.arm({ ackOnly: ["setInputSource"], noSignal: ["hdmi3"] });
    const run = await sayTo(agent, sim, "switch to hdmi 3");
    expect(run.reply).not.toMatch(/picture/);
    expect(run.sent).not.toContain("hasSignal");
  });
});
