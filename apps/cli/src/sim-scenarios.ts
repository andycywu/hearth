/**
 * What a television can do to a command, written down as scenarios with the outcome each must produce.
 *
 * Each one is a sentence said to the whole stack — skills, planner, policy, executor, read-back, reply — with the
 * simulated set (sim-tv.ts) at the far end misbehaving in one named way. The expectation is the outcome word of every
 * step, in order, and where it matters the state the set was left in and a phrase of the reply. A scenario that
 * expects `failed` is not a failing scenario: it passes when the box says `failed` about a set that did not do it.
 *
 * Some of these pin a limit rather than a success, and say so in `gap`: nothing in this room can wake the
 * television, an application the set does not have falls through to conversation, and nothing in the HAL can read
 * whether a port has a signal. They are here so that the day one of them changes, a test says so.
 *
 * No model is used. What is measured is what the box does by itself.
 */
import type { Phones } from "./family.js";
import { Agent } from "@hearthkit/core";
import { createWebAdapter } from "@hearthkit/adapter-web";
import { createCecTransport, createMockCecBus, MOCK_LIVING_ROOM } from "@hearthkit/adapter-cec";
import { parseArgs } from "./args.js";
import { createNoModelPilotClient } from "./no-modelpilot.js";
import { assembleRoom } from "./room.js";
import { createSimTv, simPlatform, type SimFaults, type SimState, type SimTv } from "./sim-tv.js";
import { answerTurn } from "./voice-loop.js";
import { verifyAppLaunches } from "./app-launch.js";
import type { AppControl, PlatformProvider } from "@hearthkit/platform-api";

const NO_APPS = {} as AppControl;

/** How long the simulated set is given to answer a call in a scenario. The real bound is 6 s (tv-module.ts); the mechanism is the same. */
export const SIM_TIMEOUT_MS = 150;

export type StepStatus = "verified" | "satisfied" | "unverified" | "unsupported" | "failed" | "denied" | "skipped";

export interface SimScenario {
  id: string;
  family: "power" | "input" | "application" | "volume" | "mute" | "layout" | "delay" | "accepted-not-performed" | "wrong-reading" | "dropout";
  /** What the set does, in a sentence. */
  title: string;
  start?: Partial<SimState>;
  /** Said first, before any fault is switched on, so the box knows the room. */
  warm?: string[];
  faults?: SimFaults;
  say: string;
  expect: {
    /** The outcome of each step, in order. Empty: nothing was sent to change anything. */
    steps: StepStatus[];
    /** The set afterwards — only the fields named. */
    state?: Partial<SimState>;
    /** A phrase the reply must contain. */
    reply?: RegExp;
  };
  /** A limit this scenario pins rather than a behaviour it approves of. */
  gap?: string;
}

export interface SimRun {
  statuses: StepStatus[];
  reply: string;
  record: string[];
  state: SimState;
  /** Calls the set received during the scenario's own sentence. */
  sent: string[];
  ms: number;
}

/** A room with the simulated set in it, a console on the bus, and an agent that has probed it. */
export async function simRoom(o: { start?: Partial<SimState>; timeoutMs?: number } = {}): Promise<{ agent: Agent; sim: SimTv; platform: PlatformProvider }> {
  const base = createWebAdapter();
  await base.init();
  const sim = createSimTv(o.start ? { state: o.start } : {});
  const platform = simPlatform(base, sim, { timeoutMs: o.timeoutMs ?? SIM_TIMEOUT_MS });
  const room = await assembleRoom(parseArgs(["--room", "demo"]), platform, {
    persist: false, tv: sim.tv,
    transports: async () => [createCecTransport(createMockCecBus(structuredClone(MOCK_LIVING_ROOM)))],
  });
  const agent = new Agent({
    platform, llm: createNoModelPilotClient(), devices: room.devices, capabilities: room.capabilities, tools: room.tools,
    confirm: async () => true,
  });
  verifyAppLaunches(agent.capabilities);
  await agent.probeCapabilities();
  platforms.set(sim, platform);
  return { agent, sim, platform };
}

/**
 * The platform each simulated set was wrapped in. A sentence asks the platform, as the CLI does, and not the module
 * behind it: asking the module directly once let a read the platform did not carry pass every scenario (2026-12-02).
 */
const platforms = new WeakMap<SimTv, PlatformProvider>();

/** One sentence to an agent, and what came of it. A turn that throws is a reply, not a crash: that is how the CLI treats it. */
export async function sayTo(agent: Agent, sim: SimTv, say: string, household: { watchSource?: string; rememberWatchSource?: (source: string) => Promise<void>; phones?: Phones } = {}): Promise<SimRun> {
  const from = sim.sent.length;
  const began = Date.now();
  let reply: string;
  let record: string[] = [];
  try {
    const system = platforms.get(sim)?.system;
    const hasSignal = system?.hasSignal ? () => system.hasSignal!() : undefined;
    const turn = await answerTurn(agent, say, { apps: sim.apps(NO_APPS), watchConfirmMs: 0, ...household, ...(hasSignal ? { picture: { hasSignal, settleMs: 0, lockMs: 0 } } : {}) });
    reply = turn.text; record = turn.record;
  } catch (err) {
    reply = `That didn't work: ${err instanceof Error ? err.message : String(err)}`;
  }
  return {
    statuses: record.filter((line) => / — [a-z]+/.test(line)).map((line) => / — ([a-z]+)/.exec(line)?.[1] as StepStatus),   // a note beside a step is not a step
    reply, record, state: { ...sim.state }, sent: sim.sent.slice(from), ms: Date.now() - began,
  };
}

export async function runScenario(s: SimScenario): Promise<SimRun> {
  const { agent, sim } = await simRoom(s.start ? { start: s.start } : {});
  for (const line of s.warm ?? []) await sayTo(agent, sim, line);
  if (s.faults) sim.arm(s.faults);
  return sayTo(agent, sim, s.say);
}

/** Whether a run is what the scenario said it would be; the reasons it is not, if any. */
export function judgeScenario(s: SimScenario, run: SimRun): string[] {
  const wrong: string[] = [];
  if (run.statuses.join(",") !== s.expect.steps.join(",")) wrong.push(`steps were [${run.statuses.join(", ")}], expected [${s.expect.steps.join(", ")}]`);
  for (const [key, value] of Object.entries(s.expect.state ?? {})) {
    const actual = run.state[key as keyof SimState];
    if (actual !== value) wrong.push(`the set's ${key} is ${String(actual)}, expected ${String(value)}`);
  }
  if (s.expect.reply && !s.expect.reply.test(run.reply)) wrong.push(`the reply "${run.reply}" does not match ${String(s.expect.reply)}`);
  return wrong;
}

export const SIM_SCENARIOS: SimScenario[] = [
  // — power —
  { id: "power-console-on", family: "power", title: "a console in standby wakes over CEC and the set goes to its port",
    say: "play ps5", expect: { steps: ["verified", "verified"], state: { input: "hdmi2" }, reply: /The ps5 is on\. Switched to HDMI 2\./ } },
  { id: "power-tv-off", family: "power", title: "the television is put in standby through its module, which cannot say whether it went",
    say: "turn off the tv", expect: { steps: ["unverified"], state: { power: "standby" }, reply: /I sent the command to turn off the TV, but nothing here can confirm it\./ } },
  { id: "power-tv-off-ignored", family: "power", title: "the set acknowledges standby and stays on — and nothing can read that either",
    faults: { ackOnly: ["powerStandby"] },
    say: "turn off the tv", expect: { steps: ["unverified"], state: { power: "on" }, reply: /nothing here can confirm it/ } },
  { id: "power-tv-on", family: "power", title: "the television is asked to turn on",
    say: "turn on the tv", expect: { steps: [], reply: /can't do that on this TV: devices\.tv\.power/ },
    gap: "nothing in this room can wake the television itself" },
  { id: "power-console-on-input-ignored", family: "power", title: "the console wakes, and the set acknowledges the input switch and stays where it was",
    faults: { ackOnly: ["setInputSource"] },
    say: "play ps5", expect: { steps: ["verified", "failed"], state: { input: "hdmi1" }, reply: /The ps5 is on\. I couldn't switch to HDMI 2: read back tv\.input = hdmi1/ } },

  // — input —
  { id: "input-hdmi1", family: "input", title: "HDMI 1 from another port", start: { input: "hdmi3" },
    say: "switch to hdmi 1", expect: { steps: ["verified"], state: { input: "hdmi1" } } },
  { id: "input-hdmi2", family: "input", title: "HDMI 2",
    say: "switch to hdmi 2", expect: { steps: ["verified"], state: { input: "hdmi2" } } },
  { id: "input-hdmi3", family: "input", title: "HDMI 3",
    say: "switch to hdmi 3", expect: { steps: ["verified"], state: { input: "hdmi3" } } },
  { id: "input-hdmi4", family: "input", title: "HDMI 4",
    say: "switch to hdmi 4", expect: { steps: ["verified"], state: { input: "hdmi4" } } },
  { id: "input-already-there", family: "input", title: "the port it is already on", warm: ["switch to hdmi 2"],
    say: "switch to hdmi 2", expect: { steps: [], state: { input: "hdmi2" }, reply: /already/ } },
  { id: "input-no-signal", family: "input", title: "a port with nothing plugged into it", faults: { noSignal: ["hdmi3"] },
    say: "switch to hdmi 3", expect: { steps: ["verified"], state: { input: "hdmi3", signal: false }, reply: /^Switched to HDMI 3\. Nothing is sending a picture there, though\.$/ } },
  { id: "input-no-signal-unreadable", family: "input", title: "a port with nothing plugged into it, on a set that cannot say so",
    faults: { noSignal: ["hdmi3"], blindToSignal: true },
    say: "switch to hdmi 3", expect: { steps: ["verified"], state: { input: "hdmi3", signal: false }, reply: /^Switched to HDMI 3\.$/ } },

  // — applications —
  { id: "app-launch", family: "application", title: "an installed application is asked for, and comes to the front",
    say: "open netflix", expect: { steps: ["verified"], state: { app: "com.netflix.ninja" }, reply: /^Opened Netflix\.$/ } },
  { id: "app-launch-zh", family: "application", title: "the same, asked in Chinese",
    say: "打開 YouTube", expect: { steps: ["verified"], state: { app: "com.youtube.tv" }, reply: /^已打開 YouTube。$/ } },
  { id: "app-launch-broken", family: "application", title: "an application that is listed, accepts the launch and never comes to the front", faults: { launchFails: ["tv.broken.app"] },
    say: "open brokenflix", expect: { steps: ["unverified"], state: { app: undefined }, reply: /I sent the command to open Brokenflix, but nothing here can confirm it\./ } },
  { id: "app-launch-other-in-front", family: "application", title: "the launch is accepted and another application stays in front", warm: ["open netflix"], faults: { launchFails: ["tv.broken.app"] },
    say: "open brokenflix", expect: { steps: ["failed"], state: { app: "com.netflix.ninja" }, reply: /I couldn't open Brokenflix: read back tv\.foregroundApp = com\.netflix\.ninja/ } },
  { id: "app-launch-blind", family: "application", title: "the application starts on a set that cannot say which one is in front", faults: { blindToApps: true },
    say: "open netflix", expect: { steps: ["unverified"], state: { app: "com.netflix.ninja" }, reply: /nothing here can confirm it/ } },
  { id: "app-launch-already", family: "application", title: "the application that is already in front", warm: ["open netflix"],
    say: "open netflix", expect: { steps: [], state: { app: "com.netflix.ninja" }, reply: /already/ } },
  { id: "app-launch-unknown", family: "application", title: "an application the set does not have",
    say: "open disney", expect: { steps: [], state: { app: undefined }, reply: /^I couldn't find an app called "disney" on the television\.$/ } },

  // — volume —
  { id: "volume-up", family: "volume", title: "louder, from 30",
    say: "volume up", expect: { steps: ["verified"], state: { volume: 40 }, reply: /The volume is now 40\./ } },
  { id: "volume-down", family: "volume", title: "quieter, from 30",
    say: "volume down", expect: { steps: ["verified"], state: { volume: 20 }, reply: /The volume is now 20\./ } },
  { id: "volume-absolute", family: "volume", title: "a number",
    say: "set the volume to 20", expect: { steps: ["verified"], state: { volume: 20 } } },
  { id: "volume-floor", family: "volume", title: "quieter, when it is already at 0", start: { volume: 0 },
    say: "volume down", expect: { steps: [], state: { volume: 0 }, reply: /already/ } },
  { id: "volume-ceiling", family: "volume", title: "louder, when it is already at 100", start: { volume: 100 },
    say: "volume up", expect: { steps: [], state: { volume: 100 }, reply: /already/ } },
  { id: "volume-set-caps", family: "volume", title: "a set whose volume stops at 60 is asked for 100", faults: { volumeMax: 60 },
    say: "set the volume to 100", expect: { steps: ["failed"], state: { volume: 60 }, reply: /read back tv\.volume = 60, wanted tv\.volume = 100/ } },
  { id: "volume-steps", family: "volume", title: "a set that moves in steps of 5 is asked for 43", faults: { volumeStep: 5 },
    say: "set the volume to 43", expect: { steps: ["verified"], state: { volume: 45 }, reply: /The volume is now 45\./ } },

  // — mute —
  { id: "mute-on", family: "mute", title: "mute",
    say: "mute", expect: { steps: ["verified"], state: { muted: true }, reply: /^Muted\./ } },
  { id: "mute-off", family: "mute", title: "unmute", start: { muted: true },
    say: "unmute", expect: { steps: ["verified"], state: { muted: false }, reply: /^Unmuted\./ } },
  { id: "mute-twice", family: "mute", title: "mute, when it already is", warm: ["mute"],
    say: "mute", expect: { steps: [], state: { muted: true }, reply: /already/ } },

  // — layout —
  { id: "layout-panel", family: "layout", title: "the picture made smaller",
    say: "make the picture smaller", expect: { steps: ["verified"], state: { layout: "panel" } } },

  // — answers that come late —
  { id: "delay-short", family: "delay", title: "every call answers 20 ms late", faults: { delayMs: 20 },
    say: "set the volume to 20", expect: { steps: ["verified"], state: { volume: 20 } } },
  { id: "delay-long", family: "delay", title: "every call answers at two thirds of the limit", faults: { delayMs: 100 },
    say: "set the volume to 20", expect: { steps: ["verified"], state: { volume: 20 } } },
  { id: "delay-past-limit-write", family: "delay", title: "the write is performed, and its answer comes after the limit", faults: { delayMs: { setVolume: 300 } },
    say: "set the volume to 20", expect: { steps: ["verified"], state: { volume: 20 }, reply: /The volume is now 20\./ } },
  { id: "delay-past-limit-input", family: "delay", title: "the input switches, and says so after the limit", faults: { delayMs: { setInputSource: 300 } },
    say: "switch to hdmi 2", expect: { steps: ["verified"], state: { input: "hdmi2" } } },
  { id: "volume-asked", family: "volume", title: "the volume is asked for, not changed",
    say: "what's the volume", expect: { steps: [], state: { volume: 30 }, reply: /^The volume is 30\.$/ } },
  { id: "volume-asked-muted", family: "volume", title: "the volume is asked for in Chinese, of a muted set", start: { muted: true },
    say: "現在音量多少", expect: { steps: [], reply: /^現在音量是 30，目前是靜音。$/ } },
  { id: "delay-past-limit-read", family: "delay", title: "the volume is asked for and the reading does not arrive in time", faults: { delayMs: { getVolume: 300 } },
    say: "what's the volume", expect: { steps: [], reply: /^I couldn't read the volume from the television just now\.$/ } },
  { id: "dropout-asked", family: "dropout", title: "the input is asked for while the set is gone", faults: { offline: { after: 0, for: 50 } },
    say: "which input is it on", expect: { steps: [], reply: /^I couldn't read which input the television is on just now\.$/ } },

  // — accepted and not performed —
  { id: "ack-volume", family: "accepted-not-performed", title: "the volume command is acknowledged and nothing changes", faults: { ackOnly: ["setVolume"] },
    say: "set the volume to 20", expect: { steps: ["failed"], state: { volume: 30 }, reply: /read back tv\.volume = 30, wanted tv\.volume = 20.*Shall I try again\?/ } },
  { id: "ack-mute", family: "accepted-not-performed", title: "mute is acknowledged and the sound stays on", faults: { ackOnly: ["setMute"] },
    say: "mute", expect: { steps: ["failed"], state: { muted: false }, reply: /I couldn't mute the TV/ } },
  { id: "ack-input", family: "accepted-not-performed", title: "the input switch is acknowledged and the picture stays", faults: { ackOnly: ["setInputSource"] },
    say: "switch to hdmi 2", expect: { steps: ["failed"], state: { input: "hdmi1" } } },
  { id: "ack-layout", family: "accepted-not-performed", title: "the layout is acknowledged and the picture stays full", faults: { ackOnly: ["setLayout"] },
    say: "make the picture smaller", expect: { steps: ["failed"], state: { layout: "fullscreen" } } },
  { id: "refused-mute", family: "accepted-not-performed", title: "the set refuses the command outright", faults: { fail: { setMute: "the set refused" } },
    say: "mute", expect: { steps: ["failed"], state: { muted: false }, reply: /the set refused/ } },

  // — a reading that is wrong once —
  { id: "lie-volume", family: "wrong-reading", title: "the first volume reading after the command is wrong, the next is true", faults: { lieOnce: { getVolume: 55 } },
    say: "set the volume to 20", expect: { steps: ["verified"], state: { volume: 20 }, reply: /The volume is now 20\./ } },
  { id: "lie-mute", family: "wrong-reading", title: "the first mute reading after the command is wrong, the next is true", faults: { lieOnce: { getMute: false } },
    say: "mute", expect: { steps: ["verified"], state: { muted: true } } },

  // — a set that goes away —
  { id: "dropout-after-write", family: "dropout", title: "the set takes the command, drops off for two calls, and is back", faults: { offline: { after: 1, for: 2 } },
    say: "set the volume to 20", expect: { steps: ["verified"], state: { volume: 20 }, reply: /The volume is now 20\./ } },
  { id: "dropout-gone", family: "dropout", title: "the set is gone for the whole turn", faults: { offline: { after: 0, for: 50 } },
    say: "set the volume to 20", expect: { steps: ["failed"], state: { volume: 30 }, reply: /no route to the television.*Shall I try again\?/ } },
];
