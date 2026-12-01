/**
 * "What's the volume?" answered by reading it.
 *
 * A question about the set's state used to be conversation: it went to the model, which called `get_volume` and
 * wrote a sentence around the number. With ModelPilot that is a planner round-trip and a chat round-trip for a fact
 * one read away; without ModelPilot it was not answered at all, by a box that could read the answer (found on the
 * simulated television, 2026-12-01 — two of the ten benchmark commands are this question).
 *
 * So the three questions a person actually asks a television — how loud, is it muted, which input — are recognised
 * here and answered from a read made now. Only a whole utterance that is one of these questions is taken: "what's
 * the volume on that new album" is not, and goes where it always went. And only a reading taken for this question is
 * said: if the set cannot be read just now the answer is that it could not be read — never a number remembered from
 * earlier said as if it were the set's, and not a hand-off to a model that would be making the same failed read.
 */
import type { Agent } from "@hearthkit/core";
import type { ReplyLanguage } from "./say-outcome.js";

export type StatusAsked = "volume" | "mute" | "input";

const QUESTIONS: Array<[StatusAsked, RegExp]> = [
  ["volume", /^(?:what(?:'s| is)|tell me) (?:the )?(?:current |tv |television )?volume(?: level)?(?: now| right now| at| set to)?$/],
  ["volume", /^what volume is (?:it|the tv|the television)(?: on| at)?(?: now| right now)?$/],
  ["volume", /^how loud is (?:it|the tv|the television)(?: now| right now)?$/],
  ["volume", /^(?:現在|现在|目前)?(?:的)?(?:電視|电视)?(?:的)?(?:音量|聲音|声音)(?:現在|现在|目前)?(?:是|有)?(?:多少|幾|几|多大)(?:呢|啊)?$/],
  ["mute", /^is (?:it|the tv|the television|the sound|the volume) (?:muted|on mute)(?: now| right now)?$/],
  ["mute", /^(?:現在|现在|目前)?(?:電視|电视)?(?:有沒有|有没有|是不是|有)(?:靜音|静音)(?:嗎|吗|呢)?$/],
  ["input", /^(?:what|which) (?:input|source|hdmi)(?: port)? (?:is (?:it|the tv|the television) on|am i on)(?: now| right now)?$/],
  ["input", /^what(?:'s| is) the (?:current )?(?:input|source)$/],
  ["input", /^(?:現在|现在|目前)?(?:電視|电视)?(?:是)?(?:在)?(?:哪個|哪个|哪一個|哪一个|什麼|什么)(?:輸入源|输入源|輸入|输入|訊號源|信号源|訊號|信号|hdmi)(?:呢|啊)?$/],
];

/** Which of the three questions this whole utterance is, if it is one. */
export function statusAsked(text: string): StatusAsked | undefined {
  const said = text.toLowerCase().replace(/[’`]/g, "'").replace(/[?？!！。.,，、]/g, " ").replace(/\s+/g, " ").trim();
  // What is left of the wake word. The detector hands over audio from a little before it fired, so the recogniser
  // often hears the tail of the word again: 「小爐小爐，現在音量多少」 arrived as 「小爐現在音量多少?」 on the Pi
  // (2026-12-01) and, being no longer the whole question, went to the model. The built-in words are taken off here;
  // a household with another wake word gets the old behaviour, which is slower and not wrong.
  const bare = withoutWakeResidue(said);
  const packed = /[一-鿿]/.test(bare) ? bare.replace(/\s+/g, "") : bare;
  return QUESTIONS.find(([, pattern]) => pattern.test(packed))?.[0];
}

/** A lower-cased sentence with what is left of the built-in wake words taken off the front. */
export function withoutWakeResidue(said: string): string {
  return said.replace(/^(?:(?:hey |ok |okay )?(?:hearth|heart|小爐|小炉|小盧|小卢|小路)\s*)+/u, "").trim();
}

const READERS: Record<StatusAsked, { capability: string; path: string }> = {
  volume: { capability: "tv.audio.get_volume", path: "tv.volume" },
  mute: { capability: "tv.audio.get_mute", path: "tv.muted" },
  input: { capability: "tv.input.get_source", path: "tv.input" },
};

const UNREAD: Record<StatusAsked, { en: string; zh: string }> = {
  volume: { en: "I couldn't read the volume from the television just now.", zh: "現在讀不到電視的音量。" },
  mute: { en: "I couldn't read whether the television is muted just now.", zh: "現在讀不到電視是否靜音。" },
  input: { en: "I couldn't read which input the television is on just now.", zh: "現在讀不到電視的輸入來源。" },
};

/** Read it and say it — or say that it could not be read. Nothing is said from memory. */
export async function answerStatus(agent: Agent, asked: StatusAsked, language: ReplyLanguage): Promise<string> {
  const reader = READERS[asked];
  // What may be said is what this read brought back. The world also holds numbers from earlier commands, and a read
  // that failed leaves those standing — so whether the read answered is taken from the read itself, not from the
  // world's clock (two facts a millisecond apart cannot be told apart by time).
  let answered = false;
  const off = agent.events.on("tool:result", ({ result }) => {
    const r = result as { ok?: unknown; error?: unknown } | null | undefined;
    answered = r !== null && typeof r === "object" && r.ok !== false && r.error === undefined;
  });
  try { await agent.observe(reader.capability); } finally { off(); }
  const fresh = (path: string): unknown => (answered ? agent.world.get(path)?.value : undefined);
  const value = fresh(reader.path);
  const zh = language === "zh";
  if (value === undefined) return UNREAD[asked][zh ? "zh" : "en"];
  if (asked === "volume") {
    // The volume read answers for mute as well on most sets, and "30" about a muted television is half an answer.
    const muted = fresh("tv.muted") === true;
    return zh ? `現在音量是 ${String(value)}${muted ? "，目前是靜音" : ""}。` : `The volume is ${String(value)}${muted ? ", and it's muted" : ""}.`;
  }
  if (asked === "mute") {
    return value === true ? (zh ? "目前是靜音。" : "It's muted.") : (zh ? "目前沒有靜音。" : "It isn't muted.");
  }
  const source = String(value).replace(/^hdmi(\d)$/i, "HDMI $1");
  return zh ? `現在是 ${source}。` : `It's on ${source}.`;
}
