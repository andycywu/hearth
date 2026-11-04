import { spawn, type ChildProcess } from "node:child_process";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { createOpenAiSpeechSynthesizer, createOpenAiTranscriber, type TranscriptResult } from "@hearthkit/adapter-linux";
import { recognitionPrompt, resolveSpeechService, type SpeechService } from "./speech-service.js";
import { vouchedFor } from "./spoken-guess.js";

describe("resolveSpeechService", () => {
  const env = { MODELPILOT_OFFICIAL_API_KEY: "mp-key" };

  it("sends modelpilot to the named ModelPilot with its own key, asking for a confidence", () => {
    expect(resolveSpeechService({ value: "modelpilot" }, env)).toEqual({
      baseUrl: "https://modelpilot.andycywu.cc/v1", apiKey: "mp-key", model: "auto", verbose: true, label: "modelpilot official",
    });
    const local = resolveSpeechService({ value: "modelpilot", target: "local" }, { MODELPILOT_LOCAL_API_KEY: "l" }) as SpeechService;
    expect([local.baseUrl, local.label]).toEqual(["http://127.0.0.1:8000/v1", "modelpilot local"]);
  });

  it("never sends the agent's key to ModelPilot, and says which key is missing", () => {
    expect(resolveSpeechService({ value: "modelpilot", apiKey: "openai-key" }, {})).toEqual({
      error: expect.stringMatching(/MODELPILOT_OFFICIAL_API_KEY/),
    });
    expect(resolveSpeechService({ value: "modelpilot", target: "off" }, env)).toEqual({ error: expect.stringMatching(/switched off/) });
  });

  it("keeps a URL as it always was: the agent's key, no confidence asked for", () => {
    expect(resolveSpeechService({ value: "http://lan:9000/v1/", apiKey: "k", model: "whisper-1" }, env)).toEqual({
      baseUrl: "http://lan:9000/v1", apiKey: "k", model: "whisper-1", verbose: false, label: "http://lan:9000/v1/",
    });
  });

  it("is nothing for local or unset", () => {
    expect(resolveSpeechService({ value: "local" }, env)).toBeUndefined();
    expect(resolveSpeechService({ value: undefined }, env)).toBeUndefined();
  });

  it("leans recognition towards the wake words and the room's words", () => {
    expect(recognitionPrompt("hearth,小爐小爐")).toBe("hearth 小爐小爐 HDMI 音量 靜音 Netflix YouTube");
  });
});

// Against tools/mock-modelpilot-server.mjs — which speaks the speech contract Hearth asked ModelPilot for, not one it
// has yet (see the note at the top of that file).
describe("the speech contract, end to end against the mock", () => {
  let server: ChildProcess | undefined;
  afterEach(() => { server?.kill(); server = undefined; });

  async function mock(...args: string[]): Promise<string> {
    const script = fileURLToPath(new URL("../../../tools/mock-modelpilot-server.mjs", import.meta.url));
    const port = 18_000 + Math.floor(Math.random() * 2_000);
    server = spawn(process.execPath, [script, "--port", String(port), "--idle", "30", ...args], { stdio: ["ignore", "ignore", "pipe"] });
    await new Promise<void>((ok, fail) => {
      server!.stderr!.on("data", (b: Buffer) => { if (String(b).includes("listening on")) ok(); });
      server!.on("exit", (code) => fail(new Error(`mock exited ${code}`)));
    });
    return `http://127.0.0.1:${port}/v1`;
  }

  it("a transcript with a confidence vouches for a sentence no local skill knows; without one it does not", async () => {
    const fmt = { encoding: "S16_LE", rate: 16_000, channels: 1 } as const;
    const sure = await mock("--transcript", "把畫面縮小", "--confidence", "0.92");
    const seen: TranscriptResult[] = [];
    const text = await createOpenAiTranscriber({ baseUrl: sure, verbose: true, onResult: (r) => seen.push(r) })(new Uint8Array(64), fmt);
    expect(text).toBe("把畫面縮小");
    expect(vouchedFor({ text, confidence: seen[0]!.confidence })).toBe("confidence");
    server!.kill();

    const silent = await mock("--transcript", "把畫面縮小", "--confidence", "none");
    const none: TranscriptResult[] = [];
    await createOpenAiTranscriber({ baseUrl: silent, verbose: true, onResult: (r) => none.push(r) })(new Uint8Array(64), fmt);
    expect(vouchedFor({ text, confidence: none[0]!.confidence })).toBeUndefined();
  }, 20_000);

  it("speech comes back as a WAV, and a failing service is an error the caller can fall back on", async () => {
    const url = await mock();
    const audio = await createOpenAiSpeechSynthesizer({ baseUrl: url })("已把音量調到 15。");
    expect(String.fromCharCode(...audio.subarray(0, 4))).toBe("RIFF");
    server!.kill();

    const failing = await mock("--speech", "fail");
    await expect(createOpenAiSpeechSynthesizer({ baseUrl: failing })("hi")).rejects.toThrow(/503/);
  }, 20_000);
});
