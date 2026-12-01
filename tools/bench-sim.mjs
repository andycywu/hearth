#!/usr/bin/env node
// The spoken-command benchmark against the simulated television (apps/cli/src/sim-bench.ts): the ten commands of
// bench/voice/commands.json as their words, five times each, judged by the set's state before and after.
//
//   node tools/bench-sim.mjs            print the report
//   node tools/bench-sim.mjs --write    also write bench/voice/sim-baseline.md
//
// The same run is a test (apps/cli/src/sim-bench.test.ts), which is what guards it in CI. This is for reading it.
import { readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { argv, platform, version } from "node:process";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const { runSimBench, simBenchMarkdown } = await import(pathToFileURL(join(ROOT, "apps", "cli", "dist", "sim-bench.js")).href);
const { items } = JSON.parse(await readFile(join(ROOT, "bench", "voice", "commands.json"), "utf8"));

const log = console.log;
console.log = () => {};                       // the web adapter narrates; the report is the output
const report = await runSimBench(items);
console.log = log;
const markdown = simBenchMarkdown(report, { date: new Date().toISOString().slice(0, 10), on: `Node ${version} (${platform}), no television, no model` });
console.log(markdown);
if (argv.includes("--write")) {
  const out = join(ROOT, "bench", "voice", "sim-baseline.md");
  await writeFile(out, markdown, "utf8");
  console.error(`bench-sim: wrote ${out}`);
}
