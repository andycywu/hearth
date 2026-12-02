/**
 * `~/.config/hearth/config.json` — what `hearth setup` found, so the next
 * `hearth` needs no flags.
 *
 * The file sits beside `store.json` (the adapter's key-value store) and is
 * deliberately not the same file: the store is the agent's memory and is
 * written by tools; this is the operator's choices and is written by setup.
 * A skill installing itself must never be able to change which platform the
 * CLI drives.
 *
 * Precedence is flag > environment > this file > default — the file is the
 * quietest voice, so anything someone types still wins.
 */
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { kwsConfigAsEnv, type KwsConfig } from "./kws-config.js";
import { homedir } from "node:os";
import { dirname, join } from "node:path";

export interface HearthConfig {
  platform?: "mock" | "linux";
  /** CEC adapter path, or `false` to leave the bus alone. */
  cec?: string | false;
  /** A module that drives the television from this box; see tv-module.ts. A path, so the module can live outside the repository. */
  tvModule?: string;
  /** The input television comes from in this household, e.g. `hdmi1`; see `CliOptions.watchSource`. */
  watchSource?: string;
  /** Serve the family page on the home network (family.ts), and on which port. */
  familyPage?: boolean;
  familyPort?: number;
  /** Listen on the microphone by default. */
  voice?: boolean;
  /** `modelpilot` or `local`; see `CliOptions.asrBaseUrl`. Any other value is ignored with a warning. */
  asrBaseUrl?: string;
  asrModel?: string;
  /** Show outcomes on the APA102 ring by default. */
  leds?: boolean;
  /** Attention word; see `CliOptions.wakeWord`. */
  wakeWord?: string;
  /** `kws`: a keyword spotter on this box decides what is for us before anything is recognised; `transcript` (default): the word is looked for afterwards. */
  wakeDetector?: "kws" | "transcript";
  /** The keyword spotter `wakeDetector: "kws"` runs: where its model is and how it is started. See kws-config.ts. */
  kws?: KwsConfig;
  /** Extra spellings of the wake word, or `false` for none; see wake.ts. */
  wakeAliases?: string[] | false;
  /** Which named ModelPilot to use (`official` | `local` | `off`); the keys stay in the env file. */
  modelpilot?: "official" | "local" | "off";
  /** Speak a streamed reply sentence by sentence as it arrives; see `CliOptions.streamSpeech`. */
  streamSpeech?: boolean;
  /** The face shown in `hearth lab`: one of the ids in `lab-avatars.ts`. */
  avatar?: string;
  /** The voice replies are spoken in: an espeak-ng voice (`en-us`, `cmn+f3`), words per minute, pitch 0–99. */
  ttsVoice?: string;
  ttsSpeed?: number;
  /** The status ring's brightness, percent of its built-in levels. */
  ledBrightness?: number;
  /** The microphone's analogue gain in dB (ReSpeaker 4-Mic ADC PGA, 0–31), set at every start and read back. */
  micGain?: number;
  /** The energy VAD's bar, rms as a fraction of full scale, measured for this room (`V1`). */
  vadThreshold?: number;
  /** The household's languages, most-used first: `["zh", "en"]`. */
  languages?: string[];
  /** `modelpilot`: replies are spoken through ModelPilot (`--tts`). */
  tts?: string;
  ttsPitch?: number;
  /** When and by what this was written — for the person reading the file, not the code. */
  writtenBy?: string;
  writtenAt?: string;
}

export function configPath(env: Record<string, string | undefined> = process.env): string {
  const base = env.XDG_CONFIG_HOME || join(env.HOME || homedir(), ".config");
  return join(base, "hearth", "config.json");
}

/** Missing or unreadable is the normal first run: an empty config, not an error. */
export async function loadConfig(path = configPath()): Promise<HearthConfig> {
  try {
    const parsed: unknown = JSON.parse(await readFile(path, "utf8"));
    return parsed && typeof parsed === "object" ? (parsed as HearthConfig) : {};
  } catch {
    return {};
  }
}

export async function saveConfig(config: HearthConfig, path = configPath()): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, JSON.stringify(config, null, 2) + "\n", "utf8");
}

/**
 * The config, expressed as the environment variables it stands in for, so the
 * argument parser has one rule — flag > env > default — and the file slots in
 * underneath the real environment rather than adding a fourth path through
 * the parser.
 */
export function configAsEnv(config: HearthConfig): Record<string, string> {
  const env: Record<string, string> = {};
  if (config.platform) env.TV_PLATFORM = config.platform;
  if (config.asrBaseUrl) env.TV_AGENT_ASR = config.asrBaseUrl;
  if (config.asrModel) env.TV_AGENT_ASR_MODEL = config.asrModel;
  if (config.tvModule) env.HEARTH_TV_MODULE = config.tvModule;
  if (config.watchSource) env.HEARTH_WATCH_SOURCE = config.watchSource;
  if (config.familyPage) env.HEARTH_FAMILY_PAGE = "1";
  if (config.familyPort !== undefined) env.HEARTH_FAMILY_PORT = String(config.familyPort);
  if (config.cec !== undefined) env.HEARTH_CEC = config.cec === false ? "off" : config.cec;
  if (config.voice) env.HEARTH_VOICE = "1";
  if (config.leds) env.HEARTH_LEDS = "1";
  if (config.wakeWord) env.HEARTH_WAKE = config.wakeWord;
  if (config.wakeDetector) env.HEARTH_WAKE_DETECTOR = config.wakeDetector;
  Object.assign(env, kwsConfigAsEnv(config.kws));
  if (config.wakeAliases !== undefined) env.HEARTH_WAKE_ALIASES = config.wakeAliases === false ? "off" : config.wakeAliases.join(",");
  if (config.modelpilot) env.MODELPILOT_TARGET = config.modelpilot;
  if (config.streamSpeech) env.HEARTH_STREAM_SPEECH = "1";
  if (config.avatar) env.HEARTH_AVATAR = config.avatar;
  if (config.ttsVoice) env.HEARTH_TTS_VOICE = config.ttsVoice;
  if (config.ttsSpeed !== undefined) env.HEARTH_TTS_SPEED = String(config.ttsSpeed);
  if (config.tts) env.HEARTH_TTS = config.tts;
  if (config.ledBrightness !== undefined) env.HEARTH_LED_BRIGHTNESS = String(config.ledBrightness);
  if (config.micGain !== undefined) env.HEARTH_MIC_GAIN = String(config.micGain);
  if (config.vadThreshold !== undefined) env.HEARTH_VAD_THRESHOLD = String(config.vadThreshold);
  if (config.languages?.length) env.HEARTH_LANGUAGES = config.languages.join(",");
  if (config.ttsPitch !== undefined) env.HEARTH_TTS_PITCH = String(config.ttsPitch);
  return env;
}
