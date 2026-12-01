/**
 * `hearth report` — the Hub's half of the Hearth Report.
 *
 * The television hosts answer `window.__hearthReport()`; a box with a shell and
 * no browser answers this. Same collector, same markdown, so a report from a Pi
 * beside the TV lands in `docs/platform/capability-matrix.md` next to one taken
 * from the TV itself, and the two can be read against each other.
 *
 * What a Linux box adds that a television cannot: the CEC bus. A set's own
 * adapter can only ever report on the set. The Pi sees the console, the AVR and
 * the TV from outside, which is the one vantage point from which "the TV
 * accepted the command and did nothing" is visible for every device at once.
 */
import { writeFile } from "node:fs/promises";
import { version as nodeVersion } from "node:process";
import {
  Agent, collectDeviceReport, deviceReportToMarkdown, DEFAULT_INTENTS, RUNTIME_VERSION,
  type DeviceReport,
} from "@hearthkit/core";
import { createNoModelPilotClient } from "./no-modelpilot.js";
import { detectVoice, systemRunner } from "@hearthkit/adapter-linux";
import type { PlatformProvider } from "@hearthkit/platform-api";
import type { CliOptions } from "./args.js";
import { assembleRoom, type RoomDeps } from "./room.js";

import { actionProviders, providerNotes } from "./providers.js";
import type { TvModule } from "./tv-module.js";
import { turnNotes, type TurnRecord } from "./turn-log.js";

export interface ReportIo {
  out: (text: string) => void;
  err: (text: string) => void;
}

export interface ReportResult {
  report: DeviceReport;
  markdown: string;
}

/**
 * `arecord (capture: 1 s frame captured from "default" (32044 bytes)), espeak-ng (TTS)` — or nothing, which is also
 * an answer. The microphone has to record a frame to be listed as capturing; a card that is listed and cannot is
 * reported with the reason, because that is the defect a report exists to show (found 2026-11-10, a dead codec).
 */
export async function linuxSpeechEngines(
  run = systemRunner(),
  probe: Parameters<typeof detectVoice>[1] = { probeDevice: "default" },
): Promise<string[]> {
  const found = await detectVoice(run, probe);
  return [
    found.capture ? `arecord (capture: ${found.captureDetail})` : found.captureDetail.startsWith("no capture") ? undefined : `arecord (cannot capture: ${found.captureDetail})`,
    found.tts ? "espeak-ng (TTS)" : undefined,
  ].filter((s): s is string => s !== undefined);
}

export async function runReport(
  opts: CliOptions,
  platform: PlatformProvider,
  io: ReportIo,
  deps: Omit<RoomDeps, "persist"> & {
    /** The television module this run drives the set through, if any — so the report can say which actions are its. */
    tv?: TvModule | undefined;
    /** The turns this box has recorded, if it keeps a record: summarised into the report as counts and times. */
    turns?: (() => Promise<TurnRecord[]>) | undefined;
  } = {},
): Promise<number> {
  const log = (line: string): void => { if (!opts.quiet) io.err(`hearth: ${line}\n`); };

  const { tv, turns, ...roomDeps } = deps;
  const room = await assembleRoom(opts, platform, { ...roomDeps, tv, persist: false });
  for (const note of [...room.notes, ...room.tree]) log(note);

  // No model. The four scenarios are the deterministic planner's territory, and
  // a report that depended on whether ModelPilot happened to be reachable would be
  // a report about ModelPilot. The planning-cost section says how many plans
  // needed one anyway — on a complete capability graph the answer is none.
  const agent = new Agent({
    platform,
    llm: createNoModelPilotClient(),
    devices: room.devices,
    ...(room.capabilities.length ? { capabilities: room.capabilities } : {}),
    ...(room.tools.length ? { tools: room.tools } : {}),
    // A gated step — waking a console, switching the TV's input — runs only
    // with --yes. Without it the step is *declined* and the report says so,
    // which is a real answer about policy rather than a hole in the data.
    confirm: async () => opts.yes,
  });

  const probed = await agent.probeCapabilities();
  for (const note of probed.notes) log(note);

  const notes = [
    `hearth ${RUNTIME_VERSION} CLI on Node ${nodeVersion}; room seeded as \`${opts.room}\``,
    opts.writes
      ? "probe ran with writes: one volume round-trip was performed"
      : "probe ran read-only (`--writes` to let it round-trip the volume)",
    opts.yes
      ? "gated steps were approved automatically (`--yes`)"
      : "gated steps were declined — nobody was here to approve them; re-run with `--yes` to let them run",
    ...room.notes.map((n) => `transport: ${n}`),
    // Who performs each action, read from the graph the probe has just corrected — and "nothing" where nothing can.
    ...providerNotes(actionProviders(agent.capabilities, {
      tv, platform: opts.platform,
      // The module's keys, if it has them, are the module's; otherwise the box is asked whether it can press any.
      keysAvailable: tv?.navigation ? undefined : await Promise.resolve(platform.navigation.isAvailable?.()).catch(() => undefined),
    })),
    // How the turns this box has actually had went, and how long each part took. A record that cannot be read is
    // left out rather than reported as empty.
    ...turnNotes(await Promise.resolve(turns?.()).catch(() => undefined) ?? []),
  ];

  const report = await collectDeviceReport({
    agent, platform,
    intents: opts.intents ?? DEFAULT_INTENTS,
    allowWrites: opts.writes,
    // core's engine detection looks for browser speech APIs, which a Node
    // process never has. On linux the adapter knows what is actually here.
    ...(opts.platform === "linux" ? { speechEngines: linuxSpeechEngines } : {}),
    notes,
  });
  const markdown = deviceReportToMarkdown(report);

  if (opts.out) {
    await writeFile(opts.out, markdown + "\n", "utf8");
    log(`wrote ${opts.out}`);
  }
  if (opts.json) {
    io.out(JSON.stringify(report, null, 2) + "\n");
  } else if (!opts.out) {
    io.out(markdown + "\n");
  }

  if (!opts.quiet) {
    const summary = report.diagnostics.summary;
    io.err(
      `hearth: ${summary.ok} ok · ${summary.unsupported} unsupported · ${summary.error} error · ` +
      `${report.acceptedButDidNothing.length} accepted-but-did-nothing\n` +
      "hearth: that is a Hearth Report section. Paste it into an issue at\n" +
      "        https://github.com/andycywu/hearth/issues/new — or open a PR adding it to\n" +
      "        docs/platform/capability-matrix.md.\n",
    );
  }
  // The exit code is about the *run*, not the device: a television that refuses
  // everything still produced a complete report, and that report is the point.
  return 0;
}
