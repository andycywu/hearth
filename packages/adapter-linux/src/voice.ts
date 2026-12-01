/**
 * Voice on Linux, through ALSA and whatever speaks for this box.
 *
 * The other adapters get voice from somewhere that already exists: the browser
 * hands web, Tizen and webOS a `SpeechRecognition` and a `speechSynthesis`, and
 * Android has a native bridge to the platform's own engines. A Raspberry Pi has
 * neither. It has a microphone, a speaker, and nothing that turns one into words
 * — so this file is the first place in the repo that has to say out loud where
 * recognition comes from.
 *
 * It does not guess. `arecord` captures, `espeak-ng` speaks, and **the step in
 * between is injected**: a `Transcriber` is a function from audio to text, and a
 * build without one reports `unsupported` rather than listening to a microphone
 * it cannot understand. `createOpenAiTranscriber` is the one implementation
 * shipped here, because it is the schema ModelPilot's transcription endpoint
 * speaks — and ModelPilot is the only service the CLI will point it at.
 *
 * What this deliberately does **not** implement is `startWakeWord`. A wake word
 * needs an always-on detector, and the honest options on this hardware are a
 * third-party engine or a bad imitation of one. `VoicePipeline` makes those
 * methods optional precisely so an adapter can decline, and `has("voice")` stays
 * true for the half that works.
 */
import { TvUnsupportedError, type VoicePipeline } from "@hearthkit/platform-api";
import { systemRunner, type Runner } from "./run.js";
import { espeakArgs } from "./tts-voices.js";

/** Long enough for a sentence, and for the transcription that follows it. */
const VOICE_TIMEOUT_MS = 60_000;

/** How one recorded utterance is turned into words. */
export type Transcriber = (audio: Uint8Array, format: CaptureFormat) => Promise<string>;

/**
 * Something that waits for one utterance and returns its words — the streaming
 * counterpart of "record a window, transcribe it". The edge recogniser is one
 * (`stt/listener.ts`): it endpoints speech itself, so there is no fixed window
 * and nothing is sent anywhere. `''` means nothing was said before it was
 * stopped; a rejection means it cannot listen any more.
 */
export interface SpeechListener {
  listen(): Promise<string>;
  /** Make a pending `listen()` resolve with `''`; the listener may be used again. */
  cancel(): void;
}

export interface CaptureFormat {
  /** ALSA sample format, e.g. `S16_LE`. */
  readonly encoding: string;
  readonly rate: number;
  readonly channels: number;
}

export interface LinuxVoiceOptions {
  run?: Runner;
  /**
   * ALSA capture device. `default` follows `/etc/asound.conf`, which is what a
   * ReSpeaker install writes — naming a card here pins it past that.
   */
  device?: string;
  /**
   * How long one listening attempt records for.
   *
   * A fixed window, and that is a real limitation stated rather than hidden:
   * there is no voice-activity detection here, so a sentence that runs past this
   * is cut off and silence before it is recorded anyway. The browser engines
   * this file stands in for do endpointing themselves. Anyone wanting better
   * should inject a `Transcriber` whose service does it.
   */
  seconds?: number;
  rate?: number;
  channels?: number;
  /** `S16_LE` by default: the format every transcription service accepts. */
  encoding?: string;
  transcribe?: Transcriber;
  /**
   * Listen through this instead of `arecord` + `transcribe`. When set, the
   * fixed window, the silence gate and the transcriber are not used at all.
   */
  listener?: SpeechListener;
  /** espeak-ng voice, e.g. `cmn` for Mandarin. */
  voiceName?: string;
  /** Words per minute, 80–450; espeak-ng's own default if omitted. */
  speed?: number;
  /** 0–99; espeak-ng's own default if omitted. */
  pitch?: number;
  /** Where a recording is written before it is read back. */
  capturePath?: string;
  /** Injected in tests; defaults to reading the captured file from disk. */
  readCapture?: (path: string) => Promise<Uint8Array>;
  /**
   * Below this loudness a recording is dropped without being transcribed.
   *
   * RMS of the samples as a fraction of full scale; `0.01` is about -40 dBFS,
   * which on a ReSpeaker in a quiet room is above the noise floor and well
   * below anyone speaking at it. The gate exists because the listen loop
   * records in fixed windows whether or not anyone is talking, and once the
   * transcriber is a paid endpoint on the other side of the internet, sending
   * it an empty living room every five seconds is both a bill and a thing
   * people should not have to accept. `0` turns the gate off. Only 16-bit WAV
   * is measured; anything else passes through unmeasured.
   */
  silenceThreshold?: number;
  /** Told when a window was dropped as silence, so a trace can show it. */
  onDropped?: (reason: string) => void;
  /**
   * Speak through this instead of espeak-ng: text in, WAV out (`createOpenAiSpeechSynthesizer`), played with `pw-play`
   * (or `aplay` where there is no PipeWire).
   * Any failure — the service, the network, the player — falls back to espeak-ng for that sentence, and `onSpeechFallback`
   * is told why: a reply that is not heard is worse than one in a robot's voice.
   */
  synthesize?: SpeechSynthesizer;
  onSpeechFallback?: (reason: string) => void;
  /** Where synthesized audio is written before it is played. Injected in tests, with `writeSpeech`. */
  speechPath?: string;
  writeSpeech?: (path: string, audio: Uint8Array) => Promise<void>;
}

/** Text in, a WAV file's bytes out. */
export type SpeechSynthesizer = (text: string) => Promise<Uint8Array>;

export interface VoiceDetection {
  /** A frame of audio was captured — or, when no probe was asked for, a capture card is at least listed. */
  capture: boolean;
  tts: boolean;
  /** How `capture` was decided, in words a report can carry: what was recorded, or the kernel's reason it was not. */
  captureDetail: string;
}

export interface DetectVoiceOptions {
  /**
   * Record one short frame from this ALSA device to prove the card can capture, not only that it is listed. Found
   * necessary on 2026-11-10: a ReSpeaker whose codec had died at boot was still in `arecord -l`, and the report
   * said `voice ✅ advertised` about a microphone that returned no audio. Absent: only the list is consulted.
   */
  probeDevice?: string;
  /** Where the probe frame is written. Default `/tmp/hearth-probe.wav`. */
  probePath?: string;
  /** Injected in tests; defaults to reading the probe file from disk. */
  readCapture?: (path: string) => Promise<Uint8Array>;
}

/** Long enough to prove the clock runs, short enough that `hearth report` does not feel it. */
export const PROBE_SECONDS = 1;

/**
 * What this box can actually do, asked rather than assumed.
 *
 * Both halves are separate questions — a Pi with a microphone HAT and no
 * `espeak-ng` can hear and not answer, and the report should say so rather than
 * reporting "voice" as one thing. And a listed card is not a working one: with
 * `probeDevice` the microphone has to produce a frame before it counts.
 */
export async function detectVoice(run: Runner, opts: DetectVoiceOptions = {}): Promise<VoiceDetection> {
  const [listed, tts] = await Promise.all([
    run("arecord", ["-l"]).then(
      // `arecord -l` exits 0 and prints only its header when there is no capture
      // device at all, which is why this looks for a card rather than the exit
      // code. Learned from a Pi where the check said "arecord is not installed"
      // about a machine that had it.
      (r) => r.code === 0 && /^card \d+:/m.test(r.stdout),
      () => false,
    ),
    run("espeak-ng", ["--version"]).then((r) => r.code === 0, () => false),
  ]);
  if (!listed) return { capture: false, tts, captureDetail: "no capture device is listed by `arecord -l`" };
  if (!opts.probeDevice) return { capture: true, tts, captureDetail: "a capture card is listed (not probed)" };

  const device = opts.probeDevice;
  const path = opts.probePath ?? "/tmp/hearth-probe.wav";
  const rec = await run("arecord", ["-D", device, "-f", "S16_LE", "-r", "16000", "-c", "1", "-d", String(PROBE_SECONDS), path])
    .catch((err: unknown) => ({ code: 127, stdout: "", stderr: err instanceof Error ? err.message : String(err) }));
  if (rec.code !== 0) {
    return {
      capture: false, tts,
      captureDetail: `a card is listed, but a ${PROBE_SECONDS} s capture from "${device}" failed: ${rec.stderr.trim() || `exit ${rec.code}`}`,
    };
  }
  const bytes = await (opts.readCapture ?? defaultReadCapture)(path).catch(() => new Uint8Array());
  // 44 bytes is a WAV header and nothing else — what a codec with no PCM clock leaves behind when arecord gives up.
  if (bytes.length <= 44) {
    return { capture: false, tts, captureDetail: `a card is listed, but a ${PROBE_SECONDS} s capture from "${device}" produced no audio (${bytes.length} bytes)` };
  }
  return { capture: true, tts, captureDetail: `${PROBE_SECONDS} s frame captured from "${device}" (${bytes.length} bytes)` };
}

export function createLinuxVoicePipeline(opts: LinuxVoiceOptions = {}): VoicePipeline {
  const run = opts.run ?? systemRunner(VOICE_TIMEOUT_MS);
  const device = opts.device ?? "default";
  const seconds = opts.seconds ?? 5;
  const format: CaptureFormat = {
    encoding: opts.encoding ?? "S16_LE",
    rate: opts.rate ?? 16_000,
    channels: opts.channels ?? 1,
  };
  const capturePath = opts.capturePath ?? "/tmp/hearth-capture.wav";
  const readCapture = opts.readCapture ?? defaultReadCapture;
  const silenceThreshold = opts.silenceThreshold ?? 0.01;

  const transcriptListeners = new Set<(text: string, isFinal: boolean) => void>();
  const endListeners = new Set<() => void>();
  /**
   * Bumped by every start and every stop, so a result can tell whether it is
   * still wanted. `arecord` is run to completion through the `Runner`, which
   * hands back no process to kill — so `stopListening` cannot cut the microphone
   * off mid-word. What it *can* do is guarantee that nothing arrives afterwards,
   * and saying which of those two it is matters: a caller that pressed stop and
   * then received a transcript would have been right to call that a bug.
   */
  let attempt = 0;
  let listening = false;
  /** The sentence being spoken, if one is: aborted by `stopSpeaking`. */
  let speaking: AbortController | undefined;

  const endAttempt = (): void => {
    listening = false;
    for (const cb of endListeners) cb();
  };

  return {
    startListening: async () => {
      if (!opts.transcribe && !opts.listener) {
        throw new TvUnsupportedError(
          "no transcriber configured — this build can record audio but has nothing to turn it " +
          "into text. Pass `transcribe` (see createOpenAiTranscriber) or point the host at a " +
          "speech endpoint.",
        );
      }
      if (listening) return;
      listening = true;
      const mine = ++attempt;

      if (opts.listener) {
        let heard: string;
        try {
          heard = await opts.listener.listen();
        } catch (err) {
          endAttempt();
          // The loop above treats a throw as "cannot listen" and stops, saying why.
          throw err;
        }
        if (mine === attempt) endAttempt();
        if (mine !== attempt) return;
        const said = heard.trim();
        if (said) for (const cb of transcriptListeners) cb(said, true);
        return;
      }

      const rec = await run("arecord", [
        "-D", device,
        "-f", format.encoding,
        "-r", String(format.rate),
        "-c", String(format.channels),
        "-d", String(seconds),
        capturePath,
      ]);
      if (rec.code !== 0) {
        endAttempt();
        throw new TvUnsupportedError(
          `arecord could not capture from "${device}": ${rec.stderr.trim() || `exit ${rec.code}`}`,
        );
      }
      if (mine !== attempt) return;   // stopped while we were recording

      let text: string;
      try {
        const audio = await readCapture(capturePath);
        const loudness = silenceThreshold > 0 ? rmsOfWav(audio) : undefined;
        if (loudness !== undefined && loudness < silenceThreshold) {
          // Nobody spoke. Not a transcript of "", which would be a claim about
          // what was said; a window that was never worth asking about.
          opts.onDropped?.(`silence (rms ${loudness.toFixed(4)} < ${silenceThreshold})`);
          text = "";
        } else {
          text = await opts.transcribe!(audio, format);
        }
      } finally {
        // The attempt is over whether or not it produced words. Anything else
        // leaves a caller listening forever to a microphone that already closed.
        if (mine === attempt) endAttempt();
      }
      if (mine !== attempt) return;

      const trimmed = text.trim();
      if (trimmed) for (const cb of transcriptListeners) cb(trimmed, true);
    },

    stopListening: async () => {
      if (!listening) return;
      attempt++;                       // anything in flight is now unwanted
      opts.listener?.cancel();
      endAttempt();
    },

    onTranscript: (cb) => {
      transcriptListeners.add(cb);
      return () => transcriptListeners.delete(cb);
    },

    onListeningEnd: (cb) => {
      endListeners.add(cb);
      return () => endListeners.delete(cb);
    },

    speak: async (text) => {
      const trimmed = text.trim();
      if (!trimmed) return;
      // One sentence at a time is spoken; this is the handle that cuts it (`stopSpeaking`).
      const quiet = new AbortController();
      speaking = quiet;
      try {
        await say(trimmed, quiet.signal);
      } finally {
        if (speaking === quiet) speaking = undefined;
      }
    },

    // Told to stop: the player is killed where it is. Finishing the sentence first is five seconds of a box talking
    // over someone who has just told it to be quiet (seen on the Pi, 2026-12-01).
    stopSpeaking: async () => { speaking?.abort(); },
  };

  /** Speak one sentence, by the service if there is one and by espeak-ng otherwise. Returns quietly once `quiet` fires. */
  async function say(trimmed: string, quiet: AbortSignal): Promise<void> {
      if (opts.synthesize) {
        try {
          // Raced against the stop: a voice still being made by a service is not waited for once nobody wants it.
          const audio = await Promise.race([
            opts.synthesize(trimmed),
            new Promise<undefined>((resolve) => { quiet.addEventListener("abort", () => resolve(undefined), { once: true }); }),
          ]);
          if (quiet.aborted || !audio) return;   // told to be quiet while the voice was being made: play nothing
          const path = opts.speechPath ?? `/tmp/hearth-speech-${process.pid}.wav`;
          await (opts.writeSpeech ?? writeSpeechFile)(path, audio);
          // PipeWire's own player first: on the Pi 3B `aplay` to ALSA's default device is "No such device" — the
          // sink is PipeWire's, which espeak-ng reaches and plain ALSA does not (found 2026-11-04). aplay is kept
          // for a box without PipeWire.
          const problems: string[] = [];
          for (const [cmd, args] of [["pw-play", [path]], ["aplay", ["-q", path]]] as const) {
            const played = await run(cmd, [...args], quiet);
            if (played.code === 0 || quiet.aborted) return;   // a player that was cut is not a player that failed
            problems.push(`${cmd}: ${played.stderr.trim().split("\n").pop() || `exit ${played.code}`}`);
          }
          throw new Error(`could not play it (${problems.join("; ")})`);
        } catch (err) {
          if (quiet.aborted) return;             // and the other voice does not take over a sentence nobody wants
          opts.onSpeechFallback?.(err instanceof Error ? err.message : String(err));
        }
      }
      const args = espeakArgs({ voice: opts.voiceName, speed: opts.speed, pitch: opts.pitch }, trimmed);
      const said = await run("espeak-ng", args, quiet);
      if (said.code !== 0 && !quiet.aborted) {
        throw new TvUnsupportedError(
          `espeak-ng could not speak: ${said.stderr.trim() || `exit ${said.code}`}`,
        );
      }
  }
}

/**
 * RMS of a 16-bit PCM WAV, 0..1, or `undefined` for anything that is not one.
 *
 * Walks the RIFF chunks rather than assuming the data starts at byte 44: ALSA's
 * `arecord` writes a plain header, but a LIST chunk from another tool would
 * otherwise be measured as very loud noise.
 */
export function rmsOfWav(bytes: Uint8Array): number | undefined {
  if (bytes.length < 44) return undefined;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const tag = (at: number) => String.fromCharCode(bytes[at]!, bytes[at + 1]!, bytes[at + 2]!, bytes[at + 3]!);
  if (tag(0) !== "RIFF" || tag(8) !== "WAVE") return undefined;

  let bitsPerSample = 0;
  let at = 12;
  while (at + 8 <= bytes.length) {
    const id = tag(at);
    const size = view.getUint32(at + 4, true);
    const body = at + 8;
    if (id === "fmt " && body + 16 <= bytes.length) {
      bitsPerSample = view.getUint16(body + 14, true);
    } else if (id === "data") {
      if (bitsPerSample !== 16) return undefined;
      const end = Math.min(bytes.length, body + size);
      const samples = Math.floor((end - body) / 2);
      if (!samples) return 0;
      let sum = 0;
      for (let i = 0; i < samples; i++) {
        const s = view.getInt16(body + i * 2, true) / 32768;
        sum += s * s;
      }
      return Math.sqrt(sum / samples);
    }
    at = body + size + (size % 2);
  }
  return undefined;
}

async function defaultReadCapture(path: string): Promise<Uint8Array> {
  const { readFile } = await import("node:fs/promises");
  return new Uint8Array(await readFile(path));
}

export interface OpenAiTranscriberOptions {
  /** Same shape as the LLM endpoint: `http://host:port/v1`. */
  baseUrl: string;
  model?: string;
  apiKey?: string;
  /** `zh`, `en`; absent lets the service detect it. */
  /**
   * The language to expect for the next recording, when the host knows better than the recogniser can guess; it
   * wins over `language`. A one-second "yes" gives a recogniser almost nothing to detect a language from — on
   * 2026-11-13 the owner's "yes", answering a question asked in English, came back as `есть`, and the reply to
   * that was in Russian. The host knows which language it just asked in.
   */
  languageHint?: () => string | undefined;
  /** More form fields for each request, asked per recording: `session_id`, `languages`. Empty values are left out. */
  extraFields?: () => Record<string, string | undefined>;
  language?: string;
  /** Words to bias recognition towards: the wake word, "HDMI", app names. */
  prompt?: string;
  /**
   * Ask for `verbose_json` and read `confidence` (0..1) from it. For a service that reports one — ModelPilot's does by
   * contract; OpenAI's own endpoint does not, and a confidence it did not give is never made up here.
   */
  verbose?: boolean;
  /** Each transcript with what came with it, for a host that decides how far to trust the words. */
  onResult?: (result: TranscriptResult) => void;
  /** Give up on a recognition that has not answered by then. Default 30 000 ms — three times the slowest measured from the Pi. */
  timeoutMs?: number;
  /** Injected in tests. */
  fetchImpl?: typeof fetch;
}

/** The slowest recognition measured from the Pi was 12.8 s (2026-11-13); past this it is not coming. */
export const TRANSCRIBE_TIMEOUT_MS = 30_000;

function isTimeout(err: unknown): boolean {
  const name = (err as { name?: string } | undefined)?.name;
  return name === "TimeoutError" || name === "AbortError";
}

/**
 * One more try, for the two failures that are a bad moment rather than an answer: the service could not be reached,
 * or it answered 5xx. The speech routes get what the chat route already had. On 2026-11-13 one request in four to
 * the speech route was `503 audio_providers_unavailable`, and each one cost a reply in espeak-ng's voice.
 *
 * Never for a 429 — asking again is what it is asking us not to do — nor for any other 4xx, which is an answer; nor
 * for a timeout, where a second wait of the same length is the opposite of help to someone standing at the box.
 */
export async function onceMore(send: () => Promise<Response>): Promise<Response> {
  let res: Response;
  try {
    res = await send();
  } catch (err) {
    if (isTimeout(err)) throw err;
    return send();
  }
  if (res.status < 500) return res;
  await res.body?.cancel().catch(() => {});
  return send();
}

/**
 * Transcription over the OpenAI audio schema, which is what a local whisper
 * server speaks as readily as a cloud one.
 *
 * Deliberately the same shape as the planning endpoint: a host that already
 * decided where its model lives has already made this decision too, and a second
 * unrelated protocol would be a second thing to configure, document and get
 * wrong.
 */
export function createOpenAiTranscriber(opts: OpenAiTranscriberOptions): Transcriber {
  const doFetch = opts.fetchImpl ?? fetch;
  const base = opts.baseUrl.replace(/\/$/, "");
  const timeoutMs = opts.timeoutMs ?? TRANSCRIBE_TIMEOUT_MS;
  return async (audio) => {
    const build = (): FormData => {
      const form = new FormData();
      form.append("file", new Blob([audio as BlobPart], { type: "audio/wav" }), "capture.wav");
      form.append("model", opts.model ?? "whisper-1");
      // Asked per recording: what language to expect can depend on what was just said to the person.
      const language = opts.languageHint?.() ?? opts.language;
      if (language) form.append("language", language);
      // What the host says about the conversation this recording belongs to (a session id, the languages to choose
      // among). A service that does not know a field ignores it; measured against ModelPilot on 2026-11-13.
      for (const [name, value] of Object.entries(opts.extraFields?.() ?? {})) if (value) form.append(name, value);
      if (opts.prompt) form.append("prompt", opts.prompt);
      if (opts.verbose) form.append("response_format", "verbose_json");
      return form;
    };
    let res: Response;
    try {
      res = await onceMore(() => doFetch(`${base}/audio/transcriptions`, {
        method: "POST",
        headers: opts.apiKey ? { authorization: `Bearer ${opts.apiKey}` } : {},
        body: build(),
        signal: AbortSignal.timeout(timeoutMs),
      }));
    } catch (err) {
      // Until 2026-11-30 this request had no bound at all: a service that accepted the upload and never answered
      // held the turn, and the microphone behind it, for as long as it liked.
      if (isTimeout(err)) throw new Error(`transcription timed out after ${timeoutMs} ms`);
      throw err;
    }
    if (!res.ok) {
      throw new Error(`transcription failed: ${res.status} ${(await res.text()).slice(0, 200)}`);
    }
    const body = await res.json() as { text?: unknown; confidence?: unknown; language?: unknown; model?: unknown };
    // A 200 that is not a transcript is not a transcript. Answering "" would put
    // silence and a broken endpoint on the same footing.
    if (typeof body.text !== "string") {
      throw new Error("transcription endpoint returned no text field");
    }
    // The prompt, said back. On a short clip a Whisper-family recogniser can answer with the prompt's own vocabulary
    // instead of the audio: on 2026-11-12 "小爐小爐，音量調到二十" came back as "小爐 音量 靜音 Netflix" — every word from
    // the prompt — and, once 靜音 was a skill, muted the television. That is not a transcript; it is nothing heard.
    if (opts.prompt && isPromptEcho(body.text, opts.prompt)) return "";
    const c = body.confidence;
    opts.onResult?.({
      text: body.text,
      // Only a number in range is a confidence; null, a string or 1.7 is "not reported".
      ...(typeof c === "number" && c >= 0 && c <= 1 ? { confidence: c } : {}),
      ...(typeof body.language === "string" ? { language: body.language } : {}),
      ...(typeof body.model === "string" ? { model: body.model } : {}),
    });
    return body.text;
  };
}

/**
 * True when every word of a transcript is taken from the prompt and there are at least two of them — the recogniser
 * reciting its hint. A single word is left alone ("hearth" alone is a real thing to say), and so is anything with one
 * word the prompt did not contain.
 */
export function isPromptEcho(text: string, prompt: string): boolean {
  const words = text.toLowerCase().split(/[\s,，、。.!?！？;；:：]+/).filter(Boolean);
  const hint = prompt.toLowerCase();
  return words.length >= 2 && words.every((w) => hint.includes(w));
}

export interface TranscriptResult {
  text: string;
  /** 0..1, when the service reported one. */
  confidence?: number;
  language?: string;
  model?: string;
}

export interface OpenAiSpeechOptions {
  /** `http://host:port/v1`, as for the transcriber. */
  baseUrl: string;
  apiKey?: string;
  model?: string;
  voice?: string;
  /**
   * Pace, as a multiple of the voice's normal rate (0.25–4.0, the OpenAI schema's range). Hearth derives it from the
   * one speed setting it has — espeak-ng's words per minute over its default 175 — so `ttsSpeed: 140` slows both
   * engines the same way. Asked for by the owner on 2026-11-10: a reply at full pace is hard for a non-native listener.
   */
  speed?: number;
  /**
   * Told once, when the service refuses the pace and the sentence is asked for again without one. Found 2026-11-12:
   * ModelPilot's speech route began answering `400 Only speed=1 is supported` (and on 2026-11-13 a 403 instead:
   * a pace routed to a provider the key was not allowed), and because any failure falls back to
   * espeak-ng, a box configured for a slower voice spoke every reply in the robot's. A natural voice at its own pace
   * is closer to what was asked for than a slow robot, so the pace is what gives way.
   */
  onPaceRefused?: (reason: string) => void;
  /**
   * More fields for each request's JSON, asked per sentence: the language the sentence is in, so a service routes by
   * what it is told rather than by what it guesses from the text, and the session it belongs to.
   */
  extraBody?: (text: string) => Record<string, unknown>;
  /** Give up on a service that has not answered by then, and let espeak-ng say it. Default 8000 ms. */
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}

/** espeak-ng's default words per minute: the unit the config's `ttsSpeed` is in. */
export const ESPEAK_DEFAULT_WPM = 175;

/** espeak-ng words per minute → the service's rate multiple, clamped to what the schema allows. */
export function speechRateFromWpm(wpm: number): number {
  return Math.min(4, Math.max(0.25, Math.round((wpm / ESPEAK_DEFAULT_WPM) * 100) / 100));
}

/**
 * Synthesis over the OpenAI audio schema (`POST /audio/speech`), asking for WAV so `aplay` can play it with nothing to
 * decode. Whatever comes back is checked to be a WAV before it is trusted: a 200 with a JSON error or an MP3 in it would
 * otherwise be played as noise, or not at all, and look like success.
 */
export function createOpenAiSpeechSynthesizer(opts: OpenAiSpeechOptions): SpeechSynthesizer {
  const doFetch = opts.fetchImpl ?? fetch;
  const base = opts.baseUrl.replace(/\/$/, "");
  // Whether to ask for a pace at all. Cleared for the rest of the run the first time the service refuses one, so a
  // refusal costs one extra request, not one per sentence.
  let pace = opts.speed !== undefined && opts.speed !== 1 ? opts.speed : undefined;
  const ask = (text: string, speed: number | undefined): Promise<Response> => onceMore(() => doFetch(`${base}/audio/speech`, {
    method: "POST",
    headers: { "content-type": "application/json", ...(opts.apiKey ? { authorization: `Bearer ${opts.apiKey}` } : {}) },
    body: JSON.stringify({
      model: opts.model ?? "auto", input: text, voice: opts.voice ?? "default", response_format: "wav",
      ...(speed !== undefined ? { speed } : {}),
      ...(opts.extraBody?.(text) ?? {}),
    }),
    signal: AbortSignal.timeout(opts.timeoutMs ?? 8_000),
  }));
  return async (text) => {
    let res = await ask(text, pace);
    if (res.status >= 400 && res.status < 500 && pace !== undefined) {
      // Was it the pace? The service has said so two ways in three days — `400 Only speed=1 is supported`, then
      // `403 This Agent Key does not allow that speech provider` once a pace routed to a provider the key may not
      // use — so the wording is not what is tested. The sentence is asked for again without a pace: if that is
      // answered, the pace was the reason and is not asked for again; if it is refused too, the first refusal stands.
      const status = res.status;
      const why = (await res.text()).slice(0, 200);
      res = await ask(text, undefined);
      if (!res.ok) throw new Error(`speech failed: ${status} ${why}`);
      opts.onPaceRefused?.(why);
      pace = undefined;
    }
    if (!res.ok) throw new Error(`speech failed: ${res.status} ${(await res.text()).slice(0, 200)}`);
    const audio = new Uint8Array(await res.arrayBuffer());
    const tag = (at: number) => String.fromCharCode(...audio.subarray(at, at + 4));
    if (audio.length < 44 || tag(0) !== "RIFF" || tag(8) !== "WAVE") {
      throw new Error(`speech endpoint returned ${audio.length} bytes of ${res.headers.get("content-type") ?? "unknown type"}, not a WAV`);
    }
    return audio;
  };
}

async function writeSpeechFile(path: string, audio: Uint8Array): Promise<void> {
  const { writeFile } = await import("node:fs/promises");
  await writeFile(path, audio);
}
