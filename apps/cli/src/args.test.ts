import { describe, it, expect } from "vitest";
import { parseArgs } from "./args.js";
import { configAsEnv } from "./config.js";

describe("parseArgs", () => {
  it("treats bare words as commands, in order", () => {
    expect(parseArgs(["mute", "set volume to 30"]).commands)
      .toEqual(["mute", "set volume to 30"]);
  });

  it("defaults to the mock TV, so a stray run can't touch real hardware", () => {
    expect(parseArgs([]).platform).toBe("mock");
  });

  it("accepts --flag value and --flag=value alike", () => {
    expect(parseArgs(["--asr", "local"]).asrBaseUrl).toBe("local");
    expect(parseArgs(["--asr=modelpilot"]).asrBaseUrl).toBe("modelpilot");
  });

  it("lets a flag beat the environment", () => {
    const opts = parseArgs(["--platform", "linux"], { TV_PLATFORM: "mock" });
    expect(opts.platform).toBe("linux");
  });

  it("reads the environment when no flag says otherwise", () => {
    const opts = parseArgs([], { TV_PLATFORM: "linux", TV_AGENT_ASR: "modelpilot", TV_AGENT_ASR_MODEL: "m" });
    expect(opts).toMatchObject({ platform: "linux", asrBaseUrl: "modelpilot", asrModel: "m" });
  });

  describe("ModelPilot is the only model service (2026-11-10)", () => {
    it("refuses every flag that used to name a model endpoint, with the reason, and does not run the value as a command", () => {
      for (const argv of [["--llm", "http://a/v1"], ["--llm=http://a/v1"], ["--model", "llama3.2"]]) {
        const o = parseArgs(argv);
        expect(o.errors[0]).toMatch(/no longer accepted.*ModelPilot only/);
        expect(o.commands).toEqual([]);
      }
    });

    it("takes --asr modelpilot|local and nothing else: a URL or openai is an error that says where the keys live", () => {
      expect(parseArgs(["--asr", "modelpilot"]).asrBaseUrl).toBe("modelpilot");
      expect(parseArgs(["--asr", "LOCAL"]).asrBaseUrl).toBe("local");
      for (const v of ["openai", "http://lan:9000/v1", "https://api.openai.com/v1"]) {
        const o = parseArgs(["--asr", v]);
        expect(o.asrBaseUrl).toBeUndefined();
        expect(o.errors[0]).toMatch(/--asr must be modelpilot or local/);
        expect(o.errors[0]).toMatch(/MODELPILOT_OFFICIAL_API_KEY/);
      }
    });

    it("takes --tts modelpilot and nothing else", () => {
      expect(parseArgs(["--tts", "modelpilot"]).ttsService).toBe("modelpilot");
      expect(parseArgs(["--tts", "http://lan:9000/v1"]).errors[0]).toMatch(/--tts must be modelpilot/);
      expect(parseArgs([], { HEARTH_TTS: "modelpilot" }).ttsService).toBe("modelpilot");
      const o = parseArgs([], { HEARTH_TTS: "http://lan:9000/v1" });
      expect(o.ttsService).toBeUndefined();
      expect(o.warnings[0]).toMatch(/HEARTH_TTS must be modelpilot/);
    });

    it("warns about, and ignores, the provider settings an older config or shell may still carry", () => {
      const o = parseArgs([], { TV_AGENT_LLM: "http://x/v1", TV_AGENT_API_KEY: "sk-old", TV_AGENT_ASR: "https://api.openai.com/v1" });
      expect(o.asrBaseUrl).toBeUndefined();
      expect(o.warnings.join("\n")).toMatch(/TV_AGENT_LLM \/ TV_AGENT_MODEL are no longer read/);
      expect(o.warnings.join("\n")).toMatch(/TV_AGENT_API_KEY is no longer read.*revoke/);
      expect(o.warnings.join("\n")).toMatch(/TV_AGENT_ASR must be modelpilot or local/);
      expect(o.warnings.join("\n")).not.toContain("sk-old");
      expect(o.errors).toEqual([]);
    });
  });

  it("takes the ring's brightness as a percent, from a flag, the environment or the config, and refuses one out of range", () => {
    expect(parseArgs(["--led-brightness", "25"]).ledBrightness).toBe(25);
    expect(parseArgs(["--led-brightness=75%"]).ledBrightness).toBe(75);
    expect(parseArgs([], { HEARTH_LED_BRIGHTNESS: "25" }).ledBrightness).toBe(25);
    expect(parseArgs(["--led-brightness", "75"], { HEARTH_LED_BRIGHTNESS: "25" }).ledBrightness).toBe(75);
    expect(parseArgs(["--led-brightness", "0"]).errors[0]).toMatch(/1 to 100/);
    expect(parseArgs([], { HEARTH_LED_BRIGHTNESS: "bright" }).warnings[0]).toMatch(/HEARTH_LED_BRIGHTNESS/);
    expect(parseArgs([], configAsEnv({ ledBrightness: 25 })).ledBrightness).toBe(25);
  });

  it("rejects a platform it doesn't have, rather than silently using the mock", () => {
    expect(parseArgs(["--platform", "tizen"]).errors[0]).toMatch(/--platform must be one of/);
    expect(parseArgs([], { TV_PLATFORM: "nonsense" }).errors[0]).toMatch(/TV_PLATFORM must be one of/);
  });

  describe("the API key", () => {
    it("is refused on the command line, because ps shows everyone your argv", () => {
      // Not silently ignored: a key that looks accepted and isn't would send the
      // request unauthenticated and the failure would look like a server fault.
      const opts = parseArgs(["--key", "sk-secret"]);
      expect(opts.errors[0]).toMatch(/not accepted/);
      expect(opts.errors[0]).toMatch(/MODELPILOT_OFFICIAL_API_KEY/);
    });

    it("doesn't leave the refused key behind as a command to run", () => {
      expect(parseArgs(["--key", "sk-secret"]).commands).toEqual([]);
    });

    it("never echoes the key's value in the error", () => {
      expect(parseArgs(["--key", "sk-secret"]).errors.join(" ")).not.toContain("sk-secret");
    });
  });

  it("flags an unknown option instead of running it as a command", () => {
    const opts = parseArgs(["--wat", "mute"]);
    expect(opts.errors[0]).toMatch(/unknown option: --wat/);
    expect(opts.commands).toEqual(["mute"]);
  });

  it("complains when a value-taking flag is last", () => {
    expect(parseArgs(["--asr"]).errors[0]).toMatch(/--asr needs a value/);
  });

  it("warns that --json alone can still stop on a prompt", () => {
    expect(parseArgs(["--json"]).warnings[0]).toMatch(/--yes/);
    expect(parseArgs(["--json", "--yes"]).warnings).toEqual([]);
  });

  it("handles the short forms", () => {
    expect(parseArgs(["-q", "-y", "-h", "-v"]))
      .toMatchObject({ quiet: true, yes: true, help: true, version: true });
  });
});

describe("hearth report", () => {
  it("is a subcommand only as the first word, so 'report the volume' stays a sentence", () => {
    expect(parseArgs(["report"])).toMatchObject({ report: true, commands: [] });
    expect(parseArgs(["report the volume"])).toMatchObject({ report: false, commands: ["report the volume"] });
  });

  it("refuses commands after it, rather than silently dropping them", () => {
    const opts = parseArgs(["report", "mute"]);
    expect(opts.report).toBe(true);
    expect(opts.errors[0]).toMatch(/report takes no commands/);
  });

  it("takes its own options and leaves the room alone by default", () => {
    const opts = parseArgs(["report", "--out", "x.md", "--writes", "--intents", "a; b ;", "--room", "demo", "--cec", "/dev/cec1"]);
    expect(opts).toMatchObject({
      report: true, out: "x.md", writes: true, intents: ["a", "b"], room: "demo", cec: "/dev/cec1",
    });
    expect(parseArgs([]).room).toBe("stored");
    expect(parseArgs(["--no-cec"]).cec).toBe(false);
  });

  it("rejects a room mode it doesn't have", () => {
    expect(parseArgs(["--room", "garage"]).errors[0]).toMatch(/--room must be/);
  });

  it("warns when report-only options are given to the agent", () => {
    expect(parseArgs(["--out", "x.md", "mute"]).warnings[0]).toMatch(/--out.*hearth report/);
  });

  it("does not nag about --json without --yes for a report, which never prompts", () => {
    expect(parseArgs(["report", "--json"]).warnings).toEqual([]);
  });
});

describe("hearth setup and the config it writes", () => {
  it("is a subcommand only as the first word", () => {
    expect(parseArgs(["setup"])).toMatchObject({ setup: true, commands: [] });
    expect(parseArgs(["setup", "mute"]).errors[0]).toMatch(/setup takes no commands/);
  });

  it("reads what setup wrote, expressed as environment, underneath the real environment", () => {
    const fromConfig = { TV_PLATFORM: "linux", HEARTH_CEC: "/dev/cec1", HEARTH_VOICE: "1", HEARTH_LEDS: "1", HEARTH_WAKE: "hearth", TV_AGENT_ASR: "modelpilot" };
    expect(parseArgs([], fromConfig)).toMatchObject({
      platform: "linux", cec: "/dev/cec1", voice: true, leds: true, wakeWord: "hearth", asrBaseUrl: "modelpilot",
    });
    expect(parseArgs([], { ...fromConfig, HEARTH_CEC: "off" }).cec).toBe(false);
    // Flags still win.
    const overridden = parseArgs(["--no-cec", "--no-wake", "--platform", "mock"], fromConfig);
    expect(overridden).toMatchObject({ cec: false, platform: "mock" });
    expect(overridden.wakeWord).toBeUndefined();
  });

  it("takes --wake and --no-wake", () => {
    expect(parseArgs(["--wake", "小爐"]).wakeWord).toBe("小爐");
    expect(parseArgs(["--wake", "  "]).wakeWord).toBeUndefined();
  });
});

describe("--serve and --asr local", () => {
  it("--serve is parsed, and warns when there is no microphone to keep listening to", () => {
    expect(parseArgs(["--serve", "--voice", "--platform", "linux", "--asr", "local"]).warnings).toEqual([]);
    expect(parseArgs(["--serve"]).warnings.join("")).toMatch(/--serve without --voice/);
  });

  it("--asr local is passed through as \"local\", not turned into a URL, and counts as an ASR for --voice", () => {
    const o = parseArgs(["--voice", "--platform", "linux", "--asr", "local"]);
    expect(o.asrBaseUrl).toBe("local");
    expect(o.warnings.join("")).not.toMatch(/without --asr/);
    expect(parseArgs(["--voice", "--platform", "linux"], { TV_AGENT_ASR: "local" }).asrBaseUrl).toBe("local");
  });
});

describe("hearth turns", () => {
  it("is a verb that reads the record back, and with --forget deletes it", () => {
    expect(parseArgs(["turns"]).turns).toBe("show");
    expect(parseArgs(["turns", "--forget"]).turns).toBe("forget");
    expect(parseArgs(["turns", "volume up"]).errors[0]).toMatch(/turns takes no commands/);
    expect(parseArgs(["--forget", "volume up"]).errors[0]).toMatch(/--forget belongs to/);
    expect(parseArgs(["what turns are there"]).turns).toBeUndefined();     // a sentence, not the verb
  });

  it("recording can be turned off by a flag or the environment", () => {
    expect(parseArgs([]).noTurnLog).toBeUndefined();
    expect(parseArgs(["--no-turn-log"]).noTurnLog).toBe(true);
    expect(parseArgs([], { HEARTH_TURN_LOG: "0" }).noTurnLog).toBe(true);
  });
});

describe("--languages", () => {
  it("is the household's languages, most-used first, from a flag, the environment or the config", () => {
    expect(parseArgs(["--languages", "zh,en"]).languages).toEqual(["zh", "en"]);
    expect(parseArgs([], { HEARTH_LANGUAGES: "zh-TW, en" }).languages).toEqual(["zh-TW", "en"]);
    expect(parseArgs(["--languages", "en"], { HEARTH_LANGUAGES: "zh,en" }).languages).toEqual(["en"]);
    expect(configAsEnv({ languages: ["zh", "en"] })).toMatchObject({ HEARTH_LANGUAGES: "zh,en" });
    expect(parseArgs([]).languages).toBeUndefined();
    expect(parseArgs(["--languages", "Chinese and English"]).errors[0]).toMatch(/language codes separated by commas/);
    expect(parseArgs([], { HEARTH_LANGUAGES: "中文" }).warnings.join(" ")).toMatch(/HEARTH_LANGUAGES/);
  });
});

describe("--mic-gain and --vad-threshold", () => {
  it("take a whole number of dB and a fraction, from the flag or the environment, and refuse anything else", () => {
    expect(parseArgs(["--mic-gain", "12"]).micGain).toBe(12);
    expect(parseArgs(["--mic-gain", "12dB"]).micGain).toBe(12);
    expect(parseArgs([], { HEARTH_MIC_GAIN: "6" }).micGain).toBe(6);
    expect(parseArgs(["--mic-gain", "40"]).errors[0]).toMatch(/0 to 31/);
    expect(parseArgs(["--mic-gain", "1.5"]).errors[0]).toMatch(/whole number/);
    expect(parseArgs([]).micGain).toBeUndefined();
    expect(parseArgs(["--vad-threshold", "0.06"]).vadThreshold).toBe(0.06);
    expect(parseArgs([], { HEARTH_VAD_THRESHOLD: "0.004" }).vadThreshold).toBe(0.004);
    expect(parseArgs(["--vad-threshold", "1"]).errors[0]).toMatch(/between 0 and 1/);
    expect(parseArgs([], { HEARTH_VAD_THRESHOLD: "loud" }).warnings[0]).toMatch(/HEARTH_VAD_THRESHOLD/);
  });

  it("are remembered by the config, as the environment the next start reads", () => {
    expect(configAsEnv({ micGain: 12, vadThreshold: 0.06 })).toMatchObject({ HEARTH_MIC_GAIN: "12", HEARTH_VAD_THRESHOLD: "0.06" });
  });
});

describe("--tts-speed", () => {
  it("is espeak-ng words per minute, 80 to 450, and the same number ModelPilot's pace is derived from", () => {
    expect(parseArgs(["--tts-speed", "140"]).ttsSpeed).toBe(140);
    expect(parseArgs([], { HEARTH_TTS_SPEED: "140" }).ttsSpeed).toBe(140);
    expect(parseArgs(["--tts-speed", "40"]).errors[0]).toMatch(/80 to 450/);
    expect(configAsEnv({ ttsSpeed: 140 })).toMatchObject({ HEARTH_TTS_SPEED: "140" });
  });
});
