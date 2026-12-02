/**
 * Command-line parsing, kept separate from anything that touches a terminal so
 * the rules can be tested without spawning a process.
 */
import { parseWakeAliases } from "./wake.js";

export interface CliOptions {
  /** Commands to run and exit. Empty means interactive. */
  commands: string[];
  platform: "mock" | "linux";
  /** Don't print the tool trace to stderr. */
  quiet: boolean;
  /** `--quiet-transcripts`: log that something was heard and what came of it, never the words. */
  quietTranscripts: boolean;
  /** `hearth turns`: read back what this box recorded about its turns, or with `--forget`, delete it. See turn-log.ts. */
  turns?: "show" | "forget";
  /** `--no-turn-log` / `HEARTH_TURN_LOG=0`: keep no record of turns on this box. */
  noTurnLog?: boolean;
  /** Answer confirmation prompts without asking. Needed when stdin is a pipe. */
  yes: boolean;
  json: boolean;
  help: boolean;
  version: boolean;
  /**
   * Listen on a microphone as well as on stdin. Linux only: it is the adapter
   * that owns `arecord`, and the mock has no ears.
   */
  voice: boolean;
  /**
   * Where recorded audio is turned into text: `modelpilot` (the named ModelPilot of `--modelpilot`, which picks the
   * recogniser and holds the providers' keys) or `local` (the on-box sherpa-onnx recogniser, a fallback for a box with
   * no network — docs/edge-voice.md). Nothing else: Hearth does not talk to a model provider directly (2026-11-10).
   *
   * Without it `--voice` can still speak but not listen, and says so at startup
   * rather than sitting silently in front of a microphone it cannot understand.
   */
  asrBaseUrl?: "modelpilot" | "local";
  /** `--asr-model`: the recogniser ModelPilot is asked for (`auto` when unset). */
  asrModel?: string;
  /** The APA102 status ring on a ReSpeaker array, if this box has one. */
  leds: boolean;
  /**
   * `--wake <word>`: act only on an utterance that contains this word.
   *
   * This is an attention word, not a wake-word detector: the microphone still
   * records in fixed windows and every window still goes to the transcriber.
   * What changes is that "pass the salt" in the same room is heard, transcribed,
   * and then dropped — only "hearth, turn it down" reaches the agent. The
   * adapter declines to imitate a real detector (see adapter-linux/voice.ts);
   * this is the honest thing that can be done with the transcript instead.
   */
  wakeWord?: string;
  /**
   * Who decides an utterance was for us. `kws`: a keyword spotter on this box hears the wake word before anything is
   * recognised, so a hosted recogniser is only ever given what was said to Hearth. `transcript` (the default): the word is
   * looked for in what a recogniser returned, which means everything with sound in it is recognised — and paid for — first.
   */
  wakeDetector?: "kws" | "transcript";
  /** Spellings of the wake word a transcriber is known to produce (`HEARTH_WAKE_ALIASES`); `false` for none, absent for the built-in list. See wake.ts. */
  wakeAliases?: readonly string[] | false;
  /**
   * `hearth report`: probe this box and whatever it can reach, run the four
   * scenarios, and print a Hearth Report section instead of starting the agent.
   * The `commands` list is empty when this is set — the word is consumed.
   */
  report: boolean;
  /** `--out <file>`: write the report there as well as (or instead of) stdout. */
  out?: string;
  /** `--writes`: let the capability probe change things (a volume round-trip). */
  writes: boolean;
  /** `--intents "a;b"`: scenarios to put through goal mode instead of the default four. */
  intents?: string[];
  /** `--room demo|empty|stored`: how the room is seeded before discovery. */
  room: "demo" | "empty" | "stored";
  /** `--cec <device>`: the CEC adapter to try on linux. `--no-cec` leaves the bus alone. */
  cec: string | false;
  /**
   * `--tv-module <path>`: a module that drives the television from this box (see tv-module.ts). Its volume, input,
   * layout and keys replace the box's own; anything it does not offer stays the box's.
   */
  tvModule?: string;
  /** The input television comes from in this household (`hdmi1`): where "I want to watch TV" puts the set back. */
  watchSource?: string;
  /**
   * `--family-page`: serve the family page on the home network while the box is running (family.ts) — a paired
   * phone sees how the television is and can put it back. `--no-family-page` turns it off again.
   */
  familyPage?: boolean;
  /** `--family-port N`. Default 8421. */
  familyPort?: number;
  /**
   * `hearth setup`: look at this box, write `~/.config/hearth/config.json` so
   * the next `hearth` needs no flags, and say what the box can do.
   */
  setup: boolean;
  /**
   * `hearth stt`: microphone → speech-to-text → transcripts on stdout, with no
   * agent behind it. For measuring the recogniser on its own.
   */
  stt: boolean;
  /** `hearth stt bench <manifest>`: run the recogniser over a dataset instead of the microphone. */
  sttBench?: string;
  /** `--realtime`: pace a benchmark to the audio's own clock, so latency means something. */
  realtime: boolean;
  /**
   * `--serve`: with a microphone, keep listening until stopped (SIGINT/SIGTERM) even
   * when there is no terminal. Without it, end of stdin ends the program — which
   * is right for `echo … | hearth` and fatal for a service, whose stdin is /dev/null.
   */
  serve: boolean;
  /** `hearth lab`: the CEC / audio test window, served from this box. */
  lab: boolean;
  /** `--port N` for the lab. Default 8420. */
  labPort?: number;
  /** `--listen lan`: let the lab answer on the network too (token still required). */
  labLan: boolean;
  /** `--no-open`: start the lab without opening a window. */
  noOpen: boolean;
  /** `--install-launcher`: put a "Hearth Lab" icon on the desktop. */
  installLauncher: boolean;
  /** `hearth cec <command>`: the words after `cec`. */
  cecTool?: string[];
  /** `hearth ring demo|off|<state>`: the words after `ring` — the status ring on its own. */
  ringTool?: string[];
  /** The voice replies are spoken in (`HEARTH_TTS_VOICE`, `_SPEED`, `_PITCH`; the lab's Voice tab writes them to the config). */
  ttsVoice?: string;
  ttsSpeed?: number;
  /** `--led-brightness`: the status ring's brightness, percent of its built-in levels (1-100). Default 20 (ring-brightness.ts). */
  ledBrightness?: number;
  /** `--tts-speed <wpm>`: how fast replies are spoken, in espeak-ng words per minute (80-450, default 175); ModelPilot's voice is asked for the same pace. */
  /** `--mic-gain <dB>`: the microphone's analogue gain, set at start and read back (ReSpeaker 4-Mic, 0-31). Absent: left as the box has it. */
  micGain?: number;
  /** `--vad-threshold <x>`: the energy VAD's bar, rms as a fraction of full scale (0 < x < 1). Absent: the VAD's default. */
  vadThreshold?: number;
  /** The household's languages, most-used first (`zh,en`): the wall a session's language is chosen inside. See session.ts. */
  languages?: string[];
  /** `--trust-speech`: act on whatever the recogniser heard, vouched for or not (spoken-guess.ts). Off by default. */
  trustSpeech?: boolean;
  /** `--tts modelpilot`: replies are spoken by ModelPilot's synthesiser, espeak-ng when it fails (speech-service.ts). */
  ttsService?: "modelpilot";
  ttsPitch?: number;
  /** `--target N`: the CEC logical address a `hearth cec` command is aimed at. */
  target?: number;
  /**
   * `--stream-speech`: speak each sentence of a streamed reply as it arrives, instead of the whole reply once it is
   * complete. Off by default — see docs/modelpilot-integration.md for what it costs on a Pi.
   */
  streamSpeech: boolean;
  /** `--modelpilot official|local|off` (or `MODELPILOT_TARGET`): which named ModelPilot to use. */
  modelpilot?: "official" | "local" | "off";
  /** `--compare`: ask the other named ModelPilot the same thing, in shadow, and log the difference. */
  compare: boolean;
  /** `hearth modelpilot check`: a real conversation with the service — completion, SSE, tool loop — through this Hearth's own client. */
  modelpilotCheck: boolean;
  /** `--runs N`: repeat the plain and streamed completions N times in `modelpilot check`. */
  runs?: number;
  /** `hearth modelpilot status`: probe both named services and say what answered. */
  modelpilotStatus: boolean;
  /** `--no-save`: setup prints what it would write and writes nothing. */
  save: boolean;
  /** Anything wrong with the invocation, in the order found. */
  errors: string[];
  /** Non-fatal things worth saying once. */
  warnings: string[];
}

const PLATFORMS = ["mock", "linux"] as const;

/** Said for every flag that used to point Hearth at a model provider of its own. */
export const MODELPILOT_ONLY =
  "Hearth talks to ModelPilot only: it chooses the model and holds the providers' keys. Use --modelpilot official|local " +
  "(key in ~/.config/hearth/env as MODELPILOT_OFFICIAL_API_KEY / MODELPILOT_LOCAL_API_KEY)";

/**
 * Parse argv (without `node` and the script path) and the environment.
 *
 * Flags beat environment variables, which beat defaults — the usual order.
 *
 * Keys are read **only** from the environment. On a shared machine `ps` shows
 * every process's arguments, so a key passed as a flag is a key handed to anyone
 * with a shell. This is the same reasoning that took it out of the TV's launch
 * URL; `--key` is accepted and rejected loudly rather than silently ignored,
 * because failing quietly here would be worse.
 *
 * Since 2026-11-10 there is no way to name a model endpoint: `--llm`, `--model`,
 * `--asr <url>` and `--tts <url>` are refused with the reason. The box holds a
 * ModelPilot credential and nothing else.
 */
export function parseArgs(argv: string[], env: Record<string, string | undefined> = {}): CliOptions {
  let forget = false;      // `--forget`, which only `hearth turns` takes
  const opts: CliOptions = {
    commands: [],
    platform: "mock",
    quiet: false,
    quietTranscripts: false,
    yes: false,
    voice: false,
    leds: false,
    report: false,
    setup: false,
    stt: false,
    realtime: false,
    serve: false,
    lab: false,
    labLan: false,
    noOpen: false,
    installLauncher: false,
    compare: false,
    modelpilotStatus: false,
    modelpilotCheck: false,
    streamSpeech: false,
    save: true,
    writes: false,
    room: "stored",
    cec: "/dev/cec0",
    json: false,
    help: false,
    version: false,
    errors: [],
    warnings: [],
  };

  const envPlatform = env.TV_PLATFORM;
  if (envPlatform) {
    if ((PLATFORMS as readonly string[]).includes(envPlatform)) {
      opts.platform = envPlatform as CliOptions["platform"];
    } else {
      opts.errors.push(`TV_PLATFORM must be one of ${PLATFORMS.join(", ")} (got "${envPlatform}")`);
    }
  }
  if (env.TV_AGENT_LLM || env.TV_AGENT_MODEL) opts.warnings.push(`TV_AGENT_LLM / TV_AGENT_MODEL are no longer read — ${MODELPILOT_ONLY}`);
  if (env.TV_AGENT_API_KEY) opts.warnings.push("TV_AGENT_API_KEY is no longer read: remove it from ~/.config/hearth/env and revoke it at the provider");
  if (env.TV_AGENT_ASR) {
    const a = parseAsr(env.TV_AGENT_ASR);
    if (a) opts.asrBaseUrl = a;
    else opts.warnings.push(`TV_AGENT_ASR must be modelpilot or local (got "${env.TV_AGENT_ASR}") — ignored; ${MODELPILOT_ONLY}`);
  }
  if (env.TV_AGENT_ASR_MODEL) opts.asrModel = env.TV_AGENT_ASR_MODEL;
  // These three exist so `hearth setup` can write a config that stands in for
  // flags (see config.ts); they are read from the environment the same way.
  if (env.HEARTH_TV_MODULE) opts.tvModule = env.HEARTH_TV_MODULE;
  if (env.HEARTH_WATCH_SOURCE) setWatchSource(opts, env.HEARTH_WATCH_SOURCE, "HEARTH_WATCH_SOURCE");
  if (env.HEARTH_FAMILY_PAGE === "1") opts.familyPage = true;
  if (env.HEARTH_FAMILY_PORT) {
    const n = Number(env.HEARTH_FAMILY_PORT);
    if (Number.isInteger(n) && n >= 1 && n <= 65535) opts.familyPort = n;
    else opts.warnings.push(`HEARTH_FAMILY_PORT must be 1–65535 (got "${env.HEARTH_FAMILY_PORT}") — ignored`);
  }
  if (env.HEARTH_CEC) opts.cec = env.HEARTH_CEC === "off" ? false : env.HEARTH_CEC;
  if (env.HEARTH_VOICE === "1") opts.voice = true;
  if (env.HEARTH_LEDS === "1") opts.leds = true;
  if (env.HEARTH_TRUST_SPEECH === "1") opts.trustSpeech = true;
  if (env.HEARTH_TTS) {
    if (env.HEARTH_TTS.trim().toLowerCase() === "modelpilot") opts.ttsService = "modelpilot";
    else opts.warnings.push(`HEARTH_TTS must be modelpilot (got "${env.HEARTH_TTS}") — ignored; ${MODELPILOT_ONLY}`);
  }
  if (env.HEARTH_LED_BRIGHTNESS) {
    const n = Number(env.HEARTH_LED_BRIGHTNESS);
    if (Number.isFinite(n) && n >= 1 && n <= 100) opts.ledBrightness = n;
    else opts.warnings.push(`HEARTH_LED_BRIGHTNESS must be a percent from 1 to 100 (got "${env.HEARTH_LED_BRIGHTNESS}") — ignored`);
  }
  if (env.HEARTH_MIC_GAIN) {
    const n = Number(env.HEARTH_MIC_GAIN);
    if (Number.isInteger(n) && n >= 0 && n <= 31) opts.micGain = n;
    else opts.warnings.push(`HEARTH_MIC_GAIN must be a whole number of dB from 0 to 31 (got "${env.HEARTH_MIC_GAIN}") — ignored`);
  }
  if (env.HEARTH_VAD_THRESHOLD) {
    const x = Number(env.HEARTH_VAD_THRESHOLD);
    if (Number.isFinite(x) && x > 0 && x < 1) opts.vadThreshold = x;
    else opts.warnings.push(`HEARTH_VAD_THRESHOLD must be a fraction of full scale between 0 and 1 (got "${env.HEARTH_VAD_THRESHOLD}") — ignored`);
  }
  if (env.HEARTH_LANGUAGES) {
    const list = parseLanguages(env.HEARTH_LANGUAGES);
    if (list) opts.languages = list;
    else opts.warnings.push(`HEARTH_LANGUAGES must be language codes separated by commas, like "zh,en" (got "${env.HEARTH_LANGUAGES}") — ignored`);
  }
  if (env.HEARTH_TURN_LOG === "0") opts.noTurnLog = true;
  if (env.HEARTH_WAKE) opts.wakeWord = env.HEARTH_WAKE;
  if (env.HEARTH_WAKE_DETECTOR) {
    const d = env.HEARTH_WAKE_DETECTOR.trim().toLowerCase();
    if (d === "kws" || d === "transcript") opts.wakeDetector = d;
    else opts.warnings.push(`HEARTH_WAKE_DETECTOR must be kws or transcript (got "${env.HEARTH_WAKE_DETECTOR}") — ignored`);
  }
  { const a = parseWakeAliases(env.HEARTH_WAKE_ALIASES); if (a !== undefined) opts.wakeAliases = a; }
  if (env.MODELPILOT_TARGET) {
    const t = env.MODELPILOT_TARGET.trim().toLowerCase();
    if (t === "official" || t === "local" || t === "off") opts.modelpilot = t;
    else opts.warnings.push(`MODELPILOT_TARGET must be official, local or off (got "${env.MODELPILOT_TARGET}") — ignored`);
  }
  if (env.HEARTH_STREAM_SPEECH === "1") opts.streamSpeech = true;
  if (env.HEARTH_TTS_VOICE) opts.ttsVoice = env.HEARTH_TTS_VOICE;
  if (env.HEARTH_TTS_SPEED) opts.ttsSpeed = Number(env.HEARTH_TTS_SPEED);
  if (env.HEARTH_TTS_PITCH) opts.ttsPitch = Number(env.HEARTH_TTS_PITCH);

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    const takeValue = (name: string): string | undefined => {
      // `--asr=x` and `--asr x` both, because both are muscle memory.
      const inline = arg.indexOf("=");
      if (inline !== -1) return arg.slice(inline + 1);
      const next = argv[++i];
      if (next === undefined) opts.errors.push(`${name} needs a value`);
      return next;
    };
    const name = arg.split("=")[0]!;

    switch (name) {
      case "-h": case "--help": opts.help = true; break;
      case "-v": case "--version": opts.version = true; break;
      case "-q": case "--quiet": opts.quiet = true; break;
      case "--quiet-transcripts": opts.quietTranscripts = true; break;
      case "--no-turn-log": opts.noTurnLog = true; break;
      case "--forget": forget = true; break;
      case "-y": case "--yes": opts.yes = true; break;
      case "--json": opts.json = true; break;
      case "--platform": {
        const value = takeValue("--platform");
        if (value === undefined) break;
        if (!(PLATFORMS as readonly string[]).includes(value)) {
          opts.errors.push(`--platform must be one of ${PLATFORMS.join(", ")} (got "${value}")`);
          break;
        }
        opts.platform = value as CliOptions["platform"];
        break;
      }
      case "--voice": opts.voice = true; break;
      case "--leds": opts.leds = true; break;
      case "--trust-speech": opts.trustSpeech = true; break;
      case "--tts": {
        const v = takeValue("--tts");
        if (v === undefined) break;
        if (v.trim().toLowerCase() === "modelpilot") opts.ttsService = "modelpilot";
        else opts.errors.push(`--tts must be modelpilot (got "${v}"): ${MODELPILOT_ONLY}`);
        break;
      }
      case "--led-brightness": {
        const v = takeValue("--led-brightness");
        if (v === undefined) break;
        const n = Number(v.replace(/%$/, ""));
        if (Number.isFinite(n) && n >= 1 && n <= 100) opts.ledBrightness = n;
        else opts.errors.push(`--led-brightness must be a percent from 1 to 100 (got "${v}")`);
        break;
      }
      case "--tts-speed": {
        const v = takeValue("--tts-speed");
        if (v === undefined) break;
        const n = Number(v);
        if (Number.isFinite(n) && n >= 80 && n <= 450) opts.ttsSpeed = Math.round(n);
        else opts.errors.push(`--tts-speed must be 80 to 450 words per minute (got "${v}"; 175 is normal, 140 is unhurried)`);
        break;
      }
      case "--mic-gain": {
        const v = takeValue("--mic-gain");
        if (v === undefined) break;
        const n = Number(v.replace(/\s*db$/i, ""));
        if (Number.isInteger(n) && n >= 0 && n <= 31) opts.micGain = n;
        else opts.errors.push(`--mic-gain must be a whole number of dB from 0 to 31 (got "${v}")`);
        break;
      }
      case "--vad-threshold": {
        const v = takeValue("--vad-threshold");
        if (v === undefined) break;
        const x = Number(v);
        if (Number.isFinite(x) && x > 0 && x < 1) opts.vadThreshold = x;
        else opts.errors.push(`--vad-threshold must be a fraction of full scale between 0 and 1 (got "${v}")`);
        break;
      }
      case "--languages": {
        const v = takeValue("--languages");
        if (v === undefined) break;
        const list = parseLanguages(v);
        if (list) opts.languages = list;
        else opts.errors.push(`--languages must be language codes separated by commas, like "zh,en" (got "${v}")`);
        break;
      }
      case "--wake": { const v = takeValue("--wake"); if (v !== undefined) opts.wakeWord = v.trim() || undefined; break; }
      case "--no-wake": delete opts.wakeWord; break;
      case "--no-wake-aliases": opts.wakeAliases = false; break;
      case "--wake-detector": {
        const v = takeValue("--wake-detector");
        if (v === undefined) break;
        if (v !== "kws" && v !== "transcript") opts.errors.push(`--wake-detector must be kws or transcript (got "${v}")`);
        else opts.wakeDetector = v;
        break;
      }
      case "--out": { const v = takeValue("--out"); if (v !== undefined) opts.out = v; break; }
      case "--writes": opts.writes = true; break;
      case "--realtime": opts.realtime = true; break;
      case "--serve": opts.serve = true; break;
      case "--no-open": opts.noOpen = true; break;
      case "--compare": opts.compare = true; break;
      case "--stream-speech": opts.streamSpeech = true; break;
      case "--no-stream-speech": opts.streamSpeech = false; break;
      case "--runs": {
        const v = takeValue("--runs");
        if (v === undefined) break;
        const n = Number(v);
        if (!Number.isInteger(n) || n < 1 || n > 200) opts.errors.push(`--runs must be 1–200 (got "${v}")`);
        else opts.runs = n;
        break;
      }
      case "--modelpilot": {
        const v = takeValue("--modelpilot");
        if (v === undefined) break;
        if (v !== "official" && v !== "local" && v !== "off") opts.errors.push(`--modelpilot must be official, local or off (got "${v}")`);
        else opts.modelpilot = v;
        break;
      }
      case "--install-launcher": opts.installLauncher = true; break;
      case "--port": {
        const v = takeValue("--port");
        if (v === undefined) break;
        const n = Number(v);
        if (!Number.isInteger(n) || n < 1 || n > 65535) opts.errors.push(`--port must be 1–65535 (got "${v}")`);
        else opts.labPort = n;
        break;
      }
      case "--listen": {
        const v = takeValue("--listen");
        if (v === undefined) break;
        if (v !== "lan" && v !== "local") opts.errors.push(`--listen must be lan or local (got "${v}")`);
        else opts.labLan = v === "lan";
        break;
      }
      case "--target": {
        const v = takeValue("--target");
        if (v === undefined) break;
        const n = Number(v);
        if (!Number.isInteger(n) || n < 0 || n > 14) opts.errors.push(`--target must be a CEC logical address 0–14 (got "${v}")`);
        else opts.target = n;
        break;
      }
      case "--no-cec": opts.cec = false; break;
      case "--no-save": opts.save = false; break;
      case "--cec": { const v = takeValue("--cec"); if (v !== undefined) opts.cec = v; break; }
      case "--family-page": opts.familyPage = true; break;
      case "--no-family-page": opts.familyPage = false; break;
      case "--family-port": {
        const v = takeValue("--family-port");
        if (v === undefined) break;
        const n = Number(v);
        if (!Number.isInteger(n) || n < 1 || n > 65535) opts.errors.push(`--family-port must be 1–65535 (got "${v}")`);
        else opts.familyPort = n;
        break;
      }
      case "--watch-source": { const v = takeValue("--watch-source"); if (v !== undefined) setWatchSource(opts, v, "--watch-source"); break; }
      case "--tv-module": { const v = takeValue("--tv-module"); if (v !== undefined) opts.tvModule = v.trim() || undefined; break; }
      case "--intents": {
        const v = takeValue("--intents");
        if (v !== undefined) opts.intents = v.split(";").map((x) => x.trim()).filter(Boolean);
        break;
      }
      case "--room": {
        const v = takeValue("--room");
        if (v === undefined) break;
        if (v !== "demo" && v !== "empty" && v !== "stored") {
          opts.errors.push(`--room must be demo, empty or stored (got "${v}")`);
          break;
        }
        opts.room = v;
        break;
      }
      case "--asr": {
        const v = takeValue("--asr");
        if (v === undefined) break;
        const a = parseAsr(v);
        if (a) opts.asrBaseUrl = a;
        else opts.errors.push(`--asr must be modelpilot or local (got "${v}"): ${MODELPILOT_ONLY}`);
        break;
      }
      case "--asr-model": { const v = takeValue("--asr-model"); if (v !== undefined) opts.asrModel = v; break; }
      case "--llm": case "--model":
        takeValue(name);   // consume the value so it is not read as a command
        opts.errors.push(`${name} is no longer accepted: ${MODELPILOT_ONLY}`);
        break;
      case "--key": case "--api-key":
        takeValue(name);   // consume it so it can't be read as a command
        opts.errors.push(
          `${name} is not accepted: process arguments are visible to every user on ` +
          "the machine. Put the ModelPilot key in ~/.config/hearth/env (MODELPILOT_OFFICIAL_API_KEY).",
        );
        break;
      default:
        if (name.startsWith("-") && name !== "-") {
          opts.errors.push(`unknown option: ${name}`);
        } else {
          opts.commands.push(arg);
        }
    }
  }

  // `hearth report` is a subcommand, not an utterance. It is matched only as the
  // first word so that `hearth "report the volume"` is still a sentence for the
  // agent — and anything after it is a mistake worth saying, because a report
  // takes a minute and silently ignoring a command would be a surprise.
  if (opts.commands[0] === "report") {
    opts.report = true;
    const extra = opts.commands.slice(1);
    opts.commands = [];
    if (extra.length) opts.errors.push(`report takes no commands (got: ${extra.join(", ")})`);
  }
  if (opts.commands[0] === "setup") {
    opts.setup = true;
    const extra = opts.commands.slice(1);
    opts.commands = [];
    if (extra.length) opts.errors.push(`setup takes no commands (got: ${extra.join(", ")})`);
  }
  if (opts.commands[0] === "lab") {
    opts.lab = true;
    const extra = opts.commands.slice(1);
    opts.commands = [];
    if (extra.length) opts.errors.push(`lab takes no commands (got: ${extra.join(", ")})`);
  }
  if (opts.commands[0] === "turns") {
    opts.turns = forget ? "forget" : "show";
    const extra = opts.commands.slice(1);
    opts.commands = [];
    if (extra.length) opts.errors.push(`turns takes no commands (got: ${extra.join(", ")})`);
  } else if (forget) {
    opts.errors.push("--forget belongs to `hearth turns`");
  }
  if (opts.commands[0] === "ring") {
    opts.ringTool = opts.commands.slice(1);
    opts.commands = [];
  }
  if (opts.commands[0] === "cec") {
    opts.cecTool = opts.commands.slice(1);
    opts.commands = [];
  }
  // `hearth modelpilot status` — and only that exact pair, so "modelpilot is slow today" stays a sentence.
  if (opts.commands[0] === "modelpilot" && opts.commands[1] === "status" && opts.commands.length === 2) {
    opts.modelpilotStatus = true;
    opts.commands = [];
  }
  if (opts.commands[0] === "modelpilot" && opts.commands[1] === "check" && opts.commands.length === 2) {
    opts.modelpilotCheck = true;
    opts.commands = [];
  }
  if (opts.commands[0] === "stt") {
    opts.stt = true;
    const rest = opts.commands.slice(1);
    opts.commands = [];
    if (rest[0] === "bench") {
      if (!rest[1]) opts.errors.push("stt bench needs a manifest: hearth stt bench <manifest.json>");
      else opts.sttBench = rest[1];
      if (rest.length > 2) opts.errors.push(`stt bench takes one manifest (got: ${rest.slice(2).join(", ")})`);
    } else if (rest.length) {
      opts.errors.push(`stt takes no commands (got: ${rest.join(", ")}); did you mean "stt bench <manifest>"?`);
    }
  }
  if (opts.realtime && !opts.sttBench) opts.warnings.push("--realtime: only used by `hearth stt bench`");
  if (!opts.report) {
    const reportOnly = [
      opts.out !== undefined && !opts.sttBench && "--out", opts.writes && "--writes", opts.intents && "--intents",
    ].filter(Boolean);
    if (reportOnly.length) opts.warnings.push(`${reportOnly.join(", ")}: only used by \`hearth report\``);
  }

  // `--json` exists so output can be piped somewhere; a tool trace interleaved
  // on stderr is fine, but a confirmation prompt nobody can answer is a hang.
  if (opts.json && !opts.yes && !opts.report && !opts.setup && !opts.stt) {
    opts.warnings.push("--json without --yes: a tool that needs confirmation will still prompt");
  }
  // Said once, at startup, rather than discovered by standing in front of a
  // microphone waiting for something that was never going to happen.
  // Not during setup, which says the same thing in context, with the fix.
  if (opts.voice && !opts.asrBaseUrl && !opts.setup) {
    opts.warnings.push(
      "--voice without --asr: this build can speak but not listen. Give --asr modelpilot " +
      "(recognition through ModelPilot) or --asr local (the on-box recogniser).",
    );
  }
  if (opts.voice && opts.platform !== "linux") {
    opts.warnings.push(`--voice needs --platform linux; the ${opts.platform} adapter has no microphone`);
  }
  if (opts.serve && !opts.voice) opts.warnings.push("--serve without --voice: there is nothing to keep listening to");
  if (opts.leds && opts.platform !== "linux") {
    opts.warnings.push(`--leds needs --platform linux; the ${opts.platform} adapter has no ring`);
  }
  return opts;
}

/** `modelpilot` or `local`, or undefined for anything else — a URL, `openai`, a typo. */
export function parseAsr(value: string): "modelpilot" | "local" | undefined {
  const v = value.trim().toLowerCase();
  return v === "modelpilot" || v === "local" ? v : undefined;
}

export const HELP = `hearth — the TV agent, in a terminal

USAGE
  hearth [options] [command ...]     run each command, then exit
  hearth [options]                   interactive; one command per line
  hearth report [options]            probe this box, run the scenarios, print a
                                     Hearth Report section (markdown)
  hearth turns [--forget]            what this box recorded about its turns: how many, how they ended, how long
                                     each stage took. --forget deletes the record. Nothing in it leaves the box
  hearth setup [options]             look at this box, write ~/.config/hearth/
                                     config.json, say what it can do (linux)
  hearth lab [--listen lan] [--port N] [--no-open]
                                     a window on this box's desktop: send any CEC command
                                     and see what the bus did, test the mic and speaker.
                                     --install-launcher puts a "Hearth Lab" icon on the desktop
  hearth cec <command> [--target N] [--yes]
                                     the same CEC commands in a terminal: hearth cec list,
                                     hearth cec diagnose, hearth cec tv-power-status,
                                     hearth cec send "--to 0 --give-device-power-status"
  hearth ring demo                   every status-light state in turn, with what it means
                                     (moving = working, still = nothing is happening)
  hearth modelpilot status           probe the two named ModelPilot services (official, local):
                                     reachable, key accepted, how long it took
  hearth modelpilot check [--modelpilot official|local] [--runs N]
                                     a real conversation with the service through this Hearth's own
                                     client: completion, streaming, tool call → result → answer
                                     (MODELPILOT_MODEL=claude-sonnet|gemini-flash|auto picks the model);
                                     --runs N adds success rate and latency over N repetitions
  hearth stt bench <manifest> [--realtime] [--out <base>]
                                     the same recogniser over a dataset: expected vs actual,
                                     latency, real-time factor, memory (JSON + CSV)
  hearth stt [--json] [--quiet]      microphone → offline speech-to-text → transcripts
                                     on stdout; no agent. Configured by HEARTH_STT_*
                                     (see docs/edge-voice.md)

OPTIONS
  --platform mock|linux   which TV to drive (default: mock, or $TV_PLATFORM)
      --voice             listen on the microphone too (linux)
      --asr <s>           modelpilot | local — who turns speech into text (or $TV_AGENT_ASR).
                          modelpilot: the ModelPilot of --modelpilot, with its own key, asked for a confidence
                          (a spoken sentence changes the room only when it is vouched for);
                          local: the on-box sherpa-onnx recogniser, a fallback for a box with no network
      --asr-model <name>  the recogniser ModelPilot is asked for (default auto; or $TV_AGENT_ASR_MODEL)
      --serve             keep listening until stopped, even with no terminal (a service)
      --leds              show each outcome on the APA102 status ring (linux)
      --tts modelpilot    speak replies through ModelPilot's synthesiser, espeak-ng when it fails (or $HEARTH_TTS)
      --trust-speech      act on a spoken sentence even when nothing vouches for the words (or $HEARTH_TRUST_SPEECH=1).
                          Default: a misheard-looking sentence changes nothing and is asked for again
      --tts-speed <wpm>   how fast replies are spoken: espeak-ng words per minute, 80-450 (or $HEARTH_TTS_SPEED).
                          175 is normal; 140 is unhurried, for a listener in a second language. ModelPilot's
                          voice is asked for the same pace
      --mic-gain <dB>     the microphone's analogue gain, set at start and read back (ReSpeaker 4-Mic, 0-31; or
                          $HEARTH_MIC_GAIN). The HAT comes up at 0 dB every boot; measured 12 on 2026-11-10
      --vad-threshold <x> the voice detector's bar, rms as a fraction of full scale (or $HEARTH_VAD_THRESHOLD).
                          Default 0.01; set it between the room's quiet floor and speech (V1 in VOICE_TEST_PLAN.md)
      --no-turn-log       keep no record of turns on this box (or $HEARTH_TURN_LOG=0). By default each turn's
                          outcome and timings are appended to ~/.local/state/hearth/turns.jsonl; with
                          --quiet-transcripts the words are left out of it
      --languages <list>  the languages this household speaks, most-used first, e.g. zh,en (or $HEARTH_LANGUAGES).
                          A conversation is held in one of them; a transcript in any other script is a mishearing
      --led-brightness <n> the ring's brightness, percent of its built-in levels (or $HEARTH_LED_BRIGHTNESS). Default 20;
                          "make your lights brighter" changes it too, and keeps it
      --wake <word>       act only on what is said after this word is heard;
                          everything else is transcribed and dropped
      --no-wake           act on everything heard
      --wake-detector <d> kws|transcript — who decides it was for us. kws runs a small keyword model on this box before
                          anything is recognised, so a hosted recogniser is only sent what was said after the wake word
                          (needs HEARTH_KWS_MODEL_PATH; see docs/edge-voice.md). Default: kws where its model is
                          installed and there is a wake word, transcript otherwise
      --no-wake-aliases   accept only the exact wake word, not spellings a transcriber is known to produce
                          for it ("Hard, turn it down" counts for "hearth" by default; $HEARTH_WAKE_ALIASES=a,b replaces the list)
      --cec <device>      CEC adapter to discover with (default /dev/cec0, linux)
      --no-cec            do not touch the CEC bus
      --watch-source <in> the input television comes from here, e.g. hdmi1 (or $HEARTH_WATCH_SOURCE):
                      "I want to watch TV" and "the TV isn't working" put the set back there
      --family-page       serve the family page on the home network (or $HEARTH_FAMILY_PAGE=1): a phone paired in
                          the room ("pair a phone") sees how the television is and can put it back; --no-family-page
                          turns it off, --family-port N moves it (default 8421)
  --tv-module <path>  a module that drives the television from this box (or $HEARTH_TV_MODULE):
                          its volume, input, picture layout and keys replace this box's own
      --modelpilot <t>    official|local|off — which named ModelPilot to use (or $MODELPILOT_TARGET;
                          keys: $MODELPILOT_OFFICIAL_API_KEY, $MODELPILOT_LOCAL_API_KEY)
      --stream-speech     speak a streamed reply sentence by sentence as it arrives (needs --voice and a
                          model that streams; otherwise the whole reply is spoken at the end, as before)
      --compare           ask the other named ModelPilot the same thing in shadow and log the difference
      --room <mode>       demo|empty|stored — how the room is seeded (default: stored)

SETUP OPTIONS
      --asr <s>           remember modelpilot | local as the recogniser
      --tts modelpilot    remember that replies are spoken through ModelPilot
      --modelpilot <t>    remember which named ModelPilot to use (keys stay in the env file)
      --no-save           show what would be written, write nothing

REPORT OPTIONS
      --out <file>        also write the report to this file
      --writes            let the probe change things (one volume round-trip)
      --intents "a;b"     scenarios for goal mode (default: the four P0 scenarios)
  -y, --yes               approve confirmation prompts without asking
  -q, --quiet             don't print the tool trace to stderr
      --quiet-transcripts don't print what was heard, only that it was and what came of it
      --json              print one JSON object per turn on stdout
  -h, --help              this
  -v, --version           print the version

ENVIRONMENT
  MODELPILOT_OFFICIAL_API_KEY, MODELPILOT_LOCAL_API_KEY
                          the only credentials this box holds. Environment only — process
                          arguments are visible to every user on the machine. ModelPilot keeps the
                          model providers' keys; Hearth never sees them.

NOTES
  Flags beat the environment, which beats ~/.config/hearth/config.json, which
  \`hearth setup\` writes — so after setup, plain \`hearth "mute"\` drives this box.
  Replies go to stdout, the tool trace to stderr, so \`hearth "…" | …\` pipes
  the answer alone. Every model call — conversation, planning, recognition,
  speech — goes to ModelPilot. With no ModelPilot key the local skills still
  act (volume, mute, power over CEC) and a question is answered with the fact
  that nothing is configured to answer it.

EXAMPLES
  hearth --platform linux setup --modelpilot official --asr modelpilot --tts modelpilot
  hearth --platform linux setup --asr local        # recognition on this box, for a box with no network
  hearth "turn it down"              # after setup: no flags needed
  hearth --platform linux report --out docs/platform/reports/my-pi.md
  hearth "set volume to 30"
  hearth --platform linux --voice --leds --wake hearth --asr modelpilot
  hearth --platform linux "mute"
  echo "what's the volume?" | hearth --json --yes
`;

/** `zh,en` / `zh-TW, en` → the list; undefined when any entry is not a language code. */
export function parseLanguages(value: string): string[] | undefined {
  const list = value.split(/[,，\s]+/).map((l) => l.trim()).filter(Boolean);
  return list.length && list.every((l) => /^[a-z]{2,3}([-_][a-z0-9]{2,8})*$/i.test(l)) ? list : undefined;
}

/** `hdmi1` … `hdmi4`, `tv`, `av`; written the way people write it ("HDMI 1") is taken too. Anything else is a warning and no setting. */
function setWatchSource(opts: CliOptions, value: string, from: string): void {
  const source = value.trim().toLowerCase().replace(/\s+/g, "");
  if (/^(?:hdmi[1-9]|tv|av|component)$/.test(source)) opts.watchSource = source;
  else if (source) opts.warnings.push(`${from} ${JSON.stringify(value)}: not an input (hdmi1 … hdmi4, tv, av) — ignored`);
}
