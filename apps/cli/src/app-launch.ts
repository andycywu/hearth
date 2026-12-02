/**
 * "Open Netflix", planned, asked about and read back like anything else.
 *
 * Opening an application was the one everyday command the box could not close by itself: with no model it said
 * nothing was configured, and with one the model called `launch_app` in conversation — no plan, no outcome word, and
 * a launch that was accepted and never came to the front was reported as done (pinned as a limit by the simulated
 * television, 2026-12-01).
 *
 * Three pieces, all here so the television bundles — at 99 % of their size budget — are not touched:
 *
 *  - `appAsked` takes a whole utterance that is "open <name>" and nothing else, in English or Chinese.
 *  - `findApp` asks the set what is installed and accepts one answer: the application whose name is exactly that, or
 *    the only one that contains it. None, or several, and the sentence goes on to where it always went — a model can
 *    ask "which one?"; this cannot, and it does not guess.
 *  - `foregroundReadBack` gives the capability graph a reader for the application in front and makes
 *    `tv.app.launch` verify against it. So the step is `verified` when the set says that application is in front,
 *    `failed` with the one that is when it is another, and `unverified` when the set cannot say — which is every set
 *    whose adapter answers `null`, the Pi's own among them.
 *
 * Launching interrupts what is on the screen, so it is a medium-risk step and is asked first, as before.
 */
import { toolsFromCapabilities, W, type Agent, type Capability, type CapabilityGraph, type PlanOutcome, type Tool } from "@hearthkit/core";
import type { AppControl, AppEntry, PlatformProvider } from "@hearthkit/platform-api";
import { withoutWakeResidue } from "./status-question.js";

const ASKED: RegExp[] = [
  /^(?:please )?(?:open|launch|start)(?: up)? (?:the )?(.+?)(?: app| application)?(?: please)?$/,
  /^(?:請)?(?:幫我)?(?:打開|開啟|啟動|开启|启动|打开)(.+?)(?:這個)?(?:app|應用程式|应用程序|應用|应用)?$/,
];

/** The application named, when the whole utterance is a request to open one. */
export function appAsked(text: string): string | undefined {
  const said = withoutWakeResidue(text.toLowerCase().replace(/[’`]/g, "'").replace(/[?？!！。.,，、]/g, " ").replace(/\s+/g, " ").trim());
  for (const pattern of ASKED) {
    const name = pattern.exec(said)?.[1]?.trim();
    if (name) return name;
  }
  return undefined;
}

/**
 * "Open the TV" names the television, not an application on it. People say it for "turn it on" — 開電視, word for
 * word — and the power skill's own patterns do not take it, so without this the name "tv" was looked up among the
 * set's applications and a table that matched loosely found one called "… TV".
 */
export function televisionItself(name: string): boolean {
  return /^(?:(?:the|my) )?(?:tv|television|telly|電視機?|电视机?)$/.test(name.trim());
}

/** What the set answered for a name: the one application it means, none, several with none exactly it, or no answer. */
export type AppLookup = { app: AppEntry } | { none: true } | { several: AppEntry[] } | { unasked: true };

export async function lookUpApp(apps: Pick<AppControl, "findAppsByName">, name: string): Promise<AppLookup> {
  let found: AppEntry[];
  try { found = await apps.findAppsByName(name); } catch { return { unasked: true }; }
  const exact = found.filter((a) => a.name.trim().toLowerCase() === name.trim().toLowerCase());
  if (exact.length === 1) return { app: exact[0]! };
  if (found.length === 1) return { app: found[0]! };
  return found.length ? { several: found } : { none: true };
}

/** The one installed application that name means, or undefined: not found, or more than one and none exactly it. */
export async function findApp(apps: Pick<AppControl, "findAppsByName">, name: string): Promise<AppEntry | undefined> {
  const found = await lookUpApp(apps, name);
  return "app" in found ? found.app : undefined;
}

/**
 * What to say when a name is not one application on the set. Said by the box, and nothing is sent.
 *
 * It used to go on to conversation, "where a model can ask which". On the first real set (2026-12-01) the model did
 * not ask: given a name the set did not have, it searched for the nearest one and launched that — another
 * application on the screen, nobody asked, and no outcome word. A name the set does not have is something the box
 * knows by itself, so it says so.
 */
export function sayNoSuchApp(found: Exclude<AppLookup, { app: AppEntry }>, name: string, language: "en" | "zh"): string {
  if ("several" in found) {
    const listed = found.several.map((a) => a.name);
    return language === "zh"
      ? `符合「${name}」的應用程式不只一個：${listed.join("、")}。請說完整的名稱。`
      : `More than one app matches "${name}": ${listed.join(", ")}. Say its full name.`;
  }
  if ("unasked" in found) {
    return language === "zh" ? "現在問不到電視有哪些應用程式。" : "I couldn't ask the television which apps it has just now.";
  }
  return language === "zh" ? `電視上找不到叫「${name}」的應用程式。` : `I couldn't find an app called "${name}" on the television.`;
}

/** The names of applications this run has resolved, by id — so a reply can say "Opened Netflix." and not an id. */
const names = new Map<string, string>();
export function appName(id: string): string {
  return names.get(id) ?? id;
}

/**
 * Open it: a goal that the application is in front, planned and executed by the agent. Undefined when the set has no
 * such application (or several) — the caller goes on as if this file were not here.
 */
export async function openApp(
  agent: Agent, apps: Pick<AppControl, "findAppsByName">, name: string, run: { signal?: AbortSignal } = {},
): Promise<PlanOutcome | undefined> {
  return launchFound(agent, await findApp(apps, name), run);
}

/** Pursue "that application is in front" for one already looked up. */
export async function launchFound(agent: Agent, app: AppEntry | undefined, run: { signal?: AbortSignal } = {}): Promise<PlanOutcome | undefined> {
  if (!app) return undefined;
  names.set(app.id, app.name);
  return agent.pursue({ id: "app_open", params: { appId: app.id }, desiredState: [{ path: W.tvForegroundApp, equals: app.id }] }, run);
}

export const FOREGROUND_READER = "tv.app.get_foreground";

/** A reader for the application in front, as a capability and its tool. A set that answers `null` reports nothing. */
export function foregroundReadBack(platform: PlatformProvider): { capabilities: Capability[]; tools: Tool[] } {
  const capability: Capability = {
    id: FOREGROUND_READER,
    name: "Application in front",
    description: "Read which application is in the foreground on the television.",
    device: "tv",
    domain: "app",
    parameters: {},
    tool: "get_foreground_app",
    reads: { appId: W.tvForegroundApp },
    riskLevel: "low",
    verification: { kind: "none", because: "a read has nothing to verify" },
    provider: "cli",
    confidence: 1,
    status: "available",
  };
  return {
    capabilities: [capability],
    tools: toolsFromCapabilities([capability], {
      [FOREGROUND_READER]: async () => {
        const front = await platform.apps.getForegroundApp();
        if (!front) return {};
        names.set(front.id, front.name);
        return { appId: front.id, name: front.name };
      },
    }),
  };
}

/** How long a launch waits for the application to come to the front before the read-back is left to decide. */
export const APP_SETTLE_MS = 4_000;

/**
 * A launch that waits for the application to arrive. On the first real set (2026-12-01) the launch was accepted in
 * 19 ms and the set said the application was in front 450 ms later; the read-back, made at once, read "nothing" and
 * the step was `unverified` for an application that was on the screen. So after the set takes the launch, its
 * foreground is polled until it names that application or `settleMs` have passed — and then this returns either
 * way. It decides nothing: the read-back that follows still says `verified`, `failed` or `unverified`. A set that
 * can never say which application is in front costs the whole wait.
 */
export function patientLaunches(
  platform: PlatformProvider,
  opts: { settleMs?: number; everyMs?: number; sleep?: (ms: number) => Promise<void> } = {},
): PlatformProvider {
  const settleMs = opts.settleMs ?? APP_SETTLE_MS;
  const everyMs = opts.everyMs ?? 250;
  const sleep = opts.sleep ?? ((ms: number) => new Promise<void>((done) => setTimeout(done, ms)));
  const apps = platform.apps;
  const launchApp: AppControl["launchApp"] = async (appId, ...rest) => {
    await apps.launchApp(appId, ...rest);
    for (let waited = 0; waited < settleMs; waited += everyMs) {
      let front: AppEntry | null | undefined;
      try { front = await apps.getForegroundApp(); } catch { return; }
      if (front?.id === appId) return;
      await sleep(everyMs);
    }
  };
  return { ...platform, apps: { ...apps, launchApp } };
}

/** Make `tv.app.launch` verify against the reader, where both are in the graph. Core says `none`: it cannot assume the reader. */
export function verifyAppLaunches(graph: CapabilityGraph): void {
  const launch = graph.get("tv.app.launch");
  if (!launch || !graph.get(FOREGROUND_READER)) return;
  launch.verification = { kind: "read_back", capability: FOREGROUND_READER, predicate: { path: W.tvForegroundApp, equals: "{appId}" } };
}
