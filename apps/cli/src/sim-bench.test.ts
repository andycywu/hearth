import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { runSimBench, simBenchMarkdown, withoutWakeWord, type BenchItem } from "./sim-bench.js";

/**
 * The guard. `bench/voice/commands.json` against the simulated television, on every run of the tests: the commands
 * are verified five times out of five, and each that changes the set is recovered after a turn in which the set
 * could not be reached. A change that loses one fails here, not in a living room.
 */
const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const items = (JSON.parse(readFileSync(join(ROOT, "bench", "voice", "commands.json"), "utf8")) as { items: BenchItem[] }).items;

/** What the box closes by itself, without a model: all ten, since a question about the set is answered from a read. */
const VERIFIED_WITHOUT_A_MODEL = ["zh-ask-volume", "zh-quieter", "zh-louder", "zh-volume-20", "zh-mute", "zh-hdmi3", "zh-panel", "en-ask-volume", "en-turn-it-down", "en-hdmi3"];
const QUESTIONS = ["zh-ask-volume", "en-ask-volume"];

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
    for (const row of report.rows.filter((r) => !QUESTIONS.includes(r.id))) {
      expect(row.recovered, `${row.id} after an unreachable set`).toBe(true);
    }
    expect(report.rate).toBe(1);
    expect(report).toMatchObject({ recovered: 8, recoverable: 8 });
  });

  it("a question changes nothing, so there is nothing to recover — and a wrong answer to one is not verified", async () => {
    const report = await runSimBench([
      ...items.filter((i) => QUESTIONS.includes(i.id)),
      { id: "wrong", say: "Hearth, what's the volume?", expect: { says: "the volume is 99" } },
    ], { repetitions: 1 });
    expect(report.rows.map((r) => r.recovered)).toEqual([undefined, undefined, undefined]);
    expect(report.rows.map((r) => r.verified)).toEqual([1, 1, 0]);
    expect(report.rows[2]!.why).toBe('says: "the volume is 99" not in: The volume is 30.');
  });

  it("writes a report that says what it is not", async () => {
    const md = simBenchMarkdown(await runSimBench(items, { repetitions: 1 }), { date: "2026-12-01", on: "a test" });
    expect(md).toContain("**Verified: 10 of 10** (100 %), 1 repetitions of each command.");
    expect(md).toContain("**Closed by the box with no model: 10 of 10 commands.**");
    expect(md).toContain("**Recovered after an unreachable set: 8 of 8**");
    expect(md).toContain("recognition, the room and the real set are measured on the Pi and are not in it");
    expect(md).toContain("| zh-mute | 靜音 | 1/1 | yes |  |");
  });
});
