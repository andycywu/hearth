import { describe, it, expect } from "vitest";
import { CapabilityGraph } from "../capabilities/graph.js";
import { createTvCapabilities } from "../capabilities/tv-capabilities.js";
import { ToolRegistry } from "../tools/registry.js";
import { tvFail, tvOk } from "../tools/result.js";
import { WorldModel } from "../world/model.js";
import { W } from "../world/state.js";
import { PlanExecutor, wanted } from "./executor.js";
import { outcomeLines, summarizeOutcome } from "./report.js";
import type { Plan, PlanStep } from "./types.js";

/**
 * The executor against a reader that misbehaves — stalls, answers wrongly, cannot answer — and what each one must
 * be reported as. The one rule, at step level: `verified` only from a read that agreed; a read that disagreed is
 * `failed` with both numbers on it; a read that never came, or could not be had, is `unverified` and says why.
 */

type Reader = () => Promise<unknown>;

function rig(read: Reader) {
  const world = new WorldModel();
  const graph = new CapabilityGraph();
  const tools = new ToolRegistry();
  graph.registerAll(createTvCapabilities("test"));
  tools.register({
    spec: { name: "set_volume", description: "", parameters: {} },
    execute: async () => tvOk(),
  });
  tools.register({
    spec: { name: "get_volume", description: "", parameters: {} },
    execute: async () => read(),
  });
  return { world, graph, tools };
}

const setVolume = (level: number): PlanStep => ({
  id: "s1",
  action: { capabilityId: "tv.audio.set_volume", args: { level } },
  preconditions: [],
  expectedResult: [{ path: W.tvVolume, set: level }],
  verification: {
    kind: "read_back",
    capability: "tv.audio.get_volume",
    predicate: { path: W.tvVolume, equals: level, within: 8 },
  },
});

const planOf = (step: PlanStep): Plan => ({
  id: "p1", goal: { id: "g", desiredState: [] }, steps: [step], createdAt: 0,
});

describe("the executor's read-back", () => {
  it("carries what it wanted and what it read on a verified step", async () => {
    const { world, graph, tools } = rig(async () => tvOk({ volume: 13, muted: false }));
    const outcome = await new PlanExecutor({ graph, world, tools }).run(planOf(setVolume(13)));
    expect(outcome.outcomes[0]).toMatchObject({
      status: "verified", expected: "tv.volume = 13 ±8", actual: "13",
    });
    expect(outcomeLines(outcome)[0]).toBe("tv.audio.set_volume(level=13) — verified · wanted tv.volume = 13 ±8 · read 13");
  });

  it("is `failed` with both numbers when the device read back something else", async () => {
    // The television took the command and did something else with it — the set that answers 40 to "set 13".
    const { world, graph, tools } = rig(async () => tvOk({ volume: 40, muted: false }));
    const outcome = await new PlanExecutor({ graph, world, tools }).run(planOf({ ...setVolume(13), maxRetries: 0 }));
    expect(outcome.outcomes[0]).toMatchObject({
      status: "failed", expected: "tv.volume = 13 ±8", actual: "40",
      detail: "read back tv.volume = 40, wanted tv.volume = 13 ±8",
    });
    expect(outcome.achieved).toBe(false);
    expect(summarizeOutcome(outcome)).toContain("read back tv.volume = 40, wanted tv.volume = 13 ±8");
  });

  it("does not send the command a second time when the device answered with something else — it asks", async () => {
    const { world, graph, tools } = rig(async () => tvOk({ volume: 40, muted: false }));
    let sets = 0;
    tools.register({ spec: { name: "set_volume_counted", description: "", parameters: {} }, execute: async () => { sets++; return tvOk(); } });
    graph.get("tv.audio.set_volume")!.tool = "set_volume_counted";
    // Default retries: one is allowed for a tool that could not be reached, none for a read-back that disagreed.
    const outcome = await new PlanExecutor({ graph, world, tools }).run(planOf(setVolume(13)));
    expect(sets).toBe(1);
    expect(outcome.outcomes[0]).toMatchObject({ status: "failed", attempts: 1 });
    expect(summarizeOutcome(outcome)).toMatch(/Shall I try again\?$/);
  });

  it("still retries once when the tool itself could not be reached", async () => {
    const { world, graph, tools } = rig(async () => tvOk({ volume: 13, muted: false }));
    let sets = 0;
    tools.register({ spec: { name: "set_volume_flaky", description: "", parameters: {} }, execute: async () => (++sets === 1 ? tvFail("failed", "bus busy") : tvOk()) });
    graph.get("tv.audio.set_volume")!.tool = "set_volume_flaky";
    const outcome = await new PlanExecutor({ graph, world, tools }).run(planOf(setVolume(13)));
    expect(sets).toBe(2);
    expect(outcome.outcomes[0]).toMatchObject({ status: "verified", attempts: 2 });
  });

  it("is `unverified: timed out`, never `failed`, when the read never comes back", async () => {
    // A stalled read is a device that stopped answering, not a device that disagreed; and the bound is what keeps
    // the turn from hanging with it.
    const { world, graph, tools } = rig(() => new Promise<never>(() => { /* never settles */ }));
    const started = Date.now();
    const outcome = await new PlanExecutor({ graph, world, tools, verifyTimeoutMs: 30 }).run(planOf(setVolume(13)));
    expect(Date.now() - started).toBeLessThan(2_000);
    expect(outcome.outcomes[0]).toMatchObject({
      status: "unverified", expected: "tv.volume = 13 ±8", actual: "unknown",
      detail: "the read-back timed out after 30 ms",
    });
    // Unverified is not a failure of the plan — but it is not success either, and the line says which.
    expect(outcomeLines(outcome)[0]).toContain("unverified (the read-back timed out after 30 ms) · wanted tv.volume = 13 ±8 · read unknown");
  });

  it("is `unverified` with `actual: unknown` when the device cannot be read at all", async () => {
    // Distinct from "read, and it did not match": this sends someone to the cable, that one to the command.
    const { world, graph, tools } = rig(async () => tvFail("failed", "CEC bus busy"));
    const outcome = await new PlanExecutor({ graph, world, tools }).run(planOf(setVolume(13)));
    expect(outcome.outcomes[0]).toMatchObject({
      status: "unverified", actual: "unknown", detail: "the device could not be read: CEC bus busy",
    });
  });

  it("says so when the reader answered without reporting the path", async () => {
    // HDMI-CEC's ordinary behaviour: an acknowledgement and nothing in it. Our own optimistic write must not be
    // mistaken for the device's answer.
    const { world, graph, tools } = rig(async () => tvOk({}));
    const outcome = await new PlanExecutor({ graph, world, tools }).run(planOf(setVolume(13)));
    expect(outcome.outcomes[0]).toMatchObject({
      status: "unverified", actual: "unknown", detail: "the device answered without reporting tv.volume",
    });
  });
});

describe("wanted()", () => {
  it("writes a predicate the way the outcome line will show it", () => {
    expect(wanted({ path: "tv.volume", equals: 13, within: 8 })).toBe("tv.volume = 13 ±8");
    expect(wanted({ path: "tv.power", notEquals: "off" })).toBe("tv.power ≠ off");
    expect(wanted({ path: "tv.input", oneOf: ["hdmi1", "hdmi2"] })).toBe("tv.input in [hdmi1, hdmi2]");
    expect(wanted({ path: "tv.volume", lte: 20 })).toBe("tv.volume ≤ 20");
    expect(wanted({ path: "tv.volume" })).toBe("tv.volume known");
  });
});

describe("a command whose answer was lost", () => {
  const losing = (rigged: ReturnType<typeof rig>): { sets: () => number } => {
    let sets = 0;
    rigged.tools.register({ spec: { name: "set_volume_lost", description: "", parameters: {} }, execute: async () => { sets++; return tvFail("failed", "the television did not answer setVolume within 6000 ms"); } });
    rigged.graph.get("tv.audio.set_volume")!.tool = "set_volume_lost";
    return { sets: () => sets };
  };

  it("is read back before it is called failed — and is `verified` when the device did what it was told", async () => {
    // The set took the command and was slow to say so. "I couldn't" about a volume that changed is a false statement too.
    const r = rig(async () => tvOk({ volume: 13, muted: false }));
    losing(r);
    const outcome = await new PlanExecutor(r).run(planOf(setVolume(13)));
    expect(outcome.outcomes[0]).toMatchObject({
      status: "verified", expected: "tv.volume = 13 ±8", actual: "13",
      detail: "its answer was lost (the television did not answer setVolume within 6000 ms); read back afterwards",
    });
    expect(outcome.achieved).toBe(true);
  });

  it("is `failed` with what was read when the device did not do it", async () => {
    const r = rig(async () => tvOk({ volume: 40, muted: false }));
    const { sets } = losing(r);
    const outcome = await new PlanExecutor(r).run(planOf(setVolume(13)));
    expect(sets()).toBe(2);                              // the one retry a tool that errored is allowed
    expect(outcome.outcomes[0]).toMatchObject({
      status: "failed", expected: "tv.volume = 13 ±8", actual: "40",
      detail: "the television did not answer setVolume within 6000 ms; read back tv.volume = 40, wanted tv.volume = 13 ±8",
    });
  });

  it("stays `failed`, with the tool's own reason, when the device cannot be read either", async () => {
    const r = rig(async () => tvFail("failed", "no route to the television"));
    losing(r);
    const outcome = await new PlanExecutor(r).run(planOf(setVolume(13)));
    expect(outcome.outcomes[0]).toMatchObject({ status: "failed", detail: "the television did not answer setVolume within 6000 ms" });
    expect(outcome.outcomes[0]!.actual).toBeUndefined();
  });
});
