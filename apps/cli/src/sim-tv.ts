/**
 * A television that is not there, and misbehaves on request.
 *
 * Everything this project claims is about what happens when a set does something other than what it was told: takes
 * the command and does nothing, answers late, answers wrongly once, falls off the network and comes back. Until now
 * each of those could only be met on the real set, on the day it chose to happen. This is a deterministic stand-in
 * behind the same `TvModule` contract a real television's module implements (tv-module.ts), so the timeout, the
 * read-back and the reply are the real ones and only the glass is imitated.
 *
 * It keeps a state, a list of every call it received, and a set of faults a scenario switches on:
 *
 *  - `delayMs`   — every call, or named calls, answer this late.
 *  - `ackOnly`   — a write that resolves and changes nothing: accepted, not performed.
 *  - `lieOnce`   — a read that returns a wrong value once and the truth after.
 *  - `fail`      — a call that throws.
 *  - `offline`   — after so many calls the set stops answering for so many more, then is back.
 *  - `volumeMax` / `volumeStep` — a set whose volume stops short of 100, or moves in steps.
 *  - `noSignal`  — ports with nothing plugged in. The input still switches, and the set says there is no signal.
 *  - `blindToSignal` — a set that cannot say whether a port has a signal, which is most of them.
 *  - `launchFails` — applications that are listed and do not start.
 *  - `blindToApps` — a set that cannot say which application is in front.
 *
 * No clock is faked: a delay is a real `setTimeout`, kept to tens of milliseconds by the scenarios, so what is
 * exercised is the same code path a slow set exercises.
 *
 * `createTv(env)` makes it loadable as `--tv-module`, for trying the whole CLI with no television. Given
 * `HEARTH_SIM_TV_STATE=<file>` it keeps its state in that file, so a second process — the replay tool, reading the
 * set before and after a turn — sees the same television.
 */
import { readFileSync, writeFileSync } from "node:fs";
import type { AppControl, AppEntry, InputSource, PlatformProvider, ScreenLayout } from "@hearthkit/platform-api";
import { withTv, type TvModule } from "./tv-module.js";

export type SimOp =
  | "getVolume" | "setVolume" | "getMute" | "setMute" | "getInputSource" | "setInputSource" | "powerStandby"
  | "getLayout" | "setLayout" | "launchApp" | "getForegroundApp" | "hasSignal";

export interface SimState {
  power: "on" | "standby";
  volume: number;
  muted: boolean;
  input: string;
  layout: ScreenLayout;
  /** The application in front, by id; undefined when the picture is an input. */
  app?: string | undefined;
  /** False after switching to a port with nothing on it. Nothing in the HAL reads this. */
  signal: boolean;
}

export interface SimFaults {
  delayMs?: number | Partial<Record<SimOp, number>>;
  ackOnly?: SimOp[];
  lieOnce?: Partial<Record<SimOp, unknown>>;
  fail?: Partial<Record<SimOp, string>>;
  /** After `after` calls the next `for` calls are not answered at all (they throw at once: no route), then the set is back. */
  offline?: { after: number; for: number };
  volumeMax?: number;
  volumeStep?: number;
  noSignal?: string[];
  blindToSignal?: boolean;
  launchFails?: string[];
  /** The set cannot say which application is in front (its adapter answers `null`). */
  blindToApps?: boolean;
}

export interface SimTv {
  tv: TvModule;
  /** The base platform's applications with this set's launching laid over them. */
  apps(base: AppControl): AppControl;
  state: SimState;
  /** Every call received, in order: `setVolume(20)`, `getVolume`. A call made while offline is listed with ` ✗`. */
  sent: string[];
  faults: SimFaults;
  /** Switch faults on from now: `offline.after` counts calls from this moment, so a start-up probe does not spend it. */
  arm(faults: SimFaults): void;
}

export const SIM_APPS: AppEntry[] = [
  { id: "com.netflix.ninja", name: "Netflix" },
  { id: "com.youtube.tv", name: "YouTube" },
  { id: "tv.broken.app", name: "Brokenflix" },
];

export const SIM_START: SimState = { power: "on", volume: 30, muted: false, input: "hdmi1", layout: "fullscreen", signal: true };

export function createSimTv(o: { state?: Partial<SimState>; faults?: SimFaults; stateFile?: string | undefined } = {}): SimTv {
  const state: SimState = { ...SIM_START, ...o.state };
  const faults: SimFaults = { ...o.faults };
  const sent: string[] = [];
  let calls = 0;

  const load = (): void => {
    if (!o.stateFile) return;
    try { Object.assign(state, JSON.parse(readFileSync(o.stateFile, "utf8")) as Partial<SimState>); } catch { /* first use: the starting state stands */ }
  };
  const save = (): void => { if (o.stateFile) writeFileSync(o.stateFile, JSON.stringify(state) + "\n"); };

  /** One call arriving at the set: logged, delayed, refused or let through. Returns whether a write should take. */
  const arrive = async (op: SimOp, arg?: unknown): Promise<boolean> => {
    const n = calls++;
    const line = arg === undefined ? op : `${op}(${String(arg)})`;
    const off = faults.offline;
    if (off && n >= off.after && n < off.after + off.for) {
      sent.push(`${line} ✗`);
      throw new Error("no route to the television");
    }
    sent.push(line);
    const delay = typeof faults.delayMs === "number" ? faults.delayMs : faults.delayMs?.[op];
    if (delay) await new Promise((resolve) => setTimeout(resolve, delay));
    const failure = faults.fail?.[op];
    if (failure) throw new Error(failure);
    load();
    return !faults.ackOnly?.includes(op);
  };

  /** A read: the truth, unless a lie is waiting, which is then spent. */
  const read = async <T>(op: SimOp, truth: () => T): Promise<T> => {
    await arrive(op);
    if (faults.lieOnce && op in faults.lieOnce) {
      const lie = faults.lieOnce[op] as T;
      delete faults.lieOnce[op];
      return lie;
    }
    return truth();
  };

  const tv: TvModule = {
    name: "simulated television",
    system: {
      getVolume: () => read("getVolume", () => state.volume),
      setVolume: async (level: number) => {
        if (!await arrive("setVolume", level)) return;
        const step = faults.volumeStep ?? 1;
        state.volume = Math.max(0, Math.min(faults.volumeMax ?? 100, Math.round(level / step) * step));
        save();
      },
      getMute: () => read("getMute", () => state.muted),
      setMute: async (mute: boolean) => { if (await arrive("setMute", mute)) { state.muted = mute; save(); } },
      getInputSource: () => read("getInputSource", () => state.input as InputSource),
      setInputSource: async (source: InputSource) => {
        if (!await arrive("setInputSource", source)) return;
        state.input = source; state.app = undefined; state.signal = !faults.noSignal?.includes(source);
        save();
      },
      powerStandby: async () => { if (await arrive("powerStandby")) { state.power = "standby"; save(); } },
      hasSignal: () => read("hasSignal", () => (faults.blindToSignal ? undefined : state.signal)),
    },
    display: {
      getLayout: () => read("getLayout", () => state.layout),
      setLayout: async (layout: ScreenLayout) => { if (await arrive("setLayout", layout)) { state.layout = layout; save(); } },
    },
  };

  const apps = (base: AppControl): AppControl => ({
    ...base, ...appControl,
  });
  const appControl: Partial<AppControl> = {
    listInstalledApps: async () => SIM_APPS,
    findAppsByName: async (query) => SIM_APPS.filter((a) => a.name.toLowerCase().includes(query.toLowerCase())),
    launchApp: async (appId) => {
      if (!SIM_APPS.some((a) => a.id === appId)) throw new Error(`no application ${appId} on this television`);
      if (!await arrive("launchApp", appId)) return;
      if (faults.launchFails?.includes(appId)) return;          // listed, accepted, and it never comes to the front
      state.app = appId; save();
    },
    getForegroundApp: () => read("getForegroundApp", () => (faults.blindToApps ? null : SIM_APPS.find((a) => a.id === state.app) ?? null)),
  };
  tv.apps = appControl;

  const arm = (more: SimFaults): void => {
    for (const key of Object.keys(faults) as (keyof SimFaults)[]) delete faults[key];
    Object.assign(faults, structuredClone(more));
    calls = 0;
  };
  return { tv, apps, state, sent, faults, arm };
}

/** A box's platform driving the simulated set: the television's calls bounded as a real module's are. */
export function simPlatform(base: PlatformProvider, sim: SimTv, opts: { timeoutMs?: number } = {}): PlatformProvider {
  return withTv(base, sim.tv, opts);
}

/** `--tv-module apps/cli/dist/sim-tv.js`: the whole CLI against no television. `HEARTH_SIM_TV_STATE` shares its state with another process. */
export function createTv(env: Record<string, string | undefined>): TvModule {
  return createSimTv({ stateFile: env.HEARTH_SIM_TV_STATE?.trim() || undefined }).tv;
}
