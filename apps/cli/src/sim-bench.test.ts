import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { runSimBench, simBenchMarkdown, withoutWakeWord, type BenchItem } from "./sim-bench.js";

/**
 * The guard. `bench/voice/commands.json` against the simulated television, on every run of the tests: the commands
 * that are verified today stay verified, five times out of five, and each is recovered after a turn in which the set
 * could not be reached. A change that loses one fails here, not in a living room.
 */
const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const items = (JSON.parse(readFileSync(join(ROOT, "bench", "voice", "commands.json"), "utf8")) as { items: BenchItem[] }).items;

/** What the box closes by itself, without a model. The two questions are conversation and need ModelPilot. */
const VERIFIED_WITHOUT_A_MODEL = ["zh-quieter", "zh-louder", "zh-volume-20", "zh-mute", "zh-hdmi3", "zh-panel", "en-turn-it-down", "en-hdmi3"];

describe("the spoken-command benchmark against the simulated television", () => {
  it("takes the wake word off the way the detector would", () => {
    expect(withoutWakeWord("小爐小爐，小聲一點")).toBe("小聲一點");
    expect(withoutWakeWord("Hearth, what's the volume?")).toBe("what's the volume?");
    expect(withoutWakeWord("turn it down")).toBe("turn it down");
  });

  it("verifies every command the box can close by itself, every time, and recovers each after an unreachable set", async () => {
    const report = await runSimBench(items);
    expect(report.repetitions).toBe(5);
    const always = report.rows.filter((r) => r.verified === r.runs).map((r) => r.id);
    expect(always).toEqual(VERIFIED_WITHOUT_A_MODEL);
    for (const row of report.rows.filter((r) => VERIFIED_WITHOUT_A_MODEL.includes(r.id))) {
      expect(row.recovered, `${row.id} after an unreachable set`).toBe(true);
      expect(row.local, `${row.id} planned without a model`).toBe(true);
    }
    expect(report.rate).toBeGreaterThanOrEqual(VERIFIED_WITHOUT_A_MODEL.length / items.length);
  });

  it("counts a question the box cannot answer without a model as not verified, and says why", async () => {
    const report = await runSimBench(items.filter((i) => i.id.endsWith("ask-volume")), { repetitions: 1 });
    expect(report.verified).toBe(0);
    expect(report.rows.every((r) => r.recovered === undefined && !r.local)).toBe(true);
    expect(report.rows[0]!.why).toMatch(/^says: "30" not in: /);
  });

  it("writes a report that says what it is not", async () => {
    const md = simBenchMarkdown(await runSimBench(items, { repetitions: 1 }), { date: "2026-12-01", on: "a test" });
    expect(md).toContain("**Verified: 8 of 10** (80 %), 1 repetitions of each command.");
    expect(md).toContain("**Recovered after an unreachable set: 8 of 8**");
    expect(md).toContain("recognition, the room and the real set are measured on the Pi and are not in it");
    expect(md).toContain("| zh-mute | 靜音 | 1/1 | yes |  |");
  });
});
