import { describe, it, expect, vi } from "vitest";
import { isTvUnsupported } from "@hearthkit/platform-api";
import {
  createLinuxVoicePipeline, createOpenAiSpeechSynthesizer, createOpenAiTranscriber, detectVoice, isPromptEcho, speechRateFromWpm, type Transcriber,
  type TranscriptResult,
  rmsOfWav,
} from "./voice.js";
import type { Runner } from "./run.js";

/** A runner that answers per command name, and records what was asked of it. */
function fakeRunner(
  answers: Record<string, { code?: number; stdout?: string; stderr?: string }> = {},
): Runner & { calls: string[] } {
  const calls: string[] = [];
  const run = (async (cmd: string, args: string[]) => {
    calls.push([cmd, ...args].join(" "));
    const a = answers[cmd] ?? {};
    return { code: a.code ?? 0, stdout: a.stdout ?? "", stderr: a.stderr ?? "" };
  }) as Runner & { calls: string[] };
  run.calls = calls;
  return run;
}

const ok = { arecord: { stdout: "" }, "espeak-ng": { stdout: "" } };
const readCapture = async () => new Uint8Array([1, 2, 3, 4]);

describe("detectVoice", () => {
  it("reads a capture card from arecord's list, not from its exit code", async () => {
    // `arecord -l` exits 0 and prints only a header when the machine has no
    // capture device at all. Believing the exit code reported a microphone on a
    // Raspberry Pi that had none — twice, because the first check was mine.
    const empty = fakeRunner({ arecord: { stdout: "**** List of CAPTURE Hardware Devices ****\n" } });
    expect(await detectVoice(empty)).toMatchObject({ capture: false, tts: true, captureDetail: "no capture device is listed by `arecord -l`" });

    const real = fakeRunner({
      arecord: {
        stdout: "**** List of CAPTURE Hardware Devices ****\n"
          + "card 1: seeed4micvoicec [seeed-4mic-voicecard], device 0: bcm2835-i2s-ac10x-codec0\n",
      },
    });
    expect(await detectVoice(real)).toMatchObject({ capture: true, tts: true, captureDetail: "a capture card is listed (not probed)" });
  });

  describe("with a probe device", () => {
    // Recorded on the Pi 3B, 2026-11-10. The listing is the same on a live and a dead HAT; only the capture differs.
    const LISTING = "**** List of CAPTURE Hardware Devices ****\ncard 1: seeed4micvoicec [seeed-4mic-voicecard], device 0: bcm2835-i2s-ac10x-codec0 ac10x-codec0-0 []\n";
    const RECORDING = "Recording WAVE '/tmp/hearth-probe.wav' : Signed 16 bit Little Endian, Rate 16000 Hz, Mono\n";
    const frame = async () => new Uint8Array(44 + 16_000 * 2);
    /** `arecord -l` lists; `arecord -D …` captures (or does not). */
    const arecord = (capture: { code?: number; stderr?: string }) => {
      const calls: string[][] = [];
      const run: Runner = async (cmd, args) => {
        calls.push([cmd, ...args]);
        if (cmd === "espeak-ng") return { code: 0, stdout: "", stderr: "" };
        if (args[0] === "-l") return { code: 0, stdout: LISTING, stderr: "" };
        return { code: capture.code ?? 0, stdout: "", stderr: capture.stderr ?? RECORDING };
      };
      return { run, calls };
    };

    it("counts the microphone only once it has produced a frame", async () => {
      const { run, calls } = arecord({});
      const found = await detectVoice(run, { probeDevice: "default", readCapture: frame });
      expect(found).toMatchObject({ capture: true, captureDetail: '1 s frame captured from "default" (32044 bytes)' });
      // One second, mono, 16 kHz, to a file: the probe is the pipeline's own capture in miniature.
      expect(calls).toContainEqual(["arecord", "-D", "default", "-f", "S16_LE", "-r", "16000", "-c", "1", "-d", "1", "/tmp/hearth-probe.wav"]);
    });

    it("reports a listed card that returns an I/O error as unable to capture, with the kernel's words", async () => {
      // The dead codec of 2026-11-10 at its native format: listed, and `arecord` could not read from it.
      const { run } = arecord({ code: 1, stderr: "arecord: pcm_read:2221: read error: Input/output error\n" });
      const found = await detectVoice(run, { probeDevice: "plughw:1,0", readCapture: frame });
      expect(found.capture).toBe(false);
      expect(found.captureDetail).toBe('a card is listed, but a 1 s capture from "plughw:1,0" failed: arecord: pcm_read:2221: read error: Input/output error');
    });

    it("reports a capture that hung and was killed as unable to capture, not as a missing tool", async () => {
      // From `default` the same dead codec made arecord hang; the runner kills it at its bound and now says so.
      const { run } = arecord({ code: 127, stderr: "timed out after 5000 ms and was killed" });
      const found = await detectVoice(run, { probeDevice: "default", readCapture: frame });
      expect(found).toMatchObject({ capture: false, captureDetail: 'a card is listed, but a 1 s capture from "default" failed: timed out after 5000 ms and was killed' });
    });

    it("does not count a WAV header with nothing behind it", async () => {
      const { run } = arecord({});
      const found = await detectVoice(run, { probeDevice: "default", readCapture: async () => new Uint8Array(44) });
      expect(found).toMatchObject({ capture: false, captureDetail: 'a card is listed, but a 1 s capture from "default" produced no audio (44 bytes)' });
    });
  });

  it("answers the two halves separately", async () => {
    // A microphone HAT and no espeak-ng is a box that can hear and not answer.
    const mute = fakeRunner({
      arecord: { stdout: "card 1: seeed4micvoicec [seeed-4mic-voicecard]\n" },
      "espeak-ng": { code: 127, stderr: "not found" },
    });
    expect(await detectVoice(mute)).toMatchObject({ capture: true, tts: false });
  });
});

describe("the Linux voice pipeline", () => {
  it("refuses to listen when nothing can turn audio into text", async () => {
    const voice = createLinuxVoicePipeline({ run: fakeRunner(ok), readCapture });
    // `unsupported`, not a silent recording. A microphone this build cannot
    // understand is a capability it does not have.
    await expect(voice.startListening()).rejects.toSatisfy(isTvUnsupported);
  });

  it("records with the format it was configured for, then transcribes it", async () => {
    const run = fakeRunner(ok);
    const transcribe = vi.fn<Transcriber>(async () => "  turn it down  ");
    const voice = createLinuxVoicePipeline({
      run, readCapture, transcribe, device: "ac108", seconds: 3, channels: 4, rate: 16_000,
    });

    const heard: string[] = [];
    voice.onTranscript((text, isFinal) => { if (isFinal) heard.push(text); });
    await voice.startListening();

    expect(run.calls[0]).toBe("arecord -D ac108 -f S16_LE -r 16000 -c 4 -d 3 /tmp/hearth-capture.wav");
    expect(transcribe).toHaveBeenCalledWith(
      new Uint8Array([1, 2, 3, 4]),
      { encoding: "S16_LE", rate: 16_000, channels: 4 },
    );
    expect(heard).toEqual(["turn it down"]);
  });

  it("ends the attempt even when nothing was said", async () => {
    // The failure this exists to prevent: the microphone closes, no transcript
    // arrives, and the caller listens forever to a device that already stopped.
    const voice = createLinuxVoicePipeline({
      run: fakeRunner(ok), readCapture, transcribe: async () => "",
    });
    const ended = vi.fn();
    voice.onListeningEnd!(ended);
    await voice.startListening();
    expect(ended).toHaveBeenCalledTimes(1);
  });

  it("ends the attempt when transcription throws", async () => {
    const voice = createLinuxVoicePipeline({
      run: fakeRunner(ok), readCapture,
      transcribe: async () => { throw new Error("endpoint down"); },
    });
    const ended = vi.fn();
    voice.onListeningEnd!(ended);
    await expect(voice.startListening()).rejects.toThrow(/endpoint down/);
    expect(ended).toHaveBeenCalledTimes(1);
  });

  it("delivers nothing after stopListening, and says that is what stop means", async () => {
    // `arecord` is run to completion through the Runner, which hands back no
    // process to kill — so stop cannot cut the microphone off mid-word. What it
    // guarantees is that nothing arrives afterwards, and a caller that pressed
    // stop and then got a transcript would have been right to call that a bug.
    const run = fakeRunner(ok);
    const voice = createLinuxVoicePipeline({
      run, readCapture, transcribe: async () => "too late",
    });
    const heard: string[] = [];
    voice.onTranscript((t) => heard.push(t));

    const listening = voice.startListening();
    await voice.stopListening();
    await listening;

    expect(heard).toEqual([]);
  });

  it("reports a capture device it cannot open as unsupported", async () => {
    const run = fakeRunner({ arecord: { code: 1, stderr: "audio open error: No such device" } });
    const voice = createLinuxVoicePipeline({
      run, readCapture, transcribe: async () => "never", device: "seeedvoicecard",
    });
    // The name that cost twenty minutes on a real Pi: ALSA truncates a card name
    // to 15 characters, so `seeed-4mic-voicecard` is `seeed4micvoicec`.
    await expect(voice.startListening()).rejects.toThrow(/seeedvoicecard.*No such device/s);
    await expect(voice.startListening()).rejects.toSatisfy(isTvUnsupported);
  });

  it("speaks through espeak-ng, and passes the text after `--`", async () => {
    const run = fakeRunner(ok);
    const voice = createLinuxVoicePipeline({ run, readCapture, voiceName: "cmn" });
    await voice.speak("音量調到 30");
    // `--` so a reply that starts with a dash is spoken rather than parsed as a
    // flag. The text comes from a model; it is not a trusted argument.
    expect(run.calls).toContain("espeak-ng -v cmn -- 音量調到 30");
  });

  it("says nothing rather than running espeak-ng for empty text", async () => {
    const run = fakeRunner(ok);
    const voice = createLinuxVoicePipeline({ run, readCapture });
    await voice.speak("   ");
    expect(run.calls).toEqual([]);
  });

  it("reports a missing espeak-ng as unsupported", async () => {
    const run = fakeRunner({ "espeak-ng": { code: 127, stderr: "command not found" } });
    const voice = createLinuxVoicePipeline({ run, readCapture });
    await expect(voice.speak("hello")).rejects.toSatisfy(isTvUnsupported);
  });
});

describe("the OpenAI-schema transcriber", () => {
  it("posts the audio and returns the text", async () => {
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify({ text: "open netflix" }), {
      status: 200, headers: { "content-type": "application/json" },
    })) as unknown as typeof fetch;

    const transcribe = createOpenAiTranscriber({ baseUrl: "http://pi.local:9000/v1/", fetchImpl });
    const text = await transcribe(new Uint8Array([0]), { encoding: "S16_LE", rate: 16_000, channels: 1 });

    expect(text).toBe("open netflix");
    const [url, init] = (fetchImpl as unknown as { mock: { calls: [string, RequestInit][] } }).mock.calls[0]!;
    expect(url).toBe("http://pi.local:9000/v1/audio/transcriptions");
    expect(init.method).toBe("POST");
  });

  it("treats a 200 with no text field as a failure, not as silence", async () => {
    // Silence and a broken endpoint must not arrive as the same answer: one is
    // "nobody spoke" and the other is "we cannot hear", and a planner that
    // confuses them will keep asking a question nothing can answer.
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify({ ok: true }), { status: 200 })) as unknown as typeof fetch;
    const transcribe = createOpenAiTranscriber({ baseUrl: "http://x/v1", fetchImpl });
    await expect(transcribe(new Uint8Array([0]), { encoding: "S16_LE", rate: 16_000, channels: 1 }))
      .rejects.toThrow(/no text field/);
  });

  it("carries the endpoint's own complaint when it refuses", async () => {
    const fetchImpl = vi.fn(async () => new Response("model not found", { status: 404 })) as unknown as typeof fetch;
    const transcribe = createOpenAiTranscriber({ baseUrl: "http://x/v1", fetchImpl });
    await expect(transcribe(new Uint8Array([0]), { encoding: "S16_LE", rate: 16_000, channels: 1 }))
      .rejects.toThrow(/404.*model not found/s);
  });
});

describe("a transcript and how sure the service was", () => {
  const fmt = { encoding: "S16_LE", rate: 16_000, channels: 1 } as const;
  const reply = (body: unknown) => vi.fn(async (_url: string, _init: RequestInit) =>
    new Response(JSON.stringify(body), { status: 200 })) as unknown as typeof fetch & { mock: { calls: [string, RequestInit][] } };

  it("asks for verbose_json, the language and the words to lean on, and hands back the confidence", async () => {
    const fetchImpl = reply({ text: "切到 HDMI 3", confidence: 0.91, language: "zh", model: "whisper-turbo" });
    const seen: TranscriptResult[] = [];
    const transcribe = createOpenAiTranscriber({
      baseUrl: "http://mp/v1", fetchImpl, verbose: true, language: "zh", prompt: "小爐 HDMI", onResult: (r) => seen.push(r),
    });
    expect(await transcribe(new Uint8Array([0]), fmt)).toBe("切到 HDMI 3");
    const form = fetchImpl.mock.calls[0]![1].body as FormData;
    expect([form.get("response_format"), form.get("language"), form.get("prompt")]).toEqual(["verbose_json", "zh", "小爐 HDMI"]);
    expect(seen).toEqual([{ text: "切到 HDMI 3", confidence: 0.91, language: "zh", model: "whisper-turbo" }]);
  });

  it("sends what the host says about the conversation with every recording, and leaves out what it has no value for", async () => {
    const fetchImpl = reply({ text: "Yes" });
    const transcribe = createOpenAiTranscriber({
      baseUrl: "http://mp/v1", fetchImpl, extraFields: () => ({ session_id: "hs-1", languages: "zh,en", nothing: undefined }),
    });
    await transcribe(new Uint8Array([0]), fmt);
    const form = fetchImpl.mock.calls[0]![1].body as FormData;
    expect([form.get("session_id"), form.get("languages"), form.get("nothing")]).toEqual(["hs-1", "zh,en", null]);
  });

  // 2026-11-13: a one-second "yes" with no language named came back as `есть`.
  it("asks the host, per recording, what language to expect — and names none when the host has no view", async () => {
    const fetchImpl = reply({ text: "Yes" });
    let expecting: string | undefined = "en";
    const transcribe = createOpenAiTranscriber({ baseUrl: "http://mp/v1", fetchImpl, languageHint: () => expecting });
    await transcribe(new Uint8Array([0]), fmt);
    expecting = undefined;
    await transcribe(new Uint8Array([0]), fmt);
    const languages = fetchImpl.mock.calls.map((call) => (call[1].body as FormData).get("language"));
    expect(languages).toEqual(["en", null]);
  });

  it("never makes up a confidence the service did not give", async () => {
    for (const confidence of [null, "high", 1.7, -0.1, undefined]) {
      const seen: TranscriptResult[] = [];
      const transcribe = createOpenAiTranscriber({ baseUrl: "http://mp/v1", fetchImpl: reply({ text: "x", confidence }), onResult: (r) => seen.push(r) });
      await transcribe(new Uint8Array([0]), fmt);
      expect(seen[0]).toEqual({ text: "x" });
    }
  });

  it("asks for nothing extra unless told to: a plain OpenAI-schema server keeps getting what it always got", async () => {
    const fetchImpl = reply({ text: "x" });
    await createOpenAiTranscriber({ baseUrl: "http://x/v1", fetchImpl })(new Uint8Array([0]), fmt);
    const form = fetchImpl.mock.calls[0]![1].body as FormData;
    expect([...form.keys()].sort()).toEqual(["file", "model"]);
  });
});

/** The first 44 bytes of a WAV and a little silence. */
const wav = (): Uint8Array => {
  const b = new Uint8Array(48);
  b.set([..."RIFF"].map((c) => c.charCodeAt(0)), 0);
  b.set([..."WAVE"].map((c) => c.charCodeAt(0)), 8);
  return b;
};

describe("one more try on the speech routes", () => {
  const audio = (): Response => new Response(wav(), { status: 200, headers: { "content-type": "audio/wav" } });
  const words = (): Response => new Response(JSON.stringify({ text: "turn it down" }), { status: 200 });
  const sequence = (...answers: Array<() => Response | Promise<Response>>) => {
    let n = 0;
    const fetchImpl = vi.fn(async () => answers[Math.min(n++, answers.length - 1)]!()) as unknown as typeof fetch & { mock: { calls: unknown[] } };
    return fetchImpl;
  };
  const fmt = { encoding: "S16_LE", rate: 16_000, channels: 1 } as const;

  // 2026-11-13: one request in four to the speech route was `503 audio_providers_unavailable`.
  it("a 5xx is asked once more, and the second answer is the answer", async () => {
    const speech = sequence(() => new Response("{}", { status: 503 }), audio);
    expect((await createOpenAiSpeechSynthesizer({ baseUrl: "http://mp/v1", fetchImpl: speech })("hi")).length).toBe(48);
    expect(speech.mock.calls).toHaveLength(2);
    const heard = sequence(() => new Response("bad gateway", { status: 502 }), words);
    expect(await createOpenAiTranscriber({ baseUrl: "http://mp/v1", fetchImpl: heard })(new Uint8Array([0]), fmt)).toBe("turn it down");
    expect(heard.mock.calls).toHaveLength(2);
  });

  it("a service that could not be reached is asked once more", async () => {
    const speech = sequence(() => { throw new TypeError("fetch failed"); }, audio);
    expect((await createOpenAiSpeechSynthesizer({ baseUrl: "http://mp/v1", fetchImpl: speech })("hi")).length).toBe(48);
    expect(speech.mock.calls).toHaveLength(2);
  });

  it("only once: two 5xx in a row is a failure with the second one's words", async () => {
    const speech = sequence(() => new Response("first", { status: 503 }), () => new Response("second", { status: 500 }), audio);
    await expect(createOpenAiSpeechSynthesizer({ baseUrl: "http://mp/v1", fetchImpl: speech })("hi")).rejects.toThrow(/500 second/);
    expect(speech.mock.calls).toHaveLength(2);
  });

  it("a 429 is not asked again, nor any other 4xx", async () => {
    const limited = sequence(() => new Response("slow down", { status: 429 }), audio);
    await expect(createOpenAiSpeechSynthesizer({ baseUrl: "http://mp/v1", fetchImpl: limited })("hi")).rejects.toThrow(/429 slow down/);
    expect(limited.mock.calls).toHaveLength(1);
    const heard = sequence(() => new Response("slow down", { status: 429 }), words);
    await expect(createOpenAiTranscriber({ baseUrl: "http://mp/v1", fetchImpl: heard })(new Uint8Array([0]), fmt)).rejects.toThrow(/429/);
    expect(heard.mock.calls).toHaveLength(1);
  });

  it("a timeout is not asked again, and a recognition that never answers is bounded and says so", async () => {
    const timedOut = Object.assign(new Error("The operation was aborted due to timeout"), { name: "TimeoutError" });
    const speech = sequence(() => { throw timedOut; }, audio);
    await expect(createOpenAiSpeechSynthesizer({ baseUrl: "http://mp/v1", fetchImpl: speech })("hi")).rejects.toThrow(/timeout/);
    expect(speech.mock.calls).toHaveLength(1);
    // A real hang, against the real timer: the request is given a signal and gives up on it.
    const hanging = vi.fn((_url: string, init: RequestInit) => new Promise<Response>((_resolve, reject) => {
      init.signal!.addEventListener("abort", () => reject(init.signal!.reason));
    })) as unknown as typeof fetch & { mock: { calls: unknown[] } };
    await expect(createOpenAiTranscriber({ baseUrl: "http://mp/v1", fetchImpl: hanging, timeoutMs: 40 })(new Uint8Array([0]), fmt))
      .rejects.toThrow("transcription timed out after 40 ms");
    expect(hanging.mock.calls).toHaveLength(1);
  });
});

describe("speech from a service, espeak-ng when it fails", () => {
  it("posts the sentence, asks for WAV, and returns it", async () => {
    const fetchImpl = vi.fn(async () => new Response(wav(), { status: 200, headers: { "content-type": "audio/wav" } })) as unknown as typeof fetch;
    const say = createOpenAiSpeechSynthesizer({ baseUrl: "http://mp/v1/", apiKey: "k", fetchImpl });
    expect((await say("已切到 HDMI 3")).length).toBe(48);
    const [url, init] = (fetchImpl as unknown as { mock: { calls: [string, RequestInit][] } }).mock.calls[0]!;
    expect(url).toBe("http://mp/v1/audio/speech");
    expect(JSON.parse(String(init.body))).toMatchObject({ input: "已切到 HDMI 3", response_format: "wav", model: "auto" });
    expect((init.headers as Record<string, string>).authorization).toBe("Bearer k");
    // No pace asked for: none sent, the service's own default stands.
    expect(JSON.parse(String(init.body))).not.toHaveProperty("speed");
  });

  it("tells the service what language each sentence is in and which conversation it belongs to", async () => {
    const fetchImpl = vi.fn(async () => new Response(wav(), { status: 200, headers: { "content-type": "audio/wav" } })) as unknown as typeof fetch;
    const say = createOpenAiSpeechSynthesizer({
      baseUrl: "http://mp/v1", fetchImpl, extraBody: (text) => ({ language: /[\u4e00-\u9fff]/.test(text) ? "zh" : "en", session_id: "hs-1" }),
    });
    await say("音量已調到 45。");
    await say("The volume is now 45.");
    const bodies = (fetchImpl as unknown as { mock: { calls: [string, RequestInit][] } }).mock.calls.map((call) => JSON.parse(String(call[1].body)) as Record<string, unknown>);
    expect(bodies.map((b) => [b.language, b.session_id])).toEqual([["zh", "hs-1"], ["en", "hs-1"]]);
  });

  it("asks the service for the pace the one speed setting means, in the schema's multiple", async () => {
    const fetchImpl = vi.fn(async () => new Response(wav(), { status: 200, headers: { "content-type": "audio/wav" } })) as unknown as typeof fetch;
    await createOpenAiSpeechSynthesizer({ baseUrl: "http://mp/v1", fetchImpl, speed: speechRateFromWpm(140) })("slower, please");
    const [, init] = (fetchImpl as unknown as { mock: { calls: [string, RequestInit][] } }).mock.calls[0]!;
    expect(JSON.parse(String(init.body)).speed).toBe(0.8);
    // 175 wpm is espeak-ng's default and the service's 1.0; the schema's floor and ceiling are not exceeded.
    expect(speechRateFromWpm(175)).toBe(1);
    expect(speechRateFromWpm(80)).toBe(0.46);
    expect(speechRateFromWpm(1000)).toBe(4);
  });

  // 2026-11-12: the service began refusing any pace but its own, and every reply fell back to espeak-ng.
  it("when the service refuses the pace, asks again without one, says so once, and does not ask for a pace again", async () => {
    const bodies: Record<string, unknown>[] = [];
    const fetchImpl = (async (_url: string, init: RequestInit) => {
      const body = JSON.parse(String(init.body)) as Record<string, unknown>;
      bodies.push(body);
      return "speed" in body
        ? new Response("{\"error\":{\"message\":\"Only speed=1 is supported by the Cloudflare-first speech route.\"}}", { status: 400 })
        : new Response(wav(), { status: 200, headers: { "content-type": "audio/wav" } });
    }) as unknown as typeof fetch;
    const refused: string[] = [];
    const say = createOpenAiSpeechSynthesizer({ baseUrl: "http://mp/v1", fetchImpl, speed: 0.8, onPaceRefused: (why) => refused.push(why) });
    expect((await say("one")).length).toBe(48);
    expect((await say("two")).length).toBe(48);
    expect(bodies.map((b) => b.speed)).toEqual([0.8, undefined, undefined]);
    expect(refused).toHaveLength(1);
    expect(refused[0]).toMatch(/Only speed=1/);
  });

  // 2026-11-13: the same refusal came back as a 403 about the provider a pace routes to, with no "speed" in it.
  it("a pace refused in other words — a 403 about the provider — is still the pace when the sentence is answered without one", async () => {
    const bodies: Record<string, unknown>[] = [];
    const fetchImpl = (async (_url: string, init: RequestInit) => {
      const body = JSON.parse(String(init.body)) as Record<string, unknown>;
      bodies.push(body);
      return "speed" in body
        ? new Response("{" + '"error":{"code":"audio_provider_not_allowed","message":"This Agent Key does not allow that speech provider."}}', { status: 403 })
        : new Response(wav(), { status: 200, headers: { "content-type": "audio/wav" } });
    }) as unknown as typeof fetch;
    const refused: string[] = [];
    const say = createOpenAiSpeechSynthesizer({ baseUrl: "http://mp/v1", fetchImpl, speed: 0.8, onPaceRefused: (why) => refused.push(why) });
    expect((await say("one")).length).toBe(48);
    expect((await say("two")).length).toBe(48);
    expect(bodies.map((b) => b.speed)).toEqual([0.8, undefined, undefined]);
    expect(refused).toEqual([expect.stringMatching(/does not allow that speech provider/)]);
  });

  it("a sentence refused with and without a pace fails with the first refusal, and the pace is kept for the next one", async () => {
    const bodies: Record<string, unknown>[] = [];
    const fetchImpl = (async (_url: string, init: RequestInit) => {
      bodies.push(JSON.parse(String(init.body)) as Record<string, unknown>);
      return new Response("{" + '"error":{"message":"This Agent Key does not allow that speech provider."}}', { status: 403 });
    }) as unknown as typeof fetch;
    const refused: string[] = [];
    const say = createOpenAiSpeechSynthesizer({ baseUrl: "http://mp/v1", fetchImpl, speed: 0.8, onPaceRefused: (why) => refused.push(why) });
    await expect(say("好，沒有變更。")).rejects.toThrow(/403.*does not allow/);
    await expect(say("再一句")).rejects.toThrow(/403/);
    expect(bodies.map((b) => b.speed)).toEqual([0.8, undefined, 0.8, undefined]);
    expect(refused).toEqual([]);
  });

  it("a 400 that is not about the pace is still a failure, and a pace of 1 is not sent at all", async () => {
    const bad = (async () => new Response("{\"error\":{\"message\":\"input is empty\"}}", { status: 400 })) as unknown as typeof fetch;
    await expect(createOpenAiSpeechSynthesizer({ baseUrl: "http://mp/v1", fetchImpl: bad, speed: 0.8 })("x")).rejects.toThrow(/400.*input is empty/);
    const fetchImpl = vi.fn(async () => new Response(wav(), { status: 200, headers: { "content-type": "audio/wav" } })) as unknown as typeof fetch;
    await createOpenAiSpeechSynthesizer({ baseUrl: "http://mp/v1", fetchImpl, speed: 1 })("x");
    const [, init] = (fetchImpl as unknown as { mock: { calls: [string, RequestInit][] } }).mock.calls[0]!;
    expect(JSON.parse(String(init.body))).not.toHaveProperty("speed");
  });

  it("refuses a 200 that is not a WAV, rather than playing noise and calling it speech", async () => {
    const fetchImpl = vi.fn(async () => new Response("{\"ok\":true}", { status: 200, headers: { "content-type": "application/json" } })) as unknown as typeof fetch;
    await expect(createOpenAiSpeechSynthesizer({ baseUrl: "http://mp/v1", fetchImpl })("hi")).rejects.toThrow(/not a WAV/);
  });

  it("plays the service's audio through PipeWire and does not run espeak-ng", async () => {
    const run = fakeRunner(ok);
    const written: string[] = [];
    const voice = createLinuxVoicePipeline({
      run, readCapture, synthesize: async () => wav(), speechPath: "/tmp/t.wav",
      writeSpeech: async (path) => { written.push(path); },
    });
    await voice.speak("音量已調到 15");
    expect(written).toEqual(["/tmp/t.wav"]);
    expect(run.calls).toEqual(["pw-play /tmp/t.wav"]);
  });

  it("says it with espeak-ng when the service fails, and says why", async () => {
    const run = fakeRunner(ok);
    const why: string[] = [];
    const voice = createLinuxVoicePipeline({
      run, readCapture, voiceName: "cmn", synthesize: async () => { throw new Error("speech failed: 503"); },
      onSpeechFallback: (r) => why.push(r),
    });
    await voice.speak("音量已調到 15");
    expect(why).toEqual(["speech failed: 503"]);
    expect(run.calls).toContain("espeak-ng -v cmn -- 音量已調到 15");
  });

  it("falls back too when the player cannot play what came", async () => {
    const run = fakeRunner({ ...ok, "pw-play": { code: 127, stderr: "not found" }, aplay: { code: 1, stderr: "Playback open error" } });
    const why: string[] = [];
    const voice = createLinuxVoicePipeline({
      run, readCapture, synthesize: async () => wav(), writeSpeech: async () => {}, onSpeechFallback: (r) => why.push(r),
    });
    await voice.speak("hello");
    expect(why[0]).toMatch(/pw-play: not found; aplay: Playback open error/);
    expect(run.calls.some((c) => c.startsWith("espeak-ng"))).toBe(true);
  });
});

describe("the silence gate", () => {
  /** A minimal 16-bit mono WAV around the given samples. */
  function wav(samples: number[], extraChunk = false): Uint8Array {
    const data = new Uint8Array(samples.length * 2);
    const dv = new DataView(data.buffer);
    samples.forEach((s, i) => dv.setInt16(i * 2, s, true));
    const list = extraChunk ? [..."LIST", 4, 0, 0, 0, 0x7f, 0x7f, 0x7f, 0x7f] : [];
    const header = [
      ..."RIFF", 0, 0, 0, 0, ..."WAVE",
      ..."fmt ", 16, 0, 0, 0, 1, 0, 1, 0, 0x80, 0x3e, 0, 0, 0, 0x7d, 0, 0, 2, 0, 16, 0,
      ...list,
      ..."data", data.length & 0xff, (data.length >> 8) & 0xff, 0, 0,
    ].map((c) => (typeof c === "string" ? c.charCodeAt(0) : c));
    return new Uint8Array([...header, ...data]);
  }

  it("measures loudness as RMS of full scale, walking the chunks", () => {
    expect(rmsOfWav(wav([0, 0, 0, 0]))).toBe(0);
    expect(rmsOfWav(wav([16384, -16384, 16384, -16384]))).toBeCloseTo(0.5, 5);
    // A LIST chunk before the data must not be read as samples.
    expect(rmsOfWav(wav([0, 0], true))).toBe(0);
    expect(rmsOfWav(new Uint8Array([1, 2, 3, 4]))).toBeUndefined();
  });

  it("drops a quiet window without asking the transcriber, and says so", async () => {
    const transcribe = vi.fn<Transcriber>(async () => "should not be called");
    const dropped: string[] = [];
    const voice = createLinuxVoicePipeline({
      run: fakeRunner(ok), transcribe, onDropped: (r) => dropped.push(r),
      readCapture: async () => wav(Array.from({ length: 1600 }, () => 50)),   // ≈ -56 dBFS
    });
    const heard: string[] = [];
    voice.onTranscript((t) => heard.push(t));
    await voice.startListening();
    expect(transcribe).not.toHaveBeenCalled();
    expect(heard).toEqual([]);
    expect(dropped[0]).toMatch(/^silence \(rms 0\.0015 < 0\.01\)/);
  });

  it("sends a window with speech in it", async () => {
    const transcribe = vi.fn<Transcriber>(async () => "turn it down");
    const voice = createLinuxVoicePipeline({
      run: fakeRunner(ok), transcribe,
      readCapture: async () => wav(Array.from({ length: 1600 }, (_, i) => (i % 2 ? 8000 : -8000))),
    });
    const heard: string[] = [];
    voice.onTranscript((t) => heard.push(t));
    await voice.startListening();
    expect(transcribe).toHaveBeenCalledTimes(1);
    expect(heard).toEqual(["turn it down"]);
  });

  it("can be switched off, and never measures what is not a WAV", async () => {
    const transcribe = vi.fn<Transcriber>(async () => "x");
    const off = createLinuxVoicePipeline({
      run: fakeRunner(ok), transcribe, silenceThreshold: 0, readCapture: async () => wav([0, 0, 0, 0]),
    });
    await off.startListening();
    expect(transcribe).toHaveBeenCalledTimes(1);
  });
});

describe("a recogniser reciting its prompt", () => {
  const prompt = "hearth heart 小爐小爐 HDMI 音量 靜音 Netflix YouTube";

  it("is recognised as nothing heard, not as a sentence", () => {
    // What ModelPilot returned for "小爐小爐，音量調到二十" after the wake word, 2026-11-12.
    expect(isPromptEcho("小爐 音量 靜音 Netflix", prompt)).toBe(true);
    expect(isPromptEcho("Hearth HDMI Netflix.", prompt)).toBe(true);
    // Real sentences share words with the prompt and are not it.
    expect(isPromptEcho("小爐小爐靜音", prompt)).toBe(false);
    expect(isPromptEcho("小爐切到 HDMI 3", prompt)).toBe(false);
    expect(isPromptEcho("Hearth, turn it down", prompt)).toBe(false);
    expect(isPromptEcho("hearth", prompt)).toBe(false);
  });

  it("comes out of the transcriber as an empty transcript, with no result reported", async () => {
    const fetchImpl = (async () => new Response(JSON.stringify({ text: "小爐 音量 靜音 Netflix", confidence: 0.7 }), { status: 200 })) as unknown as typeof fetch;
    const seen: TranscriptResult[] = [];
    const hear = createOpenAiTranscriber({ baseUrl: "http://mp/v1", fetchImpl, prompt, verbose: true, onResult: (r) => seen.push(r) });
    expect(await hear(new Uint8Array(64), { encoding: "S16_LE", rate: 16_000, channels: 1 })).toBe("");
    expect(seen).toEqual([]);
  });
});

describe("told to stop talking", () => {
  /** A player that plays until it is cut: it resolves only when its signal fires, as a killed process does. */
  function untilCut() {
    const calls: string[] = [];
    const run: Runner = (cmd, args, signal) => new Promise((resolve) => {
      calls.push([cmd, ...args].join(" "));
      signal?.addEventListener("abort", () => { resolve({ code: 127, stdout: "", stderr: "The operation was aborted" }); });
    });
    return { run, calls };
  }

  it("cuts the service's audio where it is, and neither tries another player nor lets espeak-ng take the sentence over", async () => {
    const { run, calls } = untilCut();
    const fallbacks: string[] = [];
    const voice = createLinuxVoicePipeline({
      run, readCapture, synthesize: async () => wav(), speechPath: "/tmp/t.wav", writeSpeech: async () => {},
      onSpeechFallback: (why) => { fallbacks.push(why); },
    });
    const speaking = voice.speak("The volume is now 20, and here is a long explanation nobody asked for.");
    await vi.waitFor(() => { expect(calls).toEqual(["pw-play /tmp/t.wav"]); });
    await voice.stopSpeaking!();
    await expect(speaking).resolves.toBeUndefined();      // being told to be quiet is not an error
    expect(calls).toEqual(["pw-play /tmp/t.wav"]);
    expect(fallbacks).toEqual([]);
  });

  it("cuts espeak-ng the same way, without calling that a failure to speak", async () => {
    const { run, calls } = untilCut();
    const voice = createLinuxVoicePipeline({ run, readCapture });
    const speaking = voice.speak("a long sentence");
    await vi.waitFor(() => { expect(calls).toHaveLength(1); });
    await voice.stopSpeaking!();
    await expect(speaking).resolves.toBeUndefined();
  });

  it("plays nothing, and does not wait for the service, when the stop arrives while the voice is still being made", async () => {
    const run = fakeRunner(ok);
    let made!: (audio: Uint8Array) => void;
    const voice = createLinuxVoicePipeline({
      run, readCapture, synthesize: () => new Promise<Uint8Array>((resolve) => { made = resolve; }),
      speechPath: "/tmp/t.wav", writeSpeech: async () => {},
    });
    const speaking = voice.speak("音量已調到 20。");
    await voice.stopSpeaking!();
    await speaking;                                       // not held up by a service that has not answered yet
    made(wav());
    await Promise.resolve();
    expect(run.calls).toEqual([]);
  });

  it("is nothing when nothing is being said, and the next sentence is spoken as usual", async () => {
    const run = fakeRunner(ok);
    const voice = createLinuxVoicePipeline({ run, readCapture });
    await voice.stopSpeaking!();
    await voice.speak("hello");
    expect(run.calls).toEqual(["espeak-ng -- hello"]);
  });
});
