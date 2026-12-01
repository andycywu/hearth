import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { createSimTv, createTv, SIM_START } from "./sim-tv.js";
import { judgeScenario, runScenario, sayTo, simRoom, SIM_SCENARIOS, type SimScenario } from "./sim-scenarios.js";

/**
 * The simulated television, and every scenario in the library run against the whole stack.
 *
 * One test per scenario, named by what the set does and the outcome the box must give for it. A scenario marked
 * `gap` pins a limit: it passes while the limit stands, and fails — usefully — the day it is lifted.
 */
describe("the simulated television itself", () => {
  it("does what it is told, and lists every call it received", async () => {
    const sim = createSimTv();
    await sim.tv.system!.setVolume!(20);
    await sim.tv.system!.setInputSource!("hdmi3");
    expect(await sim.tv.system!.getVolume!()).toBe(20);
    expect(sim.state).toMatchObject({ volume: 20, input: "hdmi3" });
    expect(sim.sent).toEqual(["setVolume(20)", "setInputSource(hdmi3)", "getVolume"]);
  });

  it("an acknowledged write changes nothing; a lie is told once; an outage ends", async () => {
    const sim = createSimTv();
    sim.arm({ ackOnly: ["setMute"], lieOnce: { getVolume: 99 }, offline: { after: 3, for: 1 } });
    await sim.tv.system!.setMute!(true);
    expect(sim.state.muted).toBe(false);
    expect(await sim.tv.system!.getVolume!()).toBe(99);
    expect(await sim.tv.system!.getVolume!()).toBe(SIM_START.volume);
    await expect(sim.tv.system!.getVolume!()).rejects.toThrow("no route to the television");
    expect(await sim.tv.system!.getVolume!()).toBe(SIM_START.volume);
    expect(sim.sent.at(-2)).toBe("getVolume ✗");
  });

  it("counts an outage from the moment it is armed, not from the first call the set ever had", async () => {
    const sim = createSimTv();
    for (let i = 0; i < 5; i++) await sim.tv.system!.getMute!();
    sim.arm({ offline: { after: 1, for: 1 } });
    await sim.tv.system!.getMute!();
    await expect(sim.tv.system!.getMute!()).rejects.toThrow();
  });

  it("as a --tv-module, shares its state through a file so a second process reads the same set", async () => {
    const file = join(mkdtempSync(join(tmpdir(), "hearth-sim-")), "tv.json");
    const driven = createTv({ HEARTH_SIM_TV_STATE: file });
    const watched = createTv({ HEARTH_SIM_TV_STATE: file });
    await driven.system!.setVolume!(12);
    expect(await watched.system!.getVolume!()).toBe(12);
    expect(JSON.parse(readFileSync(file, "utf8"))).toMatchObject({ volume: 12, power: "on" });
  });
});

describe("the scenario library", () => {
  it("has at least twenty scenarios, each with its own name, and covers every family of misbehaviour", () => {
    expect(SIM_SCENARIOS.length).toBeGreaterThanOrEqual(20);
    expect(new Set(SIM_SCENARIOS.map((s) => s.id)).size).toBe(SIM_SCENARIOS.length);
    expect([...new Set(SIM_SCENARIOS.map((s) => s.family))].sort()).toEqual(
      ["accepted-not-performed", "application", "delay", "dropout", "input", "layout", "mute", "power", "volume", "wrong-reading"],
    );
  });

  it("names the limits it pins, so they are read as limits", () => {
    expect(SIM_SCENARIOS.filter((s) => s.gap).map((s) => s.id)).toEqual(
      ["power-tv-off", "power-tv-on", "input-no-signal", "app-launch", "app-launch-broken", "volume-asked"],
    );
  });

  const expected = (s: SimScenario): string => (s.expect.steps.length ? s.expect.steps.join(" + ") : "nothing sent");
  for (const s of SIM_SCENARIOS) {
    it(`${s.family} · ${s.title} → ${expected(s)}${s.gap ? " (a limit)" : ""}`, async () => {
      expect(judgeScenario(s, await runScenario(s))).toEqual([]);
    });
  }

  it("runs the whole library in well under ten seconds", async () => {
    const began = Date.now();
    for (const s of SIM_SCENARIOS) await runScenario(s);
    expect(Date.now() - began).toBeLessThan(10_000);
  });
});

describe("what the scenarios showed", () => {
  it("a write whose answer came too late is read back, and said as done when it was — not retried into a failure", async () => {
    const { agent, sim } = await simRoom();
    sim.arm({ delayMs: { setVolume: 300 } });
    const run = await sayTo(agent, sim, "set the volume to 20");
    expect(run.statuses).toEqual(["verified"]);
    expect(run.record[0]).toContain("read 20");
    expect(run.reply).toBe("The volume is now 20.");
  });

  it("a set that was unreachable for a turn is driven again the next turn, with nothing remembered against it", async () => {
    const { agent, sim } = await simRoom();
    sim.arm({ offline: { after: 0, for: 1_000 } });
    expect((await sayTo(agent, sim, "mute")).statuses).toEqual(["failed"]);
    sim.arm({});
    const again = await sayTo(agent, sim, "mute");
    expect(again.statuses).toEqual(["verified"]);
    expect(again.state.muted).toBe(true);
  });

  it("never says `verified` about a set that did not change, whatever the fault", async () => {
    for (const s of SIM_SCENARIOS.filter((x) => x.family === "accepted-not-performed")) {
      const run = await runScenario(s);
      expect(run.statuses, s.id).not.toContain("verified");
      expect(run.reply, s.id).toMatch(/couldn't/);
    }
  });
});
