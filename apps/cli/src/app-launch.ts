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

/** The one installed application that name means, or undefined: not found, or more than one and none exactly it. */
export async function findApp(apps: Pick<AppControl, "findAppsByName">, name: string): Promise<AppEntry | undefined> {
  let found: AppEntry[];
  try { found = await apps.findAppsByName(name); } catch { return undefined; }
  const exact = found.filter((a) => a.name.trim().toLowerCase() === name.trim().toLowerCase());
  if (exact.length === 1) return exact[0];
  return found.length === 1 ? found[0] : undefined;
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
  const app = await findApp(apps, name);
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

/** Make `tv.app.launch` verify against the reader, where both are in the graph. Core says `none`: it cannot assume the reader. */
export function verifyAppLaunches(graph: CapabilityGraph): void {
  const launch = graph.get("tv.app.launch");
  if (!launch || !graph.get(FOREGROUND_READER)) return;
  launch.verification = { kind: "read_back", capability: FOREGROUND_READER, predicate: { path: W.tvForegroundApp, equals: "{appId}" } };
}
