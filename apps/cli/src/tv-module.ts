/**
 * A television this box drives, supplied by a module that does not have to live in this repository.
 *
 * On a Pi beside the TV the platform adapter describes the *Pi*: its microphone, its speaker, its own ALSA volume. The
 * television is somewhere else on the network, and how to reach it differs per set — a debugging port on a development
 * build, a vendor bridge, a partner SDK that cannot be published. `--tv-module <path>` loads a module that knows, and
 * its controls take the places the Pi has no business filling: the volume, the input, the picture's layout, the keys.
 *
 * The module's contract is the HAL's own types, so nothing above this file learns there is a second device. A member
 * the module leaves out stays the Pi's — which for input switching is an honest `unsupported`, not a pretend success.
 *
 * A module exports `createTv(env)` (or a default function) returning a `TvModule`; it is handed the environment so it
 * can read its own settings, and is never handed the API key on a command line.
 */
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import {
  hasCapability,
  type AppControl, type DisplayControl, type Navigation, type PlatformProvider, type SystemControl,
} from "@hearthkit/platform-api";

export interface TvModule {
  /** Short name for the startup log, e.g. "living-room set @ 10.0.0.2". */
  name?: string;
  system?: Partial<SystemControl>;
  navigation?: Navigation;
  display?: DisplayControl;
  /**
   * The television's applications: what is installed, launching one, and which is in front. Whatever the module
   * leaves out stays the box's — and a box beside a television has none of its own, so without this "open Netflix"
   * has nothing to open. `getForegroundApp` is what a launch is read back against; a module that cannot tell
   * returns `null`, and the launch is then `unverified`, not assumed.
   */
  apps?: Partial<AppControl>;
  /** Connect. Called once, after the box's own adapter is up. A throw stops the start: a TV that cannot be reached is not one to pretend to drive. */
  init?(): Promise<void>;
  /** Each finished turn — what was asked and what was answered — for a module that shows Hearth on the television. */
  onTurn?(input: string, output: string): void | Promise<void>;
  /**
   * Where a turn has got to, as it happens, so the television can show it: the person is looking at the screen, not at the
   * ring on the box. The ring has always said "heard you", "working", "done"; a module that draws on the picture can now say
   * the same where it is seen. How it looks, and when it goes away, is the module's.
   */
  onVoice?(event: VoiceEvent): void | Promise<void>;
  /**
   * A line that stays on the picture until it is taken down (`undefined`) — for the thing a person has to copy by
   * hand, like a pairing number. A reply (`onTurn`) is there for a few seconds and gone, which is right for a
   * sentence and useless for six digits somebody is typing into a telephone (owner, 2026-12-02: "it went too
   * fast"). Turns that come and go meanwhile must not take it away.
   */
  onNotice?(text: string | undefined): void | Promise<void>;
  close?(): void | Promise<void>;
}

/** One step of a turn, in the order they happen. A typed command starts at `heard`; a spoken one at `awake` if a detector heard the word. */
export type VoiceEvent =
  /** The wake word was heard; the rest of the sentence is being listened for. */
  | { kind: "awake" }
  /** What was recognised — the words that will be acted on, so a mishearing is visible before anything is done about it. */
  | { kind: "heard"; text: string }
  /** Planning or answering. */
  | { kind: "working" }
  /** One step's outcome, as the ring shows it. */
  | { kind: "outcome"; status: "verified" | "unverified" | "failed" | "unsupported" }
  /** The turn is over, its spoken reply included. */
  | { kind: "idle" };

/**
 * A fire-and-forget teller for a module's `onVoice`, or undefined when it has none. The voice loop never waits on the
 * television — a slow or broken screen must not delay the answer — but the events reach the module one at a time, in order,
 * and one that throws does not stop the next.
 */
export function voiceTeller(tv: TvModule | undefined): ((event: VoiceEvent) => void) | undefined {
  const onVoice = tv?.onVoice?.bind(tv);
  if (!onVoice) return undefined;
  let chain: Promise<void> = Promise.resolve();
  return (event) => {
    chain = chain.then(() => onVoice(event)).catch(() => { /* a screen that cannot draw is not a failed turn */ });
  };
}

export type TvModuleFactory = (env: Record<string, string | undefined>) => TvModule | Promise<TvModule>;

/** Import the module at `path` (relative to the working directory) and build its TV. Substitutable `importer` for tests. */
export async function loadTvModule(
  path: string,
  env: Record<string, string | undefined>,
  importer: (url: string) => Promise<Record<string, unknown>> = (url) => import(url),
): Promise<TvModule> {
  const mod = await importer(pathToFileURL(resolve(path)).href);
  const factory = (mod.createTv ?? mod.default) as TvModuleFactory | undefined;
  if (typeof factory !== "function") throw new Error(`${path} exports neither createTv() nor a default function`);
  return await factory(env);
}

const SYSTEM_KEYS: (keyof SystemControl)[] = [
  "getVolume", "setVolume", "getMute", "setMute", "getInputSource", "setInputSource", "powerStandby", "hasSignal",
];

/**
 * The box's platform with the television's controls laid over it.
 *
 * Per method rather than per slot: a module that can read and set the volume but not put the set in standby leaves
 * `powerStandby` to whatever the box answers, rather than the whole `system` slot being one or the other.
 */
export function withTv(base: PlatformProvider, tv: TvModule, opts: { timeoutMs?: number; initTimeoutMs?: number } = {}): PlatformProvider {
  const timeoutMs = opts.timeoutMs ?? TV_CALL_TIMEOUT_MS;
  const system = { ...base.system };
  for (const key of SYSTEM_KEYS) {
    const fn = tv.system?.[key];
    if (typeof fn === "function") {
      (system as Record<string, unknown>)[key] = bounded(key, timeoutMs, (fn as (...a: unknown[]) => unknown).bind(tv.system));
    }
  }
  const display = tv.display ? boundedAll(tv.display, timeoutMs) : base.display;
  const provider: PlatformProvider = {
    ...base,
    system,
    ...(tv.apps ? { apps: { ...base.apps, ...boundedAll(tv.apps, timeoutMs) } as AppControl } : {}),
    navigation: tv.navigation ? boundedAll(tv.navigation, timeoutMs) : base.navigation,
    ...(display ? { display } : {}),
    has: (cap) => hasCapability(provider, cap),
    init: async () => {
      await base.init();
      if (tv.init) await bounded("init", opts.initTimeoutMs ?? TV_INIT_TIMEOUT_MS, tv.init.bind(tv))();
    },
  };
  return provider;
}

/**
 * How long a television module has to answer one call. A module is somebody else's code talking to a set over a
 * network; one that never answers used to hold the turn — and the microphone behind it — for as long as it liked.
 * Past the bound the call fails with a sentence that names it, the step is `failed`, and the box is listening again.
 * The module's own promise is left to finish or not; what it eventually says is not used.
 */
export const TV_CALL_TIMEOUT_MS = 6_000;
/** Connecting is allowed longer than a command: it happens once, and a set waking from standby is slow to answer. */
export const TV_INIT_TIMEOUT_MS = 15_000;

function bounded<A extends unknown[]>(name: string, ms: number, fn: (...args: A) => unknown): (...args: A) => Promise<unknown> {
  return (...args) => new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`the television did not answer ${name} within ${ms} ms`)), ms);
    Promise.resolve().then(() => fn(...args)).then(
      (value) => { clearTimeout(timer); resolve(value); },
      (err: unknown) => { clearTimeout(timer); reject(err instanceof Error ? err : new Error(String(err))); },
    );
  });
}

/** Every function member of a module's slot, bounded; anything else it carries is passed through. */
function boundedAll<T extends object>(slot: T, ms: number): T {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(slot)) {
    out[key] = typeof value === "function" ? bounded(key, ms, (value as (...a: unknown[]) => unknown).bind(slot)) : value;
  }
  return out as T;
}
