/**
 * The family page — what a grown child sees on a phone when a parent says the television is not working.
 *
 * The product is a box bought for a parent's living room (decided 2026-12-02). The person who bought it is not in
 * that room. Until now, when the call came — 「電視不能看了」 — they guessed at keys down a telephone. This is the
 * first step of the other way: a page, served by the box, that says in one sentence what the set is doing and has
 * one button, which does exactly what the parent's own sentence does (watch-tv.ts) and nothing else.
 *
 * What it is and is not:
 *
 *  - **Home network only.** The box listens on the LAN; nothing reaches it from outside the house. The value of
 *    this is outside the house, so this step is not the product — it is the page, the pairing, the button and the
 *    record, which a relay will carry unchanged when there is one.
 *  - **Paired in the room.** A phone is let in by a number the box says aloud (and shows on the set) when someone
 *    standing in front of it asks. Being in the living room is the proof; there is no account and no password.
 *    The number is good once, for ten minutes, and is void after five wrong tries. It is a thing a person copies
 *    by hand, so it stays on the picture until it is used or void, it is said twice with nothing else around it,
 *    and "say it again" gives the same one — the first person to try could do none of that (2026-12-02).
 *  - **One thing can be done.** The button puts the set back where television comes from. A paired phone cannot
 *    change a channel, open an application, set a volume or type a sentence.
 *  - **Said in the room.** When a phone presses the button, the box says so aloud, with the name the phone gave.
 *    Nobody's television is moved in silence.
 *  - **Not what they are watching.** The page says "an app", never which. Whether a parent is inside YouTube or
 *    something else is theirs. Nothing from the microphone is offered here at all.
 *
 * What it does not have: TLS. On the home network the token crosses in the clear, as everything this box says to
 * the set does. That is a limit of the step, written here so nobody mistakes it for a decision.
 */
import { createHash, randomBytes, randomInt } from "node:crypto";
import { chmod, mkdir, readFile, writeFile } from "node:fs/promises";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { dirname, join } from "node:path";
import { W, type Agent } from "@hearthkit/core";
import { configPath } from "./config.js";
import { FAMILY_PAGE } from "./family-page.js";
import type { ReplyLanguage } from "./say-outcome.js";
import { normal, QUIET_BELOW, type WatchAnswer } from "./watch-tv.js";

export const FAMILY_PORT = 8421;
export const CODE_MINUTES = 10;
export const CODE_TRIES = 5;
const KEPT_EVENTS = 20;

// --- who is let in ------------------------------------------------------------------------------------------

export interface FamilyMember { name: string; hash: string; pairedAt: string }
/** Something that happened to the television that the family page shows: who asked (`null`: someone at home), and what the box answered. */
export interface FamilyEvent { at: string; by: string | null; text: string }
interface FamilyFile { members: FamilyMember[]; events: FamilyEvent[] }

export interface FamilyStore { load(): Promise<unknown>; save(file: FamilyFile): Promise<void> }

/** Beside the config, and not in it: a paired phone must not be able to change what the box drives, and a re-run of setup must not unpair anyone. */
export function familyPath(env: Record<string, string | undefined> = process.env): string {
  return join(dirname(configPath(env)), "family.json");
}

/** Mode 0600. What is kept is a hash of each phone's token — the token itself is only ever on the phone. */
export function fileFamilyStore(path = familyPath()): FamilyStore {
  return {
    load: async () => { try { return JSON.parse(await readFile(path, "utf8")) as unknown; } catch { return undefined; } },
    save: async (file) => {
      await mkdir(dirname(path), { recursive: true });
      await writeFile(path, JSON.stringify(file, null, 2) + "\n", { encoding: "utf8", mode: 0o600 });
      await chmod(path, 0o600).catch(() => {});
    },
  };
}

export type PairRefusal = "no-code" | "expired" | "wrong" | "locked" | "name";

export interface Family {
  /** A new number, replacing any that was waiting. */
  begin(): { code: string; minutes: number };
  /** The number that is waiting, if one still is, and the whole minutes it has left. */
  waiting(): { code: string; minutes: number } | undefined;
  pair(code: string, name: string): Promise<{ token: string; name: string } | { refused: PairRefusal }>;
  member(token: string | undefined): Promise<FamilyMember | undefined>;
  /** Unpair the phone that holds this token. */
  forget(token: string | undefined): Promise<boolean>;
  /** Unpair every phone. How many there were. */
  forgetAll(): Promise<number>;
  note(event: { by: string | null; text: string }): Promise<void>;
  events(): Promise<FamilyEvent[]>;
}

const hashOf = (token: string): string => createHash("sha256").update(token).digest("hex");

/** A name is said aloud in someone's living room and shown on their set. It is short, one line, and has no punctuation to speak. */
export function cleanName(name: unknown): string | undefined {
  if (typeof name !== "string") return undefined;
  const clean = name.normalize("NFKC").replace(/[^\p{L}\p{N} ]/gu, "").replace(/\s+/g, " ").trim();
  return clean.length >= 1 && clean.length <= 20 ? clean : undefined;
}

export function createFamily(o: {
  store: FamilyStore;
  now?: () => number;
  /** Substituted in tests. */
  code?: () => string;
  token?: () => string;
  /** A phone was let in. The room is told (main.ts): who may look at this television is not changed in silence either. */
  onPaired?: (member: FamilyMember) => void;
  /** The number that was waiting is no longer good — used, replaced by nothing, or everyone was let go. */
  onNumberGone?: () => void;
}): Family {
  const now = o.now ?? Date.now;
  const newCode = o.code ?? (() => String(randomInt(0, 1_000_000)).padStart(6, "0"));
  const newToken = o.token ?? (() => randomBytes(32).toString("hex"));
  let waiting: { code: string; until: number; wrong: number } | undefined;
  let file: FamilyFile | undefined;
  const open = async (): Promise<FamilyFile> => {
    if (!file) {
      const read = await o.store.load() as Partial<FamilyFile> | undefined;
      file = {
        members: Array.isArray(read?.members) ? read.members.filter((m) => m && typeof m.hash === "string" && typeof m.name === "string") : [],
        events: Array.isArray(read?.events) ? read.events.filter((e) => e && typeof e.text === "string" && typeof e.at === "string") : [],
      };
    }
    return file;
  };
  return {
    begin() {
      waiting = { code: newCode(), until: now() + CODE_MINUTES * 60_000, wrong: 0 };
      return { code: waiting.code, minutes: CODE_MINUTES };
    },
    waiting() {
      if (!waiting || now() > waiting.until || waiting.wrong >= CODE_TRIES) return undefined;
      return { code: waiting.code, minutes: Math.max(1, Math.ceil((waiting.until - now()) / 60_000)) };
    },
    async pair(code, name) {
      if (!waiting) return { refused: "no-code" };
      if (now() > waiting.until) { waiting = undefined; o.onNumberGone?.(); return { refused: "expired" }; }
      if (waiting.wrong >= CODE_TRIES) return { refused: "locked" };
      if (String(code).replace(/\D/g, "") !== waiting.code) {
        waiting.wrong++;
        if (waiting.wrong >= CODE_TRIES) o.onNumberGone?.();
        return { refused: waiting.wrong >= CODE_TRIES ? "locked" : "wrong" };
      }
      const who = cleanName(name);
      if (!who) return { refused: "name" };   // the number stands: a name that will not do is not a wrong guess
      waiting = undefined;                     // good once
      const token = newToken();
      const f = await open();
      const member = { name: who, hash: hashOf(token), pairedAt: new Date(now()).toISOString() };
      f.members.push(member);
      await o.store.save(f);
      o.onNumberGone?.();
      o.onPaired?.(member);
      return { token, name: who };
    },
    async member(token) {
      if (!token) return undefined;
      const hash = hashOf(token);
      return (await open()).members.find((m) => m.hash === hash);
    },
    async forget(token) {
      if (!token) return false;
      const f = await open();
      const hash = hashOf(token);
      const kept = f.members.filter((m) => m.hash !== hash);
      if (kept.length === f.members.length) return false;
      f.members = kept;
      await o.store.save(f);
      return true;
    },
    async forgetAll() {
      const f = await open();
      const n = f.members.length;
      if (waiting) o.onNumberGone?.();
      waiting = undefined;
      if (n) { f.members = []; await o.store.save(f); }
      return n;
    },
    async note(event) {
      const f = await open();
      f.events = [{ at: new Date(now()).toISOString(), ...event }, ...f.events].slice(0, KEPT_EVENTS);
      await o.store.save(f).catch(() => {});   // a record that could not be written does not undo what was done
    },
    async events() { return [...(await open()).events]; },
  };
}

// --- the sentences said in the room ---------------------------------------------------------------------------

const PAIR: RegExp[] = [
  /^(?:我)?(?:想要|想|要)?(?:幫我)?(?:配對|連結|连结|連接|连接|加入|新增)(?:一支|一個|一个|新的)?(?:手機|手机)$/,
  /^(?:手機|手机)(?:要)?(?:配對|配对)$/,
  /^(?:please )?(?:pair|add|connect) (?:a |my |another |a new )?phone$/,
];
const FORGET: RegExp[] = [
  /^(?:請|请)?(?:取消|刪除|删除|移除|忘記|忘记)(?:所有|全部)?(?:的)?(?:手機|手机)(?:的)?(?:配對|配对)?$/,
  /^(?:please )?(?:forget|remove|unpair) (?:all |every |all the )?phones?$/,
];
/** Asking for the number again, in words that name it. */
const AGAIN: RegExp[] = [
  /^(?:請|请)?(?:再說一次|再说一次|再講一次|再讲一次|再念一次|再唸一次)(?:配對|配对)?(?:號碼|号码)$/,
  /^(?:配對|配对)?(?:號碼|号码)(?:請|请)?(?:再說一次|再说一次|再講一次|再讲一次|再念一次|再唸一次|是多少|是幾號|是几号|幾號|几号)$/,
  /^(?:please )?(?:say|read|tell me) (?:the |that )?(?:pairing )?number again(?: please)?$/,
  /^what(?:'s| is| was) the (?:pairing )?number$/,
];
/** The same, in the words people actually use — which mean the number only while one is waiting. */
const AGAIN_BARE: RegExp[] = [
  /^(?:請|请)?(?:再說一次|再说一次|再講一次|再讲一次|再念一次|再唸一次|再一次|太快了|我沒聽到|我没听到|我沒聽清楚|我没听清楚|沒聽清楚|没听清楚|多少)$/,
  /^(?:please )?(?:say (?:it|that) again|again|repeat(?: that| it)?|once more|too fast|i (?:didn't|did not) (?:catch|hear|get) (?:that|it))(?: please)?$/,
];

/** `again` only when the sentence names the number, or (`numberWaiting`) when one is waiting to be typed in. */
export function phoneAsked(text: string, numberWaiting = false): "pair" | "forget" | "again" | undefined {
  const said = normal(text);
  if (PAIR.some((p) => p.test(said))) return "pair";
  if (FORGET.some((p) => p.test(said))) return "forget";
  if (AGAIN.some((p) => p.test(said)) || (numberWaiting && AGAIN_BARE.some((p) => p.test(said)))) return "again";
  return undefined;
}

/** A number to be typed in: what it is, how long it is good for, where it is typed, and whether a screen is holding it up. */
export interface PairingNumber { code: string; minutes: number; address?: string; onScreen?: boolean }

/** What the turn needs of the family page: a number to say, and a way to let everyone go. `begin` answers nothing when the page is not being served. */
export interface Phones {
  begin(): PairingNumber | undefined;
  /** The number already waiting, to be said again — the same one. Nothing when none is. */
  again(): PairingNumber | undefined;
  forgetAll(): Promise<number>;
}

/** The line a screen holds up while the number is good: the number in two groups, and where to type it. */
export function pairingNotice(n: PairingNumber, language: ReplyLanguage): string {
  const grouped = `${n.code.slice(0, 3)} ${n.code.slice(3)}`;
  return language === "zh"
    ? `手機配對號碼　${grouped}${n.address ? `　　手機打開 ${n.address}` : ""}`
    : `Phone pairing number  ${grouped}${n.address ? `    on the phone, open ${n.address}` : ""}`;
}

/** What is said in the room when a phone has been let in. */
export function sayPaired(name: string, language: ReplyLanguage): string {
  return language === "zh" ? `${name}的手機配對好了。` : `${name}'s phone is paired.`;
}

/**
 * The number, as a sentence to read and as a sentence to hear. They are not the same sentence. Read, it carries the
 * address. Heard, an address is twenty seconds of syllables with the number lost in the middle (it was, on the
 * first try: 26 s, 2026-12-02) — so aloud it is the six digits, a pause between each, twice, and where to look.
 * The address is spoken only when there is no screen to hold it.
 */
function sayNumber(n: PairingNumber, language: ReplyLanguage, again: boolean): { text: string; spoken: string } {
  const zh = language === "zh";
  const spaced = n.code.split("").join(" ");
  const slow = n.code.split("").join(zh ? "、" : ", ");
  const text = zh
    ? `配對號碼是 ${spaced}。${n.address ? `請讓手機連上家裡的 Wi-Fi，打開 ${n.address} ，` : "請在手機上打開家人頁面，"}輸入這個號碼。號碼 ${n.minutes} 分鐘內有效，只能用一次。${n.onScreen ? "號碼會留在電視上。" : ""}`
    : `The pairing number is ${spaced}. ${n.address ? `With the phone on the home Wi-Fi, open ${n.address} and` : "Open the family page on the phone and"} enter it. It works once, for ${n.minutes} minutes.${n.onScreen ? " It stays on the television." : ""}`;
  const where = n.onScreen
    ? (zh ? "號碼和網址都留在電視上，慢慢打。" : "The number and the address stay on the television. Take your time.")
    : n.address
      ? (zh ? `請在手機上打開 ${n.address} 。沒聽清楚可以說「再說一次」。` : `On the phone, open ${n.address}. Say "say it again" if you missed it.`)
      : (zh ? "沒聽清楚可以說「再說一次」。" : "Say \"say it again\" if you missed it.");
  const spoken = zh
    ? `${again ? "" : "配對號碼是："}${slow}。再一次：${slow}。${where}`
    : `${again ? "" : "The pairing number is: "}${slow}. Once more: ${slow}. ${where}`;
  return { text, spoken };
}

/** "Pair a phone", "say the number again", "forget all phones" — said at the box. Anything else is not this file's. */
export async function answerPhones(text: string, phones: Phones, language: ReplyLanguage): Promise<(WatchAnswer & { spoken?: string }) | undefined> {
  const waiting = phones.again();
  const asked = phoneAsked(text, waiting !== undefined);
  if (!asked) return undefined;
  const say = (z: string, e: string): string => (language === "zh" ? z : e);
  if (asked === "forget") {
    const n = await phones.forgetAll();
    return {
      text: n ? say(`已經取消 ${n} 支手機的配對。它們現在不能再看電視的狀態，也不能按修好。`, `${n === 1 ? "One phone is" : `${n} phones are`} unpaired. ${n === 1 ? "It" : "They"} can no longer see the television or press the button.`)
        : say("目前沒有配對的手機。", "No phone is paired."),
      retry: false, record: [`family page: ${n} phone${n === 1 ? "" : "s"} unpaired`],
    };
  }
  if (asked === "again") {
    if (!waiting) {
      return { text: say("現在沒有在等配對的號碼。要配對手機，請說「配對手機」。", "No pairing number is waiting. To pair a phone, say \"pair a phone\"."), retry: false, record: [] };
    }
    // The same number: a new one each time would void the one somebody is half-way through typing.
    return { ...sayNumber(waiting, language, true), retry: false, record: [`family page: the pairing number was said again, ${waiting.minutes} minute${waiting.minutes === 1 ? "" : "s"} left`] };
  }
  const begun = phones.begin();
  if (!begun) {
    return {
      text: say("家人頁面還沒有打開，所以現在不能配對手機。請用 --family-page 重新執行 hearth setup。",
        "The family page is not switched on, so no phone can be paired. Run hearth setup again with --family-page."),
      retry: false, record: [],
    };
  }
  // The number is not in the record: the record is kept, and the number is a key.
  return { ...sayNumber(begun, language, false), retry: false, record: [`family page: a pairing number was given, good for ${begun.minutes} minutes`] };
}

// --- what the page is told about the set ------------------------------------------------------------------------

export interface FamilyState {
  at: string;
  power?: "on" | "standby";
  /** `television`: on the input the household watches; `input`: on another one; `app`: inside an application — never which. */
  showing?: "television" | "input" | "app";
  /** The input, when it is one. An application has no name here. */
  input?: string;
  muted?: boolean;
  volume?: number;
  signal?: boolean;
  watchSource?: string;
  /** `true`: as far as could be read, television is on and can be seen and heard. `false`: something read says otherwise. Absent: not enough was read to say. */
  ok?: boolean;
  /** Whether the button has anything to do it with. */
  canFix: boolean;
  sentence: string;
}

const inputName = (source: string): string => (/^hdmi\d$/i.test(source) ? source.replace(/^hdmi(\d)$/i, "HDMI $1") : source.toUpperCase());
const isInput = (v: unknown): v is string => typeof v === "string" && /^(?:hdmi\d|tv|av|component)$/.test(v);

/** One read, and its value only if the set answered this time. What the box believed a moment ago is not a reading. */
async function readNow(agent: Agent, capability: string, path: string): Promise<unknown> {
  let answered = false;
  const off = agent.events.on("tool:result", ({ result }) => {
    const r = result as { ok?: unknown; error?: unknown } | null | undefined;
    answered = r !== null && typeof r === "object" && r.ok !== false && r.error === undefined;
  });
  try { await agent.observe(capability); } catch { answered = false; } finally { off(); }
  return answered ? agent.world.get(path)?.value : undefined;
}

export async function readFamilyState(
  agent: Agent,
  home: { watchSource?: string | undefined; hasSignal?: (() => Promise<boolean | undefined>) | undefined; now?: () => number },
  language: ReplyLanguage,
): Promise<FamilyState> {
  const power = await readNow(agent, "tv.power.status", W.device("tv", "power"));
  const input = await readNow(agent, "tv.input.get_source", W.tvInput);
  const muted = await readNow(agent, "tv.audio.get_mute", W.tvMuted);
  const volume = await readNow(agent, "tv.audio.get_volume", W.tvVolume);
  const onInput = isInput(input);
  // Whether a picture is coming in is a question about an input. Inside an application it is not asked.
  let signal: boolean | undefined;
  if (onInput && power !== "standby" && home.hasSignal) { try { signal = await home.hasSignal(); } catch { signal = undefined; } }

  const say = (z: string, e: string): string => (language === "zh" ? z : e);
  const source = home.watchSource;
  const state: FamilyState = {
    at: new Date((home.now ?? Date.now)()).toISOString(),
    ...(power === "on" || power === "standby" ? { power } : {}),
    ...(input === undefined ? {} : onInput ? { showing: source && input === source ? "television" as const : "input" as const, input } : { showing: "app" as const }),
    ...(typeof muted === "boolean" ? { muted } : {}),
    ...(typeof volume === "number" ? { volume } : {}),
    ...(signal !== undefined ? { signal } : {}),
    ...(source ? { watchSource: source } : {}),
    canFix: Boolean(source),
    sentence: "",
  };

  if (state.power === undefined && state.showing === undefined && state.muted === undefined && state.volume === undefined) {
    state.sentence = say("現在讀不到電視。可能是電視的網路斷了，或是它的插頭被拔掉了。", "The television can't be read right now. Its network may be down, or it may be unplugged.");
    return state;
  }
  if (state.power === "standby") {
    state.sentence = say("電視現在是關著的。", "The television is off.");
    return state;
  }
  const where = source ? inputName(source) : undefined;
  const wrong: string[] = [];
  if (state.showing === "app") wrong.push(where ? say(`電視現在在應用程式的畫面，不是看電視的 ${where}。`, `The television is in an app, not on ${where} where television comes in.`) : say("電視現在在應用程式的畫面。", "The television is in an app."));
  else if (state.showing === "input" && where) wrong.push(say(`電視現在在 ${inputName(state.input!)}，不是看電視的 ${where}。`, `The television is on ${inputName(state.input!)}, not on ${where} where television comes in.`));
  if (state.muted === true) wrong.push(say("電視是靜音。", "It is muted."));
  if (state.volume !== undefined && state.volume < QUIET_BELOW) wrong.push(say(`音量只有 ${state.volume}。`, `The volume is at ${state.volume}.`));
  if (state.showing === "television" && state.signal === false) wrong.push(say(`${where} 沒有畫面進來，可能是機上盒沒有開。這個從這裡修不了，要請家裡的人看看機上盒的燈有沒有亮。`, `Nothing is coming in on ${where} — the set-top box may be off. That can't be fixed from here; someone at home has to look at whether its light is on.`));

  if (!source) {
    const read = [
      state.showing === "input" ? say(`在 ${inputName(state.input!)}`, `on ${inputName(state.input!)}`) : state.showing === "app" ? say("在應用程式的畫面", "in an app") : undefined,
      state.muted === true ? say("靜音", "muted") : state.muted === false ? say("沒有靜音", "not muted") : undefined,
      state.volume !== undefined ? say(`音量 ${state.volume}`, `volume ${state.volume}`) : undefined,
    ].filter(Boolean).join(say("、", ", "));
    state.sentence = say(`電視開著${read ? `：${read}` : ""}。還沒有人告訴 Hearth 這個家看電視是哪個畫面，所以它不知道這樣對不對，也沒辦法從這裡修。請在家裡把電視轉到平常看的畫面，對 Hearth 說「記住這是看電視的地方」。`,
      `The television is on${read ? `: ${read}` : ""}. Nobody has told Hearth which picture is television in this house, so it can't say whether that is right, or fix it from here. At home, put the set on the picture you normally watch and tell Hearth "remember this is where we watch TV".`);
    return state;
  }
  if (wrong.length) {
    state.ok = false;
    state.sentence = wrong.join(language === "zh" ? "" : " ");
    return state;
  }
  // Nothing read says otherwise. "Looks right" is claimed only when the three things it rests on were all read.
  if (state.showing === "television" && state.muted === false && state.volume !== undefined) {
    state.ok = true;
    state.sentence = say(`電視看起來正常：開在 ${where}、沒有靜音、音量 ${state.volume}${state.signal === true ? "、有畫面進來" : ""}。`,
      `The television looks right: on ${where}, not muted, volume ${state.volume}${state.signal === true ? ", a picture coming in" : ""}.`);
    return state;
  }
  const got = [
    state.showing === "television" ? say(`開在 ${where}`, `on ${where}`) : undefined,
    state.muted === false ? say("沒有靜音", "not muted") : undefined,
    state.volume !== undefined ? say(`音量 ${state.volume}`, `volume ${state.volume}`) : undefined,
  ].filter(Boolean).join(say("、", ", "));
  state.sentence = say(`只讀到一部分${got ? `：${got}` : ""}。其他的現在讀不到。`, `Only part of it could be read${got ? `: ${got}` : ""}. The rest can't be read right now.`);
  return state;
}

/** What is said in the living room when a phone presses the button: who, that it was a phone, and then what the box did. */
export function sayRemoteFix(name: string, answer: string, language: ReplyLanguage): string {
  return language === "zh"
    ? `${name}從手機按了「把電視修好」。${answer}`
    : `${name} pressed "fix the television" on a phone. ${answer}`;
}

// --- the page ---------------------------------------------------------------------------------------------------

export interface FamilyServerOptions {
  family: Family;
  state(): Promise<FamilyState>;
  /** Put the set back, say so in the room, and answer with the sentence. */
  fix(member: FamilyMember): Promise<{ text: string }>;
  /** A state this fresh is served again without asking the set; default 3 s. Several phones open is still one set. */
  freshMs?: number;
  now?: () => number;
}

export interface FamilyServer {
  listen(port: number, host?: string): Promise<number>;
  close(): Promise<void>;
}

const MAX_BODY = 2_048;

export function createFamilyServer(o: FamilyServerOptions): FamilyServer {
  const now = o.now ?? Date.now;
  const freshMs = o.freshMs ?? 3_000;
  let last: { at: number; state: FamilyState } | undefined;
  let reading: Promise<FamilyState> | undefined;
  let fixing = false;
  const state = (): Promise<FamilyState> => {
    if (last && now() - last.at < freshMs) return Promise.resolve(last.state);
    reading ??= o.state().then((s) => { last = { at: now(), state: s }; return s; }).finally(() => { reading = undefined; });
    return reading;
  };
  const send = (res: ServerResponse, status: number, body: unknown): void => {
    const text = JSON.stringify(body);
    res.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", "content-length": Buffer.byteLength(text) });
    res.end(text);
  };
  const body = (req: IncomingMessage): Promise<Record<string, unknown>> => new Promise((resolve) => {
    let size = 0; const parts: Buffer[] = [];
    req.on("data", (c: Buffer) => { size += c.length; if (size <= MAX_BODY) parts.push(c); });
    req.on("end", () => {
      if (size > MAX_BODY) return resolve({});
      try { const v: unknown = JSON.parse(Buffer.concat(parts).toString("utf8") || "{}"); resolve(v && typeof v === "object" ? v as Record<string, unknown> : {}); } catch { resolve({}); }
    });
    req.on("error", () => resolve({}));
  });
  // The token travels in a header the page sets itself and is kept in the page's own storage, so a page from
  // somewhere else that reaches this port cannot carry it.
  const tokenOf = (req: IncomingMessage): string | undefined => /^Bearer ([0-9a-f]{16,128})$/.exec(req.headers.authorization ?? "")?.[1];
  const who = (req: IncomingMessage): Promise<FamilyMember | undefined> => o.family.member(tokenOf(req));

  const server = createServer((req, res) => {
    void (async () => {
      const path = (req.url ?? "/").split("?")[0];
      if (req.method === "GET" && (path === "/" || path === "/index.html")) {
        res.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "x-content-type-options": "nosniff", "referrer-policy": "no-referrer", "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'self'; base-uri 'none'; form-action 'none'" });
        return res.end(FAMILY_PAGE);
      }
      if (req.method === "POST" && path === "/api/pair") {
        const b = await body(req);
        const paired = await o.family.pair(String(b.code ?? ""), String(b.name ?? ""));
        return "refused" in paired ? send(res, 403, paired) : send(res, 200, paired);
      }
      if (req.method === "POST" && path === "/api/leave") {
        return send(res, 200, { left: await o.family.forget(tokenOf(req)) });
      }
      if (path === "/api/state" || path === "/api/fix") {
        const member = await who(req);
        if (!member) return send(res, 401, { error: "not paired" });
        if (req.method === "GET" && path === "/api/state") {
          return send(res, 200, { you: member.name, state: await state(), events: await o.family.events(), fixing });
        }
        if (req.method === "POST" && path === "/api/fix") {
          if (fixing) return send(res, 409, { error: "busy" });
          fixing = true;
          try {
            const done = await o.fix(member);
            last = undefined;   // whatever was read before the button is the past
            return send(res, 200, { text: done.text, state: await state(), events: await o.family.events() });
          } finally { fixing = false; }
        }
      }
      return send(res, 404, { error: "not found" });
    })().catch((err: unknown) => { if (!res.headersSent) send(res, 500, { error: err instanceof Error ? err.message : String(err) }); else res.end(); });
  });

  return {
    listen: (port, host = "0.0.0.0") => new Promise((resolve, reject) => {
      server.once("error", reject);
      server.listen(port, host, () => {
        server.off("error", reject);
        const a = server.address();
        resolve(typeof a === "object" && a ? a.port : port);
      });
    }),
    close: () => new Promise((resolve) => { server.close(() => resolve()); server.closeAllConnections?.(); }),
  };
}
