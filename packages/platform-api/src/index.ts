/**
 * @hearthkit/platform-api
 *
 * The Platform Abstraction Layer (HAL). Every capability the agent needs from
 * the TV is expressed here as a stable, platform-neutral interface. Concrete
 * adapters (Tizen, AOSP, web/mock) implement `PlatformProvider`. The agent core
 * only ever talks to these interfaces — never to `tizen.*` or Android bridges
 * directly — which is what makes the runtime portable across OS and SoC.
 */

export interface DeviceInfo {
  /**
   * `linux` is a device that *is* the TV and is driven from a shell on it — a
   * set-top box, a Pi — as opposed to `web`, which is the in-memory adapter used
   * for development and CI.
   */
  os: "aosp" | "tizen" | "webos" | "web" | "linux" | "titan" | "xumo";
  osVersion: string;
  /** SoC vendor, e.g. "mediatek" | "novatek" | "unknown". */
  soc: string;
  model: string;
  /** Free-form capability flags reported by the adapter. */
  capabilities: Record<string, boolean>;
}

export type InputSource =
  | "hdmi1" | "hdmi2" | "hdmi3" | "hdmi4"
  | "tv" | "av" | "component" | "usb" | "app";

export interface SystemControl {
  getVolume(): Promise<number>;               // 0..100
  setVolume(level: number): Promise<void>;
  getMute(): Promise<boolean>;
  setMute(mute: boolean): Promise<void>;
  getInputSource(): Promise<InputSource>;
  setInputSource(source: InputSource): Promise<void>;
  powerStandby(): Promise<void>;
  /**
   * Whether the input on screen is carrying a picture: `false` is a port with nothing sending, `undefined` is a set
   * that cannot say. Optional — most adapters cannot read it, and then nothing is claimed either way.
   */
  hasSignal?(): Promise<boolean | undefined>;
}

/**
 * Where the television's picture is, relative to Hearth's own screen.
 *
 *  - `fullscreen` — the picture fills the screen. On Tizen the video window is drawn *above* the app, so the app keeps running and is
 *    not seen.
 *  - `panel` — the picture fills the top-left `PANEL_PICTURE` of the screen and the app has the rest (an L-shaped margin: a strip
 *    along the bottom and one down the right).
 *  - `hearth` — no picture; Hearth has the whole screen.
 *
 * The three are one mechanism (the video window's rectangle, or its absence), which is why a platform that can do one can do all.
 */
export type ScreenLayout = "fullscreen" | "panel" | "hearth";

/** A rectangle as fractions of the screen, so the app can lay itself out without knowing the panel's resolution. */
export interface PictureRect { x: number; y: number; w: number; h: number }

/** The picture's rectangle in `panel` layout. 75 % × 70 % is 1440×756 on a 1080p panel, 16:9 kept. */
export const PANEL_PICTURE: PictureRect = { x: 0, y: 0, w: 0.75, h: 0.7 };

/** The rectangle the picture occupies in a layout, or `null` where there is none. */
export function pictureRect(layout: ScreenLayout): PictureRect | null {
  if (layout === "fullscreen") return { x: 0, y: 0, w: 1, h: 1 };
  if (layout === "panel") return PANEL_PICTURE;
  return null;
}

/**
 * Where the picture is. Optional: a platform whose app *is* the picture (a set-top box rendering both) has nothing to place, and one whose
 * web runtime has no video-window API cannot. `setLayout` resolves only once the platform has said it took effect.
 *
 * `getLayout` answers `undefined` when it cannot tell — on Tizen, once the window has been hidden: nothing reports a hidden window, and the
 * rectangle it last held is still what `getRect` returns, so naming a layout from it would be wrong and naming `hearth` from memory would be a
 * claim, not a reading. The planner treats a read that answers nothing as `unverified`, which is the truth.
 */
export interface DisplayControl {
  getLayout(): Promise<ScreenLayout | undefined>;
  setLayout(layout: ScreenLayout): Promise<void>;
  /**
   * Called after a layout the platform *accepted* — from anyone: the agent's policy, the model's tool, a diagnostic. It is a cue for the app to lay
   * itself out (give the picture's corner back, take the screen), not a reading: what the television shows is `getLayout`'s to say.
   * Returns an unsubscribe. Optional; an adapter that cannot tell when its layout changes omits it.
   */
  onLayoutChange?(cb: (layout: ScreenLayout) => void): () => void;
}

export interface AppControl {
  listInstalledApps(): Promise<AppEntry[]>;
  launchApp(appId: string, params?: Record<string, string>): Promise<void>;
  getForegroundApp(): Promise<AppEntry | null>;
  /**
   * Fuzzy lookup by display name (case-insensitive substring). Default
   * implementations can be derived from listInstalledApps(); provided on the
   * interface so the agent can resolve "open Netflix" without knowing app ids.
   */
  findAppsByName(query: string): Promise<AppEntry[]>;
}

export interface AppEntry {
  id: string;
  name: string;
  version?: string;
}

/** Directional / media keys the agent can inject to drive the 10-foot UI. */
export type RemoteKey =
  | "up" | "down" | "left" | "right" | "ok" | "back" | "home"
  | "playpause" | "stop" | "rewind" | "fastforward"
  | "channelup" | "channeldown" | "menu";

export interface Navigation {
  sendKey(key: RemoteKey): Promise<void>;
  /**
   * Whether key navigation is currently usable. On AOSP this reflects whether
   * the user-enabled AccessibilityService is connected; platforms that always
   * support navigation may omit it (treated as available).
   */
  isAvailable?(): Promise<boolean>;
  /**
   * Trigger any one-time setup the user must complete to enable navigation
   * (e.g. open the Android accessibility settings). No-op where not needed.
   */
  requestSetup?(): Promise<void>;
}

export interface MediaControl {
  play(uri: string): Promise<void>;
  pause(): Promise<void>;
  resume(): Promise<void>;
  seek(positionMs: number): Promise<void>;
}

export interface NetworkInfo {
  isOnline(): Promise<boolean>;
  connectionType(): Promise<"wifi" | "ethernet" | "none">;
}

/** Optional voice pipeline hooks; adapters may leave these unimplemented. */
export interface VoicePipeline {
  startListening(): Promise<void>;
  stopListening(): Promise<void>;
  onTranscript(cb: (text: string, isFinal: boolean) => void): () => void;
  /**
   * Fires when a recognition attempt finishes, for *any* reason — a result, no
   * match, silence, a timeout, an error.
   *
   * Without this there was no way to know an attempt was over unless it produced
   * a transcript, so anything else left the UI listening forever: the microphone
   * had closed, the avatar was still pulsing, and the caller's own "am I
   * listening" flag stayed set, which made the next press a no-op. Voice was dead
   * until the app was relaunched. `startListening` resolving doesn't help — it
   * returns as soon as the request is handed over, not when the attempt ends.
   *
   * Optional so an adapter that genuinely can't tell still satisfies the
   * contract; callers should keep a timeout for those.
   */
  onListeningEnd?(cb: () => void): () => void;
  speak(text: string): Promise<void>;
  /**
   * Stop talking, now: cut what is being spoken and say nothing more of it. The `speak` that was cut resolves; it is
   * not an error to be told to be quiet. Optional — an adapter whose speech cannot be interrupted omits it, and the
   * caller waits for the sentence as before.
   */
  stopSpeaking?(): Promise<void>;
  /**
   * Optional hands-free wake word. Listens continuously for `phrase`; when heard,
   * `onWake` fires (the adapter stops wake listening so a command can be
   * captured). Adapters without wake support omit these.
   */
  startWakeWord?(phrase: string, onWake: () => void): Promise<void>;
  stopWakeWord?(): Promise<void>;
}

export interface KeyValueStore {
  get(key: string): Promise<string | null>;
  set(key: string, value: string): Promise<void>;
  delete(key: string): Promise<void>;
}

export { assertProviderContract } from "./contract.js";
export type { ContractOptions } from "./contract.js";
export { createLocalStorageStore, createMemoryStore } from "./storage.js";
export { createWebSpeechPipeline } from "./web-speech.js";
export { detectSpeechEngines } from "./speech-engines.js";
export { TvUnsupportedError, isTvUnsupported } from "./errors.js";

/**
 * The one rule for `has()`: a capability exists when its slot is filled.
 *
 * All four adapters had this same line copied in, each with its own `as any`
 * cast — the kind of duplication that stays right by luck. An adapter now writes
 * `has: (cap) => hasCapability(provider, cap)`, and the cast lives in one place
 * where it can be explained: `keyof PlatformProvider` includes `has` and `init`,
 * which are methods rather than capability slots, so the index has to be widened
 * to read them at all. They are always present, so they always answer true —
 * which is correct, if not very interesting.
 */
export function hasCapability(
  provider: PlatformProvider,
  capability: keyof PlatformProvider,
): boolean {
  return capability in provider
    && (provider as unknown as Record<string, unknown>)[capability] !== undefined;
}

/** Shared helper: case-insensitive substring match over app display names. */
export function matchAppsByName(apps: AppEntry[], query: string): AppEntry[] {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  return apps.filter((a) => a.name.toLowerCase().includes(q));
}

/**
 * The complete surface an adapter must (partly) provide. Optional members let a
 * platform advertise a subset; the agent checks `PlatformProvider.has(...)`.
 */
export interface PlatformProvider {
  readonly device: DeviceInfo;
  readonly system: SystemControl;
  readonly apps: AppControl;
  readonly navigation: Navigation;
  readonly network: NetworkInfo;
  readonly storage: KeyValueStore;
  readonly media?: MediaControl;
  readonly voice?: VoicePipeline;
  readonly display?: DisplayControl;

  /** Runtime capability probe, e.g. has("voice") or has("media"). */
  has(capability: keyof PlatformProvider): boolean;
  /** Called once at startup so the adapter can wire native bridges. */
  init(): Promise<void>;
}
