import { describe, expect, it } from "vitest";
import type { CompletionRequest, CompletionResult, LlmClient } from "@hearthkit/core";
import { createSession, languageOfReply, notCaught, replyInstruction, scriptOf, withReplyLanguage } from "./session.js";

describe("scriptOf", () => {
  it("names the script a transcript is written in", () => {
    expect(scriptOf("volume up")).toBe("latin");
    expect(scriptOf("音量大一點")).toBe("han");
    expect(scriptOf("切到 HDMI 3")).toBe("han");          // Chinese with a Latin word in it is Chinese
    expect(scriptOf("есть")).toBe("cyrillic");
    expect(scriptOf("音量を上げて")).toBe("kana");
    expect(scriptOf("볼륨 올려")).toBe("hangul");
    expect(scriptOf("35.")).toBe("none");
  });
});

describe("a session's language", () => {
  const household = { languages: ["zh", "en"] };

  it("is undecided until something is said, and then is the language of the first sentence", () => {
    const s = createSession(household);
    s.touch("spoken");
    expect(s.language()).toBeUndefined();
    expect(s.heard("volume up")).toBe("ok");
    expect(s.language()).toBe("en");
  });

  it("starts from the wake word, which is heard before anything is recognised", () => {
    const zh = createSession(household);
    zh.touch("spoken"); zh.wake("小爐小爐");
    expect(zh.language()).toBe("zh");
    const en = createSession(household);
    en.touch("spoken"); en.wake("HEARTH");
    expect(en.language()).toBe("en");
  });

  // 2026-11-13: the owner's "yes" came back as a Russian word, and the reply was in Russian.
  it("a transcript in a script the household does not use is a mishearing, and changes nothing", () => {
    const s = createSession(household);
    s.touch("spoken");
    s.heard("switch to HDMI 3");
    expect(s.heard("есть", { language: "ru" })).toBe("foreign");
    expect(s.language()).toBe("en");
  });

  it("a short answer never changes it, in either direction", () => {
    const s = createSession(household);
    s.touch("spoken");
    s.heard("switch to HDMI 3");
    s.heard("好");                                         // answering an English question in Chinese
    expect(s.language()).toBe("en");
    s.heard("不要");
    expect(s.language()).toBe("en");
  });

  it("follows a whole sentence in the household's other language", () => {
    const s = createSession(household);
    s.touch("spoken");
    s.heard("volume up");
    s.heard("把音量調到二十");
    expect(s.language()).toBe("zh");
    s.heard("turn it down");
    expect(s.language()).toBe("en");
  });

  it("takes the recogniser's verdict only between languages the letters cannot tell apart", () => {
    const s = createSession({ languages: ["en", "es"] });
    s.touch("spoken");
    s.heard("sube el volumen", { language: "es" });
    expect(s.language()).toBe("es");
    // A verdict that contradicts the script is the recogniser guessing: Chinese characters are not Spanish.
    const t = createSession({ languages: ["zh", "en"] });
    t.touch("spoken");
    t.heard("把音量調到二十", { language: "en" });
    expect(t.language()).toBe("zh");
  });

  it("with no household languages there is no wall, and nothing is assumed", () => {
    const s = createSession();
    s.touch("spoken");
    expect(s.heard("есть")).toBe("ok");
    expect(s.language()).toBeUndefined();
    expect(replyInstruction(s)).toBeUndefined();
  });
});

describe("a session's life", () => {
  it("is the same conversation while people keep talking, and a new one after a quiet spell", () => {
    let t = 0;
    const s = createSession({ languages: ["zh", "en"], idleMs: 60_000, now: () => t });
    expect(s.touch("spoken")).toBe(true);
    const first = s.id();
    s.heard("把音量調到二十");
    s.rest();
    t = 40_000;
    expect(s.touch("spoken")).toBe(false);
    expect(s.id()).toBe(first);
    expect(s.language()).toBe("zh");
    s.rest();
    t = 40_000 + 60_001;
    expect(s.touch("spoken")).toBe(true);                  // the room went quiet: the next person starts clean
    expect(s.id()).not.toBe(first);
    expect(s.language()).toBeUndefined();
  });

  it("the quiet spell is counted from the end of the turn, not its start", () => {
    let t = 0;
    const s = createSession({ idleMs: 60_000, now: () => t });
    s.touch("spoken");
    t = 30_000; s.rest();                                  // a turn that took thirty seconds
    t = 85_000;
    expect(s.touch("spoken")).toBe(false);
  });

  it("a typed turn keeps a session alive and never ends one", () => {
    let t = 0;
    const s = createSession({ idleMs: 60_000, now: () => t });
    expect(s.touch("typed")).toBe(true);
    t = 600_000;
    expect(s.touch("typed")).toBe(false);
  });

  it("an id says nothing about the household", () => {
    const s = createSession({ languages: ["zh", "en"] });
    expect(s.id()).toMatch(/^hs-[a-z0-9]+-[a-z0-9]+-\d+$/);
  });
});

describe("what the model and the person are told", () => {
  it("the model is told the conversation's language and not to follow a mishearing into another", () => {
    const s = createSession({ languages: ["zh", "en"] });
    s.touch("spoken");
    s.heard("volume up");
    expect(replyInstruction(s)).toMatch(/^This household speaks Traditional Chinese and English\. This conversation is in English: reply in English/);
    expect(replyInstruction(s)).toMatch(/speech-recognition error/);
  });

  it("before anything decides, the household's first language is the one to reply in", () => {
    const s = createSession({ languages: ["zh-TW", "en"] });
    expect(replyInstruction(s)).toMatch(/This conversation is in Traditional Chinese/);
  });

  it("a mishearing is said so in the session's language", () => {
    const s = createSession({ languages: ["zh", "en"] });
    s.touch("spoken");
    s.heard("volume up");
    expect(notCaught(s)).toBe("Sorry, I didn't catch that. Please say it again.");
    s.heard("把音量調到二十");
    expect(notCaught(s)).toBe("抱歉，我沒聽清楚，請再說一次。");
  });
});

describe("what the model service is told", () => {
  it("every request to the model carries the conversation's language, after the system prompt and not in the history", async () => {
    const seen: CompletionRequest[] = [];
    const inner: LlmClient = {
      id: "fake",
      async complete(req): Promise<CompletionResult> { seen.push(req); return { wantsToolCalls: false, message: { role: "assistant", content: "ok" } }; },
    };
    const s = createSession({ languages: ["zh", "en"] });
    s.touch("spoken");
    s.heard("volume up");
    const client = withReplyLanguage(inner, () => replyInstruction(s));
    const messages: CompletionRequest["messages"] = [{ role: "system", content: "You are a TV assistant." }, { role: "user", content: "есть" }];
    await client.complete({ messages, tools: [] });
    expect(seen[0]!.messages.map((m) => m.role)).toEqual(["system", "system", "user"]);
    expect(seen[0]!.messages[1]!.content).toMatch(/reply in English/);
    expect(messages).toHaveLength(2);                       // the caller's conversation is not written to
    s.heard("把音量調到二十");
    await client.complete({ messages, tools: [] });
    expect(seen[1]!.messages[1]!.content).toMatch(/reply in Traditional Chinese/);
    expect(client.completeStream).toBeUndefined();          // a client that cannot stream is not given a way to
  });

  it("with nothing to say about language, the request goes through untouched", async () => {
    const seen: CompletionRequest[] = [];
    const inner: LlmClient = { id: "fake", async complete(req) { seen.push(req); return { wantsToolCalls: false, message: { role: "assistant", content: "ok" } }; } };
    const req: CompletionRequest = { messages: [{ role: "user", content: "hi" }], tools: [] };
    await withReplyLanguage(inner, () => undefined).complete(req);
    expect(seen[0]).toBe(req);
  });

  it("each spoken reply is labelled with the language it is written in", () => {
    const s = createSession({ languages: ["zh-TW", "en"] });
    s.touch("spoken");
    s.heard("volume up");
    expect(languageOfReply(s, "The volume is now 45.")).toBe("en");
    expect(languageOfReply(s, "音量已調到 45。")).toBe("zh-TW");      // the reply's own script wins over the session's
    expect(languageOfReply(createSession(), "音量已調到 45。")).toBe("zh");
    expect(languageOfReply(createSession(), "Привет")).toBeUndefined();
  });
});
