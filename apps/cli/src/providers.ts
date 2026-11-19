/**
 * Who performs each action on this box — or that nothing does.
 *
 * A Pi beside a television reaches it three ways at once: its own audio stack, HDMI-CEC, and a module that talks to
 * the set over the network. Which of them answers "set the volume" was only discoverable by reading the code or
 * watching which tool was called. `hearth report` now says, per action, and says "nothing" where nothing can —
 * which is the answer a person debugging "it said done and the television did not move" needs first.
 *
 * It is read from the capability graph after the boot probe, so it is what the planner will actually use: a
 * capability the probe withdrew is reported as nothing, with the probe's reason.
 *
 * Three things it states that the graph does not know, all found by reading the first report from the Pi
 * (2026-11-19), which gave "press a remote key" and "launch an application" to the box as if it could do them to
 * the television:
 *
 *  - On a Pi with no television module, the volume it sets is the Pi's own. True by construction (the Linux adapter
 *    drives the box's audio stack), and the commonest way for a `verified` volume change to leave the room exactly
 *    as loud as before.
 *  - The applications a Pi can launch are the ones installed on the Pi, not the television's.
 *  - A box whose key injection says it is not available performs no key presses. The boot probe only reads, so it
 *    never finds that out; the adapter is asked directly.
 */
import type { Capability, CapabilityGraph } from "@hearthkit/core";
import type { TvModule } from "./tv-module.js";

export interface ProviderRow {
  /** "set the volume" */
  action: string;
  /** "the television module (titan @ 10.0.0.2)", "HDMI-CEC", "this box (linux)", or "nothing — <why>". */
  provider: string;
  /** False when nothing performs it. */
  available: boolean;
}

/** The catalogue's actions, in the order a person thinks of them, and the HAL member a television module would supply. */
const ACTIONS: Array<{ id: string; action: string; member?: string; slot?: "navigation" | "display"; audio?: boolean; apps?: boolean }> = [
  { id: "tv.audio.get_volume", action: "read the volume", member: "getVolume", audio: true },
  { id: "tv.audio.set_volume", action: "set the volume", member: "setVolume", audio: true },
  { id: "tv.audio.set_mute", action: "mute and unmute", member: "setMute", audio: true },
  { id: "tv.input.get_source", action: "read the input", member: "getInputSource" },
  { id: "tv.input.switch", action: "switch the input", member: "setInputSource" },
  { id: "tv.nav.press_key", action: "press a remote key", slot: "navigation" },
  { id: "tv.display.set_layout", action: "move the picture", slot: "display" },
  { id: "tv.app.launch", action: "launch an application", apps: true },
];

export function actionProviders(
  graph: Pick<CapabilityGraph, "get" | "list" | "reasons">,
  o: {
    tv?: TvModule | undefined; platform: string;
    /** What the box's own key injection says about itself (`navigation.isAvailable()`); undefined when it does not say. */
    keysAvailable?: boolean | undefined;
  },
): ProviderRow[] {
  const moduleName = `the television module${o.tv?.name ? ` (${o.tv.name})` : ""}`;
  const fromModule = (a: (typeof ACTIONS)[number]): boolean =>
    a.slot ? Boolean(o.tv?.[a.slot]) : a.member ? typeof (o.tv?.system as Record<string, unknown> | undefined)?.[a.member] === "function" : false;
  const why = (c: Capability | undefined, id: string): string =>
    c ? (graph.reasons.get(`${id}@${c.provider}`) ?? graph.reasons.get(id) ?? "withdrawn by the boot probe") : "not offered on this box";
  const label = (c: Capability): string => (c.provider === "cec" ? "HDMI-CEC" : `this box (${c.provider})`);

  const rows: ProviderRow[] = ACTIONS.map((a) => {
    const c = graph.get(a.id);
    if (!c || c.status === "withdrawn") return { action: a.action, provider: `nothing — ${why(c, a.id)}`, available: false };
    const unproven = c.status === "unverified" ? ", unproven on this set" : "";
    if (fromModule(a)) return { action: a.action, provider: moduleName + unproven, available: true };
    if (a.slot === "navigation" && o.keysAvailable === false) {
      return { action: a.action, provider: "nothing — key injection is not available on this box", available: false };
    }
    const own = o.platform !== "linux" ? ""
      : a.audio ? " — the box's own audio, not the television's"
      : a.apps ? " — applications installed on the box, not the television's"
      : "";
    return { action: a.action, provider: label(c) + own + unproven, available: true };
  });

  // Power is per device and per transport: one row for each device something can switch.
  const power = graph.list().filter((c) => /\.power\.(on|off)$/.test(c.id));
  const seen = new Set<string>();
  for (const c of power.sort((x, y) => x.id.localeCompare(y.id))) {
    if (seen.has(c.id)) continue;
    seen.add(c.id);
    const best = graph.get(c.id)!;
    const [device, , verb] = c.id.split(".");
    const action = `turn ${verb} ${device === "tv" ? "the television" : `the ${device}`}`;
    rows.push(best.status === "withdrawn"
      ? { action, provider: `nothing — ${why(best, c.id)}`, available: false }
      : { action, provider: label(best) + (best.status === "unverified" ? ", unproven on this set" : ""), available: true });
  }
  if (typeof o.tv?.system?.powerStandby === "function" && !seen.has("tv.power.off")) {
    rows.push({ action: "turn off the television", provider: moduleName, available: true });
  }
  return rows;
}

/** The rows as report notes: one line per provider, with what it performs, and one for what nothing does. */
export function providerNotes(rows: readonly ProviderRow[]): string[] {
  const by = new Map<string, string[]>();
  for (const r of rows.filter((r) => r.available)) by.set(r.provider, [...(by.get(r.provider) ?? []), r.action]);
  const notes = [...by.entries()].map(([provider, actions]) => `performed by ${provider}: ${actions.join(", ")}`);
  for (const r of rows.filter((r) => !r.available)) notes.push(`performed by ${r.provider}: ${r.action}`);
  return notes;
}
