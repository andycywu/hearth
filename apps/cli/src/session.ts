/**
 * A conversation with the box, and the language it is in.
 *
 * Until 2026-11-13 nothing remembered what language a conversation was in. Three things guessed, each on its own
 * and each from scratch every time: the recogniser from the audio of one clip, the model from the words of one
 * message, the speech route from the text of one reply. The owner's one-second "yes" was guessed to be Russian;
 * the model, shown a Russian word, replied in Russian; and because the conversation was never cleared, it was
 * still replying in Russian a minute later.
 *
 * A session is what they should all have been asking. It starts when someone addresses the box, lasts while they
 * keep talking, and ends after a quiet spell — and then the next person starts clean, with no conversation left
 * over from the last one. It has a language, decided once from the best evidence there is and then held:
 *
 *  - **The household's languages** (`--languages zh,en`) are the outer wall. A transcript written in a script none
 *    of them uses is not a sentence in another language to be answered in kind; it is a mishearing.
 *  - **The wake word** is the first evidence, and it arrives before any recognition: someone who says 小爐小爐 is
 *    speaking Chinese.
 *  - **A whole sentence** confirms or changes it — the recogniser's own verdict when it is one of the household's
 *    languages, otherwise the script the words are written in. People here mix languages, so the session follows
 *    a real sentence in the other one.
 *  - **A short answer never changes it.** "Yes", "好", a cough: too little to tell a language from, which is how
 *    this started.
 *
 * The box holds the session, not the model service: the box is what knows which wake word fired, what the
 * household speaks and whether a question is waiting. The service is told — a session id, the language, the
 * allowed list — on every request, and keeps no state of its own (docs/modelpilot-session-language.md).
 */
import type { LlmClient } from "@hearthkit/core";
import { spokenAnswer } from "./spoken-confirm.js";

/** How long after the last turn a session is still the same conversation. */
export const SESSION_IDLE_MS = 60_000;

export interface SessionOptions {
  /** The household's languages, most-used first: `["zh", "en"]`, `["zh-TW", "en"]`. Empty: no wall, and no language is assumed. */
  languages?: readonly string[] | undefined;
  idleMs?: number;
  now?: () => number;
}

export interface Session {
  /** An opaque id for the conversation in progress: random, and nothing about the household in it. */
  id(): string;
  /** The session's language as one of the household's, or undefined while nothing has decided it. */
  language(): string | undefined;
  /** The household's languages as configured. */
  languages(): readonly string[];
  /**
   * Something was addressed to the box. Returns true when that began a new session — the last one had gone quiet —
   * so the host can clear the conversation. A typed turn keeps a session alive and never ends one: a person at a
   * keyboard is looking at the scrollback.
   */
  touch(from: "spoken" | "typed"): boolean;
  /** A wake word was heard, and which one if the detector says. */
  wake(keyword?: string): void;
  /**
   * A transcript arrived. `foreign` when it is written in a script none of the household's languages uses: a
   * mishearing, to be said so and not answered. Otherwise it may settle or change the session's language.
   */
  heard(text: string, info?: { language?: string | undefined }): "ok" | "foreign";
  /** The turn is over; the quiet spell is counted from now. */
  rest(): void;
}

type Script = "han" | "kana" | "hangul" | "latin" | "cyrillic" | "arabic" | "other" | "none";

/** The script most of a text's letters are in. Han with any kana is Japanese's; digits and punctuation do not count. */
export function scriptOf(text: string): Script {
  const count: Record<string, number> = {};
  for (const ch of text) {
    const c = ch.codePointAt(0)!;
    const s: Script | undefined =
      c >= 0x4e00 && c <= 0x9fff ? "han"
      : (c >= 0x3040 && c <= 0x30ff) ? "kana"
      : (c >= 0xac00 && c <= 0xd7af) ? "hangul"
      : (c >= 0x0400 && c <= 0x04ff) ? "cyrillic"
      : (c >= 0x0600 && c <= 0x06ff) ? "arabic"
      : /\p{Script=Latin}/u.test(ch) ? "latin"
      : /\p{L}/u.test(ch) ? "other"
      : undefined;
    if (s) count[s] = (count[s] ?? 0) + 1;
  }
  if (count.kana) return "kana";
  // A Chinese sentence with "HDMI" in it is Chinese: any Han at all outweighs Latin letters.
  if (count.han) return "han";
  const top = Object.entries(count).sort((a, b) => b[1] - a[1])[0];
  return top ? (top[0] as Script) : "none";
}

/** The script a language is written in, for the ones a household is likely to list; anything else is taken as Latin. */
function scriptFor(language: string): Script {
  const primary = language.toLowerCase().split(/[-_]/)[0]!;
  return primary === "zh" || primary === "yue" ? "han"
    : primary === "ja" ? "kana"
    : primary === "ko" ? "hangul"
    : ["ru", "uk", "bg", "sr", "kk", "be", "mk"].includes(primary) ? "cyrillic"
    : ["ar", "fa", "ur"].includes(primary) ? "arabic"
    : "latin";
}

const primaryOf = (language: string): string => language.toLowerCase().split(/[-_]/)[0]!;

/** Enough words to tell a language from: not an answer, and at least two words or three Chinese characters. */
function isSentence(text: string): boolean {
  if (spokenAnswer(text)) return false;
  const han = [...text].filter((ch) => { const c = ch.codePointAt(0)!; return c >= 0x4e00 && c <= 0x9fff; }).length;
  const words = text.trim().split(/[\s,.!?;:，。！？、]+/).filter((w) => /\p{L}/u.test(w)).length;
  return han >= 3 || words >= 2;
}

export function createSession(o: SessionOptions = {}): Session {
  const now = o.now ?? Date.now;
  const idleMs = o.idleMs ?? SESSION_IDLE_MS;
  const allowed = (o.languages ?? []).map((l) => l.trim()).filter(Boolean);
  let id = "";
  let language: string | undefined;
  let last = -Infinity;
  let count = 0;

  /** The household language written in this script, if there is one. */
  const inScript = (script: Script): string | undefined => allowed.find((l) => scriptFor(l) === script);
  /** The household language a recogniser's verdict names (`zh`, `zh-TW`, `english` are all seen), if it is one of them. */
  const named = (verdict: string | undefined): string | undefined => {
    if (!verdict) return undefined;
    const v = verdict.toLowerCase();
    const p = v === "chinese" || v === "mandarin" ? "zh" : v === "english" ? "en" : primaryOf(v);
    return allowed.find((l) => primaryOf(l) === p);
  };

  const begin = (): void => {
    count++;
    id = `hs-${now().toString(36)}-${Math.random().toString(36).slice(2, 8)}-${count}`;
    language = undefined;
  };

  return {
    id: () => { if (!id) begin(); return id; },
    language: () => language,
    languages: () => allowed,

    touch(from) {
      const fresh = !id || (from === "spoken" && now() - last > idleMs);
      if (fresh) begin();
      last = now();
      return fresh;
    },

    wake(keyword) {
      if (language || !keyword) return;
      language = inScript(scriptOf(keyword));
    },

    heard(text, info = {}) {
      const script = scriptOf(text);
      if (script === "none") return "ok";
      const mine = inScript(script);
      if (allowed.length && !mine) return "foreign";
      // The script decides between languages written differently; the recogniser's verdict only chooses among
      // household languages that share one (en and es, say), where the letters cannot.
      const verdict = named(info.language);
      const candidate = verdict && scriptFor(verdict) === script ? verdict : mine;
      if (candidate && (language === undefined || isSentence(text))) language = candidate;
      return "ok";
    },

    rest() { last = now(); },
  };
}

const NAMES: Record<string, string> = {
  zh: "Traditional Chinese", en: "English", ja: "Japanese", ko: "Korean", es: "Spanish", fr: "French", de: "German",
};

function nameOf(language: string): string {
  const p = primaryOf(language);
  if (/^zh[-_](cn|hans)/i.test(language)) return "Simplified Chinese";
  return NAMES[p] ?? language;
}

/**
 * What the model is told about language, each turn. Undefined when there is nothing to tell (no household languages
 * and no session language): the model's own rule — answer in the language of the message — stands.
 */
export function replyInstruction(session: Pick<Session, "language" | "languages">): string | undefined {
  const allowed = session.languages();
  const language = session.language() ?? allowed[0];
  if (!language) return undefined;
  const household = allowed.length ? `This household speaks ${allowed.map(nameOf).join(" and ")}. ` : "";
  return `${household}This conversation is in ${nameOf(language)}: reply in ${nameOf(language)}, ` +
    "whatever language the latest message appears to be written in. A message in any other language is most likely a " +
    "speech-recognition error; do not answer it in that language.";
}

/** "Sorry, I didn't catch that", in the session's language, for a transcript that was a mishearing. */
export function notCaught(session: Pick<Session, "language" | "languages">): string {
  const language = session.language() ?? session.languages()[0] ?? "en";
  return primaryOf(language) === "zh" ? "抱歉，我沒聽清楚，請再說一次。" : "Sorry, I didn't catch that. Please say it again.";
}

/**
 * The language one reply is in, as the speech service should be told it: Chinese if the sentence has Chinese in it,
 * otherwise the session's language when that is not Chinese, otherwise the household's first that is not.
 */
export function languageOfReply(session: Pick<Session, "language" | "languages">, text: string): string | undefined {
  const allowed = session.languages();
  const script = scriptOf(text);
  if (script === "none") return session.language() ?? allowed[0];
  const current = session.language();
  if (current && scriptFor(current) === script) return current;
  return allowed.find((l) => scriptFor(l) === script) ?? (script === "han" ? "zh" : script === "latin" ? "en" : undefined);
}

/**
 * A model client that is told, on every request, what language the conversation is in.
 *
 * The instruction goes after the system prompt and is not kept in the conversation: it is true of this turn, and the
 * next turn is told again, with whatever the session's language is by then.
 */
export function withReplyLanguage(client: LlmClient, instruction: () => string | undefined): LlmClient {
  const told = <R extends { messages: Array<{ role: string; content: string }> }>(req: R): R => {
    const say = instruction();
    if (!say) return req;
    const lead = req.messages.findIndex((m) => m.role !== "system");
    const at = lead < 0 ? req.messages.length : lead;
    return { ...req, messages: [...req.messages.slice(0, at), { role: "system", content: say }, ...req.messages.slice(at)] };
  };
  const stream = client.completeStream?.bind(client);
  return {
    id: client.id,
    complete: (req) => client.complete(told(req)),
    ...(stream ? { completeStream: (req, handlers) => stream(told(req), handlers) } : {}),
  };
}
