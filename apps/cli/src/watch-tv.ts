/**
 * "I want to watch TV" and "the TV isn't working" — the sentences of someone for whom the television has stopped
 * being a television.
 *
 * The product this is for (decided 2026-12-02): a box bought for a parent. What goes wrong in that living room is
 * rarely a fault. A wrong key leaves the set on an input with nothing on it, or inside an application, or muted, or
 * at volume 0, and the person in front of it sees a black or silent screen and cannot name what happened. They do
 * not say "switch to HDMI 1"; they say 「電視不能看了」. Nothing in the skills took those words.
 *
 * So the household says once where television comes from (`watchSource`: the input the set-top box is on), and
 * either sentence means the same thing here: put the set back there, awake and audible, and say in plain words
 * what was wrong. It is one goal handed to the agent — power, input, mute — so each step is planned, sent and read
 * back like any other, and the reply is built from what those steps and reads actually were:
 *
 *  - what was off is said from the steps that had to be taken ("it was on HDMI 4; it is back on HDMI 1");
 *  - a step that failed or could not be confirmed is said as that, in the usual words — never smoothed over;
 *  - where the set can tell (`hasSignal`), an input that is right and carries no picture is said to be that, with
 *    the one thing a person can do about it: look at the box;
 *  - when nothing was wrong as far as the box can read, it says exactly what it read and no more.
 *
 * What it cannot see it does not claim: a set-top box that is on and showing its own error page has a signal.
 */
import { offersRetry, outcomeLines, W, type Agent, type PlanOutcome, type StatePredicate } from "@hearthkit/core";
import { NO_SIGNAL_RECORD, pictureArrived, type PictureRead } from "./input-signal.js";
import { sayOutcome, type ReplyLanguage } from "./say-outcome.js";
import { withoutWakeResidue } from "./status-question.js";

/** Below this the set is as good as muted; it is raised to `WATCH_VOLUME`. */
export const QUIET_BELOW = 5;
export const WATCH_VOLUME = 15;
/** How long after a "muted" read it is asked again before being believed. */
export const MUTE_CONFIRM_MS = 1_500;

const WATCH: RegExp[] = [
  /^(?:我)?(?:想要|想|要)?看(?:電視|电视|第四台|有線電視|有线电视|機上盒|机顶盒|mod)$/,
  /^(?:切|轉|转|跳|回)(?:回|到|去)*(?:電視|电视|第四台|機上盒|机顶盒)$/,
  /^(?:i (?:want|would like|'d like) to |let me |please )?watch (?:the |some )?(?:tv|television|telly)(?: please)?$/,
  /^(?:go )?back to (?:the )?(?:tv|television)$/,
];
const BROKEN: RegExp[] = [
  /^(?:電視|电视)(?:又|怎麼|怎么|好像)*(?:不能看|壞|坏|壞掉|坏掉|怎麼|怎么|沒有?畫面|没有?画面|沒有?聲音|没有?声音|黑黑的|黑掉|沒反應|没反应|怪怪的|不見|不见|看不到)(?:了|啦|耶|啊)*$/,
  /^(?:怎麼|怎么|為什麼|为什么)?(?:都)?(?:沒有?|没有?)(?:畫面|画面|聲音|声音)(?:了|啦|耶|啊)*$/,
  /^(?:看不到|不能看)(?:電視|电视)(?:了|啦)*$/,
  /^(?:the )?(?:tv|television|telly) (?:is |isn't |is not |has |'s )?(?:not working|working|broken|black|blank|gone black|gone blank|stopped working)$/,
  /^(?:there(?:'s| is) )?no (?:picture|sound)(?: on the (?:tv|television))?$/,
  /^(?:what(?:'s| is) wrong with|fix) the (?:tv|television)$/,
];

/** `watch`: asked to watch; `broken`: said it is not working. Either way the whole utterance, and nothing longer. */
export const normal = (text: string): string =>
  withoutWakeResidue(text.toLowerCase().replace(/[’`]/g, "'").replace(/[?？!！。.,，、「」"]/g, " ").replace(/\s+/g, " ").trim()).replace(/ (?=[一-鿿])|(?<=[一-鿿]) /g, "");

export function watchAsked(text: string): "watch" | "broken" | undefined {
  const said = normal(text);
  if (WATCH.some((p) => p.test(said))) return "watch";
  if (BROKEN.some((p) => p.test(said))) return "broken";
  return undefined;
}

const REMEMBER: RegExp[] = [
  /^(?:請|请)?(?:幫我|帮我)?(?:記住|记住|記得|记得)(?:現在|现在)?(?:這裡|这里|這邊|这边|這個|这个|這)?(?:就)?是(?:我們|我们)?看(?:電視|电视|第四台)的(?:地方|畫面|画面|輸入|输入)?$/,
  /^(?:以後|以后)?看(?:電視|电视|第四台)(?:就)?(?:是|用|在)(?:這裡|这里|這邊|这边|這個|这个)$/,
  /^(?:please )?remember (?:that )?this is (?:where|how) (?:we|i|they) watch (?:the )?(?:tv|television)$/,
  /^(?:please )?remember this (?:input )?(?:is|as|for) (?:the )?(?:tv|television)(?: input)?$/,
  /^this is (?:the )?(?:tv|television) input$/,
];

/** "Remember this is where we watch TV": said once, by whoever sets the box up, with the set showing television. */
export function rememberAsked(text: string): boolean {
  return REMEMBER.some((p) => p.test(normal(text)));
}

/**
 * Learn where television comes from by looking at the set, not by asking for a port name.
 *
 * The person setting this up — a grown child, in an afternoon at their parents' — knows which picture is
 * "television" and may not know it is HDMI 2. So they put the set on it and say so, and the input is read from the
 * set. An application is not an input and a read that did not answer is not a fact; in both cases nothing is
 * remembered and the reply says what to do.
 */
export async function rememberTelevision(
  agent: Agent, remember: (source: string) => Promise<void>, language: ReplyLanguage,
): Promise<WatchAnswer> {
  const say = (z: string, e: string): string => (language === "zh" ? z : e);
  let answered = false;
  const off = agent.events.on("tool:result", ({ result }) => {
    const r = result as { ok?: unknown; error?: unknown } | null | undefined;
    answered = r !== null && typeof r === "object" && r.ok !== false && r.error === undefined;
  });
  try { await agent.observe("tv.input.get_source"); } catch { answered = false; } finally { off(); }
  const source = answered ? agent.world.get(W.tvInput)?.value : undefined;
  if (typeof source !== "string") {
    return { text: say("我現在讀不到電視在哪個輸入，所以沒有記。請等一下再說一次。", "I couldn't read which input the television is on, so I remembered nothing. Ask me again in a moment."), retry: false, record: [] };
  }
  if (!/^(?:hdmi\d|tv|av|component)$/.test(source)) {
    return {
      text: say("電視現在是應用程式的畫面，不是看電視的地方，所以沒有記。請先轉到平常看電視的畫面，再跟我說一次。",
        "The television is showing an app, not television, so I remembered nothing. Put it on the picture you normally watch, then tell me again."),
      retry: false, record: [],
    };
  }
  try { await remember(source); } catch (err) {
    return { text: say("我沒有辦法把它記下來。", "I couldn't save that.") , retry: false, record: [`watch source not saved: ${err instanceof Error ? err.message : String(err)}`] };
  }
  const where = sourceName(source);
  return {
    text: say(`記住了：看電視是 ${where}。以後說「我要看電視」或「電視不能看了」，我就把電視轉回這裡。`,
      `Remembered: television is ${where}. Say "I want to watch TV" or "the TV isn't working" and I'll put the set back here.`),
    retry: false, record: [`watch source = ${source} (read from the set, saved)`],
  };
}

/** Asked to watch, and nobody has said where television comes from: say how to tell it, in one step. */
export function sayNotSetUp(language: ReplyLanguage): string {
  return language === "zh"
    ? "我還不知道這個家的電視節目是從哪裡來的。請先把電視轉到平常看電視的畫面，然後跟我說「記住這是看電視的地方」。"
    : "I don't know yet where television comes from in this house. Put the set on the picture you normally watch, then tell me \"remember this is where we watch TV\".";
}

const sourceName = (source: unknown): string => String(source).replace(/^hdmi(\d)$/i, "HDMI $1");

const NO_SIGNAL_HERE = "the set reports no signal on that input (nothing was switched)";

export interface WatchSetup {
  /** The input television comes from in this household, as the HAL names it: `hdmi1`. */
  source: string;
  picture?: PictureRead;
  /** The wait before a "muted" read is asked again; `MUTE_CONFIRM_MS` unless given. */
  confirmMs?: number;
  sleep?: (ms: number) => Promise<void>;
}

export interface WatchAnswer { text: string; retry: boolean; record: string[] }

/** Put the set back where television comes from, and say what was wrong. */
export async function restoreTelevision(
  agent: Agent, setup: WatchSetup, language: ReplyLanguage, run: { signal?: AbortSignal } = {},
): Promise<WatchAnswer> {
  const zh = language === "zh";
  const say = (z: string, e: string): string => (zh ? z : e);
  const has = (id: string): boolean => agent.capabilities.get(id)?.status === "available";

  // Look first: what is said about "before" comes from these reads, and the plan starts from them.
  for (const id of ["tv.power.status", "tv.input.get_source", "tv.audio.get_mute", "tv.audio.get_volume"]) {
    if (run.signal?.aborted) break;
    try { await agent.observe(id); } catch { /* a read that cannot be made is a thing not known */ }
  }
  const known = (path: string): unknown => agent.world.get(path)?.value;
  // "Muted" is asked twice, so that one wrong read does not unmute a set and tell the person it had been muted.
  // What this does not cover, seen on the first real set (2026-12-02): some seconds after an application was
  // started from an HDMI input the set's mute read true, was still true 1.5 s later, and was false again within
  // half a minute with nothing sent by us. Asked in that window the box unmutes and says "it was muted" — which is
  // what the set said, twice. Why the set says so is not known.
  if (known(W.tvMuted) === true && !run.signal?.aborted) {
    const wait = setup.confirmMs ?? MUTE_CONFIRM_MS;
    if (wait > 0) await (setup.sleep ?? ((ms: number) => new Promise<void>((done) => setTimeout(done, ms))))(wait);
    try { await agent.observe("tv.audio.get_mute"); } catch { /* still not known */ }
  }
  const before = { power: known(W.device("tv", "power")), input: known(W.tvInput), muted: known(W.tvMuted), volume: known(W.tvVolume) };

  const canWake = has("tv.power.on");
  if (before.power === "standby" && !canWake) {
    return {
      text: say("電視是關著的，我這邊沒有辦法幫您打開。請按一下遙控器的電源鍵，再跟我說一次。",
        "The television is off and I can't turn it on from here. Press the power button on the remote, then ask me again."),
      retry: false, record: [],
    };
  }

  const desired: StatePredicate[] = [
    ...(canWake ? [{ path: W.device("tv", "power"), equals: "on" }] : []),
    { path: W.tvInput, equals: setup.source },
    { path: W.tvMuted, equals: false },
  ];
  const outcome = await agent.pursue({ id: "watch_tv", params: { source: setup.source }, desiredState: desired }, run);
  const record = outcomeLines(outcome);
  const took = (capability: string): PlanOutcome["outcomes"][number] | undefined =>
    outcome.outcomes.find((o) => o.step.action.capabilityId === capability && o.status === "verified");
  const clean = !outcome.blocked && outcome.unmet.length === 0 &&
    outcome.outcomes.every((o) => o.status === "verified" || (o.status as string) === "satisfied");

  const where = sourceName(setup.source);
  // Something failed or could not be confirmed. It is said as that — in a sentence a person can use, with the exact
  // record left to the terminal. Anything this has no plain sentence for is said in the words every other turn uses.
  if (!clean) {
    const WHAT: Record<string, [string, string]> = {
      "tv.power.on": ["把電視打開", "turn the television on"],
      "tv.input.switch": [`把電視切回 ${where}`, `put it back on ${where}`],
      "tv.audio.set_mute": ["把聲音打開", "turn the sound back on"],
    };
    const bad = outcome.outcomes.filter((o) => o.status !== "verified" && (o.status as string) !== "satisfied");
    const plain = !outcome.blocked && bad.length > 0 && bad.every((o) => WHAT[o.step.action.capabilityId] && (o.status === "failed" || o.status === "unverified"));
    if (!plain) return { text: sayOutcome(outcome, language), retry: offersRetry(outcome), record };
    const parts = bad.map((o) => {
      const [z, e] = WHAT[o.step.action.capabilityId]!;
      return o.status === "failed"
        ? say(`我想${z}，可是沒有成功。`, `I tried to ${e} and it didn't work.`)
        : say(`我已經請電視${z.replace(/^把電視/, "")}，可是沒有辦法確認有沒有成功。`, `I asked it to ${e} but can't confirm that it did.`);
    });
    const retry = offersRetry(outcome);
    if (retry) parts.push(say("要再試一次嗎？", "Shall I try again?"));
    return { text: parts.join(zh ? "" : " "), retry, record };
  }

  const lines: string[] = [];
  if (took("tv.power.on")) lines.push(say("電視本來是關著的，已經打開了。", "The television was off; it is on now."));
  if (took("tv.input.switch")) {
    const was = before.input === undefined ? undefined : before.input === "app" ? say("應用程式的畫面", "an app") : sourceName(before.input);
    lines.push(was
      ? say(`電視剛才在${/^[A-Za-z]/.test(was) ? ` ${was}` : was}，已經切回 ${where}。`, `It was on ${was}; it is back on ${where}.`)
      : say(`已經切回 ${where}。`, `It is back on ${where}.`));
  }
  // "It was muted" is said only when it was read as muted. A set whose mute could not be read is unmuted to be
  // sure, and that is said as what it is.
  if (took("tv.audio.set_mute")) {
    lines.push(before.muted === true
      ? say("電視本來是靜音，聲音已經打開。", "It was muted; the sound is back on.")
      : say("聲音已經確認是打開的。", "The sound is confirmed on."));
  }

  // Volume 0 is mute by another name. Raised as its own small goal, so it is asked about, sent and read back.
  if (typeof before.volume === "number" && before.volume < QUIET_BELOW && !run.signal?.aborted) {
    const louder = await agent.pursue({ id: "volume_set", params: { level: WATCH_VOLUME }, desiredState: [{ path: W.tvVolume, equals: WATCH_VOLUME }] }, run);
    record.push(...outcomeLines(louder));
    lines.push(louder.outcomes.length > 0 && louder.outcomes.every((o) => o.status === "verified")
      ? say(`音量本來只有 ${before.volume}，已經調到 ${WATCH_VOLUME}。`, `The volume was at ${before.volume}; it is ${WATCH_VOLUME} now.`)
      : say(`音量只有 ${before.volume}，我沒能把它調大。`, `The volume is at ${before.volume} and I couldn't raise it.`));
  }

  // The input is right. Whether anything is coming in on it is the set's to say, where it can.
  const picture = setup.picture && !run.signal?.aborted
    ? await pictureArrived(took("tv.input.switch") ? setup.picture : { ...setup.picture, settleMs: 0, lockMs: 0 })
    : undefined;
  const moved = took("tv.input.switch") !== undefined || took("tv.power.on") !== undefined;
  if (picture === false) {
    record.push(moved ? NO_SIGNAL_RECORD : NO_SIGNAL_HERE);
    lines.push(lines.length
      ? say(`不過 ${where} 現在沒有畫面進來，可能是機上盒沒有開。請看看機上盒的燈有沒有亮。`,
        `But nothing is coming in on ${where} — the set-top box may be off. Have a look at whether its light is on.`)
      : say(`電視開在 ${where}，這邊沒有錯，可是 ${where} 現在沒有畫面進來，可能是機上盒沒有開。請看看機上盒的燈有沒有亮。`,
        `The television is on ${where}, which is right, but nothing is coming in there — the set-top box may be off. Have a look at whether its light is on.`));
    return { text: lines.join(zh ? "" : " "), retry: false, record };
  }

  if (lines.length === 0) {
    // Nothing had to be done. Say what was read, and only that.
    const facts = zh
      ? [before.power === "on" ? "開著" : undefined, `在 ${where}`, "沒有靜音", typeof before.volume === "number" ? `音量 ${before.volume}` : undefined, picture === true ? "有畫面進來" : undefined]
      : [before.power === "on" ? "it is on" : undefined, `on ${where}`, "not muted", typeof before.volume === "number" ? `volume ${before.volume}` : undefined, picture === true ? "a picture is coming in" : undefined];
    const read = facts.filter(Boolean).join(zh ? "、" : ", ");
    return {
      text: say(`我這邊看起來電視沒有問題：${read}。如果還是看不到，請看看機上盒。`,
        `From here the television looks right: ${read}. If you still can't see it, have a look at the set-top box.`),
      retry: false, record,
    };
  }
  // "Now there is a picture" is only news when the picture was what changed.
  if (picture === true && moved) lines.push(say("現在有畫面了。", "A picture is coming in now."));
  return { text: lines.join(zh ? "" : " "), retry: false, record };
}
