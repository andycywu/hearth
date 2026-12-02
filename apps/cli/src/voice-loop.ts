/**
 * The voice loop: the microphone is a second source of the same commands.
 *
 * Kept apart from `main.ts` so it can be run against a scripted microphone and
 * a recording ring, which is how "hearth, turn it down" was proved to light the
 * ring green before anyone said it to a real one.
 */
import { isPlannable, matchSkill, offersRetry, outcomeLines, type Agent, type PlanOutcome } from "@hearthkit/core";
import type { PlatformProvider } from "@hearthkit/platform-api";
import type { RingState, StatusRing } from "@hearthkit/adapter-linux";
import { addressedTo, matchWake } from "./wake.js";
import { spokenAnswer } from "./spoken-confirm.js";
import { replyLanguage, sayOutcome, type ReplyLanguage } from "./say-outcome.js";
import { answerStatus, statusAsked } from "./status-question.js";
import { appAsked, launchFound, lookUpApp, sayNoSuchApp, televisionItself } from "./app-launch.js";
import { NO_SIGNAL_RECORD, pictureArrived, sayNoSignal, switchedTo, type PictureRead } from "./input-signal.js";
import { rememberAsked, rememberTelevision, restoreTelevision, sayNotSetUp, watchAsked } from "./watch-tv.js";
import type { AppControl } from "@hearthkit/platform-api";
import { answerPhones, type Phones } from "./family.js";

export interface ListenOptions {
  ring?: StatusRing | undefined;
  wakeWord?: string | undefined;
  /** Spellings of the wake word a transcriber is known to produce; `false` for none. Default: the built-in ones. */
  wakeAliases?: readonly string[] | false | undefined;
  /**
   * A wake-word detector already decided each utterance was for us, so the transcript is the command and is not searched for
   * the word. (A leading wake word, replayed from the detector's pre-roll, is still stripped.)
   */
  addressed?: boolean | undefined;
  /**
   * Called after "Yes?", when only the wake word was said: the host re-opens the recogniser for the answer, so the person is
   * not made to say the word twice.
   */
  onBareWake?: (() => void) | undefined;
  /**
   * True while the last reply was a question ("Switch to HDMI 3? Say yes or no."). The recogniser is re-opened for
   * the answer exactly as after "Yes?", and a bare "yes" or "no" is taken without the wake word — nothing else is.
   */
  expectingAnswer?: (() => boolean) | undefined;
  /** One line per thing heard, for the terminal; omitted in --quiet / --json. */
  trace?: ((line: string) => void) | undefined;
  /** `--quiet-transcripts`: the trace says that something was heard and whether it was for us, never the words. */
  redactTranscripts?: boolean | undefined;
}

/**
 * Put each step's outcome on the ring, in the colour that outcome deserves.
 *
 * The television is probably showing a film. This is the one channel that can
 * answer "did that work?" without taking the picture away, so what it carries is
 * the distinction the whole runtime turns on — and `unverified` gets its own
 * colour, because amber and green mean different things to the person who asked.
 *
 * `satisfied` is green: the world was already how they wanted it, which is a
 * fine answer to "make it quieter". `denied` and `skipped` light nothing at all
 * — neither is a statement about the device, and the terminal already explains
 * them.
 */
export function showOutcomes(agent: Agent, ring: StatusRing): void {
  agent.events.on("plan:step", ({ outcome }) => {
    const state = outcomeShown(outcome.status);
    if (state) void ring.show(state);
  });
}

/** A step's outcome as the ring — and a television that shows Hearth — puts it. */
export function outcomeShown(status: string): Extract<RingState, "verified" | "unverified" | "unsupported" | "failed"> | undefined {
  return status === "verified" || status === "satisfied" ? "verified"
    : status === "unverified" ? "unverified"
    : status === "unsupported" ? "unsupported"
    : status === "failed" ? "failed"
    : undefined;
}

/**
 * One utterance, answered — planned if the agent can plan it, chatted otherwise.
 *
 * This is the routing rule the television shell applies with `?plan`, and it
 * is what makes the ring mean something: `agent.run()` alone goes through the
 * model and its tools and never emits a `plan:step`, so a spoken "turn it
 * down" would set the volume and leave the ring on white. Found by the
 * scripted-microphone test before it was found in a living room.
 */
export async function answer(agent: Agent, text: string): Promise<string> {
  return (await answerTurn(agent, text)).text;
}

/**
 * `answer()`, with what the host needs besides the words: whether the reply ended by asking "Shall I try again?" (a
 * question the next utterance may answer), and the record — one exact line per step with its outcome — for the
 * terminal. The reply is a sentence in the language that was spoken (say-outcome.ts); the record is where
 * `tv.audio.set_volume(level=45) — verified` still appears.
 */
export async function answerTurn(
  agent: Agent, text: string,
  opts: {
    language?: ReplyLanguage;
    /**
     * Stop the turn. A step already sent is let finish and is read back — a command cannot be unsent, and its outcome
     * is worth knowing — but no further step is started, and the reply says so.
     */
    signal?: AbortSignal;
    /** The set's applications. Given, "open Netflix" is planned and read back here; absent, it goes where it always went. */
    apps?: Pick<AppControl, "findAppsByName">;
    /** The set's own word on whether an input carries a picture. Given, a verified switch to a dead port says so. */
    picture?: PictureRead;
    /** Where television comes from in this household. Given, "I want to watch TV" and "the TV isn't working" put the set back there (watch-tv.ts). */
    watchSource?: string;
    /** Test seam: the wait before a "muted" read is asked again (watch-tv.ts). */
    watchConfirmMs?: number;
    /** Save where television comes from. Given, "remember this is where we watch TV" reads the set and saves it, and asking to watch before that says how. */
    rememberWatchSource?: (source: string) => Promise<void>;
    /** The family page's door. Given, "pair a phone" and "forget all phones" are answered here, by the box (family.ts). */
    phones?: Phones;
  } = {},
): Promise<{ text: string; retry: boolean; record: string[]; stopped?: boolean; /** What is said aloud, where that is not the sentence that is read (a number to copy down). */ spoken?: string }> {
  const run = opts.signal ? { signal: opts.signal } : {};
  // "What's the volume?" is one read away. It is answered from that read — or by saying the set could not be read —
  // before a planner or a model is asked anything.
  const asked = statusAsked(text);
  if (asked && !opts.signal?.aborted) {
    return { text: await answerStatus(agent, asked, opts.language ?? replyLanguage(text)), retry: false, record: [] };
  }
  // 「電視不能看了」: not a command and not a question — the set is put back where television comes from, and what
  // was wrong is said. Only where the household has said where that is.
  // "Pair a phone": who may look at this television from a phone is decided in front of it, and never by a model.
  if (opts.phones && !opts.signal?.aborted) {
    const phones = await answerPhones(text, opts.phones, opts.language ?? replyLanguage(text));
    if (phones) return phones;
  }
  if (opts.rememberWatchSource && rememberAsked(text) && !opts.signal?.aborted) {
    return rememberTelevision(agent, opts.rememberWatchSource, opts.language ?? replyLanguage(text));
  }
  if (!opts.watchSource && opts.rememberWatchSource && watchAsked(text)) {
    return { text: sayNotSetUp(opts.language ?? replyLanguage(text)), retry: false, record: [] };
  }
  if (opts.watchSource && watchAsked(text) && !opts.signal?.aborted) {
    return restoreTelevision(agent, { source: opts.watchSource, ...(opts.picture ? { picture: opts.picture } : {}), ...(opts.watchConfirmMs !== undefined ? { confirmMs: opts.watchConfirmMs } : {}) }, opts.language ?? replyLanguage(text), run);
  }
  // "Open Netflix": a plan when the set has exactly that application. A sentence a skill takes is the skill's and
  // the set is not even asked — 「打開電視」 is power, and so is "open the tv" on a set that lists a "Something TV"
  // and matches names loosely (a module's table did, 2026-12-02; what a module calls a match is not this file's to
  // trust). Anything else that asked to open a name the set does not have — or that could be two — is answered
  // here, and is not handed to a model to pick the nearest one.
  const skill = matchSkill(text);
  const app = opts.apps && !(skill && isPlannable(skill)) ? appAsked(text) : undefined;
  let opened: PlanOutcome | undefined;
  if (app && televisionItself(app)) {
    // "Open the TV" is the television, not something on it: the power skill's, in the words it does not itself take.
    if (!opts.signal?.aborted) opened = await agent.pursueSkill("tv_power_on", {}, run);
  } else if (app && opts.apps && !opts.signal?.aborted) {
    const found = await lookUpApp(opts.apps, app);
    if (!("app" in found)) return { text: sayNoSuchApp(found, app, opts.language ?? replyLanguage(text)), retry: false, record: [] };
    opened = await launchFound(agent, found.app, run);
  }
  const outcome = opened ?? await agent.pursueIntent(text, run);
  // A planner that sees every sentence — ModelPilot's does — answers a question with "nothing to do" (a plan of no
  // steps: it decided the sentence is not a device goal). That is not an answer to the question, so it goes to
  // conversation like anything else that is not plan work. A *skill's* empty plan is different — "already true" —
  // and stays an answer.
  const notADeviceGoal = outcome !== undefined && outcome.plan.goal.id === "freeform" && outcome.outcomes.length === 0 && !outcome.blocked;
  if (outcome && !notADeviceGoal) {
    const language = opts.language ?? replyLanguage(text);
    const said = sayOutcome(outcome, language);
    // Stopped part-way: say what was done, and that the rest was not — never a question about trying again.
    if (opts.signal?.aborted && outcome.outcomes.length < outcome.plan.steps.length) {
      const left = outcome.plan.steps.length - outcome.outcomes.length;
      const note = language === "zh" ? `已停止，還有 ${left} 個步驟沒有執行。` : `Stopped: ${left} more step${left === 1 ? " was" : "s were"} not started.`;
      const done = outcome.outcomes.length ? said.replace(/\s*(Shall I try again\?|要再試一次嗎？|It still isn't quite where you asked\.|還沒有完全達到您要的狀態。)\s*/g, " ").trim() : "";
      return { text: [done, note].filter(Boolean).join(language === "zh" ? "" : " "), retry: false, record: outcomeLines(outcome), stopped: true };
    }
    // The input switched and reads so; whether anything is plugged into it is a second fact, said beside the first.
    if (opts.picture && switchedTo(outcome) !== undefined && !offersRetry(outcome) && await pictureArrived(opts.picture) === false) {
      return { text: `${said}${language === "zh" ? "" : " "}${sayNoSignal(language)}`, retry: false, record: [...outcomeLines(outcome), NO_SIGNAL_RECORD] };
    }
    return { text: said, retry: offersRetry(outcome), record: outcomeLines(outcome) };
  }
  return { text: await agent.run(text, run), retry: false, record: [] };
}

/**
 * Listen, hand what was heard to the same agent stdin talks to, listen again.
 *
 * `startListening` records one bounded attempt and resolves; hands-free means
 * asking again as soon as it ends. There is no wake word on this adapter — it
 * declines to implement one rather than imitate one — so this is a room
 * microphone that is always attentive, which is a thing to know before leaving
 * it switched on.
 */
export function listenForever(
  voice: NonNullable<PlatformProvider["voice"]>,
  /** `from.spoken`: the words came from a microphone, so they may be misheard (spoken-guess.ts). */
  handle: (command: string, from?: { spoken: true }) => Promise<void>,
  opts: ListenOptions = {},
): { stop(): Promise<void> } {
  const { ring, wakeWord, wakeAliases, trace } = opts;
  let running = true;
  // The turn in progress, if any. The loop waits for it before opening the
  // microphone again: otherwise the next window records the agent's own
  // spoken reply and sends it off to be transcribed — the box talking to
  // itself, at a per-request price — and a second "hearth" said during a
  // long step gets a "Yes?" over the top of the first answer.
  let busy: Promise<void> = Promise.resolve();

  voice.onTranscript((text, isFinal) => {
    if (!isFinal || !text.trim()) return;
    let match = opts.addressed ? addressedTo(text, wakeWord, wakeAliases) : matchWake(text, wakeWord, wakeAliases);
    // A question is waiting and this is an answer to it: the person was just spoken to, so the word is not asked for
    // again. Only an utterance that is a yes or a no gets through this way; the room talking is still not for us.
    if (!match && opts.expectingAnswer?.() && spokenAnswer(text)) match = { command: text.trim(), via: "word" };
    const heard = match?.command;
    // What the terminal sees. Recordings never leave the box; with --quiet-transcripts the words do not reach the
    // log either, so a journal on a shared machine holds outcomes and nothing anyone said.
    const shown = opts.redactTranscripts ? "(words not logged)" : text;
    if (heard === undefined) {
      // Heard, transcribed, dropped: the room was talking, not to us.
      trace?.(`  🎤 (not for me) ${shown}`);
      return;
    }
    trace?.(match && typeof match.via === "object" && !opts.redactTranscripts
      ? `  🎤 ${text}   (taken as "${wakeWord}": heard "${match.via.alias}")`
      : `  🎤 ${shown}`);
    if (!heard) {
      // The word alone. Acknowledge, so saying it and waiting is not silence.
      busy = Promise.resolve(voice.speak("Yes?")).catch(() => {}).then(() => opts.onBareWake?.());
      return;
    }
    busy = handle(heard, { spoken: true })
      .catch(() => { /* handle reports its own failures */ })
      // The reply was a question: open the recogniser for the answer, as after "Yes?".
      .then(() => { if (opts.expectingAnswer?.()) opts.onBareWake?.(); });
  });

  const loop = async (): Promise<void> => {
    while (running) {
      try {
        await busy;
        if (!running) break;
        await ring?.show("listening");
        await voice.startListening();
      } catch (err) {
        // One complaint, then stop: a microphone that cannot be opened will not
        // heal itself, and a tight retry loop would bury the terminal.
        trace?.(`hearth: listening stopped — ${err instanceof Error ? err.message : String(err)}`);
        running = false;
        // The one state that blinks: the box can no longer hear, and a still blue ring would say it can.
        await ring?.show("error").catch(() => {});
      }
    }
  };
  void loop();

  return {
    stop: async () => {
      running = false;
      await voice.stopListening();
      await busy;
    },
  };
}
