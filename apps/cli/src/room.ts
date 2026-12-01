/**
 * What is in the room, and how far this box can reach into it.
 *
 * The same assembly `@hearthkit/host` does for a television — discover, then
 * ask each transport what it can do given what was found — minus the window.
 * Shared between the agent and `hearth report` so the two cannot disagree about
 * which devices exist, which was exactly the kind of drift the host package was
 * created to end.
 */
import {
  discoverRoom, attachTransports, transportSources, deviceTreeText,
  createDevicePowerCapabilities, toolsFromCapabilities, W,
  defineTool, type DeviceGraph, type DeviceTransport, type Capability, type Tool,
} from "@hearthkit/core";
import type { PlatformProvider } from "@hearthkit/platform-api";
import type { TvModule } from "./tv-module.js";
import { foregroundReadBack } from "./app-launch.js";
import type { CliOptions } from "./args.js";

export interface AssembledRoom {
  devices: DeviceGraph;
  capabilities: Capability[];
  tools: Tool[];
  /** What each transport said about its reach, one line each — for the report's notes. */
  notes: string[];
  /** The room as a tree, one line each — for the startup log. */
  tree: string[];
}

export interface RoomDeps {
  /** Persist discovery results to the platform's store. Off for a report. */
  persist?: boolean;
  /** Substituted in tests; defaults to the real CEC adapter on linux. */
  transports?: (opts: CliOptions) => Promise<DeviceTransport[]>;
  /** Substituted in tests; the real one reads /sys, /proc and `vcgencmd`. */
  hostStatus?: Tool[];
  /** The television module this run drives the set through, if any: its standby becomes `tv.power.off` where nothing else offers it. */
  tv?: TvModule | undefined;
}

/**
 * "Is the Pi okay?" — a read-only tool for questions about *this box*, as opposed to the television.
 *
 * Not a capability: nothing here is something the room can be asked to become, so there is no goal to plan and no
 * read-back to do. It is for the model to answer with, through the same tool loop as `get_volume` — and its fields
 * that could not be read come back `null` and named, so the model has nothing to invent a number from.
 */
export async function hostStatusTool(read?: () => Promise<unknown>): Promise<Tool> {
  const readStatus = read ?? (async () => (await import("@hearthkit/adapter-linux")).readHostStatus());
  return defineTool(
    {
      name: "get_host_status",
      description:
        "Read the health of the computer Hearth runs on (the Raspberry Pi, not the television): CPU temperature in °C, free and total memory in MB, " +
        "1-minute load, uptime in seconds, and whether its power supply is under-voltage or throttled right now or has been since boot. " +
        "Read-only. A field that could not be measured is null and listed in `unreadable`; never guess it.",
      parameters: {},
    },
    async () => readStatus(),
  );
}

/** How long a CEC power command waits for the device to get there (adapter-cec `settleMs`): a set takes seconds to go dark. */
export const CEC_SETTLE_MS = 8_000;

export async function assembleRoom(
  opts: CliOptions,
  platform: PlatformProvider,
  deps: RoomDeps = {},
): Promise<AssembledRoom> {
  const transports = await (deps.transports ?? defaultTransports)(opts);
  const devices = await discoverRoom(platform, {
    room: opts.room,
    persist: deps.persist ?? true,
    ...(transports.length ? { sources: transportSources(transports) } : {}),
  });
  const reach = await attachTransports(devices, transports);
  const standby = moduleStandby(platform, deps.tv, reach.capabilities);
  // What a launched application is verified against (app-launch.ts); the agent's graph is told to use it once built.
  const front = foregroundReadBack(platform);
  const tools = [...reach.tools, ...standby.tools, ...front.tools, ...(deps.hostStatus ?? (opts.platform === "linux" ? [await hostStatusTool()] : []))];

  const notes = [
    ...reach.notes,
    ...reach.failed.map((id) => `${id}: transport failed and was dropped`),
  ];
  const tree = deviceTreeText(devices).split("\n").map((line) => `room: ${line}`);
  return { devices, capabilities: [...reach.capabilities, ...standby.capabilities, ...front.capabilities], tools, notes, tree };
}

/**
 * The television module's standby, as the capability "turn off the tv" plans with.
 *
 * `powerStandby` has been in the HAL from the start and nothing offered it: on a box with a module that could put
 * the set in standby, "turn off the tv" was answered "I can't do that on this TV" (found on the simulated
 * television, 2026-12-01) — while `hearth report` listed the module as the thing that performs it.
 *
 * Offered only where nothing else is: a set reachable over CEC already has `tv.power.off` with a power status to
 * read back, and that is the better route. The module's has nothing to read — the HAL has no power state — so its
 * outcome is `unverified`: sent, and not confirmed. It is a medium-risk step like any standby, so it is asked first.
 */
export function moduleStandby(
  platform: PlatformProvider, tv: TvModule | undefined, existing: readonly Capability[],
): { capabilities: Capability[]; tools: Tool[] } {
  if (typeof tv?.system?.powerStandby !== "function" || existing.some((c) => c.id === "tv.power.off")) return { capabilities: [], tools: [] };
  const off = createDevicePowerCapabilities("tv", "tv-module").find((c) => c.id === "tv.power.off")!;
  const capability: Capability = {
    ...off,
    tool: "tv_module_power_off",
    description: "Put the television into standby through its module.",
    // Nothing reads the set's power through a module, so this is checked against the world — where only our own
    // assumption will be found, which is `unverified` and not a claim.
    verification: { kind: "state", predicate: { path: W.device("tv", "power"), equals: "standby" } },
  };
  return {
    capabilities: [capability],
    tools: toolsFromCapabilities([capability], { "tv.power.off": async () => { await platform.system.powerStandby(); return {}; } }),
  };
}

/**
 * HDMI-CEC through `cec-ctl`, on linux, unless told not to.
 *
 * The transport is built unconditionally and asked `available()` later by
 * `attachTransports`: no `/dev/cec0` is the normal answer on most machines, and
 * it costs one failed `cec-ctl` call to find out. The mock platform gets no
 * transports — it has nothing to be beside.
 */
async function defaultTransports(opts: CliOptions): Promise<DeviceTransport[]> {
  if (opts.platform !== "linux" || opts.cec === false) return [];
  const [{ createLinuxCecTransport }, { createCecTransport }] = await Promise.all([
    import("@hearthkit/adapter-linux"),
    import("@hearthkit/adapter-cec"),
  ]);
  // `remoteTv`: this box is a playback device on one of the TV's HDMI ports, not the TV, so the TV at CEC
  // address 0 is a device to drive — and its power is what "turn off the tv" means.
  return [createCecTransport(createLinuxCecTransport({ device: opts.cec }), { remoteTv: true, settleMs: CEC_SETTLE_MS })];
}
