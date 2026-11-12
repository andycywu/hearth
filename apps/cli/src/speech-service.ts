/**
 * Where speech is recognised and spoken, when it is not on this box: ModelPilot, and nothing else.
 *
 * A Pi 3B cannot run a recogniser good enough for a product (2026-11-04: the on-box model turned "小聲一點" into
 * "小声鼎鼎"; 2026-11-10: ten Chinese commands, none recognised) or a natural voice in time to answer (Kokoro took 48 s
 * for 2.4 s of speech). Both go to ModelPilot, which chooses the provider as it does for conversation: `--asr modelpilot`,
 * `--tts modelpilot`. The box holds a ModelPilot key and nothing else; the providers' keys stay in ModelPilot.
 *
 * Until 2026-11-10 `--asr <url>` / `--tts <url>` took any OpenAI-schema server with the agent's own key. That path is
 * gone: a URL here is an error, so a box cannot quietly be pointed at a provider ModelPilot does not know about.
 */
import { resolveTarget } from "./modelpilot-targets.js";

export interface SpeechService {
  /** `https://host/v1`. */
  baseUrl: string;
  apiKey?: string;
  model?: string;
  /** Ask for and read a confidence. Only a service that promises one (ModelPilot) is asked. */
  verbose: boolean;
  /** For the startup line: "modelpilot official", or the URL. */
  label: string;
}

export interface SpeechChoice {
  /** `modelpilot`, or undefined for "not configured". `local` is not a service and is not resolved here. */
  value: string | undefined;
  /** `--modelpilot`: which named ModelPilot. */
  target?: "official" | "local" | "off" | undefined;
  model?: string | undefined;
}

/** The service a choice names, undefined for none, or an error that says what is missing. */
export function resolveSpeechService(
  choice: SpeechChoice,
  env: Record<string, string | undefined>,
): SpeechService | undefined | { error: string } {
  const v = choice.value?.trim();
  if (!v || v === "local") return undefined;
  if (v.toLowerCase() === "modelpilot") {
    if (choice.target === "off") return { error: "modelpilot is switched off (--modelpilot off), so it cannot also be the speech service" };
    const target = resolveTarget(env, choice.target === "local" ? "local" : "official");
    if (!target.apiKey) return { error: `modelpilot ${target.name} has no key: set ${target.keyVariable} in ~/.config/hearth/env` };
    return { baseUrl: `${target.baseUrl}/v1`, apiKey: target.apiKey, model: choice.model ?? "auto", verbose: true, label: `modelpilot ${target.name}` };
  }
  return { error: `"${v}" is not a speech service Hearth will use: only modelpilot (or local, for recognition on this box). ModelPilot holds the providers' keys` };
}

/** Words a recogniser should lean towards in this room. */
export function recognitionPrompt(wakeWords: string | undefined): string {
  const words = (wakeWords ?? "hearth").split(",").map((w) => w.trim()).filter(Boolean);
  // Names only — never a word that is itself a command. "音量" and "靜音" were here until 2026-11-12, when the
  // recogniser recited the prompt on a short clip and the recital matched the mute skill.
  return [...words, "HDMI", "Netflix", "YouTube"].join(" ");
}
