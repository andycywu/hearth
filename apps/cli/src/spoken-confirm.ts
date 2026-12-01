/**
 * A question the box asked, and the "yes" or "no" that answers it.
 *
 * Until 2026-11-12 nothing could say yes by voice. An input switch asked for at the microphone reached the policy's
 * `ask`, the only thing that could answer was a `[y/N]` prompt on a keyboard nobody was at, and the step was declined
 * every time. The same was true of "Shall I try again?" after a read-back that disagreed: the question was spoken and
 * the answer went to the model as a new sentence.
 *
 * The answer is taken in a **second turn**, not inside the first. The turn that needs consent declines the step, ends
 * with the question as its reply, and remembers what was asked; the next thing heard, inside a short window, is read
 * as the answer. That keeps the microphone closed while the box is speaking (the rule the voice loop already holds
 * to) and means a question nobody answers costs nothing: it lapses, and nothing was changed.
 *
 * Three things keep a "yes" from being more than it is:
 *
 *  - It approves **one request** — the tool and the arguments that were asked about — on a re-run of the sentence
 *    that asked. If the re-run wants something else, that is asked about in turn.
 *  - Only a whole utterance that *is* an answer counts ("yes", "好的", "不要"). A sentence a skill knows ("turn it
 *    up") is a new command; it drops the question and is handled as one. Anything else — a cough, a mishearing —
 *    is asked about once more ("Sorry — yes or no?") and then dropped: the owner's first spoken "yes" was written
 *    `есть` by the recogniser, the question was thrown away, and the model answered the Russian word in Russian.
 *  - The original sentence still has to pass the spoken-text gate (spoken-guess.ts) on the re-run. A yes consents to
 *    the action; it does not vouch for words that were not clear.
 */
import { appName } from "./app-launch.js";
import { matchSkill } from "@hearthkit/core";
import type { Utterance } from "./spoken-guess.js";

export type SpokenAnswer = "yes" | "no";

/** How long after the question was spoken an answer is still an answer. */
export const ANSWER_WINDOW_MS = 30_000;

const YES: ReadonlySet<string> = new Set([
  "yes", "yeah", "yep", "yup", "ok", "okay", "sure", "yes please", "please", "please do", "do it", "go ahead", "go on",
  "try again", "yes try again",
  "好", "好的", "好啊", "好呀", "是", "是的", "對", "对", "可以", "要", "沒問題", "没问题", "確定", "确定", "再試一次", "再试一次",
]);

const NO: ReadonlySet<string> = new Set([
  "no", "nope", "no thanks", "no thank you", "dont", "do not", "cancel", "stop", "never mind", "nevermind", "leave it",
  "不", "不要", "不用", "不用了", "不行", "不可以", "不是", "取消", "算了",
]);

const CJK = /[一-鿿]/;

/** `yes` / `no` when the whole utterance is one, in English or Chinese; undefined for anything else. */
export function spokenAnswer(text: string): SpokenAnswer | undefined {
  let said = text.toLowerCase().replace(/['’]/g, "").replace(/[\s,.!?;:"，。！？、…~]+/g, " ").trim();
  if (CJK.test(said)) said = said.replace(/ /g, "");
  return YES.has(said) ? "yes" : NO.has(said) ? "no" : undefined;
}

/** What consent was asked for: the tool and its arguments, exactly. */
export interface AskedRequest {
  name: string;
  args: Record<string, unknown>;
}

/** The question, in the language of the sentence that caused it. Short: it is spoken. */
export function questionFor(req: AskedRequest, chinese: boolean): string {
  const source = typeof req.args.source === "string" ? req.args.source.replace(/^hdmi(\d)$/i, "HDMI $1") : undefined;
  const off = /_power_off(?:_(.+))?$/.exec(req.name);
  const app = typeof req.args.appId === "string" ? appName(req.args.appId) : undefined;
  if (chinese) {
    const what = req.name === "set_input_source" && source ? `要切換到 ${source} 嗎？`
      : off ? `要關閉${off[1] === undefined || off[1] === "tv" ? "電視" : ` ${off[1]} `}嗎？`
      : req.name === "launch_app" && app ? `要打開 ${app} 嗎？`
      : `要執行 ${req.name} 嗎？`;
    return `${what}請說「好」或「不要」。`;
  }
  const what = req.name === "set_input_source" && source ? `Switch to ${source}?`
    : off ? `Turn off the ${off[1] === undefined || off[1] === "tv" ? "TV" : off[1]}?`
    : req.name === "launch_app" && app ? `Open ${app}?`
    : `Shall I go ahead with ${req.name}?`;
  return `${what} Say yes or no.`;
}

interface Pending {
  command: string;
  utterance: Utterance | undefined;
  approve: AskedRequest | undefined;
  until: number;
  /** The answer was not understood once already; the question has been repeated. */
  reasked?: boolean;
}

export interface TurnStart {
  /** The sentence to act on: what was just said, or — after a yes — the sentence the question was about. */
  command: string;
  /** Set for words from a microphone; after a yes, the original utterance with what the recogniser said about it. */
  utterance: Utterance | undefined;
  /** Set when the turn is already answered (a "no"): say this and do nothing. */
  reply?: string;
}

export interface Questions {
  /** True while a question is waiting for its answer. */
  pending(): boolean;
  /** The language the waiting question was asked in — `zh` or `en` — for a recogniser that takes a hint. */
  language(): "zh" | "en" | undefined;
  /** Start a turn. Anything that is not an answer to a waiting question drops the question. */
  begin(command: string, utterance: Utterance | undefined): TurnStart;
  /**
   * The agent's `confirm`, for this turn: `true` for the one request a yes approved; `false` (and remembered, to be
   * asked aloud) for a spoken turn; `undefined` when this is not ours to answer — a typed turn, which the terminal asks.
   */
  confirm(req: AskedRequest): boolean | undefined;
  /** End the turn. Returns the question to say in place of the reply, when a step was declined for want of an answer. */
  end(result: { retry: boolean }): string | undefined;
  /** The question has been spoken: the window to answer it starts now. */
  spoken(): void;
  /** The turn threw before it ended: forget what it was about to ask. A no-op after `end`. */
  abandon(): void;
}

export function createQuestions(o: { now?: () => number; windowMs?: number } = {}): Questions {
  const now = o.now ?? Date.now;
  const windowMs = o.windowMs ?? ANSWER_WINDOW_MS;
  let pending: Pending | undefined;
  let turn: { command: string; utterance: Utterance | undefined; approve?: AskedRequest | undefined; asked?: AskedRequest } | undefined;

  const waiting = (): Pending | undefined => {
    if (pending && now() > pending.until) pending = undefined;
    return pending;
  };

  return {
    pending: () => waiting() !== undefined,

    language() {
      const q = waiting();
      return q ? (CJK.test(q.command) ? "zh" : "en") : undefined;
    },

    begin(command, utterance) {
      const question = waiting();
      pending = undefined;
      const said = question ? spokenAnswer(command) : undefined;
      if (question && said === "no") {
        turn = undefined;
        return { command, utterance, reply: CJK.test(question.command) || CJK.test(command) ? "好，沒有變更。" : "OK. Nothing was changed." };
      }
      if (question && said === undefined && !question.reasked && !matchSkill(command)) {
        // Not an answer and not a command anyone could name: ask once more, and keep the question.
        turn = undefined;
        pending = { ...question, reasked: true, until: now() + windowMs };
        return { command, utterance, reply: CJK.test(question.command) ? "抱歉，請說「好」或「不要」。" : "Sorry — yes or no?" };
      }
      turn = question && said === "yes"
        ? { command: question.command, utterance: question.utterance, approve: question.approve }
        : { command, utterance };
      return { command: turn.command, utterance: turn.utterance };
    },

    confirm(req) {
      if (!turn) return undefined;
      if (turn.approve && sameRequest(turn.approve, req)) return true;
      if (!turn.utterance) return undefined;
      turn.asked ??= { name: req.name, args: req.args };
      return false;
    },

    end(result) {
      const t = turn;
      turn = undefined;
      if (!t) return undefined;
      if (t.asked) {
        pending = { command: t.command, utterance: t.utterance, approve: t.asked, until: now() + windowMs };
        return questionFor(t.asked, CJK.test(t.command));
      }
      // "Shall I try again?" is already the end of the reply (planner/report.ts); a yes re-runs the same sentence, with
      // whatever consent this turn already had.
      if (result.retry) pending = { command: t.command, utterance: t.utterance, approve: t.approve, until: now() + windowMs };
      return undefined;
    },

    spoken() {
      if (pending) pending.until = now() + windowMs;
    },

    abandon() { turn = undefined; },
  };
}

function sameRequest(a: AskedRequest, b: AskedRequest): boolean {
  return a.name === b.name && canonical(a.args) === canonical(b.args);
}

function canonical(args: Record<string, unknown>): string {
  return JSON.stringify(Object.keys(args).sort().map((k) => [k, args[k]]));
}
