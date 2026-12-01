/**
 * The spoken-command benchmark, with the air and the television taken out.
 *
 * `bench/voice/commands.json` is ten commands and what the set should read back after each. On the Pi they are
 * recordings played into the microphone and judged against the real set (tools/voice-replay.mjs). Here the same ten
 * are given as their words — the wake word removed, as the detector would have removed it — to the same stack, with
 * the simulated set (sim-tv.ts) at the end, and judged by the same `judge` against the set's state before and after.
 *
 * What this measures is everything between a correct transcript and a verified reading: skills, planning, policy,
 * the executor, the read-back, the reply. What it does not measure is recognition, the room, or a real television's
 * manners — those numbers come from the Pi and are not replaced by these. It exists so that the half which can be
 * run anywhere is run on every change, and a drop in it is a failed build rather than a surprise in the living room.
 *
 * No model is used, so a command the box cannot close by itself is counted as not verified. That is the point of
 * counting it: the share that needs ModelPilot is a number worth knowing. (It was two of ten until 2026-12-01, when
 * "what's the volume?" began to be answered from a read.)
 */
import { judge, type Expectation, type TvState, type Verdict } from "./voice-replay.js";
import { sayTo, simRoom } from "./sim-scenarios.js";
import type { SimState } from "./sim-tv.js";

export interface BenchItem { id: string; say: string; expect: Expectation }

export interface BenchRow {
  id: string;
  command: string;
  /** Runs judged `verified`, of `runs`. */
  verified: number;
  runs: number;
  /** The first run's checks that were not verified, for the report. */
  why: string;
  /** After a turn in which the set was unreachable: said again once it was back, and verified. Undefined for a command that changes nothing. */
  recovered?: boolean;
}

export interface BenchReport {
  rows: BenchRow[];
  repetitions: number;
  verified: number;
  runs: number;
  /** verified / runs. */
  rate: number;
  recovered: number;
  recoverable: number;
}

/** "小爐小爐，小聲一點" → "小聲一點"; "Hearth, turn it down" → "turn it down". The wake word is whatever stands before the first comma. */
export function withoutWakeWord(say: string): string {
  const m = /^[^,，]{1,20}[,，]\s*(.+)$/u.exec(say.trim());
  return (m ? m[1]! : say).trim();
}

const tvState = (s: SimState): TvState => ({ volume: s.volume, mute: s.muted, input: s.input as NonNullable<TvState["input"]>, layout: s.layout });

async function once(item: BenchItem): Promise<Verdict> {
  const { agent, sim } = await simRoom();
  const before = tvState(sim.state);
  const command = withoutWakeWord(item.say);
  const run = await sayTo(agent, sim, command);
  return judge(item.expect, before, tvState(run.state), { trace: [`  🎤 ${command}`], output: run.reply, finished: true });
}

/** The set is unreachable for one turn; the person says it again when it is back. */
async function recovers(item: BenchItem): Promise<boolean | undefined> {
  if (item.expect.says !== undefined && Object.keys(item.expect).length === 1) return undefined;
  const { agent, sim } = await simRoom();
  const before = tvState(sim.state);
  const command = withoutWakeWord(item.say);
  sim.arm({ offline: { after: 0, for: 1_000 } });
  const first = await sayTo(agent, sim, command);
  if (first.statuses.includes("verified")) return false;      // it claimed success with the set unplugged
  sim.arm({});
  const again = await sayTo(agent, sim, command);
  return judge(item.expect, before, tvState(again.state), { trace: [`  🎤 ${command}`], output: again.reply, finished: true }).status === "verified";
}

export async function runSimBench(items: BenchItem[], o: { repetitions?: number } = {}): Promise<BenchReport> {
  const repetitions = o.repetitions ?? 5;
  const rows: BenchRow[] = [];
  for (const item of items) {
    let verified = 0;
    let why = "";
    for (let i = 0; i < repetitions; i++) {
      const verdict = await once(item);
      if (verdict.status === "verified") verified++;
      else why ||= verdict.checks.filter((c) => c.status !== "verified").map((c) => `${c.what}: ${c.detail}`).join("; ");
    }
    const recovered = await recovers(item);
    rows.push({ id: item.id, command: withoutWakeWord(item.say), verified, runs: repetitions, why, ...(recovered !== undefined ? { recovered } : {}) });
  }
  const runs = rows.reduce((n, r) => n + r.runs, 0);
  const verified = rows.reduce((n, r) => n + r.verified, 0);
  const recoverable = rows.filter((r) => r.recovered !== undefined);
  return {
    rows, repetitions, verified, runs, rate: runs ? verified / runs : 0,
    recovered: recoverable.filter((r) => r.recovered).length, recoverable: recoverable.length,
  };
}

/** The report as it is kept in `bench/voice/`. No date is written by this function: the caller says when and on what. */
export function simBenchMarkdown(report: BenchReport, taken: { date: string; on: string }): string {
  const lines = [
    "# Spoken commands against the simulated television",
    "",
    `Taken ${taken.date} on ${taken.on}. Generated by \`node tools/bench-sim.mjs\`; do not edit by hand.`,
    "",
    "The ten commands of `commands.json`, given as their words (no microphone, no recogniser, no model) to the whole",
    "stack with the simulated set at the end, and judged by the set's state before and after. This is the half of the",
    "benchmark that runs anywhere; recognition, the room and the real set are measured on the Pi and are not in it.",
    "",
    `- **Verified: ${report.verified} of ${report.runs}** (${(report.rate * 100).toFixed(0)} %), ${report.repetitions} repetitions of each command.`,
    `- **Recovered after an unreachable set: ${report.recovered} of ${report.recoverable}** — the set gone for one turn, the command said again once it was back.`,
    `- **Closed by the box with no model: ${report.rows.filter((r) => r.verified === r.runs).length} of ${report.rows.length} commands.** One that needs ModelPilot is counted as not verified here.`,
    "- No latency is given: against a set that answers at once a turn takes about a millisecond, which is not a time anyone waits. Recognition is, and it is measured on the Pi.",
    "",
    "| Command | Said | Verified | Recovered | Why not |",
    "|---|---|---|---|---|",
    ...report.rows.map((r) => `| ${r.id} | ${r.command} | ${r.verified}/${r.runs} | ${r.recovered === undefined ? "—" : r.recovered ? "yes" : "no"} | ${r.why.replace(/\|/g, "/").replace(/\s+/g, " ") || ""} |`),
    "",
  ];
  return lines.join("\n");
}
