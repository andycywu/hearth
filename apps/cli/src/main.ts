#!/usr/bin/env node
/**
 * The TV agent, in a terminal.
 *
 * Same agent loop, same tools, same adapters as the television builds — this is
 * a different *front end*, not a different agent, and that is only possible
 * because `core` never touches a DOM. The browser hosts mount a UI; this one
 * reads lines and writes lines.
 *
 * Intended for a Linux device that is itself the TV — a set-top box, a Pi —
 * where there is a shell but no browser worth using.
 */
import { createInterface as createPromptInterface } from "node:readline/promises";
import { stdin, stdout, stderr, argv, env, exit } from "node:process";
import { Agent } from "@hearthkit/core";
import { createWebAdapter } from "@hearthkit/adapter-web";
import { createNoModelPilotClient } from "./no-modelpilot.js";
import type { PlatformProvider } from "@hearthkit/platform-api";
import type { StatusRing } from "@hearthkit/adapter-linux";
import { parseArgs, HELP, type CliOptions } from "./args.js";
import { readLines } from "./terminal.js";
import { assembleRoom } from "./room.js";
import { runReport } from "./report.js";
import { patientLaunches, verifyAppLaunches } from "./app-launch.js";
import { runSetup } from "./setup.js";
import { runStt } from "./stt.js";
import { createLocalListener, type LocalListener, type Recogniser } from "./local-listener.js";
import { chooseWakeDetector } from "./kws-config.js";
import { connectModelPilot, routerChatClient } from "./modelpilot.js";
import { runModelPilotStatus } from "./modelpilot-targets.js";
import { createStreamSpeaker } from "./speech-stream.js";
import { runModelPilotCheck } from "./modelpilot-targets.js";
import { runCecTool, runLab } from "./lab-run.js";
import { runRingTool } from "./ring-tool.js";
import { DEFAULT_LED_BRIGHTNESS, ringBrightnessTools } from "./ring-brightness.js";
import { spokenGuessRule, type Utterance } from "./spoken-guess.js";
import { recognitionPrompt, resolveSpeechService, type SpeechService } from "./speech-service.js";
import type { OpenAiTranscriberOptions, TranscriptResult } from "@hearthkit/adapter-linux";
import { answerTurn, listenForever, outcomeShown, showOutcomes } from "./voice-loop.js";
import { createQuestions } from "./spoken-confirm.js";
import { createTurnLog, forgetTurns, outcomesOf, readTurns, summarizeTurns, turnLogDir, watchTurn, type TurnRecord } from "./turn-log.js";
import { createSession, languageOfReply, notCaught, replyInstruction, SESSION_IDLE_MS, withReplyLanguage } from "./session.js";
import { configAsEnv, loadConfig, saveConfig } from "./config.js";
import { networkInterfaces } from "node:os";
import { createFamily, createFamilyServer, FAMILY_PORT, fileFamilyStore, pairingNotice, readFamilyState, sayPaired, sayRemoteFix, type FamilyServer, type PairingNumber, type Phones } from "./family.js";
import { restoreTelevision, sayNotSetUp, watchAsked } from "./watch-tv.js";
import type { ReplyLanguage } from "./say-outcome.js";
import { loadTvModule, voiceTeller, withTv, type TvModule, type VoiceEvent } from "./tv-module.js";

const VERSION = "0.3.0";

async function main(): Promise<number> {
  // What `hearth setup` wrote sits underneath the real environment, so the
  // parser keeps its one rule — flag > env > default — and the file is the
  // quietest voice of the three.
  // Everything below reads `settings`, never `env` alone: the KWS model path and the like are written to the file by setup, and a
  // reader that looked only at the environment found them missing on the very box setup had configured.
  const settings: Record<string, string | undefined> = { ...configAsEnv(await loadConfig()), ...env };
  const opts = parseArgs(argv.slice(2), settings);

  if (opts.help) { stdout.write(HELP); return 0; }
  if (opts.version) { stdout.write(`${VERSION}\n`); return 0; }
  for (const problem of opts.errors) stderr.write(`hearth: ${problem}\n`);
  if (opts.errors.length) { stderr.write("try --help\n"); return 2; }
  for (const warning of opts.warnings) stderr.write(`hearth: ${warning}\n`);

  // `hearth turns` reads back, or deletes, what this box wrote down about its turns. It needs nothing else.
  if (opts.turns) {
    const dir = turnLogDir(settings);
    if (opts.turns === "forget") {
      const removed = await forgetTurns(dir);
      stdout.write(removed ? `Deleted the record of turns in ${dir}.\n` : `There was no record of turns in ${dir}.\n`);
    } else {
      stdout.write(summarizeTurns(await readTurns(dir)));
    }
    return 0;
  }

  // `hearth setup` looks at the box directly; it does not need the agent.
  if (opts.setup) {
    return runSetup(opts, {
      out: (text) => { stdout.write(text); },
      err: (text) => { stderr.write(text); },
    });
  }

  // `hearth ring` is the lights alone, to see them without running the rest.
  if (opts.ringTool) {
    const interrupted = new Promise<void>((resolve) => { process.once("SIGINT", () => resolve()); process.once("SIGTERM", () => resolve()); });
    const { createStatusRing } = await import("@hearthkit/adapter-linux");
    return runRingTool(opts.ringTool, { out: (t) => { stdout.write(t); }, err: (t) => { stderr.write(t); } }, {
      interrupted, ring: createStatusRing({ level: (opts.ledBrightness ?? DEFAULT_LED_BRIGHTNESS) / 100 }),
    });
  }

  // `hearth modelpilot status` asks the two named services what they are and needs nothing else.
  if (opts.modelpilotCheck) return runModelPilotCheck(opts, { ...settings }, { out: (t) => { stdout.write(t); } });
  if (opts.modelpilotStatus) return runModelPilotStatus({ ...settings }, { out: (t) => { stdout.write(t); } });

  // The ring is opened first and shared by everything below: a light is the one status a person across the
  // room can see, and every command that works — the agent, the lab, a CEC command, the recogniser —
  // should show that it is working and what came of it. Still means nothing is happening.
  const ring = opts.leds && opts.platform === "linux" ? await openRing((opts.ledBrightness ?? DEFAULT_LED_BRIGHTNESS) / 100) : undefined;

  // `hearth lab` and `hearth cec` talk to the adapter directly: no agent, no room.
  if (opts.lab) {
    const interrupted = new Promise<void>((resolve) => { process.once("SIGINT", () => resolve()); process.once("SIGTERM", () => resolve()); });
    const code = await runLab(opts, { out: (t) => { stdout.write(t); }, err: (t) => { stderr.write(t); } }, { env: { ...settings }, interrupted, ring });
    await ring?.off();
    return code;
  }
  if (opts.cecTool) {
    const code = await runCecTool(opts, opts.cecTool, { out: (t) => { stdout.write(t); }, err: (t) => { stderr.write(t); } }, { ring });
    await finishRing(ring);
    return code;
  }

  // `hearth stt` is the voice pipeline alone: no platform, no room, no agent.
  if (opts.stt) {
    const interrupted = new Promise<void>((resolve) => { process.once("SIGINT", () => resolve()); process.once("SIGTERM", () => resolve()); });
    const code = await runStt(opts, {
      env: { ...settings },
      io: { out: (text) => { stdout.write(text); }, err: (text) => { stderr.write(text); } },
      interrupted,
      rssMb: () => Math.round(process.memoryUsage.rss() / 1048576),
      ring,
    });
    await ring?.off();
    return code;
  }

  // `--asr local`: recognition on this box. Built before the platform so a missing
  // model is the first thing said, not the thing found after the agent is up.
  // Where speech is recognised and spoken when not on this box (speech-service.ts): `--asr` / `--tts` modelpilot or a URL.
  const asrService = opts.voice ? resolveSpeechService({ value: opts.asrBaseUrl, target: opts.modelpilot, model: opts.asrModel }, settings) : undefined;
  const ttsService = opts.voice ? resolveSpeechService({ value: opts.ttsService, target: opts.modelpilot }, settings) : undefined;
  for (const [flag, s] of [["--asr", asrService], ["--tts", ttsService]] as const) {
    if (s && "error" in s) { stderr.write(`hearth: ${flag}: ${s.error}
`); return 2; }
  }
  // A question a spoken turn ends on — "Switch to HDMI 3? Say yes or no." — and the next utterance that answers it
  // (spoken-confirm.ts). A typed turn is still asked at the terminal; `--yes` still answers everything.
  const questions = createQuestions();
  // The conversation in progress and the language it is in (session.ts). The recogniser, the model and the speech
  // route are each told; none of them is left to guess it again from one clip, one message or one reply.
  const session = createSession({ languages: opts.languages });
  // Cleared when a new session begins; bound once the agent exists.
  let startFresh: (() => void) | undefined;
  if (opts.languages?.length && !opts.quiet && !opts.json) {
    stderr.write(`hearth: languages ${opts.languages.join(", ")} — a conversation is held in one of them and ends after ${SESSION_IDLE_MS / 1000} s of quiet\n`);
  }
  // What each turn was and how long each part took, kept on this box and nowhere else (turn-log.ts). Only on a real
  // box: a run against the mock television is a demonstration, not something a household did.
  const turnLog = opts.platform === "linux" && !opts.noTurnLog && !opts.report
    ? createTurnLog({
        dir: turnLogDir(settings), redact: opts.quietTranscripts,
        onError: (message) => { stderr.write(`hearth: turns are not being recorded (${message})\n`); },
      })
    : undefined;
  // The last utterance's timings from the pipeline, and why the last reply fell to the other voice, for the record.
  let lastTimings: { audioMs: number; recogniseMs: number; listenMs?: number } | undefined;
  let lastFallback: string | undefined;
  // The last transcript and what the service said about it — its confidence is what lets a spoken sentence change the room.
  let lastHeard: TranscriptResult | undefined;
  const transcriber: OpenAiTranscriberOptions | undefined = asrService && !("error" in asrService)
    ? {
        baseUrl: asrService.baseUrl,
        ...(asrService.model ? { model: asrService.model } : {}),
        ...(asrService.apiKey ? { apiKey: asrService.apiKey } : {}),
        ...(asrService.verbose ? { verbose: true, prompt: recognitionPrompt(opts.wakeWord) } : {}),
        onResult: (r) => { lastHeard = r; },
        // While a question waits, the answer is listened for in the language it was asked in: a one-second "yes"
        // is too little for a recogniser to tell a language from, and it guessed Russian (2026-11-13).
        languageHint: () => questions.language(),
        extraFields: () => ({ session_id: session.id(), languages: session.languages().join(",") || undefined }),
      }
    : undefined;
  const speaker = ttsService && !("error" in ttsService) ? ttsService : undefined;
  if (opts.voice && (transcriber || speaker) && !opts.quiet && !opts.json) {
    stderr.write(`hearth: speech — heard by ${asrService && !("error" in asrService) ? asrService.label : "this box"}, ` +
      `spoken by ${speaker ? `${speaker.label} (espeak-ng when it fails)` : "espeak-ng"}
`);
  }

  // The microphone's analogue gain, before anything listens through it. The HAT forgets it at every boot, so the
  // config remembers it and the start applies it — and reports the chip's read-back, not the request.
  if (opts.platform === "linux" && opts.micGain !== undefined) {
    const { applyCaptureGain, systemRunner } = await import("@hearthkit/adapter-linux");
    const gain = await applyCaptureGain(systemRunner(), opts.micGain);
    if (!opts.quiet && !opts.json) stderr.write(`hearth: microphone gain ${gain.status} — ${gain.detail}\n`);
  }
  if (opts.vadThreshold !== undefined) settings.HEARTH_VAD_THRESHOLD = String(opts.vadThreshold);   // a flag beats the config's copy

  let local: LocalListener | undefined;
  // How a turn is going, told to a television module that shows it (`onVoice`); bound once the module is loaded.
  let tell: ((event: VoiceEvent) => void) | undefined;
  // Who decides an utterance was for us (kws-config.ts). The keyword spotter is the default wherever it can start
  // and there is something to recognise what follows it; asked for and unable to start is an error, never a fall
  // back to sending everything.
  const canRecognise = Boolean(transcriber) || opts.asrBaseUrl === "local";
  const detector = opts.voice && opts.platform === "linux" && (opts.wakeDetector === "kws" || (opts.wakeDetector === undefined && canRecognise))
    ? await chooseWakeDetector(opts.wakeDetector, { ...settings }, opts.wakeWord)
    : undefined;
  if (detector && "error" in detector) { stderr.write(`hearth: ${detector.error}\n`); return 2; }
  const kws = detector?.detector === "kws" ? detector : undefined;
  if (detector?.detector === "transcript" && detector.note && transcriber && !opts.quiet && !opts.json) stderr.write(`hearth: ${detector.note}\n`);
  if (opts.voice && opts.platform === "linux" && (opts.asrBaseUrl === "local" || kws)) {
    try {
      let recogniser: Recogniser = "local";
      if (transcriber) {
        recogniser = transcriber;
      } else if (!opts.asrBaseUrl) {
        throw new Error("--wake-detector kws hears the wake word; something still has to recognise what follows. Give --asr modelpilot or --asr local");
      }
      local = await createLocalListener({ ...settings }, { err: (t) => { stderr.write(t); } }, {
        quiet: opts.quiet || opts.json, ring, recogniser, ...(kws ? { kws: kws.settings } : {}),
        // The television module is loaded after the listener, so the wake is told through a late-bound teller.
        onRecognised: (info) => { lastTimings = info; },
        onWake: (keyword) => {
          // The first evidence of what language this conversation is in, and it arrives before any recognition.
          if (session.touch("spoken")) startFresh?.();
          session.wake(keyword);
          tell?.({ kind: "awake" });
        },
      });
    } catch (err) {
      stderr.write(`hearth: ${err instanceof Error ? err.message : String(err)}\n`);
      return 2;
    }
  }

  // A television this box drives over the network, if one was named: its controls are laid over the box's before
  // anything asks what the platform can do, so the report, the probe and the agent all see the same TV.
  let tv: TvModule | undefined;
  if (opts.tvModule) {
    try {
      tv = await loadTvModule(opts.tvModule, { ...settings });
      tell = voiceTeller(tv);
    } catch (err) {
      stderr.write(`hearth: --tv-module ${opts.tvModule}: ${err instanceof Error ? err.message : String(err)}\n`);
      return 2;
    }
  }
  let platform: PlatformProvider;
  try {
    platform = await openPlatform(opts, local, tv, {
      transcriber, speaker,
      onFallback: (reason) => { lastFallback = reason; },
      speechFields: (text) => ({ session_id: session.id(), language: languageOfReply(session, text), ...(session.languages().length ? { languages: session.languages() } : {}) }),
    });
  } catch (err) {
    stderr.write(`hearth: ${tv?.name ?? "the television"}: ${err instanceof Error ? err.message : String(err)}\n`);
    return 2;
  }
  platform = patientLaunches(platform);   // an application takes a moment to come to the front; the read-back waits for it
  if (tv && !opts.quiet && !opts.json) stderr.write(`hearth: driving ${tv.name ?? opts.tvModule}\n`);

  // `hearth report`: the same platform and the same room, a different question.
  if (opts.report) {
    // stdout is the report and nothing else, so it can be redirected into a
    // file or an issue body. Anything an adapter logs goes to stderr.
    for (const level of ["log", "info", "warn", "debug"] as const) {
      console[level] = (...a: unknown[]) => { stderr.write(a.map(String).join(" ") + "\n"); };
    }
    return runReport(opts, platform, {
      out: (text) => { stdout.write(text); },
      err: (text) => { stderr.write(text); },
    }, {
      tv,
      // What this box has written down about its own turns, as counts and times — never the words (turn-log.ts).
      ...(opts.platform === "linux" && !opts.noTurnLog ? { turns: () => readTurns(turnLogDir(settings)) } : {}),
    });
  }

  // What is in the room, and what this box can reach past the television —
  // HDMI-CEC on a Pi. A box with no bus gets an empty list and one note.
  const room = await assembleRoom(opts, platform, { tv });
  if (!opts.quiet && !opts.json) {
    for (const note of [...room.notes, ...room.tree]) stderr.write(`hearth: ${note}\n`);
  }

  // ModelPilot, if a key was provisioned: a planner for goals the local one cannot close, and the router for conversation.
  // It is the only model this box talks to; without it the local skills still act and a question is answered with that fact.
  const modelPilot = await connectModelPilot({ ...settings }, platform.storage, {   // opts.modelpilot: flag > env > config
    ...(opts.modelpilot ? { target: opts.modelpilot } : {}),
    compare: opts.compare,
    log: opts.quiet || opts.json ? undefined : (record) => { stderr.write(`  ☁ modelpilot ${JSON.stringify(record)}\n`); },
    note: (message) => { if (!opts.quiet && !opts.json) stderr.write(`hearth: ${message}\n`); },
  });
  if (modelPilot && !opts.quiet && !opts.json) {
    stderr.write(
      `hearth: modelpilot ${modelPilot.target ?? "custom"} ${modelPilot.config.mode} (${modelPilot.config.source}) at ${modelPilot.config.baseUrl}` +
      `${modelPilot.chat ? ", conversation through the router" : ""}${modelPilot.comparing ? `, comparing with ${modelPilot.comparing} in shadow` : ""}\n`,
    );
  }

  const askTerminal = confirmer(opts);
  // The family page's button is its own consent, for the one plan it starts: back to where television comes from,
  // awake and audible (watch-tv.ts) — nothing a phone sends chooses a step. Whoever pressed it was let in from this
  // room and is named aloud in it. Without this a box not started with --yes would decline every press, there
  // being nobody at the terminal to ask (seen on the first try, 2026-12-02). True only while that plan runs.
  let pressedOnAPhone = false;
  // Looking, for a phone that has the page open, is every few seconds: it is not written to the terminal.
  let lookingForAPhone = false;

  const agent = new Agent({
    platform,
    devices: room.devices,
    ...(room.capabilities.length ? { capabilities: room.capabilities } : {}),
    ...(room.tools.length || ring ? { tools: [...room.tools, ...(ring ? ringBrightnessTools(ring) : [])] } : {}),
    llm: modelPilot?.chat
      ? withReplyLanguage(routerChatClient(modelPilot.chat, { stream: opts.streamSpeech && opts.voice }), () => replyInstruction(session))
      : createNoModelPilotClient(),
    ...(modelPilot ? { planner: modelPilot.wiring.factory, llmPlanning: true } : {}),
    confirm: async (req) => (opts.yes || pressedOnAPhone ? true : questions.confirm(req) ?? askTerminal(req)),
  });

  // A new session is a new conversation: what the last person said, and the language they said it in, is not carried
  // into the next one. (2026-11-13: one Russian word, and every reply after it was in Russian.)
  startFresh = () => { agent.reset(); };

  // Same as the TV hosts: find out what this machine can actually do before
  // offering it. On Linux with no audio backend that is the difference between
  // "I can set volume" and being able to.
  // Where television comes from in this household: from the flag, the environment or the config — or learned in
  // this run from the set itself ("remember this is where we watch TV"), kept in the config for the next one.
  let watchSource = opts.watchSource;
  const rememberWatchSource = async (source: string): Promise<void> => {
    await saveConfig({ ...(await loadConfig()), watchSource: source });
    watchSource = source;
  };
  verifyAppLaunches(agent.capabilities);   // a launched application is read back, where the set can say which is in front
  const capabilities = await agent.probeCapabilities();
  if (!opts.quiet && !opts.json) {
    for (const note of capabilities.notes) stderr.write(`hearth: ${note}
`);
  }

  if (!opts.quiet && !opts.json) {
    agent.events.on("tool:call", ({ name, args }) => {
      if (lookingForAPhone) return;
      stderr.write(`  · ${name}(${compactArgs(args)})\n`);
    });
  }

  // Close the loop ModelPilot cannot close itself: its metric is cost per *successful* task, and the thing that knows
  // whether a plan worked is the read-back on this box. Ambiguous outcomes are reported as nothing (see `verdictFor`).
  // A sentence from the microphone may change the room only when something vouches for the words (spoken-guess.ts).
  let spokenNow: Utterance | undefined;
  if (!opts.trustSpeech) agent.policy.add(spokenGuessRule(() => spokenNow));
  if (modelPilot) agent.events.on("plan:end", ({ outcome }) => { void modelPilot.wiring.report(outcome).catch(() => {}); });

  if (tell) {
    agent.events.on("plan:step", ({ outcome }) => {
      const status = outcomeShown(outcome.status);
      if (status) tell?.({ kind: "outcome", status });
    });
  }
  if (ring) {
    showOutcomes(agent, ring);
    // A command on its way is work, and the agent working out what to do next is work too: the ring moves
    // for both, differently, and each answer (showOutcomes above) stops it.
    agent.events.on("tool:call", () => { void ring.show("acting").catch(() => {}); });
    agent.events.on("tool:result", () => { void ring.show("thinking").catch(() => {}); });
  }

  // Stopping. The first Ctrl-C or SIGTERM ends the turn in progress the safe way — the step already sent is let
  // finish and is read back, nothing further is started, the microphone is closed and the ring put out — instead of
  // the process dying between a command and its read-back. A second one does not wait.
  let stopping = false;
  let turnAbort: AbortController | undefined;
  // What silences the reply being spoken, if one is: the sentences still queued, and the one in the speaker.
  let hush: (() => void) | undefined;
  let release: () => void = () => {};
  const stopped = new Promise<void>((resolve) => { release = resolve; });
  const onStop = (): void => {
    if (stopping) exit(130);
    stopping = true;
    if (turnAbort && !opts.quiet && !opts.json) stderr.write("hearth: stopping — the step in flight is finished and read back, and nothing further is sent\n");
    turnAbort?.abort();
    // Stop talking at once. Someone who has just told the box to stop is not made to hear the rest of the sentence.
    hush?.();
    release();
  };
  process.on("SIGINT", onStop);
  process.on("SIGTERM", onStop);

  let failures = 0;
  const voice = platform.has("voice") ? platform.voice : undefined;
  const picture = platform.system.hasSignal ? { hasSignal: () => platform.system.hasSignal!() } : undefined;

  // One thing at a time is said to the set. A sentence in the room and a button on a phone are both turns, and a
  // turn is a plan, its steps and their read-backs: two of them interleaved would each read the other's half-made
  // state as the set's. Whoever comes second waits.
  let queue: Promise<unknown> = Promise.resolve();
  const oneAtATime = <T>(work: () => Promise<T>): Promise<T> => {
    const next = queue.then(work, work);
    queue = next.catch(() => {});
    return next;
  };

  // The family page (family.ts): on the home network, for a phone paired in this room. The language of what it is
  // told, and of what is said aloud here when its button is pressed, is the room's — the last one spoken to the box.
  let roomLanguage: ReplyLanguage = opts.languages?.[0]?.toLowerCase().startsWith("zh") ? "zh" : "en";
  // The pairing number is held up on the television for as long as it is good, where the set can do that.
  let numberUp: ReturnType<typeof setTimeout> | undefined;
  const takeNumberDown = (): void => {
    if (numberUp === undefined) return;
    clearTimeout(numberUp); numberUp = undefined;
    void Promise.resolve().then(() => tv?.onNotice?.(undefined)).catch(() => {});
  };
  const holdNumberUp = (n: PairingNumber): boolean => {
    if (!tv?.onNotice) return false;
    if (numberUp !== undefined) clearTimeout(numberUp);
    numberUp = setTimeout(takeNumberDown, n.minutes * 60_000);
    numberUp.unref?.();
    void Promise.resolve().then(() => tv?.onNotice?.(pairingNotice(n, roomLanguage))).catch(() => {});
    return true;
  };
  const family = createFamily({
    store: fileFamilyStore(),
    onNumberGone: takeNumberDown,
    // A phone was let in: said in the room, as its own turn, after whatever is being said now.
    onPaired: (member) => {
      void oneAtATime(async () => {
        const aloud = sayPaired(member.name, roomLanguage);
        if (!opts.quiet && !opts.json) stderr.write(`hearth: family page — a phone was paired as ${member.name}\n`);
        if (!opts.json) stdout.write(aloud + "\n");
        await Promise.resolve(tv?.onTurn?.("", aloud)).catch(() => {});
        if (voice && !stopping) await Promise.resolve(voice.speak(aloud)).catch(() => {});
      });
    },
  });
  let familyServer: FamilyServer | undefined;
  let familyAddress: string | undefined;
  if (opts.familyPage) {
    const server = createFamilyServer({
      family,
      state: () => oneAtATime(async () => {
        lookingForAPhone = true;
        try { return await readFamilyState(agent, { watchSource, hasSignal: picture?.hasSignal }, roomLanguage); } finally { lookingForAPhone = false; }
      }),
      // The answer goes back to the phone as soon as the set has been read back; saying it in the room follows,
      // still inside the turn, so the next sentence heard is not the box's own.
      fix: (member) => new Promise((resolve, reject) => {
        void oneAtATime(async () => {
          try {
            const language = roomLanguage;
            let result: { text: string; record: string[] };
            pressedOnAPhone = true;
            try {
              result = watchSource
                ? await restoreTelevision(agent, { source: watchSource, ...(picture ? { picture } : {}) }, language)
                : { text: sayNotSetUp(language), record: [] };
            } finally { pressedOnAPhone = false; }
            if (!opts.quiet && !opts.json) {
              stderr.write(`hearth: family page — ${member.name} pressed "fix the television"\n`);
              for (const line of result.record) stderr.write(`  = ${line}\n`);
            }
            await family.note({ by: member.name, text: result.text });
            resolve({ text: result.text });
            const aloud = sayRemoteFix(member.name, result.text, language);
            if (!opts.json) stdout.write(aloud + "\n");
            await Promise.resolve(tv?.onTurn?.("", aloud)).catch(() => {});
            if (voice && !stopping) await Promise.resolve(voice.speak(aloud)).catch(() => {});
          } catch (err) { reject(err instanceof Error ? err : new Error(String(err))); }
        });
      }),
    });
    const port = opts.familyPort ?? FAMILY_PORT;
    try {
      await server.listen(port);
      familyServer = server;
      const lan = Object.values(networkInterfaces()).flat().find((a) => a && a.family === "IPv4" && !a.internal)?.address;
      familyAddress = lan ? `http://${lan}:${port}` : undefined;
      if (!opts.quiet && !opts.json) stderr.write(`hearth: family page on ${familyAddress ?? `port ${port}`} (home network only; a phone is let in by "pair a phone")\n`);
    } catch (err) {
      // Another hearth on this box already has the port — a one-shot command beside the running service, most often.
      if (!opts.quiet && !opts.json) stderr.write(`hearth: family page not served from this run: ${err instanceof Error ? err.message : String(err)}\n`);
    }
  }
  const numbered = (n: { code: string; minutes: number }): PairingNumber => {
    const whole = { ...n, ...(familyAddress ? { address: familyAddress } : {}) };
    return { ...whole, onScreen: holdNumberUp(whole) };
  };
  const phones: Phones = {
    begin: () => (familyServer ? numbered(family.begin()) : undefined),
    again: () => { const n = familyServer ? family.waiting() : undefined; return n ? numbered(n) : undefined; },
    forgetAll: () => family.forgetAll(),
  };

  const takeTurn = async (said: string, from?: { spoken: true }): Promise<void> => {
    // A "yes" to a waiting question becomes the sentence the question was about, with the consent it asked for; a
    // "no" is answered here and now; anything else is a new sentence and the question lapses.
    if (session.touch(from?.spoken ? "spoken" : "typed")) startFresh?.();
    const began = Date.now();
    const timings = from?.spoken ? lastTimings : undefined;
    lastTimings = undefined;
    lastFallback = undefined;
    const record: TurnRecord = {
      at: new Date(began).toISOString(), session: session.id(), from: from?.spoken ? "spoken" : "typed",
      ...(from?.spoken && lastHeard?.confidence !== undefined ? { confidence: lastHeard.confidence } : {}),
      ms: {
        ...(timings?.listenMs !== undefined ? { listen: timings.listenMs } : {}),
        ...(timings && Number.isFinite(timings.audioMs) ? { audio: timings.audioMs } : {}), ...(timings && Number.isFinite(timings.recogniseMs) ? { recognise: timings.recogniseMs } : {}),
      },
    };
    // The room as the box believes it now, and who has planned so far: read again when the turn ends, for the record.
    const watched = turnLog ? watchTurn(agent) : undefined;
    const turn = questions.begin(said, from?.spoken ? { text: said, confidence: lastHeard?.confidence } : undefined);
    const command = turn.command;
    spokenNow = turn.utterance;
    // What was said settles or keeps the session's language. A spoken transcript in a script the household does not
    // use is a mishearing: it is said so, in the session's language, and it never reaches the model.
    const mishearing = turn.reply === undefined && session.heard(said, { language: lastHeard?.language }) === "foreign" && from?.spoken === true;
    const fixed = turn.reply ?? (mishearing ? notCaught(session) : undefined);
    const spokenIn = session.language()?.toLowerCase().startsWith("zh") ? "zh" as const : session.language()?.toLowerCase().startsWith("en") ? "en" as const : undefined;
    if (spokenIn) roomLanguage = spokenIn;
    lastHeard = undefined;
    let asking = false;
    turnAbort = new AbortController();
    const signal = turnAbort.signal;
    tell?.({ kind: "heard", text: said });
    tell?.({ kind: "working" });
    try {
      await ring?.show("thinking");
      // Plan first, chat second — the same routing the television shell uses
      // with `?plan`. A goal the deterministic planner knows ("turn it down")
      // is planned, executed and read back without a model, and every step
      // reaches the ring as verified / unverified / unsupported / failed; only
      // what is not plan work costs a model call.
      // A streamed reply is spoken sentence by sentence while it is still being written; if nothing was spoken that
      // way (the model did not stream, or this was a device command with a one-line answer) the whole reply is
      // spoken afterwards, exactly as before.
      const turnStart = Date.now();
      // When the first word is actually handed to the speaker, counted from the start of the turn — the number a person
      // waits, and the same one whether the reply was streamed or not, so the two can be compared.
      let firstSpeechMs: number | undefined;
      const noteFirstSpeech = (): void => { firstSpeechMs ??= Date.now() - turnStart; record.ms.firstSound ??= Date.now() - began; };
      const live = opts.streamSpeech && voice
        ? createStreamSpeaker(async (sentence) => {
            noteFirstSpeech();
            await ring?.show("speaking").catch(() => {});
            await voice.speak(sentence);
          })
        : undefined;
      const off = live ? agent.events.on("token", ({ delta }) => live.onDelta(delta)) : undefined;
      hush = () => { live?.cancel(); void Promise.resolve(voice?.stopSpeaking?.()).catch(() => {}); };
      let output: string;
      let aloud: string;
      try {
        const result: Awaited<ReturnType<typeof answerTurn>> = fixed !== undefined
          ? { text: fixed, retry: false, record: [] }
          : await answerTurn(agent, command, { ...(spokenIn ? { language: spokenIn } : {}), signal, apps: platform.apps, ...(watchSource ? { watchSource } : {}), rememberWatchSource, phones, ...(picture ? { picture } : {}) });
        // The record, exact and with the four words on it, for whoever reads the terminal; the reply below is the sentence.
        if (!opts.quiet && !opts.json) for (const line of result.record) stderr.write(`  = ${line}
`);
        // A step that was declined because nobody had been asked: the reply is the question, and the answer is the
        // next thing heard.
        const question = questions.end(result);
        asking = question !== undefined;
        output = question ?? result.text;
        aloud = question ?? result.spoken ?? result.text;
        record.ms.answer = Date.now() - began;
        record.heard = command;
        record.reply = output;
        // What the family page shows of the room's own turns: the ones about television not being watchable, and
        // only those. What else is said to this box is nobody's on a phone.
        if (familyServer && fixed === undefined && watchAsked(command)) await family.note({ by: null, text: output });
        if (result.record.length) { record.steps = result.record; record.outcomes = outcomesOf(result.record); }
        if (asking) record.asked = true;
      } finally { off?.(); }
      stdout.write(opts.json
        ? JSON.stringify({ ok: true, input: command, output }) + "\n"
        : output + "\n");
      // Shown on the television before it is spoken, so the words are there while they are heard.
      await Promise.resolve(tv?.onTurn?.(command, output)).catch(() => {});
      // The text is printed the moment the reply is complete; what is still being said is waited for before the turn ends,
      // so the microphone is not reopened mid-sentence.
      if (live) {
        await live.finish();
      }
      // Spoken to completion before the turn ends, so the microphone is not
      // reopened mid-sentence — but a speech engine that fails is not a
      // failed turn; the text already went to stdout.
      if (voice && output.trim() && (!live?.spokeAnything || asking) && !stopping) {   // a question is always said, whatever was streamed before it; nothing is said to someone who has just told the box to stop
        noteFirstSpeech();
        await ring?.show("speaking").catch(() => {});
        await Promise.resolve(voice.speak(aloud)).catch(() => {});
      }
      if (voice && firstSpeechMs !== undefined && !opts.quiet && !opts.json) {
        stderr.write(`  🔊 speech began ${firstSpeechMs} ms into the turn${live?.spokeAnything ? " (spoken as it streamed)" : ""}; turn took ${Date.now() - turnStart} ms\n`);
      }
    } catch (err) {
      // A turn cut short by a stop is not a failed turn; the model's half-made answer was abandoned on purpose.
      if (!signal.aborted) failures++;
      const message = signal.aborted ? "stopped before the answer was complete" : err instanceof Error ? err.message : String(err);
      if (opts.json) stdout.write(JSON.stringify({ ok: false, input: command, error: message }) + "\n");
      else stderr.write(`hearth: ${message}\n`);
      record.error = message;
      await ring?.show("failed");
    } finally {
      record.ms.turn = Date.now() - began;
      turnAbort = undefined;
      hush = undefined;
      if (session.language()) record.language = session.language()!;
      if (lastFallback) record.speechFallback = lastFallback;
      record.heard ??= command;
      if (watched) Object.assign(record, watched());
      await turnLog?.write(record);
      spokenNow = undefined;
      questions.abandon();               // a turn that threw leaves no half-open question; a no-op otherwise
      questions.spoken();                // the window to answer starts when the question has been heard, not when it was written
      session.rest();                    // and the quiet spell that ends a conversation is counted from here
      tell?.({ kind: "idle" });
      // A typed turn while the microphone is open: the voice loop is still inside its listen and will not repaint the
      // ring, so the last colour of the turn (magenta "speaking", most often) stayed up for good and the box looked
      // like it had stopped listening (owner, 2026-11-10). An outcome colour keeps its hold; the ring goes back to
      // listening after it.
      if (!from?.spoken && spoken && ring) await ring.show("listening").catch(() => {});
    }
  };
  const handle = (said: string, from?: { spoken: true }): Promise<void> => oneAtATime(() => takeTurn(said, from));

  // The microphone is a second source of the same commands, not a second agent:
  // a spoken "make it louder" continues the conversation a typed one started,
  // because both go through the one `agent` above.
  const spoken = opts.voice && voice
    ? listenForever(voice, handle, {
        ring,
        wakeWord: opts.wakeWord,
        wakeAliases: opts.wakeAliases,
        addressed: local?.addressed ?? false,
        ...(local ? { onBareWake: () => { local!.arm(); } } : {}),
        expectingAnswer: () => questions.pending(),
        trace: !opts.quiet && !opts.json ? (line) => stderr.write(line + "\n") : undefined,
        redactTranscripts: opts.quietTranscripts,
      })
    : undefined;
  if (opts.voice && !spoken) {
    stderr.write("hearth: this platform reports no voice; carrying on with stdin only\n");
  }


  // One agent for the whole session, so "make it louder" after "set volume to
  // 30" means what it should. That is `ConversationContext` doing its job; a
  // fresh Agent per line would throw the conversation away.
  const commands = opts.commands.length ? opts.commands : await readLines();
  const lines = Symbol.asyncIterator in commands ? commands[Symbol.asyncIterator]() : commands[Symbol.iterator]();
  while (!stopping) {
    // Raced against the stop, so a Ctrl-C at an empty prompt ends the session instead of waiting for a line.
    const next = await Promise.race([Promise.resolve(lines.next()), stopped.then(() => undefined)]);
    if (!next || next.done) break;
    if (!next.value.trim()) continue;
    await handle(next.value);
  }
  // A service has no terminal: stdin is /dev/null and ends at once. --serve says "stay".
  if (spoken && opts.serve && !opts.commands.length && !stopping) await stopped;
  // A one-shot command ends before the shadow call it started behind the answer; let it be logged. Not after a
  // stop: that call is a comparison nobody is waiting for, and on the Pi it held the exit for five seconds after
  // the turn itself had ended in fourteen milliseconds (2026-12-01). The line it would have logged is the cost.
  if (!stopping) await modelPilot?.wiring.settled().catch(() => {});
  await spoken?.stop();
  await familyServer?.close();
  takeNumberDown();
  await local?.stop();            // waits for the model server to be shut down, or it outlives us
  await ring?.off();
  await Promise.resolve(tv?.close?.()).catch(() => {});
  // A non-zero exit for a failed turn, so this composes in a shell script.
  return failures ? 1 : 0;
}

/**
 * End of a one-shot command: let the answer be read, then put the ring out. A command that ran and left
 * the ring dim blue would look like a service that is still listening.
 */
async function finishRing(ring: StatusRing | undefined): Promise<void> {
  if (!ring) return;
  await new Promise<void>((resolve) => setTimeout(resolve, 2_600));
  await ring.off();
}

/**
 * The status ring, if this box has one.
 *
 * Optional in every sense: a Pi without a ReSpeaker array has no `/dev/spidev0.1`
 * and no GPIO5 to switch, and none of that should stop the agent running. A ring
 * that cannot be opened is reported once and then forgotten about.
 */
async function openRing(level: number): Promise<StatusRing | undefined> {
  try {
    const { createStatusRing, withStateFile } = await import("@hearthkit/adapter-linux");
    // Wrapped so the lab's avatar can look like the real ring: each state change is also written to a small file on the tmpfs.
    const ring = withStateFile(createStatusRing({ level }));
    await ring.off();          // proves the power gate and the bus before relying on them
    return ring;
  } catch (err) {
    stderr.write(`hearth: no status ring (${err instanceof Error ? err.message : String(err)})\n`);
    return undefined;
  }
}

/**
 * Ask before a tool with side effects runs.
 *
 * Without a terminal there is nobody to ask, and blocking forever is the worst
 * of the options: `--yes` says approve, and its absence means decline with an
 * explanation rather than hang a pipeline.
 */
function confirmer(opts: CliOptions): (req: { name: string; args: Record<string, unknown> }) => Promise<boolean> {
  return async (req) => {
    if (opts.yes) return true;
    if (stdin.isTTY !== true) {
      stderr.write(`hearth: ${req.name} needs confirmation; re-run with --yes\n`);
      return false;
    }
    // The promise flavour: the callback `readline` has no awaitable question().
    const rl = createPromptInterface({ input: stdin, output: stderr, terminal: true });
    try {
      const answer = await rl.question(`Allow ${req.name}(${compactArgs(req.args)})? [y/N] `);
      // Default No, matching the on-screen dialog: the gate exists to stop side
      // effects nobody asked for, so a bare Enter must not approve one.
      return /^y(es)?$/i.test(answer.trim());
    } finally {
      rl.close();
    }
  };
}

async function openPlatform(
  opts: CliOptions, local?: LocalListener, tv?: TvModule,
  speech: {
    transcriber?: OpenAiTranscriberOptions | undefined; speaker?: SpeechService | undefined;
    /** Told when a reply had to be spoken by espeak-ng instead of the service, and why. */
    onFallback?: ((reason: string) => void) | undefined;
    /** What each spoken sentence's request also says: the session it belongs to and the language it is in. */
    speechFields?: ((text: string) => Record<string, unknown>) | undefined;
  } = {},
): Promise<PlatformProvider> {
  if (opts.platform === "linux") {
    // Deliberately a clear error rather than a silent fall back to the mock:
    // "it ran and did nothing to my TV" is a much worse afternoon than "that
    // adapter isn't here yet".
    const linux = await import("@hearthkit/adapter-linux");
    // A report asks what the box *has*, not what this run was started with. So
    // the voice pipeline is wired for `hearth report` even without --voice: it
    // is the only way `init()` goes looking for arecord and espeak-ng, and the
    // first Pi report said "voice unsupported" about a box with both.
    const wantVoice = opts.voice || opts.report;
    const spokenTts = ttsOptions(linux, opts);   // voice, words per minute, pitch — espeak-ng's units; ModelPilot's pace is derived from the speed
    const platform = linux.createLinuxAdapter({
      ...(wantVoice
        ? {
            voice: {
              // Dropped windows are worth one line in the trace: a microphone
              // that seems deaf and a room that is quiet look the same otherwise.
              ...(!opts.quiet && !opts.json
                ? { onDropped: (reason: string) => { stderr.write(`  🎤 (${reason})\n`); } }
                : {}),
              // No endpoint means no transcriber, and the adapter then answers
              // `unsupported` for listening rather than recording audio it has
              // no way to read. `parseArgs` has already said so out loud.
              ...(local ? { listener: local.listener } : {}),
              ...spokenTts,
              ...(speech.transcriber && !local ? { transcribe: linux.createOpenAiTranscriber(speech.transcriber) } : {}),
              ...(speech.speaker
                ? {
                    synthesize: linux.createOpenAiSpeechSynthesizer({
                      baseUrl: speech.speaker.baseUrl,
                      ...(speech.speaker.apiKey ? { apiKey: speech.speaker.apiKey } : {}),
                      // The same pace as espeak-ng gets: one setting, two engines.
                      ...(spokenTts.speed !== undefined ? { speed: linux.speechRateFromWpm(spokenTts.speed) } : {}),
                      ...(speech.speechFields ? { extraBody: speech.speechFields } : {}),
                      onPaceRefused: (reason: string) => { if (!opts.quiet && !opts.json) stderr.write(`  🔊 (the speech service does not take a pace, so its voice speaks at its own: ${reason})
`); },
                    }),
                    onSpeechFallback: (reason: string) => {
                      speech.onFallback?.(reason);
                      if (!opts.quiet && !opts.json) stderr.write(`  🔊 (espeak-ng instead: ${reason})\n`);
                    },
                  }
                : {}),
            },
          }
        : {}),
    });
    const driven = tv ? withTv(platform, tv) : platform;
    await driven.init();
    return driven;
  }
  const web = createWebAdapter();
  const platform = tv ? withTv(web, tv) : web;
  await platform.init();
  return platform;
}

/**
 * The voice replies are spoken in, from the config / environment, checked before it reaches a command line.
 * A bad value is said and ignored: a typo in a config file should not leave the box mute.
 */
function ttsOptions(
  linux: typeof import("@hearthkit/adapter-linux"),
  opts: CliOptions,
): { voiceName?: string; speed?: number; pitch?: number } {
  const checked = linux.validateTtsChoice({ voice: opts.ttsVoice, speed: opts.ttsSpeed, pitch: opts.ttsPitch });
  if (!checked.ok) {
    stderr.write(`hearth: ignoring the configured voice: ${checked.error}\n`);
    return {};
  }
  const c = checked.choice;
  return {
    ...(c.voice ? { voiceName: c.voice } : {}),
    ...(c.speed !== undefined ? { speed: c.speed } : {}),
    ...(c.pitch !== undefined ? { pitch: c.pitch } : {}),
  };
}

/** Tool arguments on one line, short enough to scan in a trace. */
function compactArgs(args: unknown): string {
  if (!args || typeof args !== "object") return "";
  return Object.entries(args as Record<string, unknown>)
    .map(([k, v]) => `${k}=${typeof v === "string" ? v : JSON.stringify(v)}`)
    .join(", ");
}

main().then(exit, (err: unknown) => {
  stderr.write(`hearth: ${err instanceof Error ? err.message : String(err)}\n`);
  exit(1);
});
